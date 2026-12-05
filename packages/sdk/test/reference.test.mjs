import assert from 'node:assert/strict';
import test from 'node:test';
import { assets, createMarketClient } from '../dist/index.js';

const asset = assets[0];
const poolId = 'solana_primary';

function client({ primaryBuys = 0, age = 0, trades = [], pools = [] } = {}) {
  const calls = [];
  const market = createMarketClient({ fetch: async (url) => {
    const { pathname } = new URL(url);
    calls.push(pathname);
    if (pathname.includes('/tokens/multi/')) return Response.json({
      data: [{
        attributes: { address: asset.mint, price_usd: '353' },
        relationships: { top_pools: { data: [{ id: poolId }] } },
      }],
      included: [{ id: poolId, attributes: { transactions: { m5: { buys: primaryBuys, sells: 0 } } } }],
    }, { headers: { age: String(age) } });
    if (pathname.endsWith('/pools/primary/trades')) return Response.json({ data: trades });
    if (pathname.endsWith('/pools')) return Response.json({ data: pools });
    throw new Error(`Unexpected URL ${url}`);
  } });
  return { market, calls };
}

function trade(time, fields = {}) {
  return { attributes: {
    block_timestamp: new Date(time).toISOString(),
    from_token_address: asset.mint,
    price_from_in_usd: '352',
    ...fields,
  } };
}

test('a quiet five-minute window uses the latest valid 15-minute trade for the same mint', async () => {
  const now = Date.now();
  const timestamp = now - 10 * 60_000;
  const { market, calls } = client({ trades: [
    trade(now - 5_000, { from_token_address: assets[1].mint }),
    trade(now - 30_000, { is_anomalous: true }),
    trade(timestamp),
    trade(now - 12 * 60_000),
  ] });
  const prices = await Promise.all([market.price(asset), market.price(asset)]);
  assert.equal(prices[0].lastTradeAt, timestamp);
  assert.equal(prices[0].priceUsd, 352);
  assert.deepEqual(prices[0], prices[1]);
  assert.equal(calls.length, 2);
});

test('an expired snapshot can use a recently traded pool with the asset on the quote side', async () => {
  const now = Date.now();
  const { market } = client({ primaryBuys: 1, age: 660, trades: [trade(now - 16 * 60_000)], pools: [
    { id: 'solana_alternate', attributes: {
      transactions: { m5: { buys: 1 } }, base_token_price_usd: '1.01', quote_token_price_usd: '351',
    }, relationships: { quote_token: { data: { id: `solana_${asset.mint}` } } } },
  ] });
  const price = await market.price(asset);
  assert.equal(price.priceUsd, 351);
  assert(price.lastTradeAt >= now - 5 * 60_000);
});

test('trades outside the fifteen-minute limit stay stale', async () => {
  const timestamp = Date.now() - 16 * 60_000;
  const { market } = client({ trades: [trade(timestamp)] });
  assert.equal((await market.price(asset)).lastTradeAt, timestamp);
});

test('reads the USO/USDC spot from a confirmed Raydium pool with active liquidity', async () => {
  const uso = assets.find(item => item.symbol === 'USO');
  const state = Buffer.alloc(1544);
  Buffer.from([247, 237, 227, 245, 215, 195, 222, 70]).copy(state);
  Buffer.from('0707606c853131f234a4378623758c94f2d07bc81f70740bb1bc59251f2902d8', 'hex').copy(state, 73);
  Buffer.from('c6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61', 'hex').copy(state, 105);
  state[233] = state[234] = 6;
  state.writeBigUInt64LE(1n, 237);
  state.writeBigUInt64LE(12n, 261);
  const slot = 123;
  const blockTime = Math.floor(Date.now() / 1_000);
  const requests = [];
  const market = createMarketClient({ fetch: async (url, init) => {
    const request = JSON.parse(init.body);
    requests.push(request);
    return Response.json({ result: request.method === 'getBlockTime' ? blockTime : {
      context: { slot },
      value: { owner: 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK', executable: false, data: [state.toString('base64'), 'base64'] },
    } });
  } });

  const spot = await market.poolSpot(uso, { decimals: 6, multiplier: '2' });
  assert.equal(spot.priceUsdc, 72);
  assert.equal(spot.observedAt, blockTime * 1_000);
  assert.deepEqual(requests.map(request => request.method), ['getAccountInfo', 'getBlockTime']);
  assert.deepEqual(requests[1].params, [slot]);

  state[389] = 16;
  assert.equal(await market.poolSpot(uso, { decimals: 6, multiplier: '1' }), undefined);
  assert.equal(requests.length, 3);
});

test('reads the LULU/USDC Whirlpool and rejects a different mint or inactive liquidity', async () => {
  const lulu = assets.find(item => item.symbol === 'LULU');
  const state = Buffer.alloc(653);
  Buffer.from([63, 149, 209, 12, 225, 128, 99, 9]).copy(state);
  Buffer.from('04fcf1b0e5511e216ba29cf6a052a28e4c21bd1f34bd411ce9bce8524b7e8399', 'hex').copy(state, 101);
  Buffer.from('c6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61', 'hex').copy(state, 181);
  state.writeBigUInt64LE(1n, 49);
  state.writeBigUInt64LE(10n, 73);
  const slot = 477360537;
  const blockTime = Math.floor(Date.now() / 1000);
  const market = createMarketClient({ fetch: async (_url, init) => {
    const request = JSON.parse(init.body);
    if (request.method === 'getBlockTime') {
      assert.deepEqual(request.params, [slot]);
      return Response.json({ result: blockTime });
    }
    assert.equal(request.params[0], 'CSHcjToe7v7Z3fZeReoG2zdRSzSvqGNVufvLBXEtTSX5');
    return Response.json({ result: {
      context: { slot },
      value: { owner: 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc', executable: false, data: [state.toString('base64'), 'base64'] },
    } });
  } });
  const mint = { decimals: 6, multiplier: '2' };
  const price = await market.poolSpot(lulu, mint);
  assert.equal(price.priceUsdc, 50);
  assert.equal(price.venue, 'Orca Whirlpool');
  assert.equal(price.observedAt, blockTime * 1000);

  const originalMintByte = state[101];
  state[101] = 0;
  assert.equal(await market.poolSpot(lulu, mint), undefined);
  state[101] = originalMintByte;
  state.writeBigUInt64LE(0n, 49);
  assert.equal(await market.poolSpot(lulu, mint), undefined);
});
