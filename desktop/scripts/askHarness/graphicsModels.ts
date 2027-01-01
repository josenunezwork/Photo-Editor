/** The app's own models that need the graphics chip, for a process that has no page: a hidden page of Electron runs them (graphicsInElectron.ts). It opens at the first question and ends when nobody has asked for a while. */
import { spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { afterWork } from '../pydesk/workTime';
import { frameReader, packed } from './boxFrames';
import { lacksBox } from './boxPort';
import { GRAPHICS_OPS, type ModelAt } from './graphicsAsked';
import { inTurn } from './largeModels';

export interface GraphicsModel { readonly run: (view: Uint8Array) => Promise<Uint8Array<ArrayBuffer>>; readonly close: () => void }

/** At rest it holds a part of the memory of the graphics chip. */
const REST_MS = 60_000, END_MS = 3000;
/** In work that this Mac could do for it. It starts in two seconds and a view takes less than half of one: what takes that long is not coming. */
const START_MS = 60_000, VIEW_MS = 20_000;
/** This Mac does not run the model, and asking again is no use. */
class NotHere extends Error {}

const PAGE = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'"><script src="runtime.js"></script><script src="page.js"></script>`;
/** The page's own world has no Electron in it: it only gets the port. */
const PRELOAD = `require('electron').ipcRenderer.once('graphics', ({ ports }) => { window.postMessage(null, '*', ports); });`;

interface Opened { readonly ask: (op: number, bytes: Uint8Array) => Promise<Uint8Array<ArrayBuffer>>; readonly child: ChildProcess }

async function openGraphics(model: ModelAt, onGone: () => void): Promise<Opened> {
  const lacks = lacksBox();
  // Electron's own index would fetch what is missing.
  if (lacks) throw new NotHere(lacks);
  const need = createRequire(nodePath.join(import.meta.dirname, '../../package.json')), electron = need('electron') as unknown as string, { build } = need('esbuild') as typeof import('esbuild');
  const folder = mkdtempSync(nodePath.join(tmpdir(), 'graphics-')), of = (name: string): string => nodePath.join(import.meta.dirname, name), to = (name: string): string => nodePath.join(folder, name);
  await Promise.all([
    build({ entryPoints: [of('graphicsPage.ts')], bundle: true, platform: 'browser', format: 'iife', target: 'chrome140', outfile: to('page.js'), logLevel: 'warning', alias: { '@': nodePath.join(import.meta.dirname, '../../../src') } }),
    build({ entryPoints: [of('graphicsInElectron.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: to('main.js'), logLevel: 'warning', logOverride: { 'empty-import-meta': 'silent' } }),
  ]);
  if (model.script) copyFileSync(model.script, to('runtime.js')); else writeFileSync(to('runtime.js'), '');
  for (const [name, text] of [['page.html', PAGE], ['preload.js', PRELOAD], ['package.json', '{"name":"graphics-alone","main":"main.js"}']] as const) writeFileSync(to(name), text);
  const child = spawn(electron, [folder, `--user-data-dir=${to('data')}`, folder], { stdio: ['pipe', 'pipe', 'pipe'] });
  // Chromium's own remarks start with a bracket; what is left is a fault of ours.
  child.stderr.setEncoding('utf8').on('data', (text: string) => { for (const line of text.split('\n')) if (line.trim() && !line.startsWith('[')) console.error(line); });
  const waiting: { readonly done: (bytes: Uint8Array<ArrayBuffer>) => void; readonly fail: (error: Error) => void }[] = [];
  const next = (): Promise<Uint8Array<ArrayBuffer>> => new Promise((done, fail) => { waiting.push({ done, fail }); });
  child.once('exit', () => {
    onGone();
    // A helper of it that stands still keeps the pipes open.
    hold(child, false);
    for (const { fail } of waiting.splice(0)) fail(new Error('The page of the graphics chip ended.'));
    // A helper of Electron may still write there. What stays behind in the temporary folder is no reason to end whoever asked.
    try { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* The system clears it. */ }
  });
  child.stdin.on('error', () => undefined);
  child.stdout.on('data', frameReader((op, bytes) => { const one = waiting.shift(); if (op === GRAPHICS_OPS.failed) one?.fail(new Error(new TextDecoder().decode(bytes))); else one?.done(bytes as Uint8Array<ArrayBuffer>); }));
  /** What does not come in time does not come at all, and nobody waits for it. */
  const inTime = async <T,>(answer: Promise<T>, most: number): Promise<T> => { const stop = afterWork(most, () => { child.kill('SIGKILL'); }); try { return await answer; } finally { stop(); } };
  await inTime(next(), START_MS);
  const ask: Opened['ask'] = (op, bytes) => { const answer = next(); child.stdin.write(packed(op, bytes)); return inTime(answer, op === GRAPHICS_OPS.open ? START_MS : VIEW_MS); };
  // A page that is still there has looked at the files and the chip, and says no.
  try { await ask(GRAPHICS_OPS.open, new TextEncoder().encode(JSON.stringify(model))); } catch (error) { const isEnded = child.exitCode !== null || child.signalCode !== null; child.kill('SIGKILL'); throw isEnded ? error : new NotHere((error as Error).message, { cause: error }); }
  return { ask, child };
}

/** At rest, and once it is gone, it holds up nobody who wants to end. */
function hold(child: ChildProcess, isHeld: boolean): void { const turn = isHeld ? 'ref' : 'unref'; child[turn](); for (const pipe of [child.stdin, child.stdout, child.stderr]) (pipe as unknown as { ref(): void; unref(): void })[turn](); }

export function graphicsModel(model: ModelAt): GraphicsModel {
  let opened: Promise<Opened> | null = null, rest: ReturnType<typeof setTimeout> | undefined;
  const own = { rest: async (): Promise<void> => {
    clearTimeout(rest);
    const one = await opened?.catch(() => null), child = one?.child;
    opened = null;
    if (!one || child?.exitCode !== null || child.signalCode !== null) return;
    hold(child, true);
    await new Promise((gone) => { child.once('exit', gone); setTimeout(() => { child.kill('SIGKILL'); }, END_MS).unref(); child.stdin!.end(); });
  } };
  const ask = async (view: Uint8Array): Promise<Uint8Array<ArrayBuffer>> => {
    clearTimeout(rest);
    const mine = opened ??= openGraphics(model, () => { if (opened === mine) opened = null; }), one = await mine;
    hold(one.child, true);
    try { return await one.ask(GRAPHICS_OPS.view, view); } finally { hold(one.child, false); rest = setTimeout(() => { void own.rest(); }, REST_MS); rest.unref(); }
  };
  return {
    run: (view) => inTurn(own, async () => {
      try { return await ask(view); } catch (error) {
        if (error instanceof NotHere) throw error;
        // It broke off, or lost the chip. A new page gives the same answer.
        await own.rest();
        return ask(view);
      }
    }),
    close: () => { void own.rest(); },
  };
}

/** One page for all who ask in a process, also where the folder of the models is another one later. */
export function graphicsRun(at: () => ModelAt): GraphicsModel['run'] {
  let running: { readonly path: string; readonly model: GraphicsModel } | null = null;
  return (view) => {
    const model = at(), { path } = model.files.at(-1)!;
    if (running?.path !== path) { running?.model.close(); running = { path, model: graphicsModel(model) }; }
    return running.model.run(view);
  };
}
