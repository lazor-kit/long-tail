import { startRegistration } from '@simplewebauthn/browser';
import { paperProof } from './paper-proof';

const order = document.getElementById('order');
const amount = document.getElementById('usdc');
const compareButton = document.getElementById('compare');
const registerButton = document.getElementById('register');
const approveButton = document.getElementById('approve');
const status = document.getElementById('status');
const output = document.getElementById('output');

document.getElementById('market-mode').textContent = import.meta.env.MODE === 'live'
  ? 'Live market data. All approvals are paper orders.'
  : 'Sample market data. Try 5 USDC for approval or 980 USDC for a price-limit block.';

let account;
let comparison;
let busy = false;

async function post(path, body) {
  const response = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The request failed.');
  return data;
}

function show(data) {
  output.textContent = JSON.stringify(data, null, 2);
  output.hidden = false;
}

function renderActions() {
  for (const element of [amount, compareButton, registerButton, approveButton]) element.disabled = busy;
  registerButton.hidden = comparison?.status !== 'ready' || Boolean(account);
  approveButton.hidden = !comparison?.quote;
}

async function run(action) {
  if (busy) return;
  busy = true;
  renderActions();
  try { await action(); }
  catch (error) { status.textContent = error.message; }
  finally {
    busy = false;
    renderActions();
  }
}

async function compare() {
  comparison = undefined;
  output.hidden = true;
  renderActions();
  status.textContent = 'Comparing routes…';
  comparison = await post('/api/quote-lab', {
    wallet: account?.account, symbol: 'LULU', usdc: Number(amount.value).toFixed(2),
  });
  show(comparison);
  if (comparison.status === 'ready') {
    status.textContent = comparison.quote ? 'Ready for passkey approval.' : 'Quote ready. Set up a passkey to approve it.';
  } else {
    status.textContent = comparison.status === 'price_deviation'
      ? 'Order blocked by the 1% price limit.' : 'Approval unavailable. See the quote response for the reason.';
  }
}

order.addEventListener('submit', event => {
  event.preventDefault();
  void run(compare);
});

amount.addEventListener('input', () => {
  comparison = undefined;
  status.textContent = '';
  output.hidden = true;
  renderActions();
});

registerButton.addEventListener('click', () => void run(async () => {
  status.textContent = 'Creating your paper passkey…';
  const options = await post('/api/passkey-options', {});
  const response = await startRegistration({ optionsJSON: options });
  account = await post('/api/passkey-register', { challenge: options.challenge, response });
  await compare();
}));

approveButton.addEventListener('click', () => void run(async () => {
  const quote = comparison?.quote;
  if (!quote || !account) return;
  if (quote.expiresAt <= Date.now()) {
    comparison = undefined;
    throw new Error('Quote expired. Compare routes again.');
  }
  status.textContent = 'Verifying passkey…';
  const proof = await paperProof(quote.approvalMessage, account.credentialId, location.hostname);
  const { trades } = await post('/api/approvals', { id: quote.id, wallet: account.account, proof });
  const receipt = trades.find(trade => trade.quote.id === quote.id);
  if (!receipt) throw new Error('Receipt unavailable.');
  comparison = undefined;
  status.textContent = 'Passkey verified. Simulated receipt recorded.';
  show(receipt);
}));
