import type { IncomingMessage, ServerResponse } from 'node:http';
import { Connection, PublicKey } from '@solana/web3.js';
import { verifyWalletMessage } from '@lazorkit/wallet';
import {
  assets, createMarketClient, createPaperDesk, TradeError, type PasskeyProof,
} from '@lazorkit/long-tail';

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

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!req.headers['content-type']?.startsWith('application/json')) {
    throw new TradeError('request', 'Use a JSON request.');
  }
  let text = '';
  for await (const chunk of req) {
    text += String(chunk);
    if (text.length > 8_192) throw new TradeError('request', 'Request is too large.');
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // The public API uses the same error for all invalid JSON bodies.
  }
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

function reply(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

export function createApi(env: Record<string, string>, rpcUrl: string, portal: URL) {
  const connection = new Connection(rpcUrl, 'confirmed');
  const market = createMarketClient({
    dflowKey: env.DFLOW_API_KEY,
    jupiterKey: env.JUPITER_API_KEY,
    coinGeckoKey: env.COINGECKO_API_KEY,
    coinGeckoPlan: env.COINGECKO_PLAN === 'demo' ? 'demo' : 'pro',
    mainnetRpcUrl: env.MAINNET_RPC_URL,
  });
  const desk = createPaperDesk({
    market,
    verifyApproval: (quote, proof) => verifyWalletMessage({
      ...proof, connection, cluster: 'devnet', wallet: quote.wallet,
      rpId: portal.hostname, origin: portal.origin, message: quote.approvalMessage,
    }),
  });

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
      if (req.method === 'GET' && url.pathname === '/api/assets') {
        return reply(res, 200, { assets, referenceSource: market.source });
      }
      if (req.method === 'GET' && url.pathname === '/api/portfolio') {
        return reply(res, 200, desk.portfolio(walletAddress(url.searchParams.get('wallet'))));
      }
      if (req.method === 'POST' && (url.pathname === '/api/quotes' || url.pathname === '/api/quote-lab')) {
        const data = await readBody(req);
        const input = { symbol: data.symbol, usdc: data.usdc, risk: data.risk };
        const quote = url.pathname === '/api/quote-lab'
          ? await desk.getComparison({ ...input, wallet: data.wallet === undefined ? undefined : walletAddress(data.wallet) })
          : await desk.getQuote({ ...input, wallet: walletAddress(data.wallet) });
        return reply(res, 201, quote);
      }
      if (req.method === 'POST' && url.pathname === '/api/approvals') {
        const data = await readBody(req);
        if (typeof data.id !== 'string' || !/^[a-f0-9-]{36}$/.test(data.id)) {
          throw new TradeError('quote_missing', 'Invalid quote ID.');
        }
        const wallet = walletAddress(data.wallet);
        await desk.approve(data.id, wallet, passkeyProof(data.proof));
        return reply(res, 200, desk.portfolio(wallet));
      }
      return reply(res, 404, { error: 'Endpoint not found.' });
    } catch (error) {
      if (error instanceof TradeError) {
        const status = error.code.startsWith('market_') ? 502 : error.code === 'capacity' ? 503 : 400;
        return reply(res, status, { error: error.message, code: error.code });
      }
      return reply(res, 502, { error: 'The devnet or market service is unavailable. Please retry.' });
    }
  };
}
