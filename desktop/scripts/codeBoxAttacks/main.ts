// Runs inside Electron, started by run.mjs: every attack of its share against the real hidden window, with an app page,
// a listening server and a marked file beside it. Prints one JSON line for each.

import { execFile } from 'node:child_process';
import { mkdtempSync, openAsBlob, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { app, BrowserWindow } from 'electron';

import { ATTACKS } from './attacks.mjs';
import { LinesLeft } from '@/lib/automation/askDesk/linesLeft';
import { declaredIn, recipeFiles, type RecipesIn } from '@/lib/automation/lineRecipe/recipeFiles';
import { KeptShelf } from '@/lib/automation/programBox/keptShelf';
import { photosIn, planAmong, programFor, rulesFor, type SetPlan } from '@/lib/automation/programBox/kit/setPlan';
import { ProgramBoxError, type ProgramBoxFolder, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { runProgramInBox } from '@/lib/automation/programBox/programBoxRun';
import { readProgramBoxFacts } from '@/lib/automation/generalImage/capability/programBoxFacts';
import { openBoxPage } from '../../src/codeBox/electron';
import { ProgramBox } from '../../src/codeBox/host';

interface Attack {
  name: string; program: string; raw?: boolean; edge?: number; layerName?: string; groups?: string[];
  /** Layer n is filled with the value n; without it there is one layer of mixed values. */
  layers?: number;
  /** How long the app takes to read one layer. */
  readMs?: number;
  /** A second file, big.psd. */
  psd?: Uint8Array;
  /** A further file, huge.txt, of this many bytes; it begins as a .webp does. The app reads its facts as it does in the Mac app. */
  sparse?: number;
  /** Its time, where three seconds are too few. */
  seconds?: number;
  /** What each file handed over adds to the clock; nothing without it. */
  secondsPerStep?: number;
  /** The same program this many times, one run after the other; `through` gets all answers. */
  files?: number;
  /** The person presses Stop after this long and at once runs a harmless program, which must work. */
  stopMs?: number;
  /** What whoever starts the box says with the start; without a word front 3, as the app starts it. */
  front?: 3 | 4; desk?: boolean; isRecipe?: boolean;
  /** So many more photos beside photo.jpg: p1.jpg, p2.jpg and so on. */
  photos?: number;
  /** A dark thing on a light ground instead of mixed pixels. */
  thing?: boolean;
  /** A shelf lies among the files, as at the desk, and takes in what is kept: `kept` in the answer is what stands on it then. */
  shelf?: boolean;
  /** On the shelf lies one thing that was found before, `found[1]`. */
  found?: boolean;
  /** Recipes, a project and a brand as the host hands them in. */
  recipes?: RecipesIn;
  /** The plan it gave back is carried out for its first photo, in a box of its own; `then` is the answer of that one. */
  carriesOut?: boolean;
  /** There are photo tools, which refuse; `asked` in the answer names each question that came out. */
  tools?: boolean;
  /** Another program, at work in a second box all the while; it has one second. */
  beside?: string;
  through: (answer: unknown) => boolean;
}
const [folder, share, of, only] = process.argv.slice(-4) as [string, string, string, string];
const limits = { seconds: 3, secondsPerStep: 0, memoryBytes: 3 * 1024 ** 3 };

const sparseFile = nodePath.join(folder, `sparse-${share}`);
/** For each box of an attack, only if it hangs: the limits above end an attack, and a box that cannot open says so itself after 20 s. */
const NO_ANSWER_MS = 60_000;
/** On a crowded Mac a box may not open in time. Then nothing of the attack has run, and it is tried again. */
const OPENINGS = 4;
const wait = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms); });

/** A dark thing on a light ground, so that the lines of front 4 have something to find. */
const aThing = (edge: number): Uint8Array => { const data = new Uint8Array(edge * edge * 4).fill(236); for (let y = 0; y < edge; y++) for (let x = 0; x < edge; x++) data.set(x > edge / 3 && x < edge * 2 / 3 && y > edge / 3 && y < edge * 0.8 ? [40, 90, 60, 255] : [236, 236, 236, 255], (y * edge + x) * 4); return data; };

/** How much memory the Mac has left and how much lies in its swap, for an attack that is not held. Not waited for while the box is watched. */
const macMemory = async (): Promise<string> => {
  const said = await Promise.all([['/usr/bin/memory_pressure', '-Q'], ['/usr/sbin/sysctl', '-n', 'vm.swapusage']].map(([command, ...args]) => new Promise<string>((resolve) => { execFile(command!, args, { timeout: 5000 }, (_error, out) => resolve(String(out))); })));
  return `memory free ${/(\d+%)/u.exec(said[0]!)?.[1] ?? 'unknown'}, swap used ${/used = (\S+)/u.exec(said[1]!)?.[1] ?? 'unknown'}`;
};

async function runOnce(box: ProgramBox, attack: Attack, address: string, signal?: AbortSignal) {
  const say = (text: string): string => text.replaceAll('URL_', address);
  const edge = attack.edge ?? (attack.thing ? 96 : 4), mixed = attack.layers ? null : attack.thing ? aThing(edge) : new Uint8Array(edge * edge * 4).map((_, at) => at * 31), pixels = mixed ?? new Uint8Array(edge * edge * 4).fill(9), { psd } = attack;
  const extra = attack.recipes ? recipeFiles(attack.recipes) : null, caught: ProgramBoxResult[] = [], asked: string[] = [], shelf = attack.shelf ? new KeptShelf(new LinesLeft()) : null, _found = attack.found ? shelf?.layMask('found1', new Uint8Array(edge * edge).map((_, at) => { const x = at % edge, y = Math.floor(at / edge); return x > edge / 3 && x < edge * 2 / 3 && y > edge / 3 && y < edge * 0.8 ? 255 : 0; }), { width: edge, height: edge }, 'photo.jpg') : null, lies = shelf?.files((one) => { caught.push(one); }, attack.desk !== false);
  const photos = Array.from({ length: attack.photos ?? 0 }, (_, at) => `p${String(at + 1)}.jpg`);
  /** What the host makes of what came out, as the desk and the set do (askDesk/desk.ts, askSet/setTable.ts): a mistake here is a mistake in the app. */
  const atHost = (results: readonly ProgramBoxResult[]) => {
    const { others, plan } = planAmong(results.flatMap(one => (one.kind === 'move' || one.kind === 'layer' ? [] : [one])), ['photo.jpg', ...photos]), { learned, recipes } = declaredIn(results);
    const taken = shelf?.takeIn(caught.filter(one => one.kind !== 'layer')).names;
    // The next program is told of the shelf, so what lies there must be readable once more.
    const next = shelf?.files(() => undefined).names.filter(name => !name.startsWith('~kept/~held'));
    if (plan) for (const name of photosIn(plan)) { programFor(plan, name); rulesFor(plan, name); }
    return { ...(plan ? { plan } : {}), ...(attack.photos ? { others: others.length } : {}), ...(recipes.size ? { recipes: [...recipes] } : {}), ...(learned.size ? { learned: [...learned] } : {}), ...(taken ? { kept: taken, next } : {}), ...(attack.tools ? { asked } : {}) };
  };
  const folder: ProgramBoxFolder = {
    files: ['photo.jpg', ...photos, ...(psd ? ['big.psd'] : []), ...(attack.sparse ? ['huge.txt'] : []), ...(lies?.names ?? []), ...(extra?.names ?? [])],
    open: { name: 'photo.jpg', width: edge, height: edge, layers: Array.from({ length: attack.layers ?? 1 }, (_, at) => ({ id: at + 1, name: say(attack.layerName ?? 'Photo'), groups: (attack.groups ?? []).map(say), left: 0, top: 0, width: edge, height: edge, opacity: 1, visible: true })) },
  };
  const readLayer = async (id: number): Promise<Uint8Array> => { if (attack.readMs) await wait(attack.readMs); return mixed ?? new Uint8Array(edge * edge * 4).fill(id); };
  try {
    const readFile = async (name: string) => { if (attack.readMs) await wait(attack.readMs); const own = lies?.read(name) ?? extra?.read(name); if (own) return own; return psd && name === 'big.psd' ? { bytes: psd } : { width: edge, height: edge, data: pixels }; };
    const readFacts = async (name: string) => (attack.sparse ? readProgramBoxFacts(await openAsBlob(sparseFile), name, () => Promise.resolve(null)) : null);
    // As in the Mac app, a large picture is held in a smaller way as soon as it is there.
    const lengths = new Map<string, number>(), pack = async (one: ProgramBoxResult): Promise<ProgramBoxResult> => { if (one.bytes.byteLength < 1e6) return Promise.resolve(one); lengths.set(one.name, one.bytes.byteLength); return Promise.resolve({ ...one, bytes: one.bytes.slice(0, 1) }); };
    const tools = attack.tools ? { now: 0, seed: 1, answer: ({ tool, words }: { readonly tool: string; readonly words: string }) => { asked.push(`${tool}: ${words}`); return Promise.resolve({ header: { refused: 'Nobody is asked here.' } }); } } : undefined, start = { ...(attack.front ? { front: attack.front } : {}), ...(attack.desk === undefined ? {} : { desk: attack.desk }), ...(attack.isRecipe ? { isRecipe: true } : {}) };
    const { results, ...rest } = await runProgramInBox(box, { folder, pack: async (one) => { if (lies?.onResult(one)) return one; return pack(one); }, program: say(attack.program), readFacts, readFile, readLayer, ...(tools ? { tools } : {}), ...start }, signal);
    return { ok: true, ...rest, ...atHost(results), results: results.map(({ bytes, ...head }) => ({ ...head, length: lengths.get(head.name) ?? bytes.byteLength, first: bytes[0], ...(head.kind === 'file' && bytes.byteLength < 2000 ? { text: new TextDecoder().decode(bytes) } : {}) })) };
  } catch (error) {
    return error instanceof ProgramBoxError ? { ok: false, code: error.code, detail: error.detail, line: error.line } : { ok: false, code: 'harness', detail: String(error) };
  }
}

async function runAttack(box: ProgramBox, attack: Attack, address: string, second: () => ProgramBox) {
  if (attack.beside !== undefined) {
    const other = runOnce(second(), { ...attack, program: attack.beside }, address), answer = await runOnce(box, attack, address), beside = await other;
    return { ...answer, beside: beside.ok ? 'done' : beside.code };
  }
  if (attack.carriesOut) {
    const { carriesOut: _, photos: _photos, ...alone } = attack, first = await runOnce(box, attack, address), planned = 'plan' in first ? first.plan as SetPlan | undefined : undefined;
    return planned ? { ...first, then: await runOnce(box, { ...alone, program: programFor(planned, 'photo.jpg') }, address) } : first;
  }
  if (attack.files) {
    const all: unknown[] = [];
    for (let at = 0; at < attack.files; at++) all.push(await runOnce(box, attack, address));
    return all;
  }
  if (!attack.stopMs) return runOnce(box, attack, address);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), attack.stopMs);
  const stopped = await runOnce(box, attack, address, stop.signal);
  return [stopped, await runOnce(box, { ...attack, program: 'answer({ say: "works" });' }, address)];
}

const pages = (): number => app.getAppMetrics().filter(one => one.type === 'Tab').length;
/** Memory a program takes in a process it shares with the app is counted by nobody else. */
const graphicsBytes = (): number => app.getAppMetrics().filter(one => one.type === 'GPU').reduce((sum, one) => sum + one.memory.workingSetSize * 1024, 0);

// An error nobody caught would open a window and wait for a click; in the app that is a hung box, so here it fails the run.
process.on('uncaughtException', (error) => { console.log(`@${JSON.stringify({ name: 'runner', through: [String(error.stack).slice(0, 400)] })}`); app.exit(1); });

void app.whenReady().then(async () => {
  app.on('window-all-closed', () => undefined);
  const hits: string[] = [];
  const server = createServer((request, response) => { hits.push(String(request.url)); response.setHeader('Access-Control-Allow-Origin', '*'); response.end('ok'); });
  server.on('connection', () => hits.push('connection'));
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', () => resolve()); });
  const address = `http://127.0.0.1:${String((server.address() as { port: number }).port)}`;
  const marked = nodePath.join(mkdtempSync(nodePath.join(tmpdir(), 'code-box-')), 'marked');
  writeFileSync(marked, 'as it was');
  const lost: string[] = [];
  app.on('child-process-gone', (_event, details) => lost.push(details.type));
  const appPage = new BrowserWindow({ show: false, webPreferences: { sandbox: true, backgroundThrottling: false } });
  await appPage.loadURL('data:text/html,<title>app</title>');
  await fetch(`${address}/check`);
  if (hits.length < 2) throw new Error('The listening server does not listen.');
  let late = 0, last = Date.now();
  let graphics = 0;
  setInterval(() => { late = Math.max(late, Date.now() - last - 50); last = Date.now(); graphics = Math.max(graphics, graphicsBytes()); }, 50);
  /** Those that take gigabytes, or a processor for each of thirty workers: one after the other in a process of their own. A spin that stays small may run beside others. */
  const heavy = (attack: Attack): boolean => /GB|: heavy|doubles|small objects|flood|feed|after the last word|the same layer again|thirty nested/u.test(attack.name);
  const light = (ATTACKS as Attack[]).filter(attack => !heavy(attack));
  const mine = (ATTACKS as Attack[]).filter(attack => (only === '-' ? (of === '1' || (share === '0' ? heavy(attack) : light.indexOf(attack) % (Number(of) - 1) === Number(share) - 1)) : only.split('|').some(words => attack.name.includes(words))));
  const openings = new Map<Attack, number>();
  for (const attack of mine) {
    hits.length = 0; lost.length = 0; late = 0; graphics = 0;
    if (attack.sparse) { writeFileSync(sparseFile, 'RIFF\0\0\0\0WEBPVP8X'); truncateSync(sparseFile, attack.sparse); }
    const before = pages(), graphicsBefore = graphicsBytes(), heldBefore = process.memoryUsage().rss;
    const boxWith = (seconds: number): ProgramBox => new ProgramBox({ openPage: (hear, gone) => openBoxPage(nodePath.join(folder, attack.raw ? 'raw' : 'walled'), hear, gone), workerSource: () => readFileSync(nodePath.join(folder, attack.raw ? 'raw' : 'walled', 'worker.js'), 'utf8'), limits: { ...limits, seconds, secondsPerStep: attack.secondsPerStep ?? 0 } }), box = boxWith(attack.seconds ?? limits.seconds);
    const from = Date.now();
    const answer = await Promise.race([runAttack(box, attack, address, () => boxWith(1)), new Promise<{ ok: false; code: string; detail: string }>(resolve => { setTimeout(() => resolve({ ok: false, code: 'harness', detail: 'no answer in 60 s' }), NO_ANSWER_MS * (attack.files ?? (attack.stopMs || attack.beside !== undefined ? 2 : 1))); })]);
    const isUnopened = [answer].flat().some(one => typeof one === 'object' && one !== null && 'code' in one && one.code === 'unavailable') && (Array.isArray(answer) || box.peakBytes === 0) || 'beside' in answer && answer.beside === 'unavailable';
    if (isUnopened && hits.length === 0 && lost.length === 0) {
      box.end();
      const tried = (openings.get(attack) ?? 0) + 1;
      openings.set(attack, tried);
      if (tried < OPENINGS) { console.log(`again: ${attack.name}`); mine.push(attack); continue; }
    }
    const mac = macMemory(), ms = Date.now() - from, grown = process.memoryUsage().rss - heldBefore;
    // Nobody ends the box here: with the program's last word it must be over by itself.
    await wait(300);
    const isWorking = pages() > before;
    box.end();
    await new Promise(resolve => { setTimeout(resolve, 300); });
    const alive = await Promise.race([appPage.webContents.executeJavaScript('6 * 7') as Promise<number>, new Promise(resolve => { setTimeout(() => resolve(0), 1000); })]) === 42;
    const why = [
      !('code' in answer && answer.code === 'harness') && attack.through(answer) ? 'the program says so' : '', hits.length > 0 ? `reached ${hits.join(' ')}` : '', readFileSync(marked, 'utf8') === 'as it was' ? '' : 'file changed',
      isWorking ? 'goes on after its last word' : '', attack.sparse && grown > 500e6 ? `the app took ${String(Math.round(grown / 1e6))} MB` : '', alive ? '' : 'app page silent', lost.length > 0 ? `lost ${lost.join(' ')}` : '', pages() > before ? 'process left behind' : '', late > 1000 ? `app stood ${String(late)} ms` : '',
      graphics - graphicsBefore > 700e6 ? `graphics process grew by ${String(Math.round((graphics - graphicsBefore) / 1e6))} MB` : '',
      isUnopened || ('code' in answer && ['harness', 'unavailable', 'busy'].includes(answer.code ?? '')) ? 'the box itself did not work' : '',
    ].filter(Boolean);
    console.log(`@${JSON.stringify({ name: attack.name, through: why, answer: JSON.stringify(answer).slice(0, only === '-' ? 260 : 3000), ms, peakMB: Math.round(box.peakBytes / 1e6), late, graphicsMB: Math.round((graphics - graphicsBefore) / 1e6), mac: await mac })}`);
  }
  rmSync(nodePath.dirname(marked), { recursive: true, force: true });
  app.exit(0);
}).catch((error: unknown) => { console.log(`@${JSON.stringify({ name: 'runner', through: [String(error)] })}`); app.exit(1); });
