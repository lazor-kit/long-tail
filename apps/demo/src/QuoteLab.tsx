import type { ReactNode, Ref } from 'react';
import { quoteProviderNames, STANDARD_PREMIUM_BPS, type Asset, type QuoteComparison, type QuoteDecision, type QuoteProvider, type Receipt, type RouteCandidate } from '@lazorkit/long-tail';
import { assetMarks, coinGecko, providerMarks } from './marks';

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usdcReference = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 4 });
const localTime = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const providers = ['dflow', 'jupiter'] as const;
const amountFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

export function formatPremium(value: number | null) {
  return value === null ? '—' : `${value > 0 ? '+' : ''}${(value / 100).toFixed(2)}%`;
}

function routeStatus(route: RouteCandidate | undefined, selected: boolean) {
  if (selected) return 'Selected';
  if (route?.status === 'eligible') return 'Eligible';
  if (route?.status === 'price_limit') return 'Blocked';
  if (route?.status === 'unverified') return 'Unverified';
  return route ? 'Unavailable' : '—';
}

function decisionMessage(comparison: QuoteComparison) {
  if (comparison.status === 'ready' && comparison.selectedProvider) {
    const selected = quoteProviderNames[comparison.selectedProvider];
    return comparison.routes.filter(route => route.status === 'eligible').length > 1
      ? `${selected} quotes the highest minimum output among eligible routes.`
      : `${selected} is the only route within the price limit.`;
  }
  if (comparison.status === 'price_deviation') {
    return comparison.risk === 'strict'
      ? 'Neither route matches the reference at its minimum output.'
      : `Both live quotes exceed the ${(comparison.maxPremiumBps / 100).toFixed(2)}% price limit at their minimum output.`;
  }
  if (comparison.status === 'stale_price') return 'A fresh reference price is needed before you can sign. Refresh to check again.';
  if (comparison.status === 'reference_unavailable') return comparison.referenceError ?? 'The CoinGecko reference is temporarily unavailable.';
  return 'A comparison needs an executable route from each provider.';
}

function routePremium(decision: QuoteDecision | undefined, provider: QuoteProvider) {
  const route = decision?.routes.find(candidate => candidate.provider === provider);
  return route?.status === 'eligible' || route?.status === 'price_limit' ? route.worstDeviationBps : null;
}

function PriceImpact({ current, earlier, cap }: { current?: QuoteDecision; earlier?: QuoteDecision; cap: number }) {
  const rows = providers.map(provider => ({ provider, previous: routePremium(earlier, provider), latest: routePremium(current, provider) }));
  const values = rows.flatMap(row => [row.previous, row.latest].filter(value => value !== null));
  const min = Math.floor(Math.min(0, ...values) / 50) * 50;
  const max = Math.ceil(Math.max(cap * 2, 50, ...values) / 50) * 50;
  const position = (value: number) => (value - min) / (max - min) * 100;
  const ceiling = `${position(cap)}%`;
  const currentVisible = rows.some(row => row.latest !== null);
  return (
    <section className="price-impact" aria-labelledby="price-impact-title">
      <div className="impact-heading">
        <div><h3 id="price-impact-title">Price impact</h3><p>Worst-case premium at minimum output</p></div>
        <span className="impact-ceiling"><i aria-hidden="true" />{(cap / 100).toFixed(2)}% ceiling</span>
      </div>
      <ul className="impact-rows">
        {rows.map(({ provider, previous, latest }) => (
          <li key={provider} className="impact-row" data-testid={`impact-${provider}`}>
            <span className="impact-provider"><img src={providerMarks[provider]} alt="" width="22" height="22" />
              <strong>{quoteProviderNames[provider]}</strong></span>
            <div className="impact-track" aria-hidden="true" style={{
              backgroundImage: `linear-gradient(90deg, var(--impact-within) 0 ${ceiling}, var(--impact-over) ${ceiling} 100%)`,
            }}>
              <span className="impact-limit" style={{ left: ceiling }} />
              {min < 0 && <span className="impact-zero" style={{ left: `${position(0)}%` }} />}
              {previous !== null && latest !== null && <span className="impact-range" style={{ left: `${position(Math.min(previous, latest))}%`, width: `${Math.abs(position(latest) - position(previous))}%` }} />}
              {previous !== null && <span className="impact-point past" style={{ left: `${position(previous)}%` }} />}
              {latest !== null && <span className="impact-point" data-over={latest > cap} style={{ left: `${position(latest)}%` }} />}
            </div>
            <span className="impact-values" data-over={latest !== null && latest > cap}>
              {previous !== null && <small><span className="visually-hidden">Previous quote </span>{formatPremium(previous)}{latest !== null && <span className="impact-arrow" aria-hidden="true"> → </span>}</small>}
              {latest !== null && <strong><span className="visually-hidden">Current quote </span>{formatPremium(latest)}</strong>}
              {latest === null && previous === null && '—'}
            </span>
          </li>
        ))}
        <li className="impact-axis" aria-hidden="true"><span /><span><span>{formatPremium(min)}</span><span>{formatPremium(max)}</span></span></li>
      </ul>
      {(earlier || (currentVisible && current)) && <div className="impact-key">
        {earlier && <span><i aria-hidden="true" />{amountFormat.format(Number(earlier.usdc))} USDC · Previous quote</span>}
        {currentVisible && current && <span className="current"><i aria-hidden="true" />{amountFormat.format(Number(current.usdc))} USDC · Current quote</span>}
      </div>}
    </section>
  );
}

function ProviderRow({ provider, route, selected }: {
  provider: QuoteProvider;
  route?: RouteCandidate;
  selected: boolean;
}) {
  const quoted = route?.status !== 'unavailable' ? route : undefined;
  const premium = quoted?.worstDeviationBps ?? null;
  const status = routeStatus(route, selected);
  return (
    <tr data-testid={`route-${provider}`} data-selected={selected} data-state={route?.status ?? 'empty'}>
      <th scope="row">
        <div className="route-provider">
          <img className="provider-mark" src={providerMarks[provider]} alt="" width="26" height="26" />
          <span><strong>{quoteProviderNames[provider]}</strong>
            {route && <small>{route.status === 'unavailable' ? route.error : route.venues.join(' · ')}</small>}
          </span>
        </div>
      </th>
      <td><strong>{quoted?.estimatedUnits ?? '—'}</strong>
        {quoted && <small>Min <span className="route-number">{quoted.minimumUnits}</span></small>}
      </td>
      <td>
        <strong>{quoted?.worstPriceUsd == null ? '—' : dollars.format(quoted.worstPriceUsd)}</strong>
        {premium !== null && <small className="premium-value"><span className="route-number">{formatPremium(premium)}</span> <span>vs ref.</span></small>}
      </td>
      <td><span className="route-state">{status}</span></td>
    </tr>
  );
}

export function QuoteLab({ asset, issuerMark, connected, rememberedPasskey, comparison, earlier, receipt, seconds, cashUsdc, busy, fetching, signing, connecting, heading, notice, onPrepareApproval, onApprove, onViewReceipt }: {
  asset: Asset;
  issuerMark: string;
  connected: boolean;
  rememberedPasskey: boolean;
  comparison: QuoteComparison | undefined;
  earlier?: QuoteDecision;
  receipt: Receipt | undefined;
  seconds: number;
  cashUsdc: number;
  busy: boolean;
  fetching: boolean;
  signing: boolean;
  connecting: boolean;
  heading: Ref<HTMLHeadingElement>;
  notice?: ReactNode;
  onPrepareApproval: () => void;
  onApprove: () => void;
  onViewReceipt: () => void;
}) {
  const expired = Boolean(comparison?.quote && !receipt && !seconds);
  const ready = comparison?.status === 'ready' && !expired;
  const signable = ready && Boolean(comparison.quote);
  const insufficient = Boolean(connected && ready && !receipt && Number(comparison.usdc) > cashUsdc);
  const reference = comparison?.reference;
  const cap = comparison?.maxPremiumBps ?? STANDARD_PREMIUM_BPS;
  const showImpact = earlier && (comparison?.status === 'ready' || comparison?.status === 'price_deviation');
  const selected = comparison?.selectedProvider && quoteProviderNames[comparison.selectedProvider];
  const tone = fetching ? 'idle' : ready && !insufficient ? 'good' : comparison?.status === 'price_deviation' ? 'blocked' : comparison ? 'caution' : 'idle';
  const comparisonLabel = comparison?.status === 'price_deviation' ? 'Blocked by policy'
    : comparison?.status === 'stale_price' ? 'Stale reference'
      : comparison?.status === 'reference_unavailable' ? 'Reference unavailable'
        : comparison ? 'Quote unavailable' : 'Awaiting quotes';
  const label = fetching ? 'Fetching quotes…' : receipt ? 'Receipt issued' : expired ? 'Quote expired'
    : insufficient ? 'Insufficient balance' : signable ? 'Ready to sign' : ready ? 'Eligible quote' : comparisonLabel;
  const decisionTitle = receipt ? 'Passkey verified' : ready && !insufficient && selected ? `${selected} selected`
    : tone === 'blocked' ? 'No eligible route' : label;
  return (
    <section className="review" aria-labelledby="route-comparison">
      <div className="route-board">
        <div className="pair-heading">
          <img src={assetMarks[asset.symbol]} alt="" width="37" height="37" />
          <div>
            <h2 id="route-comparison" tabIndex={-1} ref={heading}>USDC <span aria-hidden="true">→</span><span className="visually-hidden"> to </span> {asset.symbol}</h2>
            <p>{asset.name}<span><img src={issuerMark} alt="" width="12" height="12" />{asset.issuer}</span></p>
          </div>
        </div>
        <table className="quote-routes" aria-label={`Live routing quotes for USDC to ${asset.symbol}`} aria-busy={fetching}>
          <thead><tr><th scope="col">Route</th><th scope="col">Receive <span className="receive-symbol">{asset.symbol}</span></th><th scope="col">Worst price</th><th scope="col">Decision</th></tr></thead>
          <tbody>{providers.map(provider => (
            <ProviderRow key={provider} provider={provider} route={comparison?.routes.find(route => route.provider === provider)}
              selected={provider === comparison?.selectedProvider} />
          ))}</tbody>
        </table>
        {showImpact && <PriceImpact current={comparison} earlier={earlier} cap={cap} />}
      </div>
      <div className="decision-panel">
        <div className="decision-heading">
          <h3>Routing policy</h3>
          <span className="quote-status" data-tone={tone} role="status"><i aria-hidden="true" />{label}</span>
        </div>
        <dl className="comparison-reference">
          <div><dt>Max premium</dt><dd>{(cap / 100).toFixed(2)}%</dd></div>
          <div><dt className="reference-label">{reference?.poolSpot ? 'Raydium spot' :
            <><img src={coinGecko} alt="" width="15" height="15" />CoinGecko reference</>}</dt>
            <dd>{reference ? dollars.format(reference.priceUsd) : '—'}</dd></div>
        </dl>
        {comparison ? (
          <>
            <div className="decision" data-tone={tone}>
              <strong>{fetching ? 'Rechecking routes…' : decisionTitle}</strong>
              <p>{fetching ? 'Requesting fresh prices for the same order.' : insufficient ? 'Choose an amount within your paper balance.'
                : expired ? 'Get fresh quotes to continue.' : decisionMessage(comparison)}</p>
            </div>
            {receipt ? <a className="button quiet receipt-link" href={`#receipt-${receipt.quote.id}`} onClick={onViewReceipt}>View receipt <span aria-hidden="true">↓</span></a>
              : ready && !insufficient && (
                <div className="review-actions">
                  <button className="button primary action-button" disabled={busy} onClick={signable ? onApprove : onPrepareApproval}>
                    {signing ? 'Verifying passkey…' : connecting ? 'Opening passkey…' : fetching ? 'Refreshing quotes…'
                      : signable ? 'Approve with passkey' : connected ? 'Refresh to approve'
                        : rememberedPasskey ? 'Use paper passkey' : 'Set up paper passkey'}
                    <span className="action-arrow" aria-hidden="true">→</span>
                  </button>
                  {signable && <span className="review-timer">Expires in {seconds}s</span>}
                  {!connected && !rememberedPasskey && <p className="review-timer">Creates a passkey for this site to approve simulated orders.</p>}
                </div>
              )}
          </>
        ) : <p className="review-empty">
          {fetching ? 'Requesting the same order from DFlow and Jupiter.'
            : 'The SDK picks the highest minimum received within the price limit.'}
        </p>}
        {notice}
        {reference && <p className="market-meta">
          <span>CoinGecko USDC/USD {usdcReference.format(reference.usdcPriceUsd)}</span>
          {reference.poolSpot ? <a href={`https://explorer.solana.com/address/${reference.poolSpot.address}`}>
            Pool observed {localTime.format(reference.poolSpot.observedAt)} ↗</a>
            : reference.lastTradeAt > 0 && <span>Activity since {localTime.format(reference.lastTradeAt)}</span>}
        </p>}
      </div>
    </section>
  );
}
