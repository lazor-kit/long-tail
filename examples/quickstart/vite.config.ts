import { defineConfig, loadEnv } from 'vite';
import { createApi, reply } from './server/api';
import { sampleMarket } from './server/sample-market.mjs';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const site = new URL('http://localhost:4188');
  const rpc = env.DEVNET_RPC_URL || 'https://api.devnet.solana.com';
  const api = createApi(env, rpc, site, undefined, undefined, mode === 'live' ? undefined : sampleMarket);

  return {
    plugins: [{
      name: 'long-tail-quickstart',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.headers.host !== site.host) return reply(res, 403, { error: `Open ${site.origin} to use this starter.` });
          return api(req, res, next);
        });
      },
    }],
  };
});
