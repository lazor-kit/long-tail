import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LazorkitProvider, Paymaster, useWallet, useWalletStore } from '@lazorkit/wallet';
import { Connection, PublicKey, SystemProgram } from '@solana/web3.js';
import { startAuthentication, startRegistration, type PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser';
import { assets, PAPER_CASH_USDC, quoteProviderNames, type Asset, type QuoteComparison, type QuoteDecision, type Receipt } from '@lazorkit/long-tail';
import { formatPremium, QuoteLab } from './QuoteLab';
import { SdkGuide } from './SdkGuide';
import { assetMarks, coinGecko, geckoTerminal, issuerMarks, lazorKit } from './marks';
import './style.css';

declare const __PASSKEY_RP_ID__: string;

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
type PaperAccount = { account: string; credentialId: string };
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
    return { title: 'Open the configured Quote Lab address', detail: `Passkeys for this deployment are bound to ${__PASSKEY_RP_ID__}.`, tone: 'error' };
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

async function paperProof(message: string, credentialId: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(message));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const { response } = await startAuthentication({ optionsJSON: {
    challenge, rpId: __PASSKEY_RP_ID__, userVerification: 'required', allowCredentials: [{ type: 'public-key', id: credentialId }],
  } });
  return { credentialId, signedPayload: challenge, signature: response.signature,
    authenticatorDataBase64: response.authenticatorData, clientDataJsonBase64: response.clientDataJSON };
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
  const [usdc, setUsdc] = useState('5');
  const [comparison, setComparison] = useState<QuoteComparison>();
  const [sizeChecks, setSizeChecks] = useState<QuoteDecision[]>([]);
  const [portfolio, setPortfolio] = useState<Portfolio>(emptyPortfolio);
  const [proof, setProof] = useState<DevnetReceipt>();
  const [referenceSource, setReferenceSource] = useState('CoinGecko');
  const [busy, setBusy] = useState<Operation>();
  const [notice, setNotice] = useState<{ operation: Operation; message: Notice }>();
  const [now, setNow] = useState(Date.now);
  const locked = useRef(false);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const receiptList = useRef<HTMLDetailsElement>(null);
  const currentQuote = comparison?.quote?.wallet === account ? comparison.quote : undefined;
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
    setComparison(activeQuote => activeQuote?.quote && activeQuote.quote.wallet !== account ? undefined : activeQuote);
    setProof(undefined);
    if (account) {
      api<Portfolio>(`/api/portfolio?wallet=${account}`).then(value => {
        if (active) setPortfolio(value);
      }).catch(() => { if (active) setNotice({ operation: 'approval', message: { title: 'Paper receipts unavailable', detail: 'Refresh the page to reload your paper balance and receipts.', tone: 'error' } }); });
    }
    return () => { active = false; };
  }, [account]);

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
    void run('quote', () => loadComparison(account || undefined));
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
      const signed = paperAccount ? await paperProof(currentQuote.approvalMessage, credentialId) : await wallet.signMessage(currentQuote.approvalMessage);
      const updated = await api<Portfolio>('/api/approvals', {
        id: currentQuote.id, wallet: account, proof: { ...signed, credentialId },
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
            <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
            <span className="brand-text">Long Tail <small><img src={lazorKit} alt="" width="15" height="15" /> by LazorKit</small></span>
          </a>
          <div className="top-actions">
            <a className="sdk-nav" href="#sdk" aria-label="Integrate SDK">Integrate <span aria-hidden="true">↘</span></a>
            {account && <button className="button quiet wallet-button" disabled={Boolean(busy)}
              onClick={() => void run('connect', async () => { rememberPaperAccount(); if (vault) await wallet.disconnect(); })}>
              <span className="connected-dot" aria-hidden="true" /> <span className="wallet-address">{paperAccount ? 'Paper passkey' : shorten(vault)}</span> Disconnect
            </button>}
          </div>
        </div>
      </header>

      <main>
        <section className="hero">
          <h1>Stock routing for apps</h1>
          <p className="hero-description"><strong>Long Tail TypeScript SDK</strong>Compare live quotes for tokenized stocks, pick a route within your price limit, and request passkey approval.</p>
        </section>

        {notice?.operation === 'quote' && <NoticeBanner message={notice.message} />}

        <div className="lab-workspace">
          <form className="order" aria-labelledby="order-ticket" autoComplete="off" onSubmit={event => {
            event.preventDefault();
            requestQuote();
          }}>
            <div className="ticket-heading">
              <h2 id="order-ticket" tabIndex={-1}>Buy tokenized stock</h2>
              <div><span className="order-side"><i aria-hidden="true" />Paper trading</span>
                {account && <span className="paper-balance">Balance <strong data-testid="cash">{cash.format(portfolio.cashUsdc)}</strong> USDC</span>}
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

          <QuoteLab asset={asset} issuerMark={issuerMarks[asset.issuer]} connected={Boolean(account)} rememberedPasskey={Boolean(rememberedPaperAccount)} comparison={comparison} earlier={earlier} receipt={receipt}
            seconds={seconds} cashUsdc={portfolio.cashUsdc} busy={Boolean(busy)}
            notice={(notice?.operation === 'connect' || notice?.operation === 'approval') && <NoticeBanner message={notice.message} />}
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
  <LazorkitProvider mode="embedded" rpId={__PASSKEY_RP_ID__} appName="Quote Lab" cluster="devnet" rpcUrl={rpcUrl} paymasterConfig={paymasterConfig}>
    <App />
  </LazorkitProvider>,
);
