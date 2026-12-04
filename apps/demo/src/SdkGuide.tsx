import { useState } from 'react';
import highlight from 'highlight.js/lib/core';
import typescript from 'highlight.js/lib/languages/typescript';
import 'highlight.js/styles/github-dark-dimmed.css';
import appExample from './examples/paper-trade.ts?raw';
import serverExample from '../server/paper-trade.example.ts?raw';

highlight.registerLanguage('typescript', typescript);

const integrationPrompt = `Integrate Long Tail by LazorKit into this app as a paper-trading flow. Use the app's existing UI and TypeScript stack.

Read the Long Tail README and the reference implementations in apps/demo/src/examples/paper-trade.ts and apps/demo/server/paper-trade.example.ts. Use @lazorkit/long-tail from the workspace or the supplied package archive. If the source or archive is missing, ask me for it.

1. Connect a LazorKit devnet vault in embedded mode using your app's stable RP ID. On the server, create a market client and paper desk with createMarketClient and createPaperDesk. Keep provider credentials server-side.
2. Call getComparison with the connected vault address, asset symbol, USDC amount as a string, and risk: standard. Show both routes, the benchmark, the 1.00% policy, and the decision.
3. Enable the approval button only for a wallet-bound, unexpired comparison.quote. In the approval handler, sign quote.approvalMessage using the LazorKit passkey. Send the quote ID, vault address, and proof with credentialId to the server.
4. Verify that proof with verifyWalletMessage in the paper desk's verifier and call desk.approve. Show the simulated receipt. Handle blocked and expired quotes without opening a signing prompt.

Test an eligible order and a price-policy block. Use deterministic market inputs for automated tests and report any separate live checks as snapshots.`;

function CodeExample({ filename, label, source }: { filename: string; label: string; source: string }) {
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
        <span className="sdk-code-file"><span aria-hidden="true">TS</span>{filename}</span>
        <button className="button quiet" type="button" onClick={copy} aria-label={`Copy ${label} code`}>
          {status === 'copied' ? 'Copied' : 'Copy code'}
        </button>
      </div>
      <pre tabIndex={0} aria-label={`${label} example`}><code className="hljs language-typescript" dangerouslySetInnerHTML={{
        __html: highlight.highlight(source.trimEnd(), { language: 'typescript' }).value,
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
    <section className="sdk-guide" id="sdk" aria-labelledby="sdk-title">
      <div className="sdk-intro">
        <div>
          <h2 id="sdk-title">Integrate the SDK</h2>
          <p className="hint">A ready-to-use prompt for your coding assistant.</p>
        </div>
        <button className="button quiet sdk-prompt-button" type="button" onClick={copyPrompt}>
          <span className="copy-glyph" aria-hidden="true" />{status === 'copied' ? 'Prompt copied' : 'Copy integration prompt'}
        </button>
      </div>
      {status === 'copied' && <p className="hint sdk-prompt-status" role="status">Copied to clipboard.</p>}
      {status === 'error' && <label className="sdk-prompt-status">
        <span className="hint" role="status">Clipboard access is unavailable. Copy the prompt from this field.</span>
        <textarea aria-label="Integration prompt" readOnly value={integrationPrompt} />
      </label>}
      <details className="sdk-server">
        <summary>View TypeScript examples</summary>
        <p className="hint"><code>postJson</code> posts JSON to your app’s API. The server handles market credentials, pricing and passkey verification.</p>
        <CodeExample filename="paper-trade.ts" label="React TypeScript" source={appExample} />
        <CodeExample filename="paper-trade.example.ts" label="Server TypeScript" source={serverExample} />
      </details>
    </section>
  );
}
