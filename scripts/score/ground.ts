/**
 * How cleanly the free road of the command line cuts one product off plain colored paper with a shadow. By hand:
 *
 *   npx vite-node scripts/score/ground.ts --things FOLDER --out FOLDER [--half work|count|fresh] [--only 3,17] [--run NAME] [--judge]
 *
 * `--things` holds the cut-out products named in groundScene.ts as PNG files; none of them is in git. The photos are made once
 * and kept in --out; `method run` is started on them as a person or a program starts it, and what it wrote is compared with the
 * outline each photo was made from. `--judge` judges a kept run again. The last line is one line of JSON.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadHandImage, saveHandImage } from '../hand/io';
import { CASES, HALVES, sceneOf, type GroundCase } from './groundScene';

/** Set by looking at results from bad to good before the first count: shares of the product, and the largest single patch. */
const BAR = { stray: 0.004, missing: 0.004, patch: 0.0015 };
const SIDE = 1200;
interface Row { readonly source: string; readonly status: string; readonly failures: readonly string[]; readonly outputs: readonly { readonly path: string }[];
  readonly execution?: { readonly subject?: { readonly route?: string }; readonly derived?: { readonly transform: { readonly scale: number; readonly translateX: number; readonly translateY: number } } } }

const args = process.argv.slice(2), value = (name: string, otherwise = ''): string => { const k = args.indexOf(name); return k < 0 ? otherwise : args[k + 1] ?? otherwise; };
const things = resolve(value('--things', '.tmp/things')), out = resolve(value('--out', '.tmp/score-ground')), only = value('--only'), half = value('--half'), PARTS = 5, run = value('--run', 'run');
const chosen = CASES.map((one, n) => ({ n, one })).filter(({ n, one }) => (!only || only.split(',').includes(String(n))) && (!half || one.half === half));
const nameOf = (n: number) => String(n).padStart(2, '0'), photoOf = (n: number, { look }: GroundCase) => join(out, 'photos', look, `${nameOf(n)}.jpg`), truthOf = (n: number) => join(out, 'truth', `${nameOf(n)}.png`);

/** What lies in the result and not in the product, and what of the product is gone or changed, as shares of the product. */
function faultsOf(n: number, one: GroundCase, file: string, { scale, translateX, translateY }: NonNullable<NonNullable<Row['execution']>['derived']>['transform']) {
  const result = loadHandImage(file).photo, truth = loadHandImage(truthOf(n)).photo, by = one.size[0] / truth.width, w = result.width, h = result.height, share = new Float32Array(w * h), wanted = new Float32Array(w * h * 3), step = Math.max(1, Math.min(4, Math.ceil(1 / scale / by)));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const at = y * w + x; let sum = 0, count = 0;
    for (let v = 0; v < step; v += 1) for (let u = 0; u < step; u += 1) {
      const px = Math.floor((x + (u + 0.5) / step - translateX) / scale / by), py = Math.floor((y + (v + 0.5) / step - translateY) / scale / by); count += 1;
      if (px < 0 || py < 0 || px >= truth.width || py >= truth.height) continue;
      const i = py * truth.width + px; sum += truth.data[i * 4 + 3]! / 255;
      for (let c = 0; c < 3; c += 1) wanted[at * 3 + c]! += truth.data[i * 4 + c]!;
    }
    share[at] = sum / count; for (let c = 0; c < 3; c += 1) wanted[at * 3 + c]! /= count;
  }
  // Means of five by five points, at the place itself or one beside it: a mesh or a bright line that lies a point aside is no change.
  const apart = (x: number, y: number, dx: number, dy: number) => { let most = 0; for (let c = 0; c < 3; c += 1) { let sum = 0; for (let v = -2; v <= 2; v += 1) for (let u = -2; u <= 2; u += 1) sum += (result.data[((y + v) * w + x + u) * 4 + c] ?? 0) - (wanted[((y + v + dy) * w + x + u + dx) * 3 + c] ?? 0); most = Math.max(most, Math.abs(sum) / 25); } return most; };
  const change = (x: number, y: number) => { let least = apart(x, y, 0, 0); for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1 && least > 22; dx += 1) least = Math.min(least, apart(x, y, dx, dy)); return least; };
  const near = (x: number, y: number, is: (a: number) => boolean, rim = 3) => { for (let v = -rim; v <= rim; v += 1) for (let u = -rim; u <= rim; u += 1) if (x + u >= 0 && y + v >= 0 && x + u < w && y + v < h && is(share[(y + v) * w + x + u]!)) return true; return false; };
  const fault = new Uint8Array(w * h); let area = 0, stray = 0, missing = 0;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const at = y * w + x, [r, g, b] = [result.data[at * 4]!, result.data[at * 4 + 1]!, result.data[at * 4 + 2]!]; area += share[at]!;
    if (share[at]! < 0.02) {
      // A kept shadow is gray; old paper has its color, or where the shadow goes, any darkness at all.
      const shows = one.look === 'keep' ? Math.max(r, g, b) - Math.min(r, g, b) > 9 || Math.min(r, g, b) < 70 : Math.min(r, g, b) < 243;
      if (shows && !near(x, y, (a) => a > 0.02)) { fault[at] = 1; stray += 1; }
    } else if (share[at]! > 0.98 && change(x, y) > 22 && !near(x, y, (a) => a < 0.98, 5)) { fault[at] = 2; missing += 1; }
  }
  let patch = 0; const stack: number[] = [];
  for (let from = 0; from < fault.length; from += 1) if (fault[from]) {
    const kind = fault[from]!; let size = 0; fault[from] = 0; stack.push(from);
    while (stack.length) { const at = stack.pop()!; size += 1; for (const to of [at - 1, at + 1, at - w, at + w]) if (fault[to] === kind) { fault[to] = 0; stack.push(to); } }
    patch = Math.max(patch, size);
  }
  return { stray: stray / area, missing: missing / area, patch: patch / area };
}

const program = (command: string, list: readonly string[]) => new Promise<string>((settle) => {
  const child = spawn(command, list, { stdio: ['ignore', 'pipe', 'ignore'] }); let said = '';
  child.stdout.on('data', (part: Buffer) => { said += part.toString(); }); child.on('close', () => settle(said));
});
const parted = (task: string) => Promise.all(Array.from({ length: PARTS }, (_, k) => program('npx', ['vite-node', fileURLToPath(import.meta.url), '--', ...args, '--task', task, '--part', String(k)])));
const mine = chosen.filter((_, k) => k % PARTS === Number(value('--part', '0')));

async function start(): Promise<void> {
  await parted('make');
  const list = join(out, run, 'lists'); mkdirSync(list, { recursive: true });
  await Promise.all((['keep', 'remove'] as const).map(async (look) => {
    const file = join(list, `${look}.look.json`), folder = join(out, run, look), names = join(list, `${look}.json`); rmSync(file, { force: true }); rmSync(folder, { recursive: true, force: true });
    writeFileSync(names, JSON.stringify(chosen.filter(({ one }) => one.look === look).map(({ n }) => `${nameOf(n)}.jpg`)));
    await program('npm', ['run', '-s', 'method', '--', 'create', '--file', file, '--name', 'Ground', '--size', `${String(SIDE)}x${String(SIDE)}`, '--background', '#ffffff', '--shadow', look]);
    await program('npm', ['run', '-s', 'method', '--', 'run', '--method', file, '--in', join(out, 'photos', look), '--out', folder, '--sources', `@${names}`, '--small-photos', 'finish', '--jobs', '4']);
  }));
}

if (value('--task') === 'make') {
  for (const { n, one } of mine) if (!existsSync(truthOf(n))) {
    const { photo, share } = sceneOf(one, loadHandImage(join(things, `${one.product}.png`)).photo, n), { width, height, data } = photo;
    // The photo's own colors with the outline as alpha, small: all that the comparison needs.
    const by = Math.ceil(Math.max(width, height) / 2000), w = Math.floor(width / by), h = Math.floor(height / by), small = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const sum = [0, 0, 0, 0];
      for (let v = 0; v < by; v += 1) for (let u = 0; u < by; u += 1) { const i = (y * by + v) * width + x * by + u; for (let c = 0; c < 3; c += 1) sum[c]! += data[i * 4 + c]!; sum[3]! += share[i]!; }
      for (let c = 0; c < 4; c += 1) small[(y * w + x) * 4 + c] = sum[c]! / by / by;
    }
    await saveHandImage(photoOf(n, one), width, height, data, { quality: 93 }); await saveHandImage(truthOf(n), w, h, small);
  }
} else if (value('--task') === 'judge') {
  for (const { n, one } of mine) {
    const folder = join(out, run, one.look), row = readFileSync(join(folder, 'rows.ndjson'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Row).findLast(({ source }) => source === `${nameOf(n)}.jpg`);
    const picture = row?.outputs.find(({ path }) => path.endsWith('.png')), transform = row?.execution?.derived?.transform, faults = picture && transform ? faultsOf(n, one, join(folder, picture.path), transform) : null;
    const isClean = faults !== null && (Object.keys(BAR) as (keyof typeof BAR)[]).every((key) => faults[key] <= BAR[key]);
    console.log(JSON.stringify({ n, one, verdict: row?.status !== 'written' ? 'stopped' : isClean ? 'right' : 'wrong', isClean, faults, route: row?.execution?.subject?.route ?? '', why: row?.failures.join('; ') ?? 'no row', picture: picture ? join(folder, picture.path) : '' }));
  }
} else {
  if (!args.includes('--judge')) await start();
  interface Outcome { readonly n: number; readonly one: GroundCase; readonly verdict: string; readonly isClean: boolean; readonly faults: Record<string, number> | null; readonly route: string; readonly why: string; readonly picture: string }
  const outcomes = (await parted('judge')).flatMap((said) => said.trim().split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Outcome)).sort((a, b) => a.n - b.n);
  writeFileSync(join(out, run, 'outcomes.json'), JSON.stringify(outcomes));
  for (const { n, one, verdict, isClean, faults, route, why } of outcomes) console.log([nameOf(n), verdict.padEnd(7), one.half, one.product, one.ground.join('>'), one.shadow, one.look, one.size.join('x'), route, faults ? Object.entries(faults).map(([key, v]) => `${key} ${(100 * v).toFixed(2)}%`).join(' ') : '', verdict === 'stopped' ? `${why}${isClean ? ' (its draft is clean)' : ''}` : ''].join(' | '));
  const count = (all: readonly Outcome[]) => ({ of: all.length, ...Object.fromEntries(['right', 'wrong', 'stopped'].map((kind) => [kind, all.filter(({ verdict }) => verdict === kind).length])) });
  console.log(JSON.stringify({ area: 'ground', ...count(outcomes), halves: Object.fromEntries(HALVES.map((name) => [name, count(outcomes.filter(({ one }) => one.half === name))])) }));
}
