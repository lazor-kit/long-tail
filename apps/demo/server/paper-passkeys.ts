import { createHash, randomBytes } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type RegistrationResponseJSON } from '@simplewebauthn/server';
import { TradeError, type PasskeyProof } from '@lazorkit/long-tail';

type Enrollment = { origin: string; expiresAt: number };
type Credential = { id: string; publicKey: string; counter: number; origin: string };
export type PasskeyStore = {
  read<T>(key: string): Promise<{ value: T; version: string } | undefined>;
  write<T>(key: string, value: T): Promise<void>;
  consume(key: string, version: string): Promise<boolean>;
};

function inMemoryStore(): PasskeyStore {
  const records = new Map<string, unknown>();
  return {
    async read<T>(key: string) {
      const value = records.get(key) as T | undefined;
      return value === undefined ? undefined : { value, version: key };
    },
    async write(key, value) { records.set(key, value); },
    async consume(key) { return records.delete(key); },
  };
}

const challengeFor = (message: string) => createHash('sha256').update(message).digest('base64url');

export function createPaperPasskeys(site: URL, store: PasskeyStore = inMemoryStore()) {
  return {
    async options() {
      const options = await generateRegistrationOptions({
        rpName: 'Long Tail · Paper Trading', rpID: site.hostname,
        userName: 'Quote Lab paper account', userID: new Uint8Array(randomBytes(32)),
        attestationType: 'none', supportedAlgorithmIDs: [-7],
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
        timeout: 90_000,
      });
      await store.write<Enrollment>(`enrollment/${options.challenge}`, { origin: site.origin, expiresAt: Date.now() + 120_000 });
      return options;
    },

    async register(challenge: unknown, value: unknown) {
      if (typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challenge) || !value || typeof value !== 'object') {
        throw new TradeError('passkey_request', 'Start a new passkey setup.');
      }
      const key = `enrollment/${challenge}`;
      const enrollment = await store.read<Enrollment>(key);
      if (!enrollment || enrollment.value.origin !== site.origin || enrollment.value.expiresAt <= Date.now()) {
        if (enrollment?.value.origin === site.origin) await store.consume(key, enrollment.version);
        throw new TradeError('passkey_expired', 'Passkey setup expired. Start again.');
      }

      const verified = await verifyRegistrationResponse({
        response: value as RegistrationResponseJSON, expectedChallenge: challenge,
        expectedOrigin: site.origin, expectedRPID: site.hostname, requireUserVerification: true,
      }).catch(() => undefined);
      if (!verified?.verified || !await store.consume(key, enrollment.version)) {
        throw new TradeError('passkey_invalid', 'Passkey setup could not be verified. Start again.');
      }

      const { credential } = verified.registrationInfo;
      const account = new PublicKey(createHash('sha256').update(`long-tail-paper:${site.hostname}:${credential.id}`).digest()).toBase58();
      await store.write<Credential>(`credential/${account}`, {
        id: credential.id, publicKey: Buffer.from(credential.publicKey).toString('base64url'),
        counter: credential.counter, origin: site.origin,
      });
      return { account, credentialId: credential.id };
    },

    async verify(account: string, message: string, proof: PasskeyProof): Promise<boolean | undefined> {
      const stored = await store.read<Credential>(`credential/${account}`);
      if (!stored) return undefined;
      const key = stored.value;
      const challenge = challengeFor(message);
      if (key.origin !== site.origin || key.id !== proof.credentialId || proof.signedPayload !== challenge) return false;

      const result = await verifyAuthenticationResponse({
        credential: { id: key.id, publicKey: new Uint8Array(Buffer.from(key.publicKey, 'base64url')), counter: key.counter },
        response: { id: key.id, rawId: key.id, type: 'public-key', clientExtensionResults: {}, response: {
          signature: proof.signature, authenticatorData: proof.authenticatorDataBase64, clientDataJSON: proof.clientDataJsonBase64,
        } },
        expectedChallenge: challenge, expectedOrigin: site.origin, expectedRPID: site.hostname, requireUserVerification: true,
      }).catch(() => undefined);
      return Boolean(result?.verified);
    },
  };
}
