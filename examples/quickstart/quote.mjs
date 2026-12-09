import { createMarketClient, createPaperDesk } from '@lazorkit/long-tail';
import { sampleMarket } from './server/sample-market.mjs';

const live = process.argv.includes('--live');
const market = live ? createMarketClient({
  dflowKey: process.env.DFLOW_API_KEY,
  jupiterKey: process.env.JUPITER_API_KEY,
  coinGeckoKey: process.env.COINGECKO_API_KEY,
  coinGeckoPlan: process.env.COINGECKO_PLAN === 'demo' ? 'demo' : 'pro',
  mainnetRpcUrl: process.env.MAINNET_RPC_URL,
}) : sampleMarket;
const desk = createPaperDesk({ market, verifyApproval: async () => false });

const { asset, status, selectedProvider, reference, routes, quote } = await desk.getComparison({ symbol: 'LULU', usdc: '5' });
console.log(JSON.stringify({ mode: live ? 'live' : 'sample', symbol: asset.symbol, status, selectedProvider, reference, routes, quote }, null, 2));
