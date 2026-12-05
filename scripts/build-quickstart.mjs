import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'long-tail-quickstart-'));
const starter = join(scratch, 'starter');
const vendor = join(starter, 'vendor');
const output = join(root, 'apps/demo/public/quickstart');
const archiveName = 'long-tail-starter.tgz';

try {
  mkdirSync(vendor, { recursive: true });
  mkdirSync(join(starter, 'server'));

  for (const file of ['package.json', 'README.md', 'quote.mjs', 'sample-market.mjs', 'vite.config.ts', 'index.html', 'client.js']) {
    copyFileSync(join(root, 'examples/quickstart', file), join(starter, file));
  }
  for (const file of ['api.ts', 'paper-passkeys.ts']) {
    copyFileSync(join(root, 'apps/demo/server', file), join(starter, 'server', file));
  }
  copyFileSync(join(root, 'apps/demo/src/paper-proof.ts'), join(starter, 'paper-proof.ts'));

  const npm = process.env.npm_execpath;
  const args = ['pack', '--workspace', '@lazorkit/long-tail', '--ignore-scripts', '--json', '--pack-destination', vendor, '--cache', join(scratch, 'npm')];
  const [pkg] = JSON.parse(execFileSync(npm ? process.execPath : 'npm', npm ? [npm, ...args] : args, { cwd: root, encoding: 'utf8' }));
  renameSync(join(vendor, pkg.filename), join(vendor, 'long-tail-sdk.tgz'));

  const archive = join(scratch, archiveName);
  execFileSync('tar', ['-czf', archive, '-C', starter, '.']);
  mkdirSync(output, { recursive: true });
  copyFileSync(archive, join(output, archiveName));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
