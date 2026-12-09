import type { CSSProperties, ReactNode, Ref } from 'react';
import { quoteProviderNames, STANDARD_PREMIUM_BPS, type Asset, type QuoteComparison, type QuoteDecision, type Receipt, type RouteCandidate } from '@lazorkit/long-tail';
import { coinGecko, geckoTerminal, issuerMarks, providerMarks } from './marks';

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usdcReference = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 4 });
const localTime = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const providers = ['dflow', 'jupiter'] as const;

export function formatPremium(value: number | null) {
  return value === null ? '—' : `${value > 0 ? '+' : ''}${(value / 100).toFixed(2)}%`;
}

function routeStatus(route: RouteCandidate | undefined, selected: boolean) {
  if (selected) return 'Selected';
  if (route?.status === 'eligible') return 'Within limit';
  if (route?.status === 'price_limit') return 'Over limit';
  if (route?.status === 'unverified') return 'Unverified';
  return route ? 'Unavailable' : '—';
}

function axisLabel(bps: number) {
  return `${bps / 100}%`;
}

export function marketAttribution(source: string) {
  return source.startsWith('GeckoTerminal')
    ? { name: 'GeckoTerminal', href: 'https://www.geckoterminal.com/', logo: geckoTerminal }
    : { name: 'CoinGecko', href: 'https://www.coingecko.com/en/api/', logo: coinGecko };
}

export function ReferencePrice({ reference, marketSource, sample }: {
  reference?: QuoteDecision['reference'];
  marketSource: string;
  sample: boolean;
}) {
  const pool = reference?.poolSpot;
  const attribution = marketAttribution(pool ? marketSource : reference?.source ?? marketSource);
  const href = pool ? `https://explorer.solana.com/address/${pool.address}` : attribution.href;
  const label = pool ? `${pool.venue ?? 'Raydium'} spot reference` : `${attribution.name} reference`;
  return (
    <div className="reference">
      <strong>{reference ? dollars.format(reference.priceUsd) : '—'}</strong>
      {sample ? <span className="reference-source">Sample reference</span> : <a className="reference-source" href={href} target="_blank" rel="noreferrer">
        {!pool && <img src={attribution.logo} alt="" width="14" height="14" />}
        <span>{label}</span>
      </a>}
    </div>
  );
}

export function QuoteLab({ comparison, earlier, asset, sample, fetching, heading }: {
  comparison?: QuoteComparison;
  earlier?: QuoteDecision;
  sample: boolean;
  asset: Asset;
  fetching: boolean;
  heading: Ref<HTMLHeadingElement>;
}) {
  const cap = comparison?.maxPremiumBps ?? STANDARD_PREMIUM_BPS;
  const reference = comparison?.reference;
  const rows = providers.map(provider => {
    const route = comparison?.routes.find(item => item.provider === provider);
    const quote = route?.status === 'unavailable' ? undefined : route;
    const premium = quote?.status === 'eligible' || quote?.status === 'price_limit' ? quote.worstDeviationBps : null;
    return { provider, route, quote, premium, selected: provider === comparison?.selectedProvider };
  });
  const premiums = rows.flatMap(({ premium }) => premium === null ? [] : [premium]);
  const min = Math.floor(Math.min(0, ...premiums) / 50) * 50;
  const max = Math.ceil(Math.max(cap + 50, ...premiums) / 50) * 50;
  const middle = min < 0 ? 0 : (max > 150 ? 100 : 50);
  const position = (bps: number) => `${(bps - min) / (max - min) * 100}%`;
  const showMiddle = middle !== cap && middle > min && middle < max;
  const scale = { '--limit-x': position(cap), '--mid-x': position(middle) } as CSSProperties;

  return (
    <section className="quotes" aria-labelledby="route-comparison" aria-busy={fetching}>
      <div className="quotes-heading">
        <h2 id="route-comparison" tabIndex={-1} ref={heading}>{sample ? 'Compare sample routes' : 'Compare live routes'}</h2>
        <p>We compare each route’s worst-case price at minimum output with the reference price.</p>
      </div>
      <div className="quote-plot" style={scale} aria-label={`Routing quotes for USDC to ${asset.symbol}`}>
        <div className="plot-limit"><span>{(cap / 100).toFixed(2)}% limit</span></div>
        {rows.map(({ provider, route, quote, premium, selected }) => (
          <div className="quote-lane" key={provider} data-testid={`route-${provider}`} data-state={route?.status ?? 'empty'} data-selected={selected}>
            <div className="route-name">
              <img src={providerMarks[provider]} alt="" width="24" height="24" />
              <div>
                <strong>{quoteProviderNames[provider]}</strong>
                {quote && <small>{quote.minimumUnits} {asset.symbol} min.</small>}
              </div>
            </div>
            <div className="plot-track" aria-hidden="true">
              {showMiddle && <span className="plot-mid" />}
              {premium !== null && <span className="plot-dot" style={{ left: position(premium) }} />}
            </div>
            <div className="route-value">
              <strong>{formatPremium(premium)}</strong>
              {route && <small>{routeStatus(route, selected)}</small>}
            </div>
          </div>
        ))}
        <div className="plot-axis" aria-hidden="true">
          <span>{axisLabel(min)}</span>
          {showMiddle && <span className="axis-mid">{axisLabel(middle)}</span>}
          <span>{axisLabel(max)}</span>
        </div>
      </div>
      {comparison && <div className="quote-meta">
        <details>
          <summary>Quote details</summary>
          <dl>
            <div><dt>Issuer</dt><dd><img src={issuerMarks[asset.issuer]} alt="" width="13" height="13" />{asset.issuer}</dd></div>
            {rows.map(({ provider, route, quote }) => (
              <div key={provider}>
                <dt>{quoteProviderNames[provider]}</dt>
                <dd>{route?.status === 'unavailable' ? route.error : quote &&
                  `${quote.estimatedUnits} ${asset.symbol} estimated · ${quote.worstPriceUsd == null ? '—' : dollars.format(quote.worstPriceUsd)} worst price${quote.venues.length ? ` · ${quote.venues.join(', ')}` : ''}`}</dd>
              </div>
            ))}
            {earlier && earlier.routes.map(route => route.status !== 'unavailable' && route.worstDeviationBps !== null && (
              <div key={route.provider}>
                <dt>{quoteProviderNames[route.provider]} at {Number(earlier.usdc).toLocaleString('en-US')} USDC</dt>
                <dd>{formatPremium(route.worstDeviationBps)} · Previous quote</dd>
              </div>
            ))}
            {reference && <div><dt>{sample ? 'Sample USDC/USD' : 'CoinGecko USDC/USD'}</dt><dd>{usdcReference.format(reference.usdcPriceUsd)}</dd></div>}
            {reference?.poolSpot ? <div>
              <dt>{reference.poolSpot.venue ?? 'Raydium'} pool observed</dt>
              <dd><a href={`https://explorer.solana.com/address/${reference.poolSpot.address}`}>{localTime.format(reference.poolSpot.observedAt)}</a></dd>
            </div> : !sample && reference && reference.lastTradeAt > 0 && <div>
              <dt>Reference last traded</dt><dd>{localTime.format(reference.lastTradeAt)}</dd>
            </div>}
          </dl>
        </details>
        <span>{fetching ? 'Refreshing…' : sample ? 'Sample market data' : 'Live quote snapshot'}</span>
      </div>}
    </section>
  );
}

export function OrderDecision({ sample, comparison, connected, rememberedPasskey, receipt, asset, seconds, cashUsdc, busy, fetching, signing, connecting, notice, onPrepareApproval, onApprove, onViewReceipt }: {
  comparison?: QuoteComparison;
  connected: boolean;
  sample: boolean;
  rememberedPasskey: boolean;
  receipt?: Receipt;
  asset: Asset;
  seconds: number;
  cashUsdc: number;
  busy: boolean;
  fetching: boolean;
  signing: boolean;
  connecting: boolean;
  notice?: ReactNode;
  onPrepareApproval: () => void;
  onApprove: () => void;
  onViewReceipt: () => void;
}) {
  const expired = Boolean(comparison?.quote && !receipt && !seconds);
  const ready = comparison?.status === 'ready' && !expired;
  const signable = ready && Boolean(comparison.quote);
  const insufficient = Boolean(connected && ready && !receipt && Number(comparison.usdc) > cashUsdc);
  const chosen = ready && !fetching ? comparison.routes.find(route => route.provider === comparison.selectedProvider) : undefined;
  const selected = chosen?.status === 'eligible' ? chosen : undefined;
  const limit = ((comparison?.maxPremiumBps ?? STANDARD_PREMIUM_BPS) / 100).toFixed(2);
  let title = '';
  let detail = '';
  let blocked = false;

  if (fetching) {
    title = sample ? 'Checking sample quotes…' : 'Fetching live quotes…';
    detail = 'Checking routes and the reference price.';
  } else if (receipt) {
    title = sample ? 'Sample order approved' : 'Paper order approved';
    detail = selected
      ? `${quoteProviderNames[selected.provider]} was ${formatPremium(selected.worstDeviationBps)} vs. reference, within the ${limit}% limit. Passkey verified.`
      : 'Passkey verified. Your simulated receipt is ready.';
  } else if (insufficient) {
    title = 'Insufficient paper balance';
    detail = 'Choose an amount within your paper balance.';
    blocked = true;
  } else if (expired) {
    title = 'Quote expired';
    detail = 'Get fresh quotes to continue.';
  } else if (comparison && selected) {
    const premium = formatPremium(selected.worstDeviationBps);
    const otherEligible = comparison.routes.some(route => route.provider !== selected.provider && route.status === 'eligible');
    title = `${quoteProviderNames[selected.provider]} selected`;
    detail = otherEligible ? `Highest minimum output. ${premium} vs. reference, within the ${limit}% limit.`
      : `Only route within the ${limit}% limit at ${premium} vs. reference.`;
  } else if (comparison?.status === 'price_deviation') {
    const routes = comparison.routes.flatMap(route => route.status === 'price_limit'
      ? [`${quoteProviderNames[route.provider]} (${formatPremium(route.worstDeviationBps)})`] : []);
    title = 'Order blocked';
    detail = `${routes.join(' and ')} both exceed the ${limit}% limit above reference.`;
    blocked = true;
  } else if (comparison?.status === 'stale_price') {
    title = 'Stale reference';
    detail = 'Refresh quotes to check for a newer reference before signing.';
    blocked = true;
  } else if (comparison?.status === 'reference_unavailable') {
    title = 'Reference unavailable';
    detail = comparison.referenceError ?? 'CoinGecko is temporarily unavailable. Try again shortly.';
    blocked = true;
  } else if (comparison) {
    title = 'Route unavailable';
    detail = 'A comparison needs a quote from both providers.';
    blocked = true;
  }

  const approvalAvailable = ready && !insufficient && !fetching;
  return (
    <>
      <div className="decision" data-blocked={blocked} aria-live="polite">
        <dl className="order-amounts">
          <div><dt>Estimated receive</dt><dd>{selected?.estimatedUnits ?? '—'} <span>{asset.symbol}</span></dd></div>
          {selected && <div><dt>Minimum to receive</dt><dd>{selected.minimumUnits} <span>{asset.symbol}</span></dd></div>}
        </dl>
        {title && <h3>{title}</h3>}
        {detail && <p>{detail}</p>}
      </div>
      {notice}
      <div className="ticket-actions">
        {receipt && !fetching ? (
          <a className="button ticket-primary" href={`#receipt-${receipt.quote.id}`} onClick={onViewReceipt}>View simulated receipt</a>
        ) : approvalAvailable ? (
          <button type="button" className="button ticket-primary" disabled={busy} onClick={signable ? onApprove : onPrepareApproval}>
            {signing ? 'Verifying passkey…' : connecting ? 'Opening passkey…' : signable ? 'Approve with passkey'
              : connected ? 'Refresh to approve' : rememberedPasskey ? 'Use paper passkey' : 'Set up paper passkey'}
          </button>
        ) : null}
        <button type="submit" className={`button ${(approvalAvailable || receipt) && !fetching ? 'ticket-refresh' : 'ticket-primary'}`} disabled={busy}>
          {fetching ? 'Checking quotes…' : sample ? 'Refresh sample quote' : comparison ? 'Refresh quotes' : 'Get live quotes'}
        </button>
        {signable && !fetching && !receipt && !insufficient && <span className="quote-timer">Expires in {seconds}s</span>}
      </div>
    </>
  );
}
