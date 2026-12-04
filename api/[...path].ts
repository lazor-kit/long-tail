import type { IncomingMessage, ServerResponse } from 'node:http';
import { TradeError } from '@lazorkit/long-tail';
import { createApi, readJson, reply } from '../apps/demo/server/api.js';
import { createBlobStore } from '../apps/demo/server/blob-store.js';

const portal = new URL(process.env.PORTAL_URL || 'https://portal.lazor.sh');
const rpc = new URL(process.env.DEVNET_RPC_URL || 'https://api.devnet.solana.com');
const paymaster = new URL(process.env.PAYMASTER_URL || 'https://kora.devnet.lazorkit.com');
const store = process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN
  ? createBlobStore(process.env.VERCEL_ENV ?? 'preview') : undefined;
const api = createApi(process.env, rpc.href, portal, store);

async function proxyRpc(req: IncomingMessage, res: ServerResponse, target: URL) {
  const origin = req.headers.origin;
  if (req.method !== 'POST' || (origin && origin !== `https://${req.headers.host}`)) {
    return reply(res, 403, { error: 'Use a same-origin JSON-RPC request.' });
  }

  try {
    const body = await readJson(req);
    const upstream = await fetch(target, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    });
    const result = await upstream.text();
    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(result);
  } catch (error) {
    if (error instanceof TradeError) return reply(res, 400, { error: error.message });
    return reply(res, 502, { error: 'The devnet service is unavailable. Please retry.' });
  }
}

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const path = new URL(req.url ?? '/', 'https://localhost').pathname;
  if (path === '/devnet-rpc' || path === '/api/devnet-rpc') return proxyRpc(req, res, rpc);
  if (path === '/paymaster' || path === '/api/paymaster') return proxyRpc(req, res, paymaster);
  return api(req, res, () => reply(res, 404, { error: 'Endpoint not found.' }));
}
