import type { IncomingMessage, ServerResponse } from 'node:http';
import { TradeError } from '@lazorkit/long-tail';
import { appOrigin, createApi, readJson, reply } from '../apps/demo/server/api.js';
import { createBlobStore, createPasskeyBlobStore } from '../apps/demo/server/blob-store.js';
import { checkKoraRequest } from '../apps/demo/server/kora-policy.js';
import { hostedPasskeyOrigins } from '../apps/demo/hosted-passkey-origins.js';

const site = appOrigin(process.env);
const rpc = new URL(process.env.DEVNET_RPC_URL || 'https://api.devnet.solana.com');
const paymaster = new URL(process.env.PAYMASTER_URL || 'https://kora.devnet.lazorkit.com');
const prefix = process.env.VERCEL_ENV ?? 'preview';
const usesBlob = Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);
const paperStore = usesBlob ? createBlobStore(prefix) : undefined;
const passkeyStore = usesBlob ? createPasskeyBlobStore(prefix) : undefined;
const api = createApi(process.env, rpc.href, site, paperStore, passkeyStore);
const hostedApis = new Map((prefix === 'production' ? hostedPasskeyOrigins : []).map(origin => {
  const hostedSite = new URL(origin);
  const hostedApi = origin === site.origin ? api : createApi(process.env, rpc.href, hostedSite, paperStore, passkeyStore);
  return [hostedSite.host, hostedApi] as const;
}));

async function proxyRpc(req: IncomingMessage, res: ServerResponse, target: URL) {
  const origin = req.headers.origin;
  if (req.method !== 'POST' || (origin && origin !== `https://${req.headers.host}`)) {
    return reply(res, 403, { error: 'Use a same-origin JSON-RPC request.' });
  }

  try {
    const body = await readJson(req);
    if (target === paymaster) checkKoraRequest(body, process.env.PAYMASTER_FEE_PAYER);
    const apiKey = target === paymaster ? process.env.PAYMASTER_API_KEY : undefined;
    const upstream = await fetch(target, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(apiKey && { 'x-api-key': apiKey }) },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    });
    if (target === paymaster && (upstream.status === 404 || upstream.status >= 500)) {
      await upstream.body?.cancel();
      return reply(res, 503, { error: 'The devnet paymaster is unavailable.', code: 'paymaster_unavailable' });
    }
    const result = await upstream.text();
    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(result);
  } catch (error) {
    if (error instanceof TradeError) return reply(res, 400, { error: error.message, code: error.code });
    return reply(res, 502, { error: 'The devnet service is unavailable. Please retry.' });
  }
}

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const path = new URL(req.url ?? '/', 'https://localhost').pathname;
  if (path === '/devnet-rpc' || path === '/api/devnet-rpc') return proxyRpc(req, res, rpc);
  if (path === '/paymaster' || path === '/api/paymaster') return proxyRpc(req, res, paymaster);
  const handleApi = hostedApis.get(req.headers.host ?? '') ?? api;
  return handleApi(req, res, () => reply(res, 404, { error: 'Endpoint not found.' }));
}
