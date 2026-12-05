import { readPoolSpot } from './pool-spot.js';

export const assets = [
  { symbol: 'AAPLx', name: 'Apple', issuer: 'xStocks', mint: 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp' },
  { symbol: 'NVDAx', name: 'NVIDIA', issuer: 'xStocks', mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh' },
  { symbol: 'SPYx', name: 'S&P 500 ETF', issuer: 'xStocks', mint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W' },
  { symbol: 'LULU', name: 'Lululemon', issuer: 'Backpack Securities', mint: 'LULUmT9VMttkfAJE236LXJcYJ2tTP7nunrSWR5G1BdS' },
  { symbol: 'USO', name: 'United States Oil Fund', issuer: 'Backpack Securities', mint: 'USNv3NkKA27Dh4nsHJDPhW4VoEcTQmjoZyJt2dqdwFu' },
] as const;

export type Asset = (typeof assets)[number];
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

export class TradeError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'TradeError';
  }
}

type MarketConfig = {
  dflowKey?: string;
  jupiterKey?: string;
  coinGeckoKey?: string;
  coinGeckoPlan?: 'demo' | 'pro';
  mainnetRpcUrl?: string;
  fetch?: typeof fetch;
};

type DFlowOrder = {
  inputMint?: string; outputMint?: string; inAmount?: string;
  outAmount?: string; minOutAmount?: string; executionMode?: string;
  submitEndpointRequired?: boolean;
  routePlan?: { venue?: string }[];
};

type JupiterOrder = {
  inputMint?: string; outputMint?: string; inAmount?: string; outAmount?: string;
  otherAmountThreshold?: string; swapMode?: string; router?: string; slippageBps?: number;
  error?: string; errorCode?: number; transaction?: string | null;
  routePlan?: { swapInfo?: { label?: string } }[];
};

type TokenData = { data?: { attributes?: {
  address?: string; price_usd?: string; last_trade_timestamp?: number | string;
} } };
type TokenTrades = { data?: { attributes?: {
  block_timestamp?: string; is_anomalous?: boolean;
  from_token_address?: string; to_token_address?: string;
  price_from_in_usd?: string; price_to_in_usd?: string;
} }[] };
type PoolActivity = Record<string, { buys?: number; sells?: number }>;
type TokenPools = { data?: {
  id: string;
  attributes?: {
    transactions?: PoolActivity;
    base_token_price_usd?: string;
    quote_token_price_usd?: string;
  };
  relationships?: {
    base_token?: { data?: { id: string } };
    quote_token?: { data?: { id: string } };
  };
}[] };
type PublicSnapshot = {
  data?: { attributes?: { address?: string; price_usd?: string }; relationships?: {
    top_pools?: { data?: { id: string }[] };
  } }[];
  included?: { id: string; attributes?: {
    transactions?: PoolActivity;
  } }[];
};
type MintAccount = { result?: { value?: { owner?: string; data?: { parsed?: { info?: {
  decimals?: number; extensions?: { extension: string; state: {
    multiplier?: string; newMultiplier?: string; newMultiplierEffectiveTimestamp?: number;
  } }[];
} } } } } };

const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const CACHE_MS = 20_000;
const ACTIVITY_WINDOW_MS = 5 * 60_000;
export const REFERENCE_MAX_AGE_MS = 15 * 60_000;
export const POOL_SPOT_MAX_AGE_MS = 90_000;
const QUOTE_SLIPPAGE_BPS = 50;
// The USO/USDC Raydium CLMM pool independently observed by GeckoTerminal.
const USO_USDC_POOL = 'GjkPpgKRki76BraFQJev5pWh7JE6cpRtnRUv8msL3vkH';
const LULU_USDC_POOL = 'CSHcjToe7v7Z3fZeReoG2zdRSzSvqGNVufvLBXEtTSX5';

function recentActivity(activity: PoolActivity | undefined, observedAt: number): number {
  const window = activity?.m5;
  const count = Number(window?.buys ?? 0) + Number(window?.sells ?? 0);
  return count > 0 ? observedAt - ACTIVITY_WINDOW_MS : 0;
}

function latestTrade(feed: TokenTrades, mint?: string) {
  const latestAllowed = Date.now() + 30_000;
  let lastTradeAt = 0;
  let priceUsd = 0;
  for (const { attributes: trade } of feed.data ?? []) {
    if (!trade || trade.is_anomalous) continue;
    const time = Date.parse(trade.block_timestamp ?? '');
    if (!(time > lastTradeAt && time <= latestAllowed)) continue;
    if (mint) {
      const price = Number(trade.from_token_address === mint ? trade.price_from_in_usd
        : trade.to_token_address === mint ? trade.price_to_in_usd : undefined);
      if (!Number.isFinite(price) || price <= 0) continue;
      priceUsd = price;
    }
    lastTradeAt = time;
  }
  return { lastTradeAt, priceUsd };
}

export function rawAmount(value: unknown): bigint {
  if (typeof value !== 'string' || !/^\d{1,20}$/.test(value)) {
    throw new TradeError('market_data', 'Market response contains an invalid token amount.');
  }
  return BigInt(value);
}

function orderAmounts(outValue: unknown, minValue: unknown, venues: string[]) {
  const out = rawAmount(outValue);
  const minimum = rawAmount(minValue);
  if (minimum <= 0n || out < minimum || !venues.length) {
    throw new TradeError('market_data', 'The provider returned invalid quote amounts or an empty route.');
  }
  return { out, minimum, venues: [...new Set(venues)] };
}

export function scaledAmount(raw: bigint, decimals: number, multiplier: string): string {
  if (!/^\d+(\.\d+)?$/.test(multiplier)) throw new TradeError('market_data', 'Invalid mint multiplier.');
  const [integer, fraction = ''] = multiplier.split('.');
  const whole = raw * BigInt(integer + fraction) / 10n ** BigInt(fraction.length);
  const digits = whole.toString().padStart(decimals + 1, '0');
  if (!decimals) return digits;
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`.replace(/\.?0+$/, '');
}

export function createMarketClient(config: MarketConfig = {}) {
  const request = config.fetch ?? fetch;
  const dflow = config.dflowKey ? 'https://quote-api.dflow.net' : 'https://dev-quote-api.dflow.net';
  const dflowHeaders: Record<string, string> = config.dflowKey ? { 'x-api-key': config.dflowKey } : {};
  const jupiterHeaders: Record<string, string> = config.jupiterKey ? { 'x-api-key': config.jupiterKey } : {};
  const hasKey = Boolean(config.coinGeckoKey);
  const demoKey = config.coinGeckoPlan === 'demo';
  const coinGecko = hasKey
    ? `${demoKey ? 'https://api.coingecko.com' : 'https://pro-api.coingecko.com'}/api/v3/onchain`
    : 'https://api.geckoterminal.com/api/v2';
  const geckoHeaders: Record<string, string> = config.coinGeckoKey
    ? { [demoKey ? 'x-cg-demo-api-key' : 'x-cg-pro-api-key']: config.coinGeckoKey } : {};
  const source = hasKey ? 'CoinGecko API' : 'GeckoTerminal by CoinGecko';
  type Snapshot<T> = { body: T; observedAt: number };
  type Cached<T> = { createdAt: number; request: Promise<T> };
  let publicSnapshot: Cached<Snapshot<PublicSnapshot>> | undefined;
  let usdcFallback: Cached<Snapshot<TokenData>> | undefined;
  const publicBenchmarks = new Map<Asset['mint'], Cached<{ priceUsd: number; lastTradeAt: number; source: string }>>();

  async function snapshot<T>(url: string, label: string, init?: RequestInit): Promise<Snapshot<T>> {
    const requestedAt = Date.now();
    try {
      const res = await request(url, { ...init, signal: AbortSignal.timeout(8_000) });
      if (!res.ok) {
        const code = res.status === 429 ? 'market_rate_limit' : 'market_unavailable';
        throw new TradeError(code, `${label} returned HTTP ${res.status}. Please retry.`);
      }
      const age = Number(res.headers.get('age'));
      const cacheAgeMs = Number.isFinite(age) && age > 0 ? age * 1_000 : 0;
      return { body: await res.json() as T, observedAt: requestedAt - cacheAgeMs };
    } catch (error) {
      if (error instanceof TradeError) throw error;
      throw new TradeError('market_unavailable', `${label} is unavailable. Please retry.`);
    }
  }

  async function read<T>(url: string, label: string, init?: RequestInit): Promise<T> {
    return (await snapshot<T>(url, label, init)).body;
  }

  async function mainnetRpc<T>(method: string, params: unknown[]): Promise<T | undefined> {
    const data = await read<{ result?: T }>(config.mainnetRpcUrl || 'https://api.mainnet-beta.solana.com', 'Solana mainnet RPC', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    return data.result;
  }

  function getPublicSnapshot() {
    const now = Date.now();
    if (!publicSnapshot || now - publicSnapshot.createdAt > CACHE_MS) {
      const addresses = [...assets.map(item => item.mint), USDC].join(',');
      publicSnapshot = {
        createdAt: now,
        request: snapshot<PublicSnapshot>(`${coinGecko}/networks/solana/tokens/multi/${addresses}?include=top_pools`, source)
          .catch(error => { publicSnapshot = undefined; throw error; }),
      };
    }
    return publicSnapshot.request;
  }

  async function publicPrice(asset: Asset) {
    const { body: feed, observedAt } = await getPublicSnapshot();
    const token = feed.data?.find(item => item.attributes?.address === asset.mint);
    const priceUsd = Number(token?.attributes?.price_usd);
    if (!Number.isFinite(priceUsd) || priceUsd <= 0) {
      throw new TradeError('market_data', 'Price is unavailable for this mint.');
    }

    const pricePool = token?.relationships?.top_pools?.data?.[0]?.id;
    const pool = feed.included?.find(item => item.id === pricePool);
    let lastTradeAt = recentActivity(pool?.attributes?.transactions, observedAt);
    if (lastTradeAt > Date.now() - REFERENCE_MAX_AGE_MS) return { priceUsd, lastTradeAt, source };

    if (pricePool?.startsWith('solana_')) {
      const address = encodeURIComponent(pricePool.slice('solana_'.length));
      const trades = await read<TokenTrades>(`${coinGecko}/networks/solana/pools/${address}/trades`, source);
      const exact = latestTrade(trades, asset.mint);
      lastTradeAt = Math.max(lastTradeAt, exact.lastTradeAt);
      if (exact.lastTradeAt > Date.now() - REFERENCE_MAX_AGE_MS) return { ...exact, source };
    }

    // A quiet reference pool can coexist with an active pool for the same mint.
    const alternatives = await snapshot<TokenPools>(`${coinGecko}/networks/solana/tokens/${asset.mint}/pools`, source);
    const tokenId = `solana_${asset.mint}`;
    for (const alternative of alternatives.body.data ?? []) {
      if (alternative.id === pricePool) continue;
      const activeAt = recentActivity(alternative.attributes?.transactions, alternatives.observedAt);
      if (activeAt <= Date.now() - REFERENCE_MAX_AGE_MS) continue;
      const prices = alternative.attributes;
      const assetPrice = Number(alternative.relationships?.base_token?.data?.id === tokenId
        ? prices?.base_token_price_usd
        : alternative.relationships?.quote_token?.data?.id === tokenId ? prices?.quote_token_price_usd : undefined);
      if (Number.isFinite(assetPrice) && assetPrice > 0) {
        return { priceUsd: assetPrice, lastTradeAt: activeAt, source };
      }
    }
    return { priceUsd, lastTradeAt, source };
  }

  return {
    source,
    async quote(asset: Asset, input: bigint) {
      const query = new URLSearchParams({
        inputMint: USDC, outputMint: asset.mint, amount: input.toString(),
        slippageBps: String(QUOTE_SLIPPAGE_BPS), enableRfq: 'false', allowAsyncExec: 'false',
      });
      const order = await read<DFlowOrder>(`${dflow}/order?${query}`, 'DFlow', { headers: dflowHeaders });
      const venues = order.routePlan?.map(leg => leg.venue).filter((venue): venue is string => Boolean(venue)) ?? [];
      if (order.inputMint !== USDC || order.outputMint !== asset.mint || rawAmount(order.inAmount) !== input ||
          order.executionMode !== 'sync' || order.submitEndpointRequired) {
        throw new TradeError('market_data', 'DFlow did not return a valid AMM-only quote.');
      }
      return orderAmounts(order.outAmount, order.minOutAmount, venues);
    },

    async jupiterQuote(asset: Asset, input: bigint) {
      const query = new URLSearchParams({
        inputMint: USDC, outputMint: asset.mint, amount: input.toString(),
        swapMode: 'ExactIn', slippageBps: String(QUOTE_SLIPPAGE_BPS), excludeRouters: 'jupiterz,dflow,okx',
      });
      const url = `https://api.jup.ag/swap/v2/order?${query}`;
      const getOrder = () => read<JupiterOrder>(url, 'Jupiter', { headers: jupiterHeaders });
      const order = await getOrder().catch(async error => {
        if (!(error instanceof TradeError) || error.code !== 'market_rate_limit') throw error;
        // Keyless requests share a 0.5 requests/second budget.
        await new Promise(resolve => setTimeout(resolve, 2_100));
        return getOrder();
      });
      if (order.error || order.errorCode) throw new TradeError('market_data', 'Jupiter did not find an eligible quote.');
      const venues = order.routePlan?.map(leg => leg.swapInfo?.label).filter((venue): venue is string => Boolean(venue)) ?? [];
      if (order.inputMint !== USDC || order.outputMint !== asset.mint || rawAmount(order.inAmount) !== input ||
          order.router !== 'metis' || order.swapMode !== 'ExactIn' || order.slippageBps !== QUOTE_SLIPPAGE_BPS ||
          order.transaction) {
        throw new TradeError('market_data', 'Jupiter did not return a matching quote-only Metis route.');
      }
      return orderAmounts(order.outAmount, order.otherAmountThreshold, venues);
    },

    async usdcPrice() {
      const single = () => snapshot<TokenData>(`${coinGecko}/networks/solana/tokens/${USDC}`, source, { headers: geckoHeaders });
      function fallback() {
        const now = Date.now();
        if (!usdcFallback || now - usdcFallback.createdAt >= CACHE_MS) {
          usdcFallback = { createdAt: now, request: single().catch(error => { usdcFallback = undefined; throw error; }) };
        }
        return usdcFallback.request;
      }
      function validPrice(feed: Snapshot<TokenData | PublicSnapshot>) {
        const token = Array.isArray(feed.body.data)
          ? feed.body.data.find(item => item.attributes?.address === USDC) : feed.body.data;
        const price = Number(token?.attributes?.price_usd);
        return Number.isFinite(price) && price > 0 && token?.attributes?.address === USDC &&
          Date.now() - feed.observedAt < REFERENCE_MAX_AGE_MS ? price : undefined;
      }
      if (!hasKey) {
        const feed = await getPublicSnapshot().catch(() => undefined);
        const price = feed && validPrice(feed);
        if (price) return price;
      }
      const priceUsd = validPrice(await (hasKey ? single() : fallback()));
      if (!priceUsd) throw new TradeError('market_data', 'USDC reference price is unavailable.');
      return priceUsd;
    },

    async poolSpot(asset: Asset, mint: { decimals: number; multiplier: string }) {
      if (asset.symbol === 'LULU') return readPoolSpot(mainnetRpc, LULU_USDC_POOL, asset.mint, USDC, mint.decimals, mint.multiplier, 'orca');
      if (asset.symbol === 'USO') return readPoolSpot(mainnetRpc, USO_USDC_POOL, asset.mint, USDC, mint.decimals, mint.multiplier, 'raydium');
    },

    async price(asset: Asset) {
      if (!hasKey) {
        const now = Date.now();
        const cached = publicBenchmarks.get(asset.mint);
        if (cached && now - cached.createdAt < CACHE_MS) return cached.request;
        const request = publicPrice(asset).catch(error => {
          publicBenchmarks.delete(asset.mint);
          throw error;
        });
        publicBenchmarks.set(asset.mint, { createdAt: now, request });
        return request;
      }
      const url = `${coinGecko}/networks/solana/tokens/${asset.mint}`;
      const token = await read<TokenData>(url, source, { headers: geckoHeaders });
      const info = token.data?.attributes;
      const priceUsd = Number(info?.price_usd);
      if (info?.address !== asset.mint || !Number.isFinite(priceUsd) || priceUsd <= 0) {
        throw new TradeError('market_data', 'Price is unavailable for this mint.');
      }
      let lastTradeAt = Number(info.last_trade_timestamp) * 1_000;
      if (!Number.isFinite(lastTradeAt) || lastTradeAt <= 0) {
        const feed = await read<TokenTrades>(`${url}/trades`, source, { headers: geckoHeaders });
        lastTradeAt = latestTrade(feed).lastTradeAt;
      }
      return { priceUsd, lastTradeAt, source };
    },

    async mint(asset: Asset) {
      const data = await mainnetRpc<MintAccount['result']>('getAccountInfo', [asset.mint, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
      const account = data?.value;
      const info = account?.data?.parsed?.info;
      const decimals = info?.decimals;
      if (account?.owner !== TOKEN_2022 || decimals === undefined || !Number.isInteger(decimals) || decimals < 0 || decimals > 12) {
        throw new TradeError('market_data', 'Could not read token mint precision.');
      }
      const scale = info?.extensions?.find(ext => ext.extension === 'scaledUiAmountConfig')?.state;
      const multiplier = scale && Date.now() >= Number(scale.newMultiplierEffectiveTimestamp) * 1_000
        ? scale.newMultiplier : scale?.multiplier;
      if (!multiplier || !Number.isFinite(Number(multiplier)) || Number(multiplier) <= 0) {
        throw new TradeError('market_data', 'Could not read the token’s Scaled UI Amount multiplier.');
      }
      return { decimals, multiplier };
    },
  };
}

export type MarketClient = ReturnType<typeof createMarketClient>;
