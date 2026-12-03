import assert from 'node:assert/strict';
import test from 'node:test';
import { assets, createMarketClient, createPaperDesk, USDC } from '../dist/index.js';

const [asset] = assets;
const request = { symbol: asset.symbol, wallet: 'vault-test', usdc: '10' };
const proof = { signature: 'fixture' };
const now = Date.parse('2026-12-03T04:00:00Z');

function order(out, minimum, venue) {
  return { out: BigInt(out), minimum: BigInt(minimum), venues: [venue] };
}

function setup(overrides = {}, verifyApproval = async () => true) {
  const market = {
    quote: async () => order(10_050_000, 9_915_000, 'Whirlpools'),
    jupiterQuote: async () => order(10_010_000, 9_950_000, 'Meteora'),
    price: async () => ({ priceUsd: 100, lastTradeAt: now, source: 'CoinGecko fixture' }),
    usdcPrice: async () => 1,
    mint: async () => ({ decimals: 8, multiplier: '1' }),
    ...overrides,
  };
  return createPaperDesk({ market, verifyApproval, now: () => now });
}

test('selects the best minimum, binds it to passkey approval, and stores both alternatives', async () => {
  const desk = setup({}, async quote => {
    assert.match(quote.approvalMessage, /Route: Jupiter Metis \(Meteora\)/);
    assert.match(quote.approvalMessage, /Minimum raw units: 9950000/);
    return true;
  });
  const comparison = await desk.getComparison(request);
  assert.equal(comparison.status, 'ready');
  assert.equal(comparison.selectedProvider, 'jupiter');
  assert.deepEqual(comparison.routes.map(route => [route.provider, route.status]), [['dflow', 'eligible'], ['jupiter', 'eligible']]);
  assert(BigInt(comparison.routes[0].outAmount) > BigInt(comparison.routes[1].outAmount));
  const receipt = await desk.approve(comparison.quote.id, request.wallet, proof);
  assert.equal(receipt.simulated, true);
  assert.equal(receipt.quote.decision.selectedProvider, 'jupiter');
  assert.deepEqual(receipt.quote.decision.routes, comparison.routes);
  assert.equal(desk.portfolio(request.wallet).cashUsdc, 990);
});

test('uses USD at the USDC reference and issues no signable quote when both exceed policy', async () => {
  const desk = setup({ usdcPrice: async () => 1.01 });
  const comparison = await desk.getComparison(request);
  assert.equal(comparison.status, 'price_deviation');
  assert(comparison.routes.every(route => route.worstDeviationBps > 100));
  assert.equal(comparison.selectedProvider, null);
  assert.equal(comparison.quote, null);
  await assert.rejects(desk.approve('blocked-quote', request.wallet, proof), { code: 'quote_missing' });
  assert.equal(desk.portfolio(request.wallet).cashUsdc, 1000);
});

test('returns a read-only decision before a wallet is connected', async () => {
  const desk = setup();
  const preview = await desk.getComparison({ symbol: request.symbol, usdc: request.usdc });
  assert.equal(preview.status, 'ready');
  assert.equal(preview.selectedProvider, 'jupiter');
  assert.equal(preview.quote, null);
  const comparison = await desk.getComparison(request);
  assert.equal(comparison.quote.wallet, request.wallet);
  assert.deepEqual(comparison.routes, preview.routes);
});

test('blocks missing-provider and stale-reference cases with distinct evidence', async () => {
  const incomplete = await setup({ jupiterQuote: async () => { throw new Error('network'); } }).getComparison(request);
  assert.equal(incomplete.status, 'route_unavailable');
  assert.equal(incomplete.routes[0].status, 'eligible');
  assert.equal(incomplete.routes[1].status, 'unavailable');
  assert.equal(incomplete.quote, null);

  const stale = await setup({ price: async () => ({
    priceUsd: 100, lastTradeAt: now - 16 * 60_000, source: 'CoinGecko fixture',
  }) }).getComparison(request);
  assert.equal(stale.status, 'stale_price');
  assert(stale.routes.every(route => route.status === 'unverified'));
  assert.equal(stale.quote, null);
});

test('uses a current pool observation for a stale trade reference and expires approval with that observation', async () => {
  const lastTradeAt = now - 21 * 60_000;
  const poolSpot = { priceUsdc: 100, observedAt: now - 10_000, slot: 123, address: 'pool' };
  const price = async () => ({ priceUsd: 110, lastTradeAt, source: 'CoinGecko fixture' });
  const approved = await setup({ price, poolSpot: async () => poolSpot }).getComparison(request);
  assert.equal(approved.status, 'ready');
  assert.equal(approved.maxPremiumBps, 100);
  assert.equal(approved.reference.lastTradeAt, lastTradeAt);
  assert.equal(approved.quote.referenceTime, poolSpot.observedAt);
  assert.equal(approved.quote.expiresAt, poolSpot.observedAt + 90_000);

  const expired = await setup({ price, poolSpot: async () => ({ ...poolSpot, observedAt: now - 91_000 }) }).getComparison(request);
  assert.equal(expired.status, 'stale_price');
  assert.equal(expired.quote, null);
});

test('asks DFlow and Jupiter for the same quote-only order and rejects a swapped mint', async () => {
  const calls = [];
  let outputMint = asset.mint;
  const market = createMarketClient({ fetch: async (url) => {
    const { hostname, searchParams } = new URL(url);
    calls.push(Object.fromEntries(searchParams));
    const shared = { inputMint: USDC, outputMint, inAmount: '10000000', outAmount: '10000000' };
    return Response.json(hostname === 'api.jup.ag' ? {
      ...shared, swapMode: 'ExactIn', router: 'metis', slippageBps: 50, transaction: null,
      otherAmountThreshold: '9950000', routePlan: [{ swapInfo: { label: 'Meteora' } }],
    } : {
      ...shared, executionMode: 'sync', minOutAmount: '9950000', routePlan: [{ venue: 'Whirlpools' }],
    });
  } });
  await Promise.all([market.quote(asset, 10_000_000n), market.jupiterQuote(asset, 10_000_000n)]);
  for (const call of calls) {
    assert.equal(call.inputMint, USDC);
    assert.equal(call.outputMint, asset.mint);
    assert.equal(call.amount, '10000000');
    assert.equal(call.slippageBps, '50');
    assert.equal(call.userPublicKey, undefined);
    assert.equal(call.taker, undefined);
  }
  assert.equal(calls[1].excludeRouters, 'jupiterz,dflow,okx');
  outputMint = assets[1].mint;
  await assert.rejects(market.jupiterQuote(asset, 10_000_000n), { code: 'market_data' });
});
