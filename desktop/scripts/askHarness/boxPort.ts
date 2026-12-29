/** Starts Electron with nothing in it but the program box, and gives the runner the same port that the Mac app's page has. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ProgramBoxPort } from '@/lib/automation/generalImage/capability/programBoxRun';
import { PROGRAM_BOX_FAILURES, type ProgramBoxFailureCode } from '@/lib/platform/host/programBoxFailures';

import { BOX_OPS, frameReader, packed } from './boxFrames';

type Answer = Awaited<ReturnType<ProgramBoxPort['start']>>;
const HERE = nodePath.dirname(fileURLToPath(import.meta.url));

export async function openBox(): Promise<{ readonly port: ProgramBoxPort; close(): void }> {
  const need = createRequire(nodePath.join(HERE, '..', '..', 'package.json')), electron = need('electron') as unknown as string;
  const { build } = need('esbuild') as typeof import('esbuild'), { buildCodeBox } = await import('../buildCodeBox.mjs') as { buildCodeBox: (outdir: string) => Promise<void> };
  const folder = mkdtempSync(nodePath.join(tmpdir(), 'box-')), address = nodePath.join(folder, 's');
  await Promise.all([
    buildCodeBox(nodePath.join(folder, 'codeBox')),
    build({ entryPoints: [nodePath.join(HERE, 'boxInElectron.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: nodePath.join(folder, 'main.js'), logLevel: 'warning' }),
  ]);
  writeFileSync(nodePath.join(folder, 'package.json'), '{"name":"program-box-alone","main":"main.js"}');
  let waiting: ((answer: Answer) => void) | null = null, socket: Socket | null = null;
  const tell = (answer: Answer): void => { const take = waiting; waiting = null; take?.(answer); };
  const server = createServer();
  const opened = new Promise<Socket>((resolve) => { server.once('connection', resolve); });
  server.listen(address);
  // Its own data folder: the Mac app's profile is never opened.
  const child = spawn(electron, [folder, `--user-data-dir=${nodePath.join(folder, 'data')}`, nodePath.join(folder, 'codeBox'), address], { stdio: ['ignore', 'ignore', 'inherit'] });
  const lost = new Promise<never>((_, reject) => { child.once('exit', () => { reject(new Error('Electron ended before the box was open.')); }); });
  socket = await Promise.race([opened, lost]);
  lost.catch(() => undefined);
  child.once('exit', () => tell({ frame: null, failed: 'crashed' }));
  socket.on('error', () => tell({ frame: null, failed: 'crashed' }));
  socket.on('data', frameReader((op, bytes) => {
    const code = new TextDecoder().decode(bytes);
    tell(op === BOX_OPS.frame ? { frame: bytes, failed: null } : { frame: null, failed: PROGRAM_BOX_FAILURES.find((one) => one === code) ?? 'reply' satisfies ProgramBoxFailureCode });
  }));
  const call = (op: number, frame: Uint8Array): Promise<Answer> => new Promise((resolve) => { waiting = resolve; socket.write(packed(op, frame)); });
  return {
    port: { start: (frame) => call(BOX_OPS.start, frame), step: (frame) => call(BOX_OPS.step, frame), end: () => { tell({ frame: null, failed: 'cancelled' }); socket.write(packed(BOX_OPS.end)); } },
    close: () => { socket.end(); server.close(); child.once('exit', () => rmSync(folder, { recursive: true, force: true })); setTimeout(() => child.kill('SIGKILL'), 3000).unref(); },
  };
}
