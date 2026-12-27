/**
 * How cleanly the app takes things out, on the device and without a picture engine. By hand:
 *
 *   npx vite-node scripts/score/remove.ts [--half work|count] [--only 3,17] [--pictures FOLDER]
 *
 * Things, cables, dust, stains and words are put into good photos and taken out again with what the app offers for each,
 * and the place is compared with the photo as it was. The last line is one line of JSON.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { prepareMarkRemovalPatch, renderMarkRemovalPatch } from '@/lib/automation/agent/creativePartner/markRemovalPatch';
import { MARK_REMOVAL_INITIAL_PERMILLE, readMarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import { solveMarkedSpotHeal } from '@/lib/automation/generalImage/markedSpotHeal';
import { findCables, snapManualCable } from '@/lib/cables/findCables';
import { removeCables } from '@/lib/cables/removeCables';
import { viewForIdea } from '@/lib/fill/contentAwareFill';
import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';
import { cutOut, layPatch } from '@/lib/hand/patch';
import { evenPoints, type HandPhoto } from '@/lib/hand/snapPath';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { healAlong } from '@/tools/paint/healAlong';
import type { HealRect } from '@/tools/paint/healRect';
import { fillMarkedAreaV1 } from '@/ui/canvas/agent/creativePartnerAreaFill';
import { applySelectionFill, prepareSelectionFill } from '@/ui/canvas/pixelOps/selectionFill';
import { runSelectionFillWorker } from '@/ui/canvas/pixelOps/selectionFillWorkerHost';
import type { SelectionFillKind } from '@/ui/canvas/pixelOps/selectionFillWorkerProtocol';
import { saveHandImage } from '../hand/io';
import { CASES } from './removeCases';
import { faultsOf, type Faults } from './removeMeasure';
import { randomFrom, sceneOf, type Box, type RemoveCase, type Scene } from './removeScene';

/** The bar, set by looking at twenty results from bad to good before the first count (see `faultsOf`). */
const BAR: { readonly [K in keyof Faults]: number } = { light: 11, scrap: 22, left: 7, broken: 0.34, invented: 0.45, seam: 9, texture: 1, repeated: 0.12 };

const WASM = fileURLToPath(new URL('../../native/fill-wasm/fill.wasm', import.meta.url));
const webFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => (String(input instanceof Request ? input.url : input).endsWith('fill.wasm') ? new Response(readFileSync(WASM)) : webFetch(input, init));

/** The fill's own worker, run right here: it is given a `self` to listen and answer on. */
interface Page { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void }
const page: Page = { onmessage: null, postMessage: () => undefined };
Object.assign(globalThis, { self: page });
await import('@/ui/canvas/pixelOps/selectionFill.worker');
/** A fill's memory goes with its worker in the app. Here it has to be let go, or a later fill gets none. */
setFlagsFromString('--expose-gc');
const letGo = runInNewContext('gc') as () => void;
/** One after the other: the healing brush sends several at once, each to a worker of its own. */
let turn: Promise<unknown> = Promise.resolve();
function fillWorker(): Worker {
  const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, onmessageerror: null, terminate: () => undefined, postMessage: (data: unknown) => {
    turn = turn.then(() => new Promise<void>((resolve) => {
      letGo();
      page.postMessage = (answer) => { worker.onmessage?.({ data: answer }); if ((answer as { kind: string }).kind !== 'progress') resolve(); };
      page.onmessage?.({ data });
    }));
  } };
  return worker as unknown as Worker;
}

/** What a person marks: the thing with all of its shadow that shows, a little wider, by an unsteady hand. */
function roughMark({ mark, box, way, radius, truth: { width, height } }: Scene, seed: number): { readonly hole: Uint8Array; readonly box: Box } {
  const long = Math.max(box.x1 - box.x0, box.y1 - box.y0), f = Math.max(1, way.length ? radius / 3 : long / 200), margin = (way.length ? radius + 4 : Math.max(6, 0.035 * long)) / f, random = randomFrom(seed + 99);
  const pad = Math.ceil(2 * margin) + 2, w = Math.ceil((box.x1 - box.x0) / f) + 2 * pad, h = Math.ceil((box.y1 - box.y0) / f) + 2 * pad;
  const seen = new Uint8Array(w * h);
  for (let y = box.y0; y < box.y1; y += 1) for (let x = box.x0; x < box.x1; x += 1) if (mark[y * width + x]! > 0.07) seen[(Math.floor((y - box.y0) / f) + pad) * w + Math.floor((x - box.x0) / f) + pad] = 1;
  const waves = Array.from({ length: 6 }, () => [(random() - 0.5) * 0.12, (random() - 0.5) * 0.12, random() * 6.3] as const), near = new Float32Array(w * h).fill(Infinity), reach = Math.ceil(1.8 * margin);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (seen[y * w + x] && !(seen[y * w + x - 1] && seen[y * w + x + 1] && seen[(y - 1) * w + x] && seen[(y + 1) * w + x])) {
    for (let v = -reach; v <= reach; v += 1) for (let u = -reach; u <= reach; u += 1) { const q = (y + v) * w + x + u; if (q >= 0 && q < near.length && x + u >= 0 && x + u < w) near[q] = Math.min(near[q]!, Math.hypot(u, v)); }
  }
  const depth = (x: number, y: number): number => {
    const p = Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x));
    let wobble = 0;
    for (const [a, b, c] of waves) wobble += Math.sin(a * x + b * y + c) / 6;
    return seen[p] ? 3 : Math.min(3, Math.max(-3, margin * (1.1 + 0.9 * wobble) - near[p]!));
  };
  const hole = new Uint8Array(width * height), out: Box = { x0: width, y0: height, x1: 0, y1: 0 };
  for (let y = Math.max(0, Math.floor(box.y0 - pad * f)); y < Math.min(height, box.y1 + pad * f); y += 1) for (let x = Math.max(0, Math.floor(box.x0 - pad * f)); x < Math.min(width, box.x1 + pad * f); x += 1) {
    const u = (x + 0.5 - box.x0) / f + pad - 0.5, v = (y + 0.5 - box.y0) / f + pad - 0.5, i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j;
    if ((depth(i, j) * (1 - s) + depth(i + 1, j) * s) * (1 - t) + (depth(i, j + 1) * (1 - s) + depth(i + 1, j + 1) * s) * t <= 0) continue;
    hole[y * width + x] = 1;
    out.x0 = Math.min(out.x0, x); out.x1 = Math.max(out.x1, x + 1); out.y0 = Math.min(out.y0, y); out.y1 = Math.max(out.y1, y + 1);
  }
  return { hole, box: out };
}

const bytes = (photo: HandPhoto): Uint8Array => new Uint8Array(photo.data.buffer, photo.data.byteOffset, photo.data.byteLength);
const { signal } = new AbortController();
interface Done { readonly photo: HandPhoto | null; readonly how: string }

/** Lasso, then Content-Aware Fill. */
async function byFill({ damaged }: Scene, hole: Uint8Array): Promise<Done> {
  const { width, height } = damaged, selection = createSelectionFromNormalizedMask(width, height, Float32Array.from(hole));
  const prepared = prepareSelectionFill(createRasterLayer({ name: '', width, height }), { width, height, data: bytes(damaged) }, selection, 'texture');
  if ('skip' in prepared) return { photo: null, how: prepared.skip.message };
  const wants = viewForIdea({ ...prepared.region, width: prepared.region.w, height: prepared.region.h, data: prepared.pixels }, prepared.state) !== null;
  const outcome = await runSelectionFillWorker(fillWorker, prepared, { signal });
  if (outcome.kind !== 'ok') return { photo: null, how: outcome.kind === 'failed' ? outcome.reason : outcome.kind };
  const { output, rect } = applySelectionFill(prepared, outcome.pixels), photo = { ...damaged, data: damaged.data.slice() };
  layPatch(photo, { rect, data: new Uint8ClampedArray(output.buffer) });
  return { photo, how: wants ? 'fill, would ask for its model' : 'fill' };
}

/** Brush in Ask, then words. */
async function byAsk({ damaged }: Scene, hole: Uint8Array, words: string): Promise<Done> {
  const { width, height } = damaged, request = readMarkRemovalRequest(words, { markedArea: true });
  if (!request?.supported) return { photo: null, how: `Ask does not take “${words}” for a removal on the device` };
  const area = hole.map((v) => v * 255), source = { width, height, rgba: bytes(damaged).slice() };
  const lifted = prepareMarkRemovalPatch(source, request, area), patch = lifted ?? (request.red || request.corner ? null : await fillMarkedAreaV1({ width, height, data: bytes(damaged) }, area, signal, fillWorker));
  if (!patch) return { photo: null, how: 'Ask found nothing to take out' };
  const photo = { ...damaged, data: damaged.data.slice() };
  layPatch(photo, { rect: { x: patch.x, y: patch.y, w: patch.width, h: patch.height }, data: new Uint8ClampedArray(renderMarkRemovalPatch(patch, MARK_REMOVAL_INITIAL_PERMILLE)) });
  return { photo, how: lifted ? 'ask, mark lifted off its ground' : 'ask, area filled' };
}

/** Find Cables: a line it does not find is drawn along by hand, as its window asks. */
async function byCables({ damaged, way }: Scene, seed: number): Promise<Done> {
  const reach = Math.max(damaged.width, damaged.height) / 150, isOn = (x: number, y: number) => way.some((p, k) => {
    const q = way[k + 1] ?? p, dx = q.x - p.x, dy = q.y - p.y, t = Math.min(1, Math.max(0, ((x - p.x) * dx + (y - p.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - p.x - t * dx, y - p.y - t * dy) < reach;
  });
  const found = findCables(damaged).finds.filter(({ points }) => points.filter(({ x, y }) => isOn(x, y)).length > 0.8 * points.length), random = randomFrom(seed);
  const covered = way.filter((p) => found.some(({ points }) => points.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 4 * reach))).length / way.length;
  const drawn = covered > 0.85 ? null : snapManualCable(damaged, way.filter((_, k) => k % 5 === 0).map((p) => ({ x: p.x + (random() - 0.5) * reach * 0.6, y: p.y + (random() - 0.5) * reach * 0.6 })), 'drawn');
  const cables = drawn ? [drawn] : found;
  if (cables.length === 0) return { photo: null, how: 'cable not found' };
  const patches = await removeCables(damaged, cables, { signal, native: await loadTextureFillWasm() });
  if (!patches?.length) return { photo: null, how: 'cable not removed' };
  const photo = { ...damaged, data: damaged.data.slice() };
  for (const { rect, after } of patches) layPatch(photo, { rect, data: new Uint8ClampedArray(after) });
  return { photo, how: drawn ? 'cable drawn along' : 'cable found' };
}

/** A click on each spot. */
function bySpots({ damaged, way, radius }: Scene): Done {
  const { patches, components } = solveMarkedSpotHeal({ size: damaged, points: way.map(({ x, y }) => ({ x: Math.round(x), y: Math.round(y), radius: Math.min(48, Math.ceil(radius * 1.5)) })), coverageAt: () => 1, readRegion: (rect) => new Uint8Array(cutOut(damaged, rect)) });
  if (!patches) return { photo: null, how: `spots: ${components.find(({ status }) => status === 'refused')?.reason}` };
  const photo = { ...damaged, data: damaged.data.slice() };
  for (const { x, y, w, h, rgba } of patches) layPatch(photo, { rect: { x, y, w, h }, data: new Uint8ClampedArray(rgba) });
  return { photo, how: 'spots' };
}

/** One drag of the Healing Brush, quicker than its dabs. */
async function byBrush({ damaged, way, radius }: Scene): Promise<Done> {
  // A pointer tells of itself every few pixels.
  const [first, ...rest] = evenPoints(way, 4, false).map(({ x, y }) => ({ x, y }));
  const ring = { radius: Math.ceil(radius * 1.6 + 6), kept: [], start: null, clicked: false, poor: true }, asked = {
    size: damaged, signal, strengthAt: () => 1, read: (rect: HealRect) => ({ width: rect.w, height: rect.h, data: new Uint8Array(cutOut(damaged, rect)) }),
    fill: async (region: HealRect, pixels: Uint8ClampedArray<ArrayBuffer>, state: Uint8Array, kind: SelectionFillKind) => { const outcome = await runSelectionFillWorker(fillWorker, { kind, region, pixels, state: state.slice() }, { signal }); return outcome.kind === 'ok' ? outcome.pixels : null; },
  };
  // It is asked when the pointer comes up, and once more when the dabs are through.
  const repair = await healAlong({ ...ring, way: [first!], searched: false }, { ...asked, rest }) ?? await healAlong({ ...ring, way: [first!, ...rest], searched: true }, { ...asked, rest: rest.slice(-1) });
  if (!repair) return { photo: null, how: 'the brush found nothing that fits' };
  const photo = { ...damaged, data: damaged.data.slice() };
  layPatch(photo, { rect: repair.rect, data: new Uint8ClampedArray(repair.healed) });
  return { photo, how: 'brush' };
}

interface Outcome { readonly n: number; readonly one: RemoveCase; readonly verdict: 'right' | 'wrong' | 'stopped'; readonly how: string; readonly faults: Faults | null; readonly over: readonly string[]; readonly ms: number }

async function run(n: number, one: RemoveCase, pictures: string | null): Promise<Outcome> {
  const scene = await sceneOf(one, n), { hole, box } = roughMark(scene, n), start = performance.now();
  const done = one.ask ? await byAsk(scene, hole, one.ask) : one.thing === 'cable' ? await byCables(scene, n) : one.thing === 'dust' ? bySpots(scene) : one.thing === 'ring' || one.thing === 'scratch' ? await byBrush(scene) : await byFill(scene, hole);
  const ms = Math.round(performance.now() - start), faults = done.photo && faultsOf(scene.truth, done.photo, hole, box);
  const over = faults ? (Object.keys(BAR) as (keyof Faults)[]).filter((key) => Math.abs(faults[key]) > BAR[key]) : [];
  if (pictures) await picture(join(pictures, `${String(n).padStart(2, '0')}.jpg`), scene, done.photo ?? scene.damaged, hole, box);
  return { n, one, verdict: !faults ? 'stopped' : over.length ? 'wrong' : 'right', how: done.how, faults, over, ms };
}

/** The damage with the mark around it, the result, and the photo as it was. */
async function picture(file: string, { truth, damaged }: Scene, result: HandPhoto, hole: Uint8Array, box: Box): Promise<void> {
  const pad = Math.round(30 + 0.35 * Math.max(box.x1 - box.x0, box.y1 - box.y0)), x0 = Math.max(0, box.x0 - pad), y0 = Math.max(0, box.y0 - pad), w = Math.min(truth.width, box.x1 + pad) - x0, h = Math.min(truth.height, box.y1 + pad) - y0;
  const by = Math.max(w, h) / 620, pw = Math.floor(w / by), ph = Math.floor(h / by), n = Math.max(1, Math.round(by)), out = new Uint8ClampedArray((3 * pw + 16) * ph * 4).fill(255);
  [damaged, result, truth].forEach((photo, k) => {
    for (let y = 0; y < ph; y += 1) for (let x = 0; x < pw; x += 1) {
      const sx = x0 + Math.floor(x * by), sy = y0 + Math.floor(y * by), to = (y * (3 * pw + 16) + k * (pw + 8) + x) * 4, sum = [0, 0, 0];
      let count = 0;
      for (let v = 0; v < n; v += 1) for (let u = 0; u < n; u += 1) if (sx + u < photo.width && sy + v < photo.height) { count += 1; for (let c = 0; c < 3; c += 1) sum[c]! += photo.data[((sy + v) * photo.width + sx + u) * 4 + c]!; }
      const at = (dx: number, dy: number) => hole[Math.min(photo.height - 1, sy + Math.round(dy * by)) * photo.width + Math.min(photo.width - 1, sx + Math.round(dx * by))];
      const isRim = k === 0 && at(0, 0) !== undefined && (at(0, 0) !== at(1, 0) || at(0, 0) !== at(0, 1));
      for (let c = 0; c < 3; c += 1) out[to + c] = isRim ? 255 : sum[c]! / count;
    }
  });
  await saveHandImage(file, 3 * pw + 16, ph, out, { quality: 88 });
}

const args = process.argv.slice(2), value = (name: string): string | null => { const k = args.indexOf(name); return k < 0 ? null : args[k + 1] ?? null; };
const only = value('--only')?.split(',').map(Number), half = value('--half'), PARTS = Number(value('--parts') ?? 14), pictures = value('--pictures'), part = value('--part');
if (pictures) mkdirSync(pictures, { recursive: true });
const chosen = CASES.map((one, n) => ({ n, one })).filter(({ n, one }) => (!only || only.includes(n)) && (!half || one.half === half));
if (part) {
  // Dear cases first, each to the part with the least to do.
  const loads = Array.from({ length: PARTS }, () => 0), cost = ({ large, share, thing }: RemoveCase) => (large ? 8 + 60 * (share ?? 0) : 2) + (thing === 'cable' ? 6 : 0);
  for (const { n, one } of [...chosen].sort((a, b) => cost(b.one) - cost(a.one))) {
    const mine = loads.indexOf(Math.min(...loads));
    loads[mine] = loads[mine]! + cost(one);
    if (mine !== Number(part)) continue;
    const outcome = await run(n, one, pictures).catch((error: unknown): Outcome => ({ n, one, verdict: 'stopped', how: `failed: ${String(error)}`, faults: null, over: [], ms: 0 }));
    console.log(JSON.stringify(outcome));
  }
} else {
  const outcomes = (await Promise.all(Array.from({ length: PARTS }, (_, k) => new Promise<Outcome[]>((resolve, reject) => {
    let text = '';
    const child = spawn('npx', ['vite-node', fileURLToPath(import.meta.url), '--', ...args, '--part', String(k)], { stdio: ['ignore', 'pipe', 'inherit'] });
    child.stdout.on('data', (chunk: Buffer) => { text += chunk.toString(); });
    child.on('close', (code) => { if (code) reject(new Error(`Part ${k} ended with ${code}.`)); else resolve(text.trim().split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Outcome)); });
  })))).flat().sort((a, b) => a.n - b.n);
  for (const { n, one, verdict, how, faults, over, ms } of outcomes) {
    console.log([String(n).padStart(2), verdict.padEnd(7), one.half, one.thing, one.ground, one.large ? '24 MP' : '', `${((one.share ?? 0) * 100).toFixed(0)}%`, how, faults ? Object.entries(faults).map(([key, v]) => `${over.includes(key) ? '*' : ''}${key} ${v.toFixed(2)}`).join(' ') : '', `${ms} ms`].join(' | '));
  }
  const count = (list: readonly Outcome[]) => ({ of: list.length, right: list.filter(({ verdict }) => verdict === 'right').length, wrong: list.filter(({ verdict }) => verdict === 'wrong').length, stopped: list.filter(({ verdict }) => verdict === 'stopped').length });
  const kinds = [...new Set(outcomes.map(({ one }) => one.half))].map((name) => [name, count(outcomes.filter(({ one }) => one.half === name))] as const);
  console.log(JSON.stringify({ area: 'remove', ...count(outcomes), halves: Object.fromEntries(kinds) }));
}
