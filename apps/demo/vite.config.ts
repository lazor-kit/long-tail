import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type ProxyOptions } from 'vite';
import { createApi } from './server/api';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, '');
  const portal = new URL(env.PORTAL_URL || 'https://portal.lazor.sh');
  const rpc = new URL(env.DEVNET_RPC_URL || 'https://api.devnet.solana.com');
  const paymaster = new URL(env.PAYMASTER_URL || 'http://127.0.0.1:8787');
  const paymasterKey = env.PAYMASTER_API_KEY_FILE ? readFileSync(env.PAYMASTER_API_KEY_FILE, 'utf8').trim() : '';
  const api = createApi(env, rpc.href, portal);
  const proxy: Record<string, ProxyOptions> = {
    '/devnet-rpc': {
      target: rpc.origin,
      changeOrigin: true,
      rewrite: () => rpc.pathname + rpc.search,
    },
    '/paymaster': {
      target: paymaster.origin,
      changeOrigin: true,
      rewrite: () => paymaster.pathname + paymaster.search,
      configure: (proxyServer) => {
        proxyServer.on('proxyReq', request => {
          if (paymasterKey) request.setHeader('x-api-key', paymasterKey);
        });
      },
    },
  };
  return {
    plugins: [
      react(),
      {
        name: 'long-tail-api',
        configureServer: server => { server.middlewares.use(api); },
        configurePreviewServer: server => { server.middlewares.use(api); },
      },
    ],
    define: { global: 'globalThis', __PORTAL_URL__: JSON.stringify(portal.href) },
    resolve: { alias: { buffer: 'buffer/' } },
    optimizeDeps: { include: ['buffer', '@lazorkit/wallet', '@solana/web3.js'] },
    server: { host: 'localhost', port: 4177, strictPort: true, proxy },
    preview: { host: 'localhost', port: 4177, strictPort: true, proxy },
  };
});
