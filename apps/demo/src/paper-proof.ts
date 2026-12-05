import { startAuthentication } from '@simplewebauthn/browser';

export async function paperProof(message: string, credentialId: string, rpId: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(message));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const { response } = await startAuthentication({ optionsJSON: {
    challenge, rpId, userVerification: 'required', allowCredentials: [{ type: 'public-key', id: credentialId }],
  } });
  return { credentialId, signedPayload: challenge, signature: response.signature,
    authenticatorDataBase64: response.authenticatorData, clientDataJsonBase64: response.clientDataJSON };
}
