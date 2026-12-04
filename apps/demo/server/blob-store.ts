import { BlobPreconditionFailedError, del, get, put } from '@vercel/blob';
import type { PaperDeskState } from '@lazorkit/long-tail';
import type { PaperStore } from './api.js';
import type { PasskeyStore } from './paper-passkeys.js';

function readPrivateBlob(pathname: string) {
  // Use the stored representation's ETag for compare-and-set writes.
  return get(pathname, { access: 'private', useCache: false, headers: { 'Accept-Encoding': 'identity' } });
}

export function createPasskeyBlobStore(prefix: string): PasskeyStore {
  const path = (key: string) => `passkeys/${prefix}/${key}.json`;
  return {
    async read<T>(key: string) {
      const result = await readPrivateBlob(path(key));
      if (!result) return undefined;
      return { value: await new Response(result.stream).json() as T, version: result.blob.etag };
    },
    async write(key, value) {
      await put(path(key), JSON.stringify(value), { access: 'private', contentType: 'application/json', allowOverwrite: key.startsWith('credential/') });
    },
    async consume(key, version) {
      try {
        await del(path(key), { ifMatch: version });
        return true;
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError) return false;
        throw error;
      }
    },
  };
}

export function createBlobStore(prefix: string): PaperStore {
  const path = (wallet: string) => `paper/${prefix}/${wallet}.json`;
  const read = (wallet: string) => readPrivateBlob(path(wallet));

  return {
    async load(wallet) {
      const result = await read(wallet);
      if (!result) return undefined;
      const state = await new Response(result.stream).json() as PaperDeskState;
      return { state, version: result.blob.etag };
    },
    async save(wallet, state, version) {
      try {
        await put(path(wallet), JSON.stringify(state), {
          access: 'private', contentType: 'application/json',
          allowOverwrite: Boolean(version), ifMatch: version,
        });
        return true;
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError) return false;
        if (!version) {
          const createdConcurrently = await read(wallet);
          if (createdConcurrently) {
            await createdConcurrently.stream?.cancel();
            return false;
          }
        }
        throw error;
      }
    },
  };
}
