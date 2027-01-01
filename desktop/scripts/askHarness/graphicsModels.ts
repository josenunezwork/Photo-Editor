/** The app's own models that need the graphics chip, for a process that has no page: a hidden page of Electron runs them (graphicsInElectron.ts). It opens at the first question and ends when nobody has asked for a while. */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { frameReader, packed } from './boxFrames';

/** `open`: the model as JSON, then each `view` as bytes; one answer for each. */
export const GRAPHICS_OPS = { open: 1, view: 2, made: 3, failed: 4, ready: 5 } as const;
export interface ModelAt { readonly path: string; readonly byteLength: number; readonly sha256: string }
export interface GraphicsModel { readonly run: (view: Uint8Array) => Promise<Uint8Array<ArrayBuffer>>; readonly close: () => void }

/** It holds a part of the memory of the graphics chip. A view takes a tenth of a second; one that takes that long is not coming. */
const REST_MS = 60_000, START_MS = 60_000, VIEW_MS = 20_000;

const PAGE = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'"><script src="page.js"></script>`;
/** The page's own world has no Electron in it: it only gets the port. */
const PRELOAD = `require('electron').ipcRenderer.once('graphics', ({ ports }) => { window.postMessage(null, '*', ports); });`;

interface Opened { readonly ask: (op: number, bytes: Uint8Array) => Promise<Uint8Array<ArrayBuffer>>; readonly child: ChildProcess }

async function openGraphics(model: ModelAt, onGone: () => void): Promise<Opened> {
  const need = createRequire(nodePath.join(import.meta.dirname, '../../package.json')), electron = need('electron') as unknown as string, { build } = need('esbuild') as typeof import('esbuild');
  const folder = mkdtempSync(nodePath.join(tmpdir(), 'graphics-')), of = (name: string): string => nodePath.join(import.meta.dirname, name), to = (name: string): string => nodePath.join(folder, name);
  await Promise.all([
    build({ entryPoints: [of('graphicsPage.ts')], bundle: true, platform: 'browser', format: 'iife', target: 'chrome140', outfile: to('page.js'), logLevel: 'warning', alias: { '@': nodePath.join(import.meta.dirname, '../../../src') } }),
    build({ entryPoints: [of('graphicsInElectron.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: to('main.js'), logLevel: 'warning', logOverride: { 'empty-import-meta': 'silent' } }),
  ]);
  for (const [name, text] of [['page.html', PAGE], ['preload.js', PRELOAD], ['package.json', '{"name":"graphics-alone","main":"main.js"}']] as const) writeFileSync(to(name), text);
  const child = spawn(electron, [folder, `--user-data-dir=${to('data')}`, folder], { stdio: ['pipe', 'pipe', 'pipe'] });
  // Chromium's own remarks start with a bracket; what is left is a fault of ours.
  child.stderr.setEncoding('utf8').on('data', (text: string) => { for (const line of text.split('\n')) if (line.trim() && !line.startsWith('[')) console.error(line); });
  const waiting: { readonly done: (bytes: Uint8Array<ArrayBuffer>) => void; readonly fail: (error: Error) => void }[] = [];
  const next = (): Promise<Uint8Array<ArrayBuffer>> => new Promise((done, fail) => { waiting.push({ done, fail }); });
  child.once('exit', () => {
    onGone();
    for (const { fail } of waiting.splice(0)) fail(new Error('The page of the graphics chip ended.'));
    // A helper of Electron may still write there. What stays behind in the temporary folder is no reason to end whoever asked.
    try { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* The system clears it. */ }
  });
  child.stdin.on('error', () => undefined);
  child.stdout.on('data', frameReader((op, bytes) => { const one = waiting.shift(); if (op === GRAPHICS_OPS.failed) one?.fail(new Error(new TextDecoder().decode(bytes))); else one?.done(bytes as Uint8Array<ArrayBuffer>); }));
  /** What does not come in time does not come at all, and nobody waits for it. */
  const inTime = async <T,>(answer: Promise<T>, most: number): Promise<T> => { const late = setTimeout(() => { child.kill('SIGKILL'); }, most); try { return await answer; } finally { clearTimeout(late); } };
  await inTime(next(), START_MS);
  const ask: Opened['ask'] = (op, bytes) => { const answer = next(); child.stdin.write(packed(op, bytes)); return inTime(answer, op === GRAPHICS_OPS.open ? START_MS : VIEW_MS); };
  try { await ask(GRAPHICS_OPS.open, new TextEncoder().encode(JSON.stringify(model))); } catch (error) { child.kill('SIGKILL'); throw error; }
  return { ask, child };
}

export function graphicsModel(model: ModelAt): GraphicsModel {
  let opened: Promise<Opened> | null = null, rest: ReturnType<typeof setTimeout> | undefined, asked = 0;
  const close = (): void => { clearTimeout(rest); const one = opened; opened = null; void one?.then(({ child }) => { child.stdin!.end(); }, () => undefined); };
  /** At rest it holds up nobody who wants to end. */
  const hold = ({ child }: Opened, isHeld: boolean): void => { const turn = isHeld ? 'ref' : 'unref'; child[turn](); for (const pipe of [child.stdin, child.stdout, child.stderr]) (pipe as unknown as { ref(): void; unref(): void })[turn](); };
  return {
    run: async (view) => {
      clearTimeout(rest);
      const mine = opened ??= openGraphics(model, () => { if (opened === mine) opened = null; }), one = await mine;
      asked += 1; hold(one, true);
      try { return await one.ask(GRAPHICS_OPS.view, view); } finally { asked -= 1; if (!asked) { hold(one, false); clearTimeout(rest); rest = setTimeout(close, REST_MS); rest.unref(); } }
    },
    close,
  };
}
