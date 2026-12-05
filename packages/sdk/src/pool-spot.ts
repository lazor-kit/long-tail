const BASE_58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const Q64 = 2 ** 64;

export type PoolSpot = { priceUsdc: number; address: string; slot: number; observedAt: number; venue?: 'Orca Whirlpool' };
type Account = { owner?: string; executable?: boolean; data?: [string, string] };
type Rpc = <T>(method: string, params: unknown[]) => Promise<T | undefined>;
type Layout = {
  program: string;
  discriminator: number[];
  size: number;
  mintA: number;
  mintB: number;
  liquidity: number;
  sqrtPrice: number;
  venue?: PoolSpot['venue'];
  isTradable?: (bytes: Uint8Array, decimalsA: number, decimalsB: number) => boolean;
};

// Packed Raydium CLMM PoolState, including its Anchor discriminator.
const raydium: Layout = {
  program: 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK',
  discriminator: [247, 237, 227, 245, 215, 195, 222, 70],
  size: 390, mintA: 73, mintB: 105, liquidity: 237, sqrtPrice: 253,
  isTradable: (bytes, decimalsA, decimalsB) => (bytes[389] & (1 << 4)) === 0 && bytes[233] === decimalsA && bytes[234] === decimalsB,
};

// Orca Whirlpool Anchor account: https://github.com/orca-so/whirlpools/blob/main/programs/whirlpool/src/state/whirlpool.rs
const orca: Layout = {
  program: 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc',
  discriminator: [63, 149, 209, 12, 225, 128, 99, 9],
  size: 653, mintA: 101, mintB: 181, liquidity: 49, sqrtPrice: 65,
  venue: 'Orca Whirlpool',
};

function isMint(bytes: Uint8Array, address: string) {
  const actual = bytes.reduce((value, byte) => (value << 8n) + BigInt(byte), 0n);
  const expected = [...address].reduce((value, char) => value * 58n + BigInt(BASE_58.indexOf(char)), 0n);
  return actual === expected;
}

function u128(data: DataView, offset: number) {
  return data.getBigUint64(offset, true) + (data.getBigUint64(offset + 8, true) << 64n);
}

export async function readPoolSpot(rpc: Rpc, address: string, base: string, quote: string,
  baseDecimals: number, baseMultiplier: string, dex: 'raydium' | 'orca'): Promise<PoolSpot | undefined> {
  const layout = dex === 'raydium' ? raydium : orca;
  const result = await rpc<{ context?: { slot?: number }; value?: Account }>(
    'getAccountInfo', [address, { encoding: 'base64', commitment: 'confirmed' }],
  );
  const slot = result?.context?.slot;
  const account = result?.value;
  if (!slot || !Number.isSafeInteger(slot) || account?.owner !== layout.program || account.executable !== false ||
      account.data?.[1] !== 'base64') return;

  const bytes = Uint8Array.from(atob(account.data[0]), char => char.charCodeAt(0));
  if (bytes.length < layout.size || !layout.discriminator.every((byte, index) => bytes[index] === byte)) return;
  const mintA = bytes.subarray(layout.mintA, layout.mintA + 32);
  const mintB = bytes.subarray(layout.mintB, layout.mintB + 32);
  const baseIsFirst = isMint(mintA, base) && isMint(mintB, quote);
  if (!baseIsFirst && !(isMint(mintB, base) && isMint(mintA, quote))) return;
  const [decimalsA, decimalsB] = baseIsFirst ? [baseDecimals, 6] : [6, baseDecimals];
  if (layout.isTradable && !layout.isTradable(bytes, decimalsA, decimalsB)) return;

  const data = new DataView(bytes.buffer);
  const liquidity = u128(data, layout.liquidity);
  const sqrtPrice = Number(u128(data, layout.sqrtPrice)) / Q64;
  if (liquidity === 0n || sqrtPrice <= 0) return;
  const token1PerToken0 = sqrtPrice ** 2 * 10 ** (decimalsA - decimalsB);
  const priceUsdc = (baseIsFirst ? token1PerToken0 : 1 / token1PerToken0) / Number(baseMultiplier);
  if (!Number.isFinite(priceUsdc) || priceUsdc <= 0) return;

  const blockTime = await rpc<number>('getBlockTime', [slot]);
  if (!Number.isSafeInteger(blockTime) || !blockTime || blockTime < 0) return;
  return { priceUsdc, address, slot, observedAt: blockTime * 1_000, ...(layout.venue && { venue: layout.venue }) };
}
