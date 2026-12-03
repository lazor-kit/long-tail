import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LazorkitProvider, Paymaster, useWallet, useWalletStore } from '@lazorkit/wallet';
import { Connection, PublicKey, SystemProgram } from '@solana/web3.js';
import { assets, PAPER_CASH_USDC, quoteProviderNames, type Asset, type QuoteComparison, type QuoteDecision, type Receipt } from '@lazorkit/long-tail';
import { formatPremium, QuoteLab } from './QuoteLab';
import { SdkGuide } from './SdkGuide';
import { assetMarks, coinGecko, geckoTerminal, issuerMarks, lazorKit } from './marks';
import './style.css';

declare const __PORTAL_URL__: string;

const rpcUrl = new URL('/devnet-rpc', location.origin).href;
const paymasterConfig = { paymasterUrl: new URL('/paymaster', location.origin).href };
const connection = new Connection(rpcUrl, 'confirmed');
const devnetGenesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const localTime = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const quantity = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const cash = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const emptyPortfolio = { cashUsdc: PAPER_CASH_USDC, trades: [] as Receipt[] };

type Portfolio = typeof emptyPortfolio;
type DevnetReceipt = { signature: string; payer: string; fee: number | null };
type Operation = 'connect' | 'quote' | 'approval' | 'devnet';

async function api<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(path, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed. Please retry.');
  return data as T;
}

function shorten(value: string) {
  return `${value.slice(0, 5)}…${value.slice(-5)}`;
}

function App() {
  const wallet = useWallet();
  const vault = wallet.vaultPubkey?.toBase58() ?? '';
  const [availableAssets, setAvailableAssets] = useState<readonly Asset[]>(assets);
  const [selectedSymbol, setSymbol] = useState<Asset['symbol']>('USO');
  const [usdc, setUsdc] = useState('5');
  const [comparison, setComparison] = useState<QuoteComparison>();
  const [sizeChecks, setSizeChecks] = useState<QuoteDecision[]>([]);
  const [portfolio, setPortfolio] = useState<Portfolio>(emptyPortfolio);
  const [proof, setProof] = useState<DevnetReceipt>();
  const [referenceSource, setReferenceSource] = useState('CoinGecko');
  const [busy, setBusy] = useState<Operation>();
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(Date.now);
  const locked = useRef(false);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const receiptList = useRef<HTMLDetailsElement>(null);
  const currentQuote = comparison?.quote?.wallet === vault ? comparison.quote : undefined;
  const receipt = portfolio.trades.find(item => item.quote.id === currentQuote?.id);
  const expiresAt = currentQuote?.expiresAt;
  const seconds = Math.max(0, Math.ceil(((expiresAt ?? 0) - now) / 1000));
  const asset = availableAssets.find(item => item.symbol === selectedSymbol) ?? availableAssets[0];
  const { symbol } = asset;
  const suggestedAmounts = symbol === 'LULU' || symbol === 'USO' ? ['5', '980'] : ['10', '1000'];
  const earlier = sizeChecks.find(item => item.asset.mint === asset.mint && Number(item.usdc) !== Number(usdc));
  const compareLabel = busy === 'quote' ? 'Fetching live quotes…' : comparison ? 'Refresh quotes' : 'Get live quotes';

  useEffect(() => {
    if (!expiresAt || receipt) return;
    const timer = window.setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= expiresAt) window.clearInterval(timer);
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [expiresAt, receipt]);

  useEffect(() => {
    api<{ assets: Asset[]; referenceSource: string }>('/api/assets').then(result => {
      setAvailableAssets(result.assets);
      setReferenceSource(result.referenceSource);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (comparison) reviewHeading.current?.focus();
  }, [comparison]);

  useEffect(() => {
    let active = true;
    setPortfolio(emptyPortfolio);
    setComparison(activeQuote => activeQuote?.quote && activeQuote.quote.wallet !== vault ? undefined : activeQuote);
    setProof(undefined);
    if (vault) {
      api<Portfolio>(`/api/portfolio?wallet=${vault}`).then(value => {
        if (active) setPortfolio(value);
      }).catch(() => { if (active) setNotice('Could not load the paper ledger.'); });
    }
    return () => { active = false; };
  }, [vault]);

  async function run(operation: Operation, action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(operation);
    setNotice('');
    try {
      await action();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Something went wrong. Please retry.');
    } finally {
      locked.current = false;
      setBusy(undefined);
    }
  }

  function resetQuote() {
    setComparison(undefined);
    setNotice('');
  }

  function connectWallet() {
    void run('connect', async () => {
      await wallet.connect();
    });
  }

  async function loadComparison(address?: string) {
    try {
      const next = await api<QuoteComparison>('/api/quote-lab', { wallet: address, symbol, usdc, risk: 'standard' });
      setNow(Date.now());
      setComparison(next);
      if (next.status === 'ready' || next.status === 'price_deviation') {
        const { quote: _approval, ...observed } = next;
        setSizeChecks(current => [observed, ...current.filter(item => item.asset.mint === next.asset.mint && item.usdc !== next.usdc)].slice(0, 2));
      }
    } catch (error) {
      setComparison(undefined);
      throw error;
    }
  }

  function requestQuote() {
    void run('quote', () => loadComparison(vault || undefined));
  }

  function prepareApproval() {
    if (vault) { requestQuote(); return; }
    void run('connect', async () => {
      const connected = await wallet.connect();
      if (!connected.vaultPda) throw new Error('This passkey did not return a LazorKit vault address.');
      setBusy('quote');
      await loadComparison(connected.vaultPda);
    });
  }

  function approveQuote() {
    if (!currentQuote || currentQuote.status !== 'ready' || currentQuote.expiresAt <= Date.now()) return;
    void run('approval', async () => {
      const credentialId = useWalletStore.getState().wallet?.credentialId;
      if (!credentialId) throw new Error('Connect a LazorKit passkey first.');
      const signed = await wallet.signMessage(currentQuote.approvalMessage);
      const updated = await api<Portfolio>('/api/approvals', {
        id: currentQuote.id, wallet: vault, proof: { ...signed, credentialId },
      });
      setPortfolio(updated);
    });
  }

  function testPaymaster() {
    void run('devnet', async () => {
      if (await connection.getGenesisHash() !== devnetGenesis) throw new Error('The configured RPC is not Solana devnet.');
      const from = new PublicKey(vault);
      if (await connection.getBalance(from, 'confirmed') < 1) throw new Error('Fund this vault with test SOL to run the devnet transfer.');
      const payer = await new Paymaster(paymasterConfig).getPayer();
      const signature = await wallet.signAndSendTransaction({
        instructions: [SystemProgram.transfer({ fromPubkey: from, toPubkey: payer, lamports: 1 })],
        transactionOptions: { txVersion: 'v0' },
      });
      setProof({ signature, payer: '', fee: null });
      for (let attempt = 0; attempt < 6; attempt++) {
        const tx = await connection.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).catch(() => null);
        if (tx?.meta) {
          const confirmedPayer = tx.transaction.message.staticAccountKeys[0];
          if (tx.meta.err || !confirmedPayer?.equals(payer) || confirmedPayer.equals(from)) {
            throw new Error('The confirmed transaction does not match the expected paymaster.');
          }
          setProof({ signature, payer: confirmedPayer.toBase58(), fee: tx.meta.fee });
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 800));
      }
      throw new Error('The transfer was sent, but RPC has not returned the fee details. Check the explorer link.');
    });
  }

  return (
    <>
      <a className="skip-link" href="#order-ticket">Skip to order ticket</a>
      <header className="top">
        <div className="top-inner">
          <a className="brand" href="/" aria-label="Long Tail by LazorKit">
            <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
            <span className="brand-text">Long Tail <small><img src={lazorKit} alt="" width="15" height="15" /> by LazorKit</small></span>
          </a>
          <div className="top-actions">
            <a className="sdk-nav" href="#sdk" aria-label="Integrate SDK">Integrate <span aria-hidden="true">↘</span></a>
            {vault && <button className="button quiet wallet-button" disabled={Boolean(busy)}
              onClick={() => void run('connect', async () => { await wallet.disconnect(); })}>
              <span className="connected-dot" aria-hidden="true" /> <span className="wallet-address">{shorten(vault)}</span> Disconnect
            </button>}
          </div>
        </div>
      </header>

      <main>
        <section className="hero">
          <h1>Stock routing for apps</h1>
          <p className="hero-description"><strong>Long Tail TypeScript SDK</strong>Compare live quotes for tokenized stocks, pick a route within your price limit, and request passkey approval.</p>
        </section>

        {notice && <div className="notice" role="alert">{notice}</div>}

        <div className="lab-workspace">
          <form className="order" aria-labelledby="order-ticket" autoComplete="off" onSubmit={event => {
            event.preventDefault();
            requestQuote();
          }}>
            <div className="ticket-heading">
              <h2 id="order-ticket" tabIndex={-1}>Buy tokenized stock</h2>
              <div><span className="order-side"><i aria-hidden="true" />Paper trading</span>
                {vault && <span className="paper-balance">Balance <strong data-testid="cash">{cash.format(portfolio.cashUsdc)}</strong> USDC</span>}
              </div>
            </div>
            <div className="order-controls">
              <fieldset className="asset-field" disabled={Boolean(busy)}>
                <legend>Asset</legend>
                <div className="assets">
                  {availableAssets.map(item => (
                    <button key={item.symbol} type="button" className="asset" aria-pressed={symbol === item.symbol}
                      aria-label={`${item.symbol} ${item.name}`} title={item.name}
                      onClick={() => { setSymbol(item.symbol); resetQuote(); }}>
                      <img src={assetMarks[item.symbol]} alt="" width="23" height="23" />
                      {item.symbol}
                    </button>
                  ))}
                </div>
              </fieldset>
              <fieldset className="order-fields" disabled={Boolean(busy)}>
                <label className="field" htmlFor="amount">Spend</label>
                <div className="input-wrap"><input id="amount" name="amount" inputMode="decimal" value={usdc}
                  onChange={e => { setUsdc(e.target.value); resetQuote(); }} /><span aria-hidden="true">USDC</span></div>
              </fieldset>
              <fieldset className="size-field" disabled={Boolean(busy)}>
                <legend>Order size</legend>
                <div className="amount-presets">
                  {suggestedAmounts.map((amount, index) => <button key={amount} type="button"
                    className="amount-preset" aria-pressed={Number(usdc) === Number(amount)} aria-label={`${quantity.format(Number(amount))} USDC`}
                    onClick={() => { setUsdc(amount); resetQuote(); }}>
                      <span>{index === 0 ? 'Small' : 'Large'}</span>
                      <strong>{quantity.format(Number(amount))}</strong>
                  </button>)}
                </div>
              </fieldset>
              <button type="submit" className="button primary action-button order-submit" disabled={Boolean(busy)}>
                {compareLabel}<span className="action-arrow" aria-hidden="true">→</span>
              </button>
            </div>
          </form>

          <QuoteLab asset={asset} issuerMark={issuerMarks[asset.issuer]} connected={Boolean(vault)} comparison={comparison} earlier={earlier} receipt={receipt}
            seconds={seconds} cashUsdc={portfolio.cashUsdc} busy={Boolean(busy)}
            fetching={busy === 'quote'} signing={busy === 'approval'} connecting={busy === 'connect'} heading={reviewHeading}
            onPrepareApproval={prepareApproval} onApprove={approveQuote} onViewReceipt={() => {
              if (receiptList.current) receiptList.current.open = true;
            }} />
        </div>

        <div className="secondary">
          {portfolio.trades.length > 0 && <details ref={receiptList} className="receipt-list">
            <summary>Paper receipts <span className="receipt-count">{portfolio.trades.length}</span></summary>
            <ul className="receipts">{portfolio.trades.map(({ quote: trade, confirmedAt }) =>
              <li key={trade.id} id={`receipt-${trade.id}`} data-testid="receipt">
                <details><summary><img className="receipt-mark" src={assetMarks[trade.asset.symbol]} alt="" width="27" height="27" /><span><strong>Buy {trade.asset.symbol}</strong><small>{localTime.format(confirmedAt)} · Passkey verified</small></span><span className="receipt-amount"><strong>{trade.estimatedUnits} {trade.asset.symbol}</strong><small>{trade.usdc} USDC · Simulated</small></span></summary>
                <dl>
                  <div><dt>Quote ID</dt><dd>{trade.id}</dd></div>
                  {trade.decision?.selectedProvider && <>
                    <div><dt>Selected route</dt><dd>{quoteProviderNames[trade.decision.selectedProvider]}</dd></div>
                    <div><dt>Minimum signed</dt><dd>{trade.minimumUnits} {trade.asset.symbol}</dd></div>
                    <div><dt>Worst-case premium</dt><dd>{formatPremium(trade.deviationBps)}</dd></div>
                    {trade.decision.routes.map(route => route.status !== 'unavailable' && (
                      <div key={route.provider}><dt>{quoteProviderNames[route.provider]} minimum</dt>
                        <dd>{route.minimumUnits} {trade.asset.symbol} · {formatPremium(route.worstDeviationBps)}</dd></div>
                    ))}
                  </>}
                  <div><dt>Source</dt><dd>{trade.referenceSource}</dd></div>
                </dl></details>
              </li>)}</ul>
          </details>}
          <SdkGuide />
          <details className="developer-tools">
            <summary>Developer tools <small>Devnet fee test</small></summary>
            <div className="developer-grid">
              <section aria-live="polite">
                <h3>Paymaster test · Solana devnet</h3>
                <p className="hint">If your devnet wallet has test SOL, send 1 lamport to verify who paid the network fee. This test is optional.</p>
                {!vault && <button className="button quiet" type="button" onClick={connectWallet} disabled={Boolean(busy)}>Connect passkey</button>}
                <button className="button quiet" onClick={testPaymaster} disabled={!vault || Boolean(busy) || Boolean(proof)}>
                  {busy === 'devnet' ? 'Confirming on devnet…' : 'Run sponsored transfer'}
                </button>
                {proof && <div className="proof" data-testid="devnet-proof">
                  <a href={`https://explorer.solana.com/tx/${proof.signature}?cluster=devnet`} target="_blank" rel="noreferrer">View devnet transaction</a>
                  {proof.payer && <p>Fee payer {shorten(proof.payer)} · {proof.fee} lamports</p>}
                </div>}
              </section>
            </div>
          </details>
        </div>
        <footer><span>Live quotes from DFlow AMM and Jupiter Metis</span>
          <a href={referenceSource === 'CoinGecko API' ? 'https://www.coingecko.com/en/api' : 'https://www.geckoterminal.com/'}>
            <img src={referenceSource === 'CoinGecko API' ? coinGecko : geckoTerminal} alt="" width="16" height="16" />
            Price data · {referenceSource} ↗
          </a>
        </footer>
      </main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <LazorkitProvider mode="portal" cluster="devnet" rpcUrl={rpcUrl} portalUrl={__PORTAL_URL__} paymasterConfig={paymasterConfig}>
    <App />
  </LazorkitProvider>,
);
