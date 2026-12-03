const CLMM_PROGRAM = 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK';
const POOL_DISCRIMINATOR = [247, 237, 227, 245, 215, 195, 222, 70];
const BASE_58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const Q64 = 2 ** 64;

export type PoolSpot = { priceUsdc: number; address: string; slot: number; observedAt: number };
type Account = { owner?: string; executable?: boolean; data?: [string, string] };
type Rpc = <T>(method: string, params: unknown[]) => Promise<T | undefined>;

function isMint(bytes: Uint8Array, address: string) {
  const actual = bytes.reduce((value, byte) => (value << 8n) + BigInt(byte), 0n);
  const expected = [...address].reduce((value, char) => value * 58n + BigInt(BASE_58.indexOf(char)), 0n);
  return actual === expected;
}

function u128(data: DataView, offset: number) {
  return data.getBigUint64(offset, true) + (data.getBigUint64(offset + 8, true) << 64n);
}

export async function readRaydiumSpot(rpc: Rpc, address: string, base: string, quote: string,
  baseDecimals: number, baseMultiplier: string): Promise<PoolSpot | undefined> {
  const result = await rpc<{ context?: { slot?: number }; value?: Account }>(
    'getAccountInfo', [address, { encoding: 'base64', commitment: 'confirmed' }],
  );
  const slot = result?.context?.slot;
  const account = result?.value;
  if (!slot || !Number.isSafeInteger(slot) || account?.owner !== CLMM_PROGRAM || account.executable !== false ||
      account.data?.[1] !== 'base64') return;

  const bytes = Uint8Array.from(atob(account.data[0]), char => char.charCodeAt(0));
  // Packed Raydium CLMM PoolState layout, including its eight-byte Anchor discriminator.
  if (bytes.length < 390 || !POOL_DISCRIMINATOR.every((byte, index) => bytes[index] === byte) ||
      (bytes[389] & (1 << 4)) !== 0) return;
  const mint0 = bytes.subarray(73, 105);
  const mint1 = bytes.subarray(105, 137);
  const baseIsFirst = isMint(mint0, base) && isMint(mint1, quote);
  const baseIsSecond = isMint(mint1, base) && isMint(mint0, quote);
  if ((!baseIsFirst && !baseIsSecond) || bytes[baseIsFirst ? 233 : 234] !== baseDecimals ||
      bytes[baseIsFirst ? 234 : 233] !== 6) return;

  const data = new DataView(bytes.buffer);
  const liquidity = u128(data, 237);
  const sqrtPrice = Number(u128(data, 253)) / Q64;
  if (liquidity === 0n || sqrtPrice <= 0) return;
  const token1PerToken0 = sqrtPrice ** 2 * 10 ** (bytes[233] - bytes[234]);
  const priceUsdc = (baseIsFirst ? token1PerToken0 : 1 / token1PerToken0) / Number(baseMultiplier);
  if (!Number.isFinite(priceUsdc) || priceUsdc <= 0) return;

  const blockTime = await rpc<number>('getBlockTime', [slot]);
  if (!Number.isSafeInteger(blockTime) || !blockTime || blockTime < 0) return;
  return { priceUsdc, address, slot, observedAt: blockTime * 1_000 };
}
