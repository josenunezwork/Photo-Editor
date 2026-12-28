/**
 * How well the app works out the steps between a photo before and after an edit. A photo is edited by known steps of the
 * app, sometimes cropped or with a thing taken away or another ground, and saved as most programs save it; the found steps
 * on the before are compared with the true ones. No model judges, nothing leaves this computer.
 *   npx vite-node scripts/score/pairs.ts -- --url http://127.0.0.1:5173/ --out <folder>     work + count (40 pairs), last one line of JSON
 *   … --half work | count | pale | fresh | all   one half (or all 68); look at work and pale only
 *   … --only <pattern>         pairs whose photo matches; --steps prints the true and the found steps
 *   … --pages 3                windows side by side
 * Pairs once made in the folder are read from there again. Needs a development server and the demo photos
 * (`GIMPSHOP_FILM_PHOTOS`, see scripts/readme-film/photos.ts).
 *
 * Right, written down before the first run: the found steps on the before come within 2 (mean) and 6 (95 of 100) color
 * steps, Delta E 2000, of the true ones outside the replaced places, with no more than one step too many.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { applyAdjustmentNodeToRaster } from '@/lib/automation/generalImage/layerProgramAdjustments';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { learnStepsFromPair, type LearnedFromPair } from '@/lib/automation/generalImage/learnFromPair/learnStepsFromPair';
import { deltaE2000Lab, srgb8ToLab } from '@/lib/marketplace/color';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { pairCases, type Case } from './pairsCases';
import type { MadePair, Picture } from './pairsPage';
import { outlineOf } from './pickOutline';

const option = (name: string): string | undefined => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const url = option('--url') ?? 'http://127.0.0.1:5173/', half = option('--half'), only = option('--only'), out = option('--out') ?? join(tmpdir(), 'learn-from-pair');
const photos = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');
const MEAN = 2, WORST = 6;

const fileText = (name: string) => readFileSync(join(photos, `${name}.jpg`)).toString('base64');
const rasterOf = ({ width, height, rgba }: Picture): Raster => ({ width, height, data: new Uint8Array(Buffer.from(rgba, 'base64')) });
const caseFile = ({ half, photo }: Case): string => join(out, `${half === 'work' || half === 'count' ? photo : `${half}-${photo}`}.json`);

async function makeAll(cases: readonly Case[]): Promise<void> {
  const waiting = cases.filter(one => !existsSync(caseFile(one)));
  if (!waiting.length) return;
  const browser = await chromium.launch(headlessLaunchOptions({ args: [] }));
  try {
    await Promise.all(Array.from({ length: Math.min(waiting.length, Number(option('--pages') ?? 3)) }, async () => {
      const page: Page = await browser.newPage();
      await page.goto(url, { waitUntil: 'commit' });
      // As text, because vite-node would rewrite the import for itself.
      await page.evaluate(`import('/scripts/score/pairsPage.ts').then((all) => { window.pairsScore = all; })`);
      for (let one = waiting.shift(); one; one = waiting.shift()) {
        const by = one.replaced && /^[a-z]/u.test(one.replaced.by) ? fileText(one.replaced.by) : null;
        const outline = one.replaced ? outlineOf(one.replaced.thing) : null;
        const made = await page.evaluate(asked => (window as unknown as { pairsScore: typeof import('./pairsPage') }).pairsScore.makePair(asked), { photo: fileText(one.photo), by, one, outline });
        writeFileSync(caseFile(one), JSON.stringify(made));
        console.error(`made ${one.half}/${one.photo}`);
      }
    }));
  } finally { await browser.close(); }
}

interface Measured { readonly one: Case; readonly learned: LearnedFromPair; readonly mean: number; readonly worst: number; readonly ms: number }

function measure(one: Case): Measured {
  const made = JSON.parse(readFileSync(caseFile(one), 'utf8')) as MadePair;
  const picture = (from: Picture) => { const { width, height, data } = rasterOf(from); return { width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) }; };
  const before = picture(made.before), after = picture(made.after), began = performance.now();
  const learned = learnStepsFromPair(before, after), ms = performance.now() - began;
  if (!learned.ok) return { one, learned, mean: Infinity, worst: Infinity, ms };
  let raster = rasterOf(made.was);
  const roi = { x: 0, y: 0, width: raster.width, height: raster.height };
  for (const node of learned.nodes) raster = applyAdjustmentNodeToRaster(raster, roi, null, { ...node, params: node.params ?? {} });
  const truth = rasterOf(made.truth), other = Buffer.from(made.other, 'base64'), apart: number[] = [];
  for (let i = 0; i < other.length; i += 1) {
    if (other[i]! > 0) continue;
    const at = i * 4, lab = ({ data }: Raster) => srgb8ToLab(data[at]!, data[at + 1]!, data[at + 2]!);
    apart.push(deltaE2000Lab(lab(truth), lab(raster)));
  }
  apart.sort((a, b) => a - b);
  return { one, learned, ms, mean: apart.reduce((sum, value) => sum + value, 0) / apart.length, worst: apart[Math.floor(apart.length * 0.95)]! };
}

const short = (params: object): string => JSON.stringify(params, (key, value: unknown) => (typeof value === 'number' ? Math.round(value * 100) / 100 : key === 'alpha' ? undefined : value));

async function main(): Promise<void> {
  mkdirSync(out, { recursive: true });
  const cases = pairCases().filter(one => (half === 'all' || (half ? one.half === half : one.half === 'work' || one.half === 'count')) && (!only || new RegExp(only, 'u').test(one.photo)));
  await makeAll(cases);
  const results = cases.map(measure), marks = { right: 0, wrong: 0, stopped: 0 };
  for (const { one, learned, mean, worst, ms } of results) {
    const found = learned.ok ? learned.nodes.length : 0, close = mean <= MEAN && worst <= WORST, few = found <= one.steps.length + 1;
    const mark = !learned.ok ? 'stopped' : close && few ? 'right' : 'wrong';
    marks[mark] += 1;
    const kind = [one.large ? '24 MP' : '', one.crop ? `crop ${one.crop.turn}°` : '', one.replaced ? `${one.replaced.how} ${one.replaced.thing}` : ''].filter(Boolean).join(', ');
    console.log(`${mark.padEnd(7)} ${one.half} ${one.photo.padEnd(17)} mean ${mean.toFixed(2)} worst ${worst.toFixed(2)}  steps ${one.steps.length}→${found}  ${ms.toFixed(0)} ms  ${kind}`);
    if (process.argv.includes('--steps')) {
      for (const { type, params } of one.steps) console.log(`          true  ${type} ${short(params)}`);
      if (learned.ok) {
        for (const { type, params } of learned.nodes) console.log(`          found ${type} ${short(params ?? {})}`);
        console.log(`          left ${learned.usual.toFixed(2)} ${learned.worst.toFixed(2)} cropped ${learned.cropped} turned ${learned.turnedDegrees} places ${short(learned.places)}`);
      }
    }
  }
  console.log(JSON.stringify({ area: 'pairs', of: results.length, ...marks }));
}
await main();
