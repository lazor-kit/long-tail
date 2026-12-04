import assert from 'node:assert/strict';
import test from 'node:test';
import { assets, createMarketClient, createPaperDesk } from '../dist/index.js';

const request = { symbol: assets[0].symbol, wallet: 'devnet-vault-test', usdc: '10' };
const proof = { credentialId: 'test', signature: 'fixture' };

function desk({ reference = 100, age = 0, verifyApproval = async () => true, initialState } = {}) {
  let time = Date.parse('2026-12-03T04:00:00Z');
  const market = {
    quote: async (_, amount) => ({ out: amount, minimum: amount - 50_000n, venues: ['Whirlpools'] }),
    price: async () => ({ priceUsd: reference, lastTradeAt: time - age, source: 'Fixture' }),
    mint: async () => ({ decimals: 8, multiplier: '1.002' }),
  };
  return {
    instance: createPaperDesk({ market, verifyApproval, now: () => time, initialState }),
    advance: (ms) => { time += ms; },
  };
}

test('quotes use scaled token units and bind the approval to this wallet and quote', async () => {
  let signedMessage;
  const { instance } = desk({ verifyApproval: async (quote, value) => {
    signedMessage = quote.approvalMessage;
    return value.signature === 'fixture';
  } });
  const quote = await instance.getQuote(request);
  assert.equal(quote.status, 'ready');
  assert.equal(quote.estimatedUnits, '0.1002');
  assert.equal(quote.minimumUnits, '0.099699');
  await assert.rejects(instance.approve(quote.id, 'other-wallet', proof), { code: 'quote_missing' });
  await assert.rejects(instance.approve(quote.id, request.wallet, {}), { code: 'invalid_proof' });
  const receipts = await Promise.all([
    instance.approve(quote.id, request.wallet, proof),
    instance.approve(quote.id, request.wallet, proof),
  ]);
  assert.match(signedMessage, new RegExp(quote.id));
  assert.match(signedMessage, /devnet-vault-test/);
  assert.deepEqual(receipts[0], receipts[1]);
  assert.equal(receipts[0].simulated, true);
  assert.equal(instance.portfolio(request.wallet).cashUsdc, 990);
});

test('price deviation, stale data and expired quotes block approvals', async () => {
  for (const [opts, expected] of [[{ reference: 150 }, 'price_deviation'], [{ age: 16 * 60_000 }, 'stale_price']]) {
    const { instance } = desk(opts);
    const quote = await instance.getQuote(request);
    assert.equal(quote.status, expected);
    await assert.rejects(instance.approve(quote.id, request.wallet, proof), { code: 'quote_blocked' });
  }
  const { instance, advance } = desk();
  const quote = await instance.getQuote(request);
  advance(90_000);
  await assert.rejects(instance.approve(quote.id, request.wallet, proof), { code: 'quote_expired' });
});

test('concurrent approvals for two large orders cannot overspend paper cash', async () => {
  const { instance } = desk();
  const quotes = await Promise.all([instance.getQuote({ ...request, usdc: '600' }), instance.getQuote({ ...request, usdc: '600' })]);
  const outcomes = await Promise.allSettled(quotes.map(quote => instance.approve(quote.id, request.wallet, proof)));
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(outcomes.find(result => result.status === 'rejected').reason.code, 'paper_balance');
  assert.equal(instance.portfolio(request.wallet).cashUsdc, 400);
});

test('restores a pending quote and an idempotent receipt across process boundaries', async () => {
  const { instance } = desk();
  const quote = await instance.getQuote(request);
  const reopen = current => desk({ initialState: JSON.parse(JSON.stringify(current.snapshot())) }).instance;
  const restored = reopen(instance);
  const receipt = await restored.approve(quote.id, request.wallet, proof);
  const after = reopen(restored);
  assert.deepEqual(await after.approve(quote.id, request.wallet, proof), receipt);
  assert.deepEqual(after.portfolio(request.wallet), { cashUsdc: 990, trades: [receipt] });
  assert.deepEqual(restored.snapshot().pending, []);
});

test('market client rejects unexpected managed execution even with valid amounts', async () => {
  const market = createMarketClient({ fetch: async (url) => {
    const { searchParams } = new URL(url);
    assert.equal(searchParams.get('enableRfq'), 'false');
    assert.equal(searchParams.has('userPublicKey'), false);
    return Response.json({
      inputMint: searchParams.get('inputMint'), outputMint: assets[0].mint, inAmount: '10000000',
      outAmount: '10000000', minOutAmount: '9900000', executionMode: 'sync',
      submitEndpointRequired: true, routePlan: [{ venue: 'Whirlpools' }],
    });
  } });
  await assert.rejects(market.quote(assets[0], 10_000_000n), { code: 'market_data' });
});
