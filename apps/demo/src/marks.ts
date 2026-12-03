import type { Asset, QuoteProvider } from '@lazorkit/long-tail';
import apple from './marks/aaplx.png';
import backpack from './marks/backpack.png';
import coinGecko from './marks/coingecko.png';
import dflow from './marks/dflow.png';
import geckoTerminal from './marks/geckoterminal.png';
import jupiter from './marks/jupiter.png';
import lazorKit from './marks/lazorkit.png';
import lululemon from './marks/lulu.webp';
import nvidia from './marks/nvdax.png';
import spy from './marks/spyx.png';
import uso from './marks/uso.webp';
import xStocks from './marks/xstocks.png';

export const assetMarks: Record<Asset['symbol'], string> = {
  AAPLx: apple, NVDAx: nvidia, SPYx: spy, LULU: lululemon, USO: uso,
};

export const issuerMarks: Record<Asset['issuer'], string> = {
  xStocks, 'Backpack Securities': backpack,
};

export const providerMarks: Record<QuoteProvider, string> = { dflow, jupiter };
export { coinGecko, geckoTerminal, lazorKit };
