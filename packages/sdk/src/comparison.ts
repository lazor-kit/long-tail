import { POOL_SPOT_MAX_AGE_MS, REFERENCE_MAX_AGE_MS, scaledAmount, TradeError, type Asset, type MarketClient } from './market.js';
import type { PoolSpot } from './pool-spot.js';

export type QuoteProvider = 'dflow' | 'jupiter';
export type RiskProfile = 'standard' | 'strict';
export const STANDARD_PREMIUM_BPS = 100;
export const quoteProviderNames: Record<QuoteProvider, string> = {
  dflow: 'DFlow AMM',
  jupiter: 'Jupiter Metis',
};

type Benchmark = {
  priceUsd: number;
  usdcPriceUsd: number;
  lastTradeAt: number;
  source: string;
  poolSpot?: PoolSpot;
};

export type QuotedRoute = {
  provider: QuoteProvider;
  venues: string[];
  outAmount: string;
  minimumOutAmount: string;
  estimatedUnits: string;
  minimumUnits: string;
  worstPriceUsd: number | null;
  worstDeviationBps: number | null;
  status: 'eligible' | 'price_limit' | 'unverified';
};

export type RouteCandidate = QuotedRoute | {
  provider: QuoteProvider;
  status: 'unavailable';
  error: string;
};

export type QuoteDecision = {
  status: 'ready' | 'price_deviation' | 'stale_price' | 'reference_unavailable' | 'route_unavailable';
  asset: Asset;
  usdc: string;
  risk: RiskProfile;
  maxPremiumBps: number;
  routes: RouteCandidate[];
  reference: Benchmark | null;
  referenceError?: string;
  selectedProvider: QuoteProvider | null;
};

export type PaperMarket = Pick<MarketClient, 'quote' | 'price' | 'mint'>
  & Partial<Pick<MarketClient, 'jupiterQuote' | 'usdcPrice' | 'poolSpot'>>;

export function referenceIsFresh(lastTradeAt: number, now: number) {
  return lastTradeAt > now - REFERENCE_MAX_AGE_MS && lastTradeAt <= now + 30_000;
}

export function benchmarkExpiresAt(reference: Benchmark) {
  return reference.poolSpot ? reference.poolSpot.observedAt + POOL_SPOT_MAX_AGE_MS
    : reference.lastTradeAt + REFERENCE_MAX_AGE_MS;
}

function failure(error: unknown) {
  return error instanceof TradeError ? error.message : 'Market data is temporarily unavailable.';
}

function preferredRoute(a: QuotedRoute, b: QuotedRoute) {
  const compare = BigInt(b.minimumOutAmount) - BigInt(a.minimumOutAmount)
    || BigInt(b.outAmount) - BigInt(a.outAmount);
  return compare > 0n ? 1 : compare < 0n ? -1 : 0;
}

export async function compareRoutes(
  market: PaperMarket, asset: Asset, input: bigint, risk: RiskProfile, now: () => number,
): Promise<QuoteDecision> {
  const maxPremiumBps = risk === 'strict' ? 0 : STANDARD_PREMIUM_BPS;
  const usdc = (Number(input) / 1_000_000).toFixed(2);
  if (!market.jupiterQuote || !market.usdcPrice) {
    throw new TradeError('market_unavailable', 'Quote Lab requires Jupiter and USDC price providers.');
  }
  const [dflow, jupiter, tradeReference, usdcReference, mintResult] = await Promise.allSettled([
    market.quote(asset, input),
    market.jupiterQuote(asset, input),
    market.price(asset),
    market.usdcPrice(),
    market.mint(asset),
  ]);
  let reference: Benchmark | null = tradeReference.status === 'fulfilled' && usdcReference.status === 'fulfilled'
    ? { ...tradeReference.value, usdcPriceUsd: usdcReference.value } : null;
  if ((!reference || !referenceIsFresh(reference.lastTradeAt, now())) && market.poolSpot &&
      mintResult.status === 'fulfilled' && usdcReference.status === 'fulfilled') {
    const poolSpot = await market.poolSpot(asset, mintResult.value).catch(() => undefined);
    const observedNow = now();
    if (poolSpot && Number.isFinite(poolSpot.priceUsdc) && poolSpot.priceUsdc > 0 &&
        poolSpot.observedAt > observedNow - POOL_SPOT_MAX_AGE_MS && poolSpot.observedAt <= observedNow + 30_000) {
      reference = {
        priceUsd: poolSpot.priceUsdc * usdcReference.value,
        usdcPriceUsd: usdcReference.value,
        lastTradeAt: reference?.lastTradeAt ?? 0,
        source: `${poolSpot.venue ?? 'Raydium CLMM'} spot · CoinGecko USDC/USD`,
        poolSpot,
      };
    }
  }
  const checkedAt = now();
  const fresh = reference !== null && (reference.poolSpot
    ? checkedAt < benchmarkExpiresAt(reference) : referenceIsFresh(reference.lastTradeAt, checkedAt));
  const referenceError = usdcReference.status === 'rejected' ? failure(usdcReference.reason)
    : tradeReference.status === 'rejected' ? failure(tradeReference.reason) : undefined;

  function describe(provider: QuoteProvider, result: typeof dflow): RouteCandidate {
    if (result.status === 'rejected') return { provider, status: 'unavailable', error: failure(result.reason) };
    if (mintResult.status === 'rejected') return { provider, status: 'unavailable', error: failure(mintResult.reason) };
    const { out, minimum, venues } = result.value;
    const { decimals, multiplier } = mintResult.value;
    const estimatedUnits = scaledAmount(out, decimals, multiplier);
    const minimumUnits = scaledAmount(minimum, decimals, multiplier);
    if (Number(minimumUnits) <= 0) {
      return { provider, status: 'unavailable', error: 'The minimum quantity rounds to zero.' };
    }
    const worstPriceUsd = reference ? Number(usdc) * reference.usdcPriceUsd / Number(minimumUnits) : null;
    const worstDeviationBps = reference && worstPriceUsd !== null
      ? (worstPriceUsd / reference.priceUsd - 1) * 10_000 : null;
    const measure = risk === 'strict' ? Math.abs(worstDeviationBps ?? 0) : (worstDeviationBps ?? 0);
    const status = !fresh ? 'unverified' : measure > maxPremiumBps + 1e-9 ? 'price_limit' : 'eligible';
    return {
      provider, venues, outAmount: String(out), minimumOutAmount: String(minimum),
      estimatedUnits, minimumUnits, worstPriceUsd, worstDeviationBps, status,
    };
  }

  const routes = [describe('dflow', dflow), describe('jupiter', jupiter)];
  const eligible = routes.filter((route): route is QuotedRoute => route.status === 'eligible').sort(preferredRoute);
  const status = !reference ? 'reference_unavailable' : !fresh ? 'stale_price'
    : routes.some(route => route.status === 'unavailable') ? 'route_unavailable'
    : eligible.length ? 'ready' : 'price_deviation';
  return {
    status, asset, usdc, risk, maxPremiumBps, routes, reference,
    ...(!reference && referenceError && { referenceError }),
    selectedProvider: status === 'ready' ? eligible[0].provider : null,
  };
}
