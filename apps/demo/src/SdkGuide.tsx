import { useState } from 'react';
import highlight from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import typescript from 'highlight.js/lib/languages/typescript';
import 'highlight.js/styles/github-dark-dimmed.css';
import appExample from './examples/paper-trade.ts?raw';
import serverExample from '../server/paper-trade.example.ts?raw';

highlight.registerLanguage('typescript', typescript);
highlight.registerLanguage('bash', bash);

const starterPath = '/quickstart/long-tail-starter.tgz';
const starterUrl = new URL(starterPath, location.origin).href;
const setupCommands = [
  'mkdir long-tail-quickstart && cd long-tail-quickstart &&',
  `curl -fLO ${starterUrl} &&`,
  'tar -xzf long-tail-starter.tgz &&',
  'npm install && npm run quote',
].join('\n');

const integrationPrompt = `Integrate Long Tail by LazorKit into this app as a paper-trading flow. Use the app's existing UI and TypeScript stack.

Download the quickstart with its bundled SDK from ${starterUrl}. Extract it in an empty folder. Read README.md, quote.mjs, client.js, and server/api.ts. Install the SDK in my app from vendor/long-tail-sdk.tgz. Keep provider keys server-side.

1. Run npm install and npm run quote in the starter. Use getComparison without wallet to show both routes, the price reference, the 1.00% limit, and the decision before asking for a passkey.
2. Run npm run dev and try the paper passkey flow at http://localhost:4188. Bind any approval to a fresh account-bound quote and verify the passkey on the server before calling desk.approve.
3. If my app already uses a LazorKit devnet vault, request the quote with its address, sign quote.approvalMessage using the wallet, and send the quote ID, vault address, and proof with credentialId to the server. Verify it with verifyWalletMessage. Show the simulated receipt and keep signing unavailable for blocked or expired quotes.

Test an eligible order and a price-policy block. Use deterministic market inputs for automated tests and report any separate live checks as snapshots.`;

function CodeExample({ filename, label, source, language = 'typescript' }: {
  filename: string; label: string; source: string; language?: 'typescript' | 'bash';
}) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle');

  async function copy() {
    try {
      await navigator.clipboard.writeText(source);
      setStatus('copied');
    } catch {
      setStatus('error');
    }
  }

  return (
    <div className="sdk-code">
      <div className="sdk-code-toolbar">
        <span className="sdk-code-file"><span aria-hidden="true">{language === 'bash' ? '$' : 'TS'}</span>{filename}</span>
        <button className="button quiet" type="button" onClick={copy} aria-label={`Copy ${label} ${language === 'bash' ? 'commands' : 'code'}`}>
          {status === 'copied' ? 'Copied' : language === 'bash' ? 'Copy commands' : 'Copy code'}
        </button>
      </div>
      <pre tabIndex={0} aria-label={`${label} example`}><code className={`hljs language-${language}`} dangerouslySetInnerHTML={{
        __html: highlight.highlight(source.trimEnd(), { language }).value,
      }} /></pre>
      {status !== 'idle' && <p className="hint sdk-copy-status" role="status">
        {status === 'copied' ? 'Copied to clipboard.' : 'Clipboard access is unavailable. Select and copy the code directly.'}
      </p>}
    </div>
  );
}

export function SdkGuide() {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle');

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(integrationPrompt);
      setStatus('copied');
    } catch {
      setStatus('error');
    }
  }

  return (
    <section className="sdk-guide" aria-label="SDK integration">
      <div className="sdk-intro">
        <a className="button quiet sdk-download" href={starterPath} download>Download starter</a>
        <button className="button quiet sdk-prompt-button" type="button" onClick={copyPrompt}>
          <span className="copy-glyph" aria-hidden="true" />{status === 'copied' ? 'Prompt copied' : 'Copy integration prompt'}
        </button>
      </div>
      {status === 'copied' && <p className="hint sdk-prompt-status" role="status">Copied to clipboard.</p>}
      {status === 'error' && <label className="sdk-prompt-status">
        <span className="hint" role="status">Clipboard access is unavailable. Copy the prompt from this field.</span>
        <textarea aria-label="Integration prompt" readOnly value={integrationPrompt} />
      </label>}
      <ol className="sdk-steps">
        <li>
          <h3>Get a quote in a fresh project</h3>
          <p className="hint">Use Node.js 22 or later. The starter includes the SDK. Your first comparison uses sample data and runs without a wallet.</p>
          <CodeExample filename="Terminal" label="setup" source={setupCommands} language="bash" />
        </li>
        <li>
          <h3>Add passkey approval</h3>
          <p className="hint">Run <code>npm run dev</code>, then open <code>http://localhost:4188</code>. Compare 5 USDC, set up a paper passkey, and approve to get a simulated receipt.</p>
          <p className="hint">Use <code>npm run quote:live</code> or <code>npm run dev:live</code> to switch to live quotes.</p>
        </li>
      </ol>
      <details className="sdk-server">
        <summary>View LazorKit wallet examples</summary>
        <p className="hint"><code>postJson</code> posts JSON to your app’s API. The server handles market credentials, pricing and passkey verification.</p>
        <CodeExample filename="paper-trade.ts" label="React TypeScript" source={appExample} />
        <CodeExample filename="paper-trade.example.ts" label="Server TypeScript" source={serverExample} />
      </details>
    </section>
  );
}
