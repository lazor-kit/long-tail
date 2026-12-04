export { assets, createMarketClient, TradeError, USDC } from './market.js';
export type { Asset, MarketClient } from './market.js';
export { quoteProviderNames, STANDARD_PREMIUM_BPS } from './comparison.js';
export type { QuoteDecision, QuoteProvider, QuotedRoute, RiskProfile, RouteCandidate } from './comparison.js';

import { assets, REFERENCE_MAX_AGE_MS, scaledAmount, TradeError, type Asset } from './market.js';
import { benchmarkExpiresAt, compareRoutes, quoteProviderNames, referenceIsFresh, type PaperMarket, type QuoteDecision } from './comparison.js';

export type QuoteStatus = 'ready' | 'stale_price' | 'price_deviation';
export interface Quote {
  id: string;
  asset: Asset;
  wallet: string;
  usdc: string;
  outAmount: string;
  minimumOutAmount: string;
  estimatedUnits: string;
  minimumUnits: string;
  venues: string[];
  effectivePriceUsd: number;
  referencePriceUsd: number;
  referenceSource: string;
  referenceTime: number;
  deviationBps: number;
  maxDeviationBps: number;
  status: QuoteStatus;
  expiresAt: number;
  approvalMessage: string;
  decision?: QuoteDecision;
}

export type QuoteComparison = QuoteDecision & { quote: Quote | null };

export type PasskeyProof = {
  signature: string;
  signedPayload: string;
  clientDataJsonBase64: string;
  authenticatorDataBase64: string;
  credentialId: string;
};

export type Receipt = {
  quote: Quote;
  simulated: true;
  confirmedAt: number;
};

export type PaperDeskState = { pending: Quote[]; receipts: Receipt[] };

export const PAPER_CASH_USDC = 1_000;
const MAX_ORDERS = 1_000;
const STANDARD_BPS = 150;
const QUOTE_LIFETIME_MS = 90_000;
const STARTING_CASH = BigInt(PAPER_CASH_USDC) * 1_000_000n;

function baseUnits(usdc: unknown) {
  if (typeof usdc !== 'string' || !/^\d{1,4}(\.\d{1,2})?$/.test(usdc)) {
    throw new TradeError('amount', 'Enter a USDC amount with up to two decimal places.');
  }
  const [whole, fraction = ''] = usdc.split('.');
  const micros = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0'));
  if (micros < 1_000_000n || micros > STARTING_CASH) {
    throw new TradeError('amount', 'Enter between 1 and 1,000 paper USDC.');
  }
  return micros;
}

type QuoteRequest = { symbol: unknown; wallet: string; usdc: unknown; risk?: unknown };
type ComparisonRequest = Omit<QuoteRequest, 'wallet'> & { wallet?: string };

function parseRequest(request: ComparisonRequest) {
  const asset = assets.find(item => item.symbol === request.symbol);
  if (!asset) throw new TradeError('asset', 'Choose a supported asset.');
  if (request.risk !== undefined && request.risk !== 'standard' && request.risk !== 'strict') {
    throw new TradeError('risk', 'Unknown risk profile.');
  }
  return { asset, input: baseUnits(request.usdc), risk: request.risk ?? 'standard' } as const;
}

export function createPaperDesk(config: {
  market: PaperMarket;
  verifyApproval: (quote: Quote, proof: PasskeyProof) => Promise<boolean>;
  now?: () => number;
  initialState?: PaperDeskState;
}) {
  const now = config.now ?? Date.now;
  const state = config.initialState && structuredClone(config.initialState);
  const pending = new Map(state?.pending.map(quote => [quote.id, quote]));
  const receipts = new Map(state?.receipts.map(receipt => [receipt.quote.id, receipt]));

  function portfolio(wallet: string) {
    const trades = [...receipts.values()].filter(receipt => receipt.quote.wallet === wallet).reverse();
    const spent = trades.reduce((total, receipt) => total + baseUnits(receipt.quote.usdc), 0n);
    return { cashUsdc: Number(STARTING_CASH - spent) / 1_000_000, trades: structuredClone(trades) };
  }

  function assertApprovable(quote: Quote) {
    if (quote.status !== 'ready') throw new TradeError('quote_blocked', 'This quote failed the price checks.');
    if (quote.expiresAt <= now()) throw new TradeError('quote_expired', 'Quote expired. Request a new quote.');
  }

  function recordQuote(draft: Omit<Quote, 'id' | 'approvalMessage'>): Quote {
    const id = crypto.randomUUID();
    const selected = draft.decision?.selectedProvider;
    const approvalMessage = [
      'Long Tail paper trade approval', `Quote: ${id}`, `Vault: ${draft.wallet}`,
      `Buy: ${draft.asset.symbol} (${draft.asset.mint})`,
      ...(selected ? [`Route: ${quoteProviderNames[selected]} (${draft.venues.join(' / ')})`] : []),
      `Paper USDC: ${draft.usdc}`, `Estimated units: ${draft.estimatedUnits}`,
      ...(selected ? [`Minimum received: ${draft.minimumUnits} ${draft.asset.symbol}`] : []),
      `Minimum raw units: ${draft.minimumOutAmount}`, `Expires: ${new Date(draft.expiresAt).toISOString()}`,
    ].join('\n');
    const quote = { ...draft, id, approvalMessage };
    for (const [key, item] of pending) if (item.expiresAt <= now()) pending.delete(key);
    if (pending.size >= MAX_ORDERS) throw new TradeError('capacity', 'Too many pending quotes. Try again shortly.');
    pending.set(id, quote);
    return structuredClone(quote);
  }

  return {
    portfolio,
    snapshot: (): PaperDeskState => structuredClone({
      pending: [...pending.values()].filter(quote => quote.expiresAt > now()),
      receipts: [...receipts.values()],
    }),

    async getQuote(request: QuoteRequest): Promise<Quote> {
      const { asset, input, risk } = parseRequest(request);
      const startedAt = now();
      const [order, benchmark, mint] = await Promise.all([
        config.market.quote(asset, input), config.market.price(asset), config.market.mint(asset),
      ]);
      const quotedAt = now();
      const stale = !referenceIsFresh(benchmark.lastTradeAt, quotedAt);
      const usdc = (Number(input) / 1_000_000).toFixed(2);
      const estimatedUnits = scaledAmount(order.out, mint.decimals, mint.multiplier);
      const minimumUnits = scaledAmount(order.minimum, mint.decimals, mint.multiplier);
      const effectivePriceUsd = Number(usdc) / Number(estimatedUnits);
      if (!Number.isFinite(effectivePriceUsd)) throw new TradeError('market_data', 'Quote quantity is too small to display.');
      const deviationBps = (effectivePriceUsd / benchmark.priceUsd - 1) * 10_000;
      const maxDeviationBps = risk === 'strict' ? 0 : STANDARD_BPS;
      const status: QuoteStatus = stale ? 'stale_price'
        : Math.abs(deviationBps) > maxDeviationBps ? 'price_deviation' : 'ready';
      const expiresAt = Math.min(startedAt + QUOTE_LIFETIME_MS, benchmark.lastTradeAt + REFERENCE_MAX_AGE_MS);
      return recordQuote({
        asset, wallet: request.wallet, usdc,
        outAmount: String(order.out), minimumOutAmount: String(order.minimum),
        estimatedUnits, minimumUnits, venues: order.venues,
        effectivePriceUsd, referencePriceUsd: benchmark.priceUsd, referenceSource: benchmark.source,
        referenceTime: benchmark.lastTradeAt, deviationBps, maxDeviationBps, status, expiresAt,
      });
    },

    async getComparison(request: ComparisonRequest): Promise<QuoteComparison> {
      const { asset, input, risk } = parseRequest(request);
      const startedAt = now();
      const decision = await compareRoutes(config.market, asset, input, risk, now);
      const chosen = decision.routes.find(route => route.provider === decision.selectedProvider);
      const reference = decision.reference;
      if (!request.wallet || !chosen || chosen.status !== 'eligible' || !reference || chosen.worstDeviationBps === null) {
        return { ...decision, quote: null };
      }
      const quote = recordQuote({
        asset, wallet: request.wallet, usdc: decision.usdc,
        outAmount: chosen.outAmount, minimumOutAmount: chosen.minimumOutAmount,
        estimatedUnits: chosen.estimatedUnits, minimumUnits: chosen.minimumUnits, venues: chosen.venues,
        effectivePriceUsd: Number(decision.usdc) * reference.usdcPriceUsd / Number(chosen.estimatedUnits),
        referencePriceUsd: reference.priceUsd, referenceSource: reference.source,
        referenceTime: reference.poolSpot?.observedAt ?? reference.lastTradeAt, deviationBps: chosen.worstDeviationBps,
        maxDeviationBps: decision.maxPremiumBps, status: 'ready',
        expiresAt: Math.min(startedAt + QUOTE_LIFETIME_MS, benchmarkExpiresAt(reference)),
        decision,
      });
      return { ...decision, quote };
    },

    async approve(id: string, wallet: string, proof: PasskeyProof): Promise<Receipt> {
      const existing = receipts.get(id);
      if (existing?.quote.wallet === wallet) return structuredClone(existing);
      const quote = pending.get(id);
      if (!quote || quote.wallet !== wallet) throw new TradeError('quote_missing', 'Quote is unavailable for this wallet.');
      assertApprovable(quote);
      if (!await config.verifyApproval(structuredClone(quote), proof)) throw new TradeError('invalid_proof', 'Passkey proof did not verify.');
      const confirmed = receipts.get(id);
      if (confirmed) return structuredClone(confirmed);
      assertApprovable(quote);
      if (Number(quote.usdc) > portfolio(wallet).cashUsdc) throw new TradeError('paper_balance', 'Insufficient paper USDC.');
      if (receipts.size >= MAX_ORDERS) throw new TradeError('capacity', 'The demo has reached its receipt limit.');
      const receipt: Receipt = { quote, simulated: true, confirmedAt: now() };
      receipts.set(id, receipt);
      pending.delete(id);
      return structuredClone(receipt);
    },
  };
}
