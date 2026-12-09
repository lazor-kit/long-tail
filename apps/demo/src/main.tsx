import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LazorkitProvider, Paymaster, useWallet, useWalletStore } from '@lazorkit/wallet';
import { Connection, PublicKey, SystemProgram } from '@solana/web3.js';
import { startRegistration, type PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser';
import { assets, PAPER_CASH_USDC, quoteProviderNames, type Asset, type QuoteComparison, type QuoteDecision, type Receipt } from '@lazorkit/long-tail';
import { formatPremium, marketAttribution, OrderDecision, QuoteLab, ReferencePrice } from './QuoteLab';
import { SdkGuide } from './SdkGuide';
import { assetMarks, lazorKit } from './marks';
import { paperProof } from './paper-proof';
import { hostedPasskeyOrigins } from '../hosted-passkey-origins';
import './style.css';

declare const __PASSKEY_RP_ID__: string;
const passkeyRpId = hostedPasskeyOrigins.includes(location.origin) ? location.hostname : __PASSKEY_RP_ID__;

const rpcUrl = new URL('/devnet-rpc', location.origin).href;
const paymasterConfig = { paymasterUrl: new URL('/paymaster', location.origin).href };
const connection = new Connection(rpcUrl, 'confirmed');
const devnetGenesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const recordedKoraTransfer = 'https://explorer.solana.com/tx/2pYWxXnJq27okBW3U4ZYQja4iH1F7Emh8Fw3HghPcFpp3ifBZ5YNUAs4EoHQ1e7uZXefF5m5vNk67FKmuGAnbnKd?cluster=devnet';
const localTime = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const cash = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const emptyPortfolio = { cashUsdc: PAPER_CASH_USDC, trades: [] as Receipt[] };

type Portfolio = typeof emptyPortfolio;
type DevnetReceipt = { signature: string; payer: string; fee: number | null };
type Operation = 'connect' | 'quote' | 'approval' | 'devnet';
type PaperAccount = { account: string; credentialId: string };
type OrderInput = { symbol: Asset['symbol']; usdc: string };
type MarketMode = 'live' | 'sample';
type Notice = { title: string; detail: string; tone: 'error' | 'neutral' };
const paperKey = 'long-tail-paper-passkey';
const paperDisconnectedKey = 'long-tail-paper-disconnected';

class ApiError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}

async function api<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(path, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new ApiError(data?.error || 'Quote Lab could not reach the server. Try again.', data?.code);
  return data as T;
}

function savedPaperAccount(): PaperAccount | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(paperKey) ?? 'null');
    if (value && typeof value.account === 'string' && typeof value.credentialId === 'string') return value;
  } catch { /* storage may be disabled */ }
}

function activePaperAccount(): PaperAccount | undefined {
  try { if (localStorage.getItem(paperDisconnectedKey)) return undefined; }
  catch { return undefined; }
  return savedPaperAccount();
}

function errorNotice(error: unknown, operation: Operation): Notice {
  const title = { connect: 'Passkey setup failed', quote: 'Could not refresh quotes', approval: 'Approval failed', devnet: 'Devnet test unavailable' }[operation];
  const ceremonyCode = error instanceof Error && 'code' in error ? error.code : undefined;
  if (error instanceof Error && (error.name === 'NotAllowedError' || error.name === 'UserRejectedError' ||
    (error.cause instanceof Error && error.cause.name === 'NotAllowedError') || ceremonyCode === 'ERROR_CEREMONY_ABORTED')) {
    return { title: 'Passkey request closed', detail: 'Try again when you’re ready. Your paper balance is unchanged.', tone: 'neutral' };
  }
  const code = error instanceof ApiError ? error.code : undefined;
  if (code === 'passkey_origin' || ceremonyCode === 'ERROR_INVALID_RP_ID' || ceremonyCode === 'ERROR_INVALID_DOMAIN') {
    return { title: 'Open the configured Quote Lab address', detail: `Passkeys for this deployment are bound to ${passkeyRpId}.`, tone: 'error' };
  }
  if (['quote_expired', 'quote_missing', 'quote_blocked'].includes(code ?? '')) {
    return { title: 'Quote needs a refresh', detail: 'Get fresh quotes before trying to approve this order.', tone: 'neutral' };
  }
  if (code === 'invalid_proof') return { title: 'Passkey could not be verified', detail: 'Use the passkey connected to this paper account and try again.', tone: 'error' };
  if (code === 'paymaster_unavailable' || error instanceof Error && error.name === 'PaymasterError') {
    return { title: 'Devnet paymaster unavailable', detail: 'Devnet wallet creation and fee sponsorship are paused. You can still approve paper orders with a paper passkey.', tone: 'neutral' };
  }
  const detail = error instanceof ApiError ? error.message : operation === 'approval'
    ? 'Try the passkey again. If you already approved, check Paper receipts before retrying.'
    : operation === 'connect' ? 'Use a supported browser with a device passkey set up, then try again.'
    : 'Try again in a moment.';
  return { title, detail, tone: 'error' };
}

function shorten(value: string) {
  return `${value.slice(0, 5)}…${value.slice(-5)}`;
}

function NoticeBanner({ message }: { message: Notice }) {
  return <div className="notice" data-tone={message.tone} role={message.tone === 'error' ? 'alert' : 'status'}>
    <strong>{message.title}</strong><p>{message.detail}</p>
  </div>;
}

function App() {
  const wallet = useWallet();
  const vault = wallet.vaultPubkey?.toBase58() ?? '';
  const [paperAccount, setPaperAccount] = useState(activePaperAccount);
  const [rememberedPaperAccount, setRememberedPaperAccount] = useState(savedPaperAccount);
  const account = paperAccount?.account || vault;
  const [availableAssets, setAvailableAssets] = useState<readonly Asset[]>(assets);
  const [selectedSymbol, setSymbol] = useState<Asset['symbol']>('LULU');
  const [usdc, setUsdc] = useState('');
  const [mode, setMode] = useState<MarketMode>('live');
  const sample = mode === 'sample';
  const [comparison, setComparison] = useState<QuoteComparison>();
  const [sizeChecks, setSizeChecks] = useState<QuoteDecision[]>([]);
  const [portfolio, setPortfolio] = useState<Portfolio>(emptyPortfolio);
  const [proof, setProof] = useState<DevnetReceipt>();
  const [referenceSource, setReferenceSource] = useState('CoinGecko');
  const attribution = marketAttribution(referenceSource);
  const [busy, setBusy] = useState<Operation>();
  const [notice, setNotice] = useState<{ operation: Operation; message: Notice }>();
  const [now, setNow] = useState(Date.now);
  const locked = useRef(false);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const receiptList = useRef<HTMLDetailsElement>(null);
  const sdkGuide = useRef<HTMLDetailsElement>(null);
  const stockPicker = useRef<HTMLDetailsElement>(null);
  const stockToggle = useRef<HTMLElement>(null);
  const currentQuote = comparison?.quote?.wallet === account ? comparison.quote : undefined;
  const receipt = portfolio.trades.find(item => item.quote.id === currentQuote?.id);
  const expiresAt = currentQuote?.expiresAt;
  const seconds = Math.max(0, Math.ceil(((expiresAt ?? 0) - now) / 1000));
  const asset = availableAssets.find(item => item.symbol === selectedSymbol) ?? availableAssets[0];
  const { symbol } = asset;
  const earlier = sizeChecks.find(item => item.asset.mint === asset.mint && Number(item.usdc) !== Number(usdc));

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
    if (comparison) reviewHeading.current?.focus({ preventScroll: true });
  }, [comparison]);

  useEffect(() => {
    let active = true;
    setPortfolio(emptyPortfolio);
    setComparison(activeQuote => activeQuote?.quote && activeQuote.quote.wallet !== account ? undefined : activeQuote);
    if (account) {
      api<Portfolio>(`/api/portfolio?wallet=${account}&mode=${mode}`).then(value => {
        if (active) setPortfolio(current => current === emptyPortfolio ? value : current);
      }).catch(() => { if (active) setNotice({ operation: 'approval', message: { title: 'Paper receipts unavailable', detail: 'Refresh the page to reload your paper balance and receipts.', tone: 'error' } }); });
    }
    return () => { active = false; };
  }, [account, mode]);

  useEffect(() => setProof(undefined), [account]);

  async function run(operation: Operation, action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(operation);
    setNotice(undefined);
    try {
      await action();
    } catch (err) {
      setNotice({ operation, message: errorNotice(err, operation) });
    } finally {
      locked.current = false;
      setBusy(undefined);
    }
  }

  function resetQuote() {
    setComparison(undefined);
    setNotice(undefined);
  }

  function openSdkGuide() {
    if (sdkGuide.current) sdkGuide.current.open = true;
  }

  function closeStockPicker() {
    stockToggle.current?.focus();
    if (stockPicker.current) stockPicker.current.open = false;
  }

  function rememberPaperAccount(value?: PaperAccount) {
    setPaperAccount(value);
    if (value) setRememberedPaperAccount(value);
    try {
      if (value) {
        localStorage.setItem(paperKey, JSON.stringify(value));
        localStorage.removeItem(paperDisconnectedKey);
      } else localStorage.setItem(paperDisconnectedKey, 'true');
    } catch { /* the active passkey can still be used this session */ }
  }

  async function devnetPayer() {
    try { return await new Paymaster(paymasterConfig).getPayer(); }
    catch { throw new ApiError('The devnet paymaster is unavailable.', 'paymaster_unavailable'); }
  }

  function connectWallet() {
    void run('devnet', async () => {
      await devnetPayer();
      await wallet.connect();
      rememberPaperAccount();
    });
  }

  async function loadComparison(address?: string, order: OrderInput = { symbol, usdc }, marketMode = mode) {
    try {
      const next = await api<QuoteComparison>('/api/quote-lab', {
        wallet: address, symbol: order.symbol, usdc: Number(order.usdc).toFixed(2), risk: 'standard', mode: marketMode,
      });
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
    void run('quote', () => loadComparison(account || undefined));
  }

  function trySampleQuote(size: '5' | '980') {
    setMode('sample');
    setSymbol('LULU');
    setUsdc(size);
    if (!sample) setSizeChecks([]);
    resetQuote();
    void run('quote', () => loadComparison(account || undefined, { symbol: 'LULU', usdc: size }, 'sample'));
  }

  function exitSample() {
    setMode('live');
    setUsdc('');
    setSizeChecks([]);
    resetQuote();
  }

  function prepareApproval() {
    if (account) { requestQuote(); return; }
    void run('connect', async () => {
      if (rememberedPaperAccount) {
        rememberPaperAccount(rememberedPaperAccount);
        setBusy('quote');
        await loadComparison(rememberedPaperAccount.account);
        return;
      }
      const options = await api<PublicKeyCredentialCreationOptionsJSON>('/api/passkey-options', {});
      const response = await startRegistration({ optionsJSON: options });
      const registered = await api<PaperAccount>('/api/passkey-register', { challenge: options.challenge, response });
      rememberPaperAccount(registered);
      setBusy('quote');
      await loadComparison(registered.account);
    });
  }

  function approveQuote() {
    if (!currentQuote || currentQuote.status !== 'ready' || currentQuote.expiresAt <= Date.now()) return;
    void run('approval', async () => {
      const credentialId = paperAccount?.credentialId ?? useWalletStore.getState().wallet?.credentialId;
      if (!credentialId) throw new ApiError('Connect your passkey and request a fresh quote.');
      const signed = paperAccount ? await paperProof(currentQuote.approvalMessage, credentialId, passkeyRpId) : await wallet.signMessage(currentQuote.approvalMessage);
      const updated = await api<Portfolio>('/api/approvals', {
        id: currentQuote.id, wallet: account, mode, proof: { ...signed, credentialId },
      });
      setPortfolio(updated);
    });
  }

  function testPaymaster() {
    void run('devnet', async () => {
      if (await connection.getGenesisHash() !== devnetGenesis) throw new ApiError('The configured RPC is not Solana devnet.');
      const from = new PublicKey(vault);
      if (await connection.getBalance(from, 'confirmed') < 1) throw new ApiError('The vault needs test SOL for the 1-lamport transfer. The paymaster covers the network fee.');
      const payer = await devnetPayer();
      const signature = await wallet.signAndSendTransaction({
        instructions: [SystemProgram.transfer({ fromPubkey: from, toPubkey: payer, lamports: 1 })],
        transactionOptions: { txVersion: 'v0' },
        onSubmitted: submitted => setProof({ signature: submitted, payer: '', fee: null }),
      });
      setProof({ signature, payer: '', fee: null });
      for (let attempt = 0; attempt < 6; attempt++) {
        const tx = await connection.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).catch(() => null);
        if (tx?.meta) {
          const confirmedPayer = tx.transaction.message.staticAccountKeys[0];
          if (tx.meta.err || !confirmedPayer?.equals(payer) || confirmedPayer.equals(from)) {
            throw new ApiError('The confirmed transaction does not match the expected paymaster. Check the Explorer link.');
          }
          setProof({ signature, payer: confirmedPayer.toBase58(), fee: tx.meta.fee });
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 800));
      }
      throw new ApiError('The transfer was sent. Open the Explorer link to check fee details while RPC catches up.');
    });
  }

  return (
    <>
      <a className="skip-link" href="#order-ticket">Skip to order ticket</a>
      <header className="top">
        <div className="top-inner">
          <a className="brand" href="/" aria-label="Long Tail by LazorKit">
            <img src={lazorKit} alt="" width="25" height="25" /> Long Tail <small>Quote Lab</small>
          </a>
          <div className="top-actions">
            <a className="sdk-nav" href="#sdk" onClick={openSdkGuide}>SDK docs</a>
            {account && <button className="button quiet wallet-button" disabled={Boolean(busy)}
              onClick={() => void run('connect', async () => { rememberPaperAccount(); if (vault) await wallet.disconnect(); })}>
              <span className="connected-dot" aria-hidden="true" /> <span className="wallet-address">{paperAccount ? 'Paper passkey' : shorten(vault)}</span> Disconnect
            </button>}
          </div>
        </div>
      </header>

      <main>
        <header className="demo-intro">
          <div>
            <h1>Add tokenized stock routing to your app</h1>
            <p>Long Tail is a TypeScript SDK for Solana. Compare live quotes, enforce a price limit, and approve paper orders with a passkey in your own UI.</p>
          </div>
          <a className="button intro-action" href="#sdk" onClick={openSdkGuide}>Start integrating</a>
        </header>

        <div className="lab-workspace">
          <section className="market" aria-label="Stock and reference price">
            <div className="instrument">
              <img src={assetMarks[symbol]} alt="" width="44" height="44" />
              <div>
                <h2>{asset.name}</h2>
                <div className="instrument-meta">
                  {sample ? <span>{symbol}</span> : <details className="stock-picker" ref={stockPicker} onBlur={event => {
                    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
                  }} onKeyDown={event => {
                    if (event.key === 'Escape' && event.currentTarget.open) closeStockPicker();
                  }}>
                    <summary ref={stockToggle} aria-label={`Change stock, ${symbol} selected`}>{symbol}<span aria-hidden="true" /></summary>
                    <div className="stock-options" role="group" aria-label="Available stocks">
                      {availableAssets.map(item => (
                        <button key={item.symbol} type="button" disabled={Boolean(busy)} aria-pressed={symbol === item.symbol}
                          onClick={() => {
                            if (symbol !== item.symbol) {
                              setSymbol(item.symbol);
                              resetQuote();
                            }
                            closeStockPicker();
                          }}>
                          <img src={assetMarks[item.symbol]} alt="" width="22" height="22" />
                          <span>{item.name}</span><strong>{item.symbol}</strong>
                        </button>
                      ))}
                    </div>
                  </details>}
                  <span>on Solana</span>
                </div>
              </div>
            </div>
            <ReferencePrice reference={comparison?.reference} marketSource={referenceSource} sample={sample} />
          </section>

          <form className="order" aria-labelledby="order-ticket" autoComplete="off" onSubmit={event => {
            event.preventDefault();
            requestQuote();
          }}>
            <div className="ticket-heading">
              <h2 id="order-ticket" tabIndex={-1}>Buy {symbol}</h2>
              <span>{sample ? 'Sample data' : 'Paper trading demo'}</span>
            </div>
            <fieldset className="order-fields" disabled={Boolean(busy)}>
              <label htmlFor="amount">Spend</label>
              <div className="input-wrap">
                <input id="amount" name="amount" type="number" inputMode="decimal" min="1" max={PAPER_CASH_USDC} step="0.01"
                  required readOnly={sample} placeholder="0.00" value={usdc} aria-describedby="amount-hint"
                  onChange={event => { setUsdc(event.target.value); resetQuote(); }} />
                <span>USDC</span>
              </div>
              <div className="amount-help">
                <p id="amount-hint" className="amount-hint">{account ? <>
                  {sample ? 'Sample' : 'Paper'} balance <strong data-testid="cash">{cash.format(portfolio.cashUsdc)}</strong> USDC
                </> : sample ? 'Compare two sample order sizes' : '1–1,000 paper USDC'}</p>
                {sample
                  ? <button className="button ticket-refresh" type="button" onClick={exitSample}>Back to live quotes</button>
                  : <button className="button ticket-refresh" type="button" onClick={() => trySampleQuote('5')}>Try a sample quote</button>}
              </div>
              {sample && <div className="sample-sizes" role="group" aria-label="Sample order size">
                <button className="button ticket-refresh" type="button" aria-pressed={usdc === '5'} onClick={() => trySampleQuote('5')}>5 USDC</button>
                <button className="button ticket-refresh" type="button" aria-pressed={usdc === '980'} onClick={() => trySampleQuote('980')}>980 USDC</button>
              </div>}
            </fieldset>
            <OrderDecision sample={sample} comparison={comparison} connected={Boolean(account)} rememberedPasskey={Boolean(rememberedPaperAccount)}
              receipt={receipt} asset={asset} seconds={seconds} cashUsdc={portfolio.cashUsdc} busy={Boolean(busy)}
              notice={notice && notice.operation !== 'devnet' && <NoticeBanner message={notice.message} />}
              fetching={busy === 'quote'} signing={busy === 'approval'} connecting={busy === 'connect'}
              onPrepareApproval={prepareApproval} onApprove={approveQuote} onViewReceipt={() => {
                if (receiptList.current) receiptList.current.open = true;
                if (!receipt) return;
                const item = document.getElementById('receipt-' + receipt.quote.id)?.querySelector('details');
                if (item) item.open = true;
              }} />
          </form>

          <QuoteLab sample={sample} asset={asset} comparison={comparison} earlier={earlier} fetching={busy === 'quote'} heading={reviewHeading} />
        </div>

        <div className="kora-proof">
          <p><strong>Kora sponsorship</strong><span>Recorded Solana devnet transfer</span></p>
          <a href={recordedKoraTransfer} target="_blank" rel="noreferrer">View on Explorer</a>
        </div>

        <div className="secondary">
          {portfolio.trades.length > 0 && <details ref={receiptList} className="receipt-list">
            <summary>{sample ? 'Sample receipts' : 'Paper receipts'} <span className="receipt-count">{portfolio.trades.length}</span></summary>
            <ul className="receipts">{portfolio.trades.map(({ quote: trade, confirmedAt }) =>
              <li key={trade.id} id={`receipt-${trade.id}`} data-testid="receipt">
                <details><summary><img className="receipt-mark" src={assetMarks[trade.asset.symbol]} alt="" width="27" height="27" /><span><strong>Buy {trade.asset.symbol}</strong><small>{localTime.format(confirmedAt)} · Passkey verified</small></span><span className="receipt-amount"><strong>{trade.estimatedUnits} {trade.asset.symbol}</strong><small>{trade.usdc} USDC · {sample ? 'Sample' : 'Simulated'}</small></span></summary>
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
                  <div><dt>Source</dt><dd>{sample ? trade.referenceSource : <a href={marketAttribution(trade.decision?.reference?.poolSpot ? referenceSource : trade.referenceSource).href}>{trade.referenceSource}</a>}</dd></div>
                </dl></details>
              </li>)}</ul>
          </details>}
          <details id="sdk" ref={sdkGuide} className="sdk-section">
            <summary>Integrate the SDK</summary>
            <SdkGuide />
          </details>
          <details className="developer-tools">
            <summary>Developer tools <small>Devnet fee test</small></summary>
            <div className="developer-grid">
              <section aria-live="polite">
                <h3>Paymaster test · Solana devnet</h3>
                <p className="hint">If your devnet wallet has test SOL, send 1 lamport to verify who paid the network fee. This test is optional.</p>
                {vault && <p className="hint devnet-address">Devnet vault <code data-testid="devnet-vault">{vault}</code></p>}
                {!vault && <button className="button quiet" type="button" onClick={connectWallet} disabled={Boolean(busy)}>{busy === 'devnet' ? 'Checking devnet…' : 'Connect devnet wallet'}</button>}
                <button className="button quiet" onClick={testPaymaster} disabled={!vault || Boolean(busy) || Boolean(proof)}>
                  {busy === 'devnet' ? 'Confirming on devnet…' : 'Run sponsored transfer'}
                </button>
                {proof && <div className="proof" data-testid="devnet-proof">
                  <a href={`https://explorer.solana.com/tx/${proof.signature}?cluster=devnet`} target="_blank" rel="noreferrer">View devnet transaction</a>
                  {proof.payer && <p>Verified fee payer <a href={`https://explorer.solana.com/address/${proof.payer}?cluster=devnet`} target="_blank" rel="noreferrer"><code data-testid="devnet-payer">{proof.payer}</code></a> · {proof.fee} lamports</p>}
                </div>}
                {notice?.operation === 'devnet' && <NoticeBanner message={notice.message} />}
              </section>
            </div>
          </details>
        </div>
        <footer><span>{sample ? 'Sample quotes for DFlow AMM and Jupiter Metis' : 'Live quotes from DFlow AMM and Jupiter Metis'}</span>
          <a href={attribution.href}>
            <img src={attribution.logo} alt="" width="16" height="16" />
            Live price data · {referenceSource} ↗
          </a>
        </footer>
      </main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <LazorkitProvider mode="embedded" rpId={passkeyRpId} appName="Quote Lab" cluster="devnet" rpcUrl={rpcUrl} paymasterConfig={paymasterConfig}>
    <App />
  </LazorkitProvider>,
);
