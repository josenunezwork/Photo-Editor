/** Takes one thing out with the app's own functions, as its tools call them. Used by `remove.ts`. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { prepareMarkRemovalPatch, renderMarkRemovalPatch } from '@/lib/automation/agent/creativePartner/markRemovalPatch';
import { MARK_REMOVAL_INITIAL_PERMILLE, readMarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import { solveMarkedSpotHeal } from '@/lib/automation/generalImage/markedSpotHeal';
import { findCables, snapManualCable } from '@/lib/cables/findCables';
import { removeCables } from '@/lib/cables/removeCables';
import { viewForIdea } from '@/lib/fill/contentAwareFill';
import { widerCoverage } from '@/lib/fill/widerHole';
import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';
import { fillsLarge } from '@/lib/segmentation/largeFillChoice';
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
import { randomFrom, type RemoveCase, type Scene } from './removeScene';

const WASM = fileURLToPath(new URL('../../native/fill-wasm/fill.wasm', import.meta.url));
/** The fill's own module is the only thing to be had: nothing here goes out. */
globalThis.fetch = (input) => (String(input instanceof Request ? input.url : input).endsWith('fill.wasm') ? Promise.resolve(new Response(readFileSync(WASM))) : Promise.reject(new Error('The score is offline.')));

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
  // A fill that is ended while it waits for a model makes room for the next one.
  let isEnded = false, end = (): void => { isEnded = true; };
  const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, onmessageerror: null, terminate: () => { end(); }, postMessage: (data: unknown) => {
    if (['idea', 'other'].includes((data as { kind: string }).kind)) { page.onmessage?.({ data }); return; }
    turn = turn.then(() => new Promise<void>((resolve) => {
      if (isEnded) { resolve(); return; }
      end = resolve;
      letGo();
      page.postMessage = (answer) => { worker.onmessage?.({ data: answer }); if (!['progress', 'view', 'compare'].includes((answer as { kind: string }).kind)) resolve(); };
      page.onmessage?.({ data });
    }));
  } };
  return worker as unknown as Worker;
}

const bytes = (photo: HandPhoto): Uint8Array => new Uint8Array(photo.data.buffer, photo.data.byteOffset, photo.data.byteLength);
const { signal } = new AbortController();
export interface Done { readonly photo: HandPhoto | null; readonly how: string }

/** Lasso, then Content-Aware Fill. */
async function byFill({ damaged }: Scene, hole: Uint8Array): Promise<Done> {
  const { width, height } = damaged, selection = createSelectionFromNormalizedMask(width, height, Float32Array.from(hole));
  const prepared = prepareSelectionFill(createRasterLayer({ name: '', width, height }), { width, height, data: bytes(damaged) }, selection, 'texture');
  if ('skip' in prepared) return { photo: null, how: prepared.skip.message };
  const wants = viewForIdea({ ...prepared.region, width: prepared.region.w, height: prepared.region.h, data: prepared.pixels }, prepared.state) !== null;
  const outcome = await runSelectionFillWorker(fillWorker, prepared, { signal, isRough: true, idea: 'if-here' });
  if (outcome.kind !== 'ok') return { photo: null, how: outcome.kind === 'failed' ? outcome.reason : outcome.kind };
  const { output, rect } = applySelectionFill(outcome.hole ? widerCoverage(prepared, outcome.hole) : prepared, outcome.pixels), photo = { ...damaged, data: damaged.data.slice() };
  layPatch(photo, { rect, data: new Uint8ClampedArray(output.buffer) });
  return { photo, how: fillsLarge() ? 'large fill' : wants ? 'fill, would ask for its model' : 'fill' };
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

/** With what the app offers for it. */
export async function takeOut(one: RemoveCase, scene: Scene, hole: Uint8Array, seed: number): Promise<Done> {
  if (one.ask) return byAsk(scene, hole, one.ask);
  if (one.thing === 'cable') return byCables(scene, seed);
  if (one.thing === 'dust') return bySpots(scene);
  return one.thing === 'ring' || one.thing === 'scratch' ? byBrush(scene) : byFill(scene, hole);
}
