import { BlobPreconditionFailedError, get, put } from '@vercel/blob';
import type { PaperDeskState } from '@lazorkit/long-tail';
import type { PaperStore } from './api.js';

export function createBlobStore(prefix: string): PaperStore {
  const path = (wallet: string) => `paper/${prefix}/${wallet}.json`;
  const read = (wallet: string) => get(path(wallet), { access: 'private', useCache: false });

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
