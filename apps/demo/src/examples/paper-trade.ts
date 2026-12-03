import { useWallet, useWalletStore } from '@lazorkit/wallet';
import type { Quote, QuoteComparison, Receipt } from '@lazorkit/long-tail';

type PostJson = <T>(path: string, body: object) => Promise<T>;

export function usePaperTrade(postJson: PostJson) {
  const { vaultPubkey, signMessage } = useWallet();
  const wallet = vaultPubkey?.toBase58();

  async function compare() {
    if (!wallet) throw new Error('Connect a passkey first.');
    return postJson<QuoteComparison>('/api/quote-lab', { wallet, symbol: 'AAPLx', usdc: '10' });
  }

  async function confirm(quote: Quote): Promise<Receipt> {
    const credentialId = useWalletStore.getState().wallet?.credentialId;
    if (!wallet || !credentialId || quote.wallet !== wallet ||
        quote.status !== 'ready' || quote.expiresAt <= Date.now()) {
      throw new Error('Request a new quote.');
    }
    const proof = { ...await signMessage(quote.approvalMessage), credentialId };
    const { trades } = await postJson<{ trades: Receipt[] }>('/api/approvals', {
      id: quote.id, wallet, proof,
    });
    const receipt = trades.find(trade => trade.quote.id === quote.id);
    if (!receipt) throw new Error('Receipt unavailable.');
    return receipt;
  }

  return { compare, confirm };
}
