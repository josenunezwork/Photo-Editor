/**
 * How cleanly the app takes things out, on the device and without a picture engine. By hand:
 *
 *   npx vite-node scripts/score/remove.ts [--half work|count|careless-work|careless-count|careless-new|sealed|careless-sealed|rough-sealed] [--strict] [--only 3,17] [--pictures FOLDER] [--large] [--finder] [--url http://127.0.0.1:5173/]
 *
 * `--large`: as for a person who has downloaded the large fill model, `--finder`: the object finder; the dev server has to run.
 *
 * Things, cables, dust, stains and words are put into good photos and taken out again with what the app offers for each,
 * and the place is compared with the photo as it was. The last line is one line of JSON.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HandPhoto } from '@/lib/hand/snapPath';
import { saveHandImage } from '../hand/io';
import { CASES } from './removeCases';
import { askFinderAt, askLargeFillAt, serveModels } from './removeLarge.testkit';
import { faultsOf, type Faults } from './removeMeasure';
import { roughMark, sceneOf, type Box, type RemoveCase, type Scene } from './removeScene';
import { takeOut } from './removeWays.testkit';

/** The bar, set by looking at twenty results from bad to good before the first count (see `faultsOf`). */
const BAR: { readonly [K in keyof Faults]: number } = { light: 11, scrap: 22, left: 7, broken: 0.34, invented: 0.45, seam: 9, texture: 1, repeated: 0.12, outside: 0.01 };

/** What a careless mark can give at best: the ground where it was marked, and outside of it no more than what was left out. */
function bestOf({ truth, damaged }: Scene, result: HandPhoto, hole: Uint8Array): HandPhoto {
  const data = truth.data.slice(), off = (photo: HandPhoto, p: number): number => Math.abs(photo.data[p]! - truth.data[p]!) + Math.abs(photo.data[p + 1]! - truth.data[p + 1]!) + Math.abs(photo.data[p + 2]! - truth.data[p + 2]!);
  for (let p = 0; p < data.length; p += 4) if (!hole[p >> 2]) { const from = off(result, p) <= off(damaged, p) ? result : damaged; for (let c = 0; c < 3; c += 1) data[p + c] = from.data[p + c]!; }
  return { ...truth, data };
}

/** Whether a person would see that something was taken off the thing beside it. */
function isNeighborHurt({ damaged, kept, mark }: Scene, result: HandPhoto, whole: Uint8Array): boolean {
  let all = 0, hurt = 0;
  kept?.forEach((hides, p) => {
    if (hides < 0.9 || mark[p]! > 0.004 || whole[p]) return;
    all += 1;
    if ([0, 1, 2].some((c) => Math.abs(result.data[p * 4 + c]! - damaged.data[p * 4 + c]!) > 12)) hurt += 1;
  });
  return hurt > 0.01 * all;
}

interface Outcome { readonly n: number; readonly one: RemoveCase; readonly verdict: 'right' | 'wrong' | 'stopped'; readonly how: string; readonly faults: Faults | null; readonly over: readonly string[]; readonly ms: number }

async function run(n: number, one: RemoveCase, pictures: string | null): Promise<Outcome> {
  const scene = await sceneOf(one, n), { hole, box } = roughMark(scene, n), start = performance.now();
  const done = await takeOut(one, scene, hole, n);
  const checkOutside = one.thing === 'cable' || one.thing === 'scratch' || one.thing === 'dust';
  const isStrict = args.includes('--strict') || one.half === 'rough-sealed', { leftOut: _, ...all } = scene, whole = isStrict ? roughMark(all, n) : { hole, box };
  const ms = Math.round(performance.now() - start), faults = done.photo && faultsOf(one.leaves && !isStrict ? bestOf(scene, done.photo, hole) : scene.truth, done.photo, whole.hole, whole.box, checkOutside);
  const over: string[] = faults ? (Object.keys(BAR) as (keyof Faults)[]).filter((key) => Math.abs(faults[key]) > BAR[key]) : [];
  if (done.photo && isNeighborHurt(scene, done.photo, whole.hole)) over.push('neighbor');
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

const VITE_NODE = fileURLToPath(new URL('../../node_modules/.bin/vite-node', import.meta.url)), END = 'end of part';
const args = process.argv.slice(2), value = (name: string): string | null => { const k = args.indexOf(name); return k < 0 ? null : args[k + 1] ?? null; };
const only = value('--only')?.split(',').map(Number), half = value('--half'), PARTS = Number(value('--parts') ?? 14), pictures = value('--pictures'), part = value('--part'), port = value('--port');
if (pictures) mkdirSync(pictures, { recursive: true });
const chosen = CASES.map((one, n) => ({ n, one })).filter(({ n, one }) => (!only || only.includes(n)) && (!half || one.half === half));
if (part) {
  if (port && args.includes('--large')) await askLargeFillAt(Number(port));
  if (port && args.includes('--finder')) await askFinderAt(Number(port));
  // Dear cases first, each to the part with the least to do.
  const loads = Array.from({ length: PARTS }, () => 0), cost = ({ large, share, thing }: RemoveCase) => (large ? 8 + 60 * (share ?? 0) : 2) + (thing === 'cable' ? 6 : 0);
  for (const { n, one } of [...chosen].sort((a, b) => cost(b.one) - cost(a.one))) {
    const mine = loads.indexOf(Math.min(...loads));
    loads[mine] = loads[mine]! + cost(one);
    if (mine !== Number(part)) continue;
    const outcome = await run(n, one, pictures).catch((error: unknown): Outcome => ({ n, one, verdict: 'stopped', how: `failed: ${String(error)}`, faults: null, over: [], ms: 0 }));
    console.log(JSON.stringify(outcome));
  }
  console.log(END);
} else {
  const asks = { large: args.includes('--large'), finder: args.includes('--finder') }, models = asks.large || asks.finder ? await serveModels(value('--url') ?? 'http://127.0.0.1:5173/', asks) : null;
  const outcomes = (await Promise.all(Array.from({ length: PARTS }, (_, k) => new Promise<Outcome[]>((resolve, reject) => {
    let text = '';
    const child = spawn(process.execPath, [VITE_NODE, fileURLToPath(import.meta.url), '--', ...args, '--part', String(k), ...(models ? ['--port', String(models.port)] : [])], { stdio: ['ignore', 'pipe', 'inherit'] });
    child.stdout.on('data', (chunk: Buffer) => {
      text += chunk.toString();
      if (!text.trimEnd().endsWith(END)) return;
      resolve(text.trim().split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Outcome));
      // On a busy computer it takes a minute more to give its memory back.
      child.kill('SIGKILL');
    });
    child.on('close', (code) => { reject(new Error(`Part ${k} ended with ${code}.`)); });
  })))).flat().sort((a, b) => a.n - b.n);
  await models?.close();
  for (const { n, one, verdict, how, faults, over, ms } of outcomes) {
    console.log([String(n).padStart(2), verdict.padEnd(7), one.half, one.thing, one.ground, one.large ? '24 MP' : '', `${((one.share ?? 0) * 100).toFixed(0)}%`, how, faults ? Object.entries(faults).map(([key, v]) => `${over.includes(key) ? '*' : ''}${key} ${v.toFixed(2)}`).join(' ') : '', `${ms} ms`].join(' | '));
  }
  const count = (list: readonly Outcome[]) => ({ of: list.length, right: list.filter(({ verdict }) => verdict === 'right').length, wrong: list.filter(({ verdict }) => verdict === 'wrong').length, stopped: list.filter(({ verdict }) => verdict === 'stopped').length });
  const kinds = [...new Set(outcomes.map(({ one }) => one.half))].map((name) => [name, count(outcomes.filter(({ one }) => one.half === name))] as const);
  console.log(JSON.stringify({ area: 'remove', ...count(outcomes), halves: Object.fromEntries(kinds) }));
}
