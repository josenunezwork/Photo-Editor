// `node desktop/scripts/codeBoxAttacks/run.mjs ['words in a name|others']`: the attacks of attacks.mjs against the program box in
// the real Electron, the heavy ones in one process and the light ones in three beside it, about a minute. `programBoxAttacks.heavy.test.ts` runs it in the gate.

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { buildCodeBox } from '../buildCodeBox.mjs';
import { ATTACKS } from './attacks.mjs';

const HERE = nodePath.dirname(fileURLToPath(import.meta.url));
const electron = createRequire(import.meta.url)('electron');
const only = process.argv[2] ?? '-';
const out = mkdtempSync(nodePath.join(tmpdir(), 'code-box-attacks-'));
try {
  await Promise.all([
    buildCodeBox(nodePath.join(out, 'walled')),
    buildCodeBox(nodePath.join(out, 'raw'), { innerWall: false }),
    build({ entryPoints: [nodePath.join(HERE, 'main.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: nodePath.join(out, 'main.js'), logLevel: 'warning' }),
  ]);
  writeFileSync(nodePath.join(out, 'package.json'), '{"name":"code-box-attacks","main":"main.js"}');
  const shares = only === '-' ? ['0', '1', '2', '3'] : ['0'];
  const lines = (await Promise.all(shares.map(share => new Promise((resolve) => {
    const child = spawn(electron, [out, `--user-data-dir=${nodePath.join(out, `user-${share}`)}`, out, share, String(shares.length), only], { stdio: ['ignore', 'pipe', 'ignore'] });
    let text = '';
    const end = setTimeout(() => { text += '\n@{"name":"runner","through":["stood still for 150 s"]}'; child.kill('SIGKILL'); }, 150_000);
    child.stdout.on('data', (piece) => { text += piece; end.refresh(); });
    child.on('exit', () => clearTimeout(end));
    child.on('close', () => resolve(text.split('\n').filter(line => line.startsWith('@')).map(line => JSON.parse(line.slice(1)))));
  })))).flat();
  for (const line of lines) console.log(`${line.through.length > 0 ? 'THROUGH' : 'held   '} ${line.name} | ${String(line.ms)} ms, ${String(line.peakMB)} MB, graphics ${String(line.graphicsMB)} | ${line.answer ?? ''}${line.through.length > 0 ? ` | ${line.through.join('; ')} | ${line.mac ?? 'memory of the Mac not read'}` : ''}`);
  const through = lines.filter(line => line.through.length > 0).length;
  // An app that ended in the middle tells nothing of the attacks after it; they count as not held.
  const silent = ATTACKS.filter(({ name }) => (only === '-' || only.split('|').some(words => name.includes(words))) && !lines.some(line => line.name === name));
  for (const { name } of silent) console.log(`SILENT  ${name}`);
  console.log(`${String(through)} of ${String(lines.length)} got through${silent.length > 0 ? `, ${String(silent.length)} were not tried` : ''}`);
  process.exitCode = through > 0 || silent.length > 0 || lines.length === 0 ? 1 : 0;
} finally {
  rmSync(out, { recursive: true, force: true });
}
