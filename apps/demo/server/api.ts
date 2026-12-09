import type { IncomingMessage, ServerResponse } from 'node:http';
import { Connection, PublicKey } from '@solana/web3.js';
import { verifyWalletMessage } from '@lazorkit/wallet';
import {
  assets, createMarketClient, createPaperDesk, TradeError, type MarketClient, type PaperDeskState, type PasskeyProof,
} from '@lazorkit/long-tail';
import { createPaperPasskeys, type PasskeyStore } from './paper-passkeys.js';
import { sampleMarket } from './sample-market.mjs';

function walletAddress(value: unknown): string {
  if (typeof value !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) {
    throw new TradeError('wallet', 'Connect a LazorKit vault first.');
  }
  try {
    return new PublicKey(value).toBase58();
  } catch {
    throw new TradeError('wallet', 'Invalid vault address.');
  }
}

export async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!req.headers['content-type']?.startsWith('application/json')) {
    throw new TradeError('request', 'Use a JSON request.');
  }
  let text = '';
  for await (const chunk of req) {
    text += String(chunk);
    if (text.length > 8_192) throw new TradeError('request', 'Request is too large.');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new TradeError('request', 'Invalid JSON request.');
  }
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const parsed = await readJson(req);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  throw new TradeError('request', 'Invalid JSON request.');
}

const proofFields = [
  'credentialId', 'signature', 'signedPayload', 'clientDataJsonBase64', 'authenticatorDataBase64',
] as const;

function passkeyProof(value: unknown): PasskeyProof {
  const proof = value as Partial<PasskeyProof> | undefined;
  if (!proof || proofFields.some(field => {
    const text = proof[field];
    return typeof text !== 'string' || text.length === 0 || text.length > 2_048;
  })) throw new TradeError('invalid_proof', 'Missing passkey proof.');
  return Object.fromEntries(proofFields.map(field => [field, proof[field]])) as PasskeyProof;
}

export function reply(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

export type PaperStore = {
  load(wallet: string): Promise<{ state: PaperDeskState; version: string } | undefined>;
  save(wallet: string, state: PaperDeskState, version?: string): Promise<boolean>;
};

type Environment = Record<string, string | undefined>;
type MarketMode = 'live' | 'sample';

export function appOrigin(env: Environment): URL {
  const hosted = env.VERCEL_ENV === 'production' ? env.VERCEL_PROJECT_PRODUCTION_URL : env.VERCEL_URL;
  return new URL(env.APP_ORIGIN || (hosted ? `https://${hosted}` : 'http://localhost:4177'));
}

export function createApi(env: Environment, rpcUrl: string, site: URL, store?: PaperStore, passkeyStore?: PasskeyStore, marketOverride?: MarketClient) {
  const passkeys = createPaperPasskeys(site, passkeyStore);
  const connection = new Connection(rpcUrl, 'confirmed');
  const market = marketOverride ?? createMarketClient({
    dflowKey: env.DFLOW_API_KEY,
    jupiterKey: env.JUPITER_API_KEY,
    coinGeckoKey: env.COINGECKO_API_KEY,
    coinGeckoPlan: env.COINGECKO_PLAN === 'demo' ? 'demo' : 'pro',
    mainnetRpcUrl: env.MAINNET_RPC_URL,
  });
  const verifyApproval: Parameters<typeof createPaperDesk>[0]['verifyApproval'] = async (quote, proof) => {
    const result = await passkeys.verify(quote.wallet, quote.approvalMessage, proof);
    return result ?? verifyWalletMessage({
      ...proof, connection, cluster: 'devnet', wallet: quote.wallet,
      rpId: site.hostname, origin: site.origin, message: quote.approvalMessage,
    });
  };
  const markets = { live: market, sample: sampleMarket };
  const desks = {
    live: createPaperDesk({ market, verifyApproval }),
    sample: createPaperDesk({ market: sampleMarket, verifyApproval }),
  };

  async function withDesk<T>(mode: MarketMode, wallet: string | undefined, run: (current: typeof desks.live) => T | Promise<T>,
    shouldSave?: (value: T) => boolean): Promise<T> {
    if (!store || !wallet) return run(desks[mode]);
    const key = mode === 'sample' ? 'sample/' + wallet : wallet;
    for (let attempt = 0; attempt < 3; attempt++) {
      const previous = await store.load(key);
      const current = createPaperDesk({ market: markets[mode], verifyApproval, initialState: previous?.state });
      const result = await run(current);
      if (!shouldSave?.(result) || await store.save(key, current.snapshot(), previous?.version)) return result;
    }
    throw new TradeError('capacity', 'The paper ledger is busy. Please retry.');
  }

  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/paymaster' || url.pathname === '/devnet-rpc') {
      const localOrigin = req.headers.host ? `http://${req.headers.host}` : '';
      if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json') ||
          (req.headers.origin && req.headers.origin !== localOrigin)) {
        return reply(res, 403, { error: 'Use a same-origin JSON-RPC request.' });
      }
      return next();
    }
    if (!url.pathname.startsWith('/api/')) return next();
    try {
      if (req.method === 'POST' && (url.pathname === '/api/passkey-options' || url.pathname === '/api/passkey-register')) {
        if (req.headers.origin !== site.origin) return reply(res, 403, { error: 'Open Quote Lab at its configured origin to use passkeys.', code: 'passkey_origin' });
        if (url.pathname === '/api/passkey-options') return reply(res, 201, await passkeys.options());
        const data = await readBody(req);
        return reply(res, 201, await passkeys.register(data.challenge, data.response));
      }
      if (req.method === 'GET' && url.pathname === '/api/assets') {
        return reply(res, 200, { assets, referenceSource: market.source });
      }
      if (req.method === 'GET' && url.pathname === '/api/portfolio') {
        const wallet = walletAddress(url.searchParams.get('wallet'));
        const mode = url.searchParams.get('mode') === 'sample' ? 'sample' : 'live';
        return reply(res, 200, await withDesk(mode, wallet, current => current.portfolio(wallet)));
      }
      if (req.method === 'POST' && (url.pathname === '/api/quotes' || url.pathname === '/api/quote-lab')) {
        const data = await readBody(req);
        const input = { symbol: data.symbol, usdc: data.usdc, risk: data.risk };
        if (url.pathname === '/api/quote-lab') {
          const wallet = data.wallet === undefined ? undefined : walletAddress(data.wallet);
          const mode = data.mode === 'sample' ? 'sample' : 'live';
          const comparison = await withDesk(mode, wallet, current => current.getComparison({ ...input, wallet }), result => Boolean(result.quote));
          return reply(res, 201, comparison);
        }
        const wallet = walletAddress(data.wallet);
        return reply(res, 201, await withDesk('live', wallet, current => current.getQuote({ ...input, wallet }), () => true));
      }
      if (req.method === 'POST' && url.pathname === '/api/approvals') {
        const data = await readBody(req);
        if (typeof data.id !== 'string' || !/^[a-f0-9-]{36}$/.test(data.id)) {
          throw new TradeError('quote_missing', 'Invalid quote ID.');
        }
        const wallet = walletAddress(data.wallet);
        const id = data.id;
        const proof = passkeyProof(data.proof);
        const mode = data.mode === 'sample' ? 'sample' : 'live';
        const portfolio = await withDesk(mode, wallet, async current => {
          await current.approve(id, wallet, proof);
          return current.portfolio(wallet);
        }, () => true);
        return reply(res, 200, portfolio);
      }
      return reply(res, 404, { error: 'Endpoint not found.' });
    } catch (error) {
      if (error instanceof TradeError) {
        const status = error.code.startsWith('market_') ? 502 : error.code === 'capacity' ? 503 : 400;
        return reply(res, status, { error: error.message, code: error.code });
      }
      if (url.pathname.startsWith('/api/passkey-')) {
        return reply(res, 503, { error: 'The paper passkey service is unavailable. Try again.', code: 'passkey_unavailable' });
      }
      return reply(res, 502, { error: 'The devnet or market service is unavailable. Please retry.' });
    }
  };
}
