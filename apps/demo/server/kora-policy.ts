import { ComputeBudgetProgram, VersionedTransaction } from '@solana/web3.js';
import { TradeError } from '@lazorkit/long-tail';

const devnetWalletProgram = '57bTNWqtYTJbWuLWASKo6GqUTAK6oFDUR5c6hEc6V8nv';
const passkeyProgram = 'Secp256r1SigVerify1111111111111111111111111';
const computeBudgetProgram = ComputeBudgetProgram.programId.toBase58();
const readMethods = new Set(['getPayerSigner', 'getConfig', 'getBlockhash', 'getVersion', 'liveness', 'estimateTransactionFee']);
const createWallet = 0;
const execute = 4;
const registerPayer = 12;

export function checkKoraRequest(body: unknown, expectedPayer: string | undefined) {
  const request = body as { method?: string; params?: { transaction?: unknown } } | null;
  if (request?.method && readMethods.has(request.method)) return;
  const reject = () => new TradeError('paymaster_request', 'The demo paymaster only sponsors LazorKit devnet wallet setup and its passkey transfer.');
  if (request?.method !== 'signAndSendTransaction' || !expectedPayer) throw reject();

  const encoded = request.params?.transaction;
  if (typeof encoded !== 'string' || encoded.length > 1644 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw reject();
  let transaction: VersionedTransaction;
  try { transaction = VersionedTransaction.deserialize(Buffer.from(encoded, 'base64')); }
  catch { throw reject(); }

  const { message } = transaction;
  if (message.staticAccountKeys[0]?.toBase58() !== expectedPayer || message.header.numRequiredSignatures !== 1 || message.addressTableLookups.length) throw reject();
  const instructions = message.compiledInstructions.map(entry => ({
    program: message.staticAccountKeys[entry.programIdIndex]?.toBase58(),
    operation: entry.data[0],
  }));
  if (instructions.some(entry => entry.program !== devnetWalletProgram && entry.program !== passkeyProgram && entry.program !== computeBudgetProgram)) throw reject();
  const walletOps = instructions.filter(entry => entry.program === devnetWalletProgram).map(entry => entry.operation);
  const create = walletOps.length === 1 && walletOps[0] === createWallet ||
    walletOps.length === 2 && walletOps[0] === registerPayer && walletOps[1] === createWallet;
  const transfer = walletOps.length === 1 && walletOps[0] === execute && instructions.some(entry => entry.program === passkeyProgram);
  if (!create && !transfer) throw reject();
}
