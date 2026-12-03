import { createMarketClient, createPaperDesk, type PasskeyProof } from '@lazorkit/long-tail';
import { verifyWalletMessage } from '@lazorkit/wallet';
import { Connection } from '@solana/web3.js';

const connection = new Connection(process.env.DEVNET_RPC_URL ?? 'https://api.devnet.solana.com');
const portal = new URL(process.env.PORTAL_URL ?? 'https://portal.lazor.sh');

const desk = createPaperDesk({
  market: createMarketClient({
    dflowKey: process.env.DFLOW_API_KEY,
    jupiterKey: process.env.JUPITER_API_KEY,
    coinGeckoKey: process.env.COINGECKO_API_KEY,
    coinGeckoPlan: process.env.COINGECKO_PLAN === 'demo' ? 'demo' : 'pro',
  }),
  verifyApproval: (quote, proof) => verifyWalletMessage({
    ...proof, connection, cluster: 'devnet', wallet: quote.wallet,
    rpId: portal.hostname, origin: portal.origin, message: quote.approvalMessage,
  }),
});

// POST /api/quote-lab
export const compare = desk.getComparison;

// POST /api/approvals
export async function approve(id: string, wallet: string, proof: PasskeyProof) {
  await desk.approve(id, wallet, proof);
  return desk.portfolio(wallet);
}
