/** Starts Electron with nothing in it but the program box, and gives the runner the same port that the Mac app's page has. */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { PROGRAM_BOX_FAILURES, type ProgramBoxFailureCode } from '@/lib/programBoxFailures';

import { ToldFailure } from '../pydesk/deskToolsPort';
import { BOX_OPS, frameReader, packed } from './boxFrames';

type Answer = Awaited<ReturnType<ProgramBoxPort['start']>>;
const HERE = nodePath.dirname(fileURLToPath(import.meta.url));

/** Why the box cannot open from this folder, or null. It asks without Electron's own index, which would fetch what is missing. Electron writes `path.txt` last, when all of it is there. */
export function lacksBox(desktop = nodePath.join(HERE, '..', '..')): string | null {
  try { if (existsSync(nodePath.join(nodePath.dirname(createRequire(nodePath.join(desktop, 'package.json')).resolve('electron/package.json')), 'path.txt'))) return null; } catch { /* Not there at all. */ }
  return 'The box in which the app sets words, brings photos to one look and changes layered files needs Electron, which is not in this folder: run npm --prefix desktop ci once.';
}
/** For tests: false where they may be skipped, which is said aloud. In the gate (it sets GATE_BASE) and in CI a skip on a Mac would pass for a proof, so it throws. */
export function canTestBox(lacks = lacksBox(), platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== 'darwin') { console.warn('SKIPPED: The box is tried only on macOS.'); return false; }
  if (lacks === null) return true;
  if (process.env.GATE_BASE || process.env.CI || process.env.PYDESK_REQUIRED === '1') throw new Error(`${lacks} The gate asks for these tests.`);
  console.warn(`SKIPPED: ${lacks}`);
  return false;
}

export async function openBox(): Promise<{ readonly port: ProgramBoxPort; close(): void }> {
  const lacks = lacksBox();
  if (lacks) throw new ToldFailure(lacks);
  const need = createRequire(nodePath.join(HERE, '..', '..', 'package.json')), electron = need('electron') as unknown as string;
  const { build } = need('esbuild') as typeof import('esbuild'), { buildCodeBox } = await import('../buildCodeBox.mjs') as { buildCodeBox: (outdir: string) => Promise<void> };
  const folder = mkdtempSync(nodePath.join(tmpdir(), 'box-'));
  await Promise.all([
    buildCodeBox(nodePath.join(folder, 'codeBox')),
    build({ entryPoints: [nodePath.join(HERE, 'boxInElectron.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: nodePath.join(folder, 'main.js'), logLevel: 'warning' }),
  ]);
  writeFileSync(nodePath.join(folder, 'package.json'), '{"name":"program-box-alone","main":"main.js"}');
  let waiting: ((answer: Answer) => void) | null = null;
  const tell = (answer: Answer): void => { const take = waiting; waiting = null; take?.(answer); };
  // Its own data folder: the Mac app's profile is never opened.
  const child = spawn(electron, [folder, `--user-data-dir=${nodePath.join(folder, 'data')}`, nodePath.join(folder, 'codeBox')], { stdio: ['pipe', 'pipe', 'pipe'] });
  // Chromium's own remarks start with a bracket; what is left is a fault of ours.
  child.stderr.setEncoding('utf8').on('data', (text: string) => { for (const line of text.split('\n')) if (line.trim() && !line.startsWith('[')) console.error(line); });
  let isOpen: () => void = () => undefined;
  const ready = new Promise<void>((resolve, reject) => { isOpen = resolve; child.once('exit', () => { reject(new Error('Electron ended before the box was open.')); }); });
  child.once('exit', () => tell({ frame: null, failed: 'crashed' }));
  child.stdin.on('error', () => tell({ frame: null, failed: 'crashed' }));
  child.stdout.on('data', frameReader((op, bytes) => {
    if (op === BOX_OPS.ready) { isOpen(); return; }
    const code = new TextDecoder().decode(bytes);
    tell(op === BOX_OPS.frame ? { frame: bytes, failed: null } : { frame: null, failed: PROGRAM_BOX_FAILURES.find((one) => one === code) ?? 'reply' satisfies ProgramBoxFailureCode });
  }));
  await ready;
  const call = (op: number, frame: Uint8Array): Promise<Answer> => new Promise((resolve) => { waiting = resolve; child.stdin.write(packed(op, frame)); });
  return {
    // On a full machine its page may not open at the first try, or at the second.
    port: { start: async (frame) => { let answer = await call(BOX_OPS.start, frame); for (let more = 4; more > 0 && answer.failed === 'unavailable'; more -= 1) answer = await call(BOX_OPS.start, frame); return answer; }, step: (frame) => call(BOX_OPS.step, frame), end: () => { tell({ frame: null, failed: 'cancelled' }); child.stdin.write(packed(BOX_OPS.end)); } },
    close: () => { child.stdin.end(); child.once('exit', () => rmSync(folder, { recursive: true, force: true })); setTimeout(() => child.kill('SIGKILL'), 3000).unref(); },
  };
}
