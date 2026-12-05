import { TradeError } from '@lazorkit/long-tail';

const sizes = new Map([
  [5_000_000n, { dflow: 48_176n, jupiter: 47_950n }],
  [980_000_000n, { dflow: 9_346_836n, jupiter: 9_337_489n }],
]);
const source = 'Quickstart sample data';

function sampleQuote(asset, amount, provider) {
  const minimum = sizes.get(amount)?.[provider];
  if (asset.symbol !== 'LULU' || minimum === undefined) {
    throw new TradeError('market_data', 'Sample data covers LULU orders of 5 or 980 USDC.');
  }
  return { out: minimum + 250n, minimum, venues: ['Sample pool'] };
}

export const sampleMarket = {
  source,
  quote: async (asset, input) => sampleQuote(asset, input, 'dflow'),
  jupiterQuote: async (asset, input) => sampleQuote(asset, input, 'jupiter'),
  price: async () => ({ priceUsd: 103.6, lastTradeAt: Date.now(), source }),
  usdcPrice: async () => 1,
  mint: async () => ({ decimals: 6, multiplier: '1' }),
  poolSpot: async () => undefined,
};
