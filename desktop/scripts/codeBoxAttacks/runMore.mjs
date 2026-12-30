// `node desktop/scripts/codeBoxAttacks/runMore.mjs [words in a name]`: the attacks of attacksMore.mjs against the program box in the
// real Electron. It is the app of run.mjs (main.ts) with the other list put in its place; needs desktop/node_modules, no window shows.

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { buildCodeBox } from '../buildCodeBox.mjs';
import { ATTACKS } from './attacksMore.mjs';

const HERE = nodePath.dirname(fileURLToPath(import.meta.url)), only = process.argv[2] ?? 'm: ';
const electron = createRequire(import.meta.url)('electron'), out = mkdtempSync(nodePath.join(tmpdir(), 'code-box-more-'));
const otherList = { name: 'other-list', setup: (at) => { at.onResolve({ filter: /attacks\.mjs$/ }, () => ({ path: nodePath.join(HERE, 'attacksMore.mjs') })); } };
try {
  await Promise.all([
    buildCodeBox(nodePath.join(out, 'walled')), buildCodeBox(nodePath.join(out, 'raw'), { innerWall: false }),
    build({ entryPoints: [nodePath.join(HERE, 'main.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], plugins: [otherList], outfile: nodePath.join(out, 'main.js'), logLevel: 'warning' }),
  ]);
  writeFileSync(nodePath.join(out, 'package.json'), '{"name":"code-box-more","main":"main.js"}');
  const lines = await new Promise((resolve) => {
    const child = spawn(electron, [out, `--user-data-dir=${nodePath.join(out, 'user')}`, out, '0', '1', only], { stdio: ['ignore', 'pipe', 'ignore'] }), end = setTimeout(() => child.kill('SIGKILL'), 240_000);
    let text = '';
    child.stdout.on('data', (piece) => { text += piece; });
    child.on('close', () => { clearTimeout(end); resolve(text.split('\n').filter(line => line.startsWith('@')).map(line => JSON.parse(line.slice(1)))); });
  });
  for (const { answer, graphicsMB, ms, name, peakMB, through } of lines) console.log(`${through.length > 0 ? 'THROUGH' : 'held   '} ${name} | ${String(ms)} ms, ${String(peakMB)} MB, graphics ${String(graphicsMB)} | ${answer ?? ''}${through.length > 0 ? ` | ${through.join('; ')}` : ''}`);
  const silent = ATTACKS.filter(({ name }) => name.includes(only) && !lines.some(line => line.name === name)), through = lines.filter(line => line.through.length > 0).length;
  for (const { name } of silent) console.log(`SILENT  ${name}`);
  console.log(`${String(through)} of ${String(lines.length)} got through or lost honest work, ${String(silent.length)} were not tried`);
  process.exitCode = through > 0 || silent.length > 0 ? 1 : 0;
} finally {
  rmSync(out, { recursive: true, force: true });
}
