/**
 * Offline replay of the selective Gemini paste over saved lean-runner arms (CPU only; no network, no paid calls).
 *
 *   npx vite-node scripts/generalImageWorker/selectivePasteReplay.ts -- [--runs <dir>] [--out <dir>] [--waves 16-28]
 *     [--regions <manifest.json>] [--limit N] [--png-limit N]
 *
 * For every saved call (images/<task>/call-N with raw-carrier.jpg and runtime-auxiliary-binding.json) it decodes the raw
 * carrier, maps it back exactly as the service did (full frame or focus window), and runs the shared post-decode
 * pipeline three ways:
 *   mask            today's paste (checked byte-for-byte against the saved candidate.png as a fidelity witness)
 *   selective       the production opt-in: target = binding targetRects (what the service reads from the request)
 *   selective-full  target = targetRects, else the box cited in the prompt; plus SAM protect masks from --regions
 * and writes metrics (changed px outside E, protected-object dE via the collateral gate, seam gradient excess, in-box
 * change retained) to <out>/results.jsonl and <out>/summary.json, with before/after PNGs for calls whose result changed.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import * as jpeg from 'jpeg-js';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { GeneralImageInspectionRect } from '@/lib/automation/generalImage/types';
import { createGeminiFrameMapping, cropGeminiFocusWindow, mapGeminiFullFrame, type GeminiFocusWindow } from './geminiFrameMapping';
import { composeGeminiCarrierResult } from './geminiImageService';
import { selectiveTargetBoxes, type GeminiPasteMode, type SelectiveProtectMask } from './selectivePaste';
import { buildCollateralRegions, evaluateCollateralGate, type CollateralRegions } from './collateralGate';

const SCRATCH = '/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/a7d01ca6-0f1e-4b36-8eb4-a0f2fdaea3a9/scratchpad';
function arg(name: string, fallback: string): string { const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback; }
const RUNS = arg('runs', '/Users/josenunez/Projects/Photo Editor Research/20261103-lean/runs');
const OUT = arg('out', `${SCRATCH}/paste-replay`);
const REGIONS = arg('regions', `${SCRATCH}/paste-replay/regions/manifest.json`);
const [W0, W1] = arg('waves', '16-28').split('-').map(Number) as [number, number];
const LIMIT = Number(arg('limit', '0'));
const PNG_LIMIT = Number(arg('png-limit', '150'));
const BOX = /x\s*[=≈~]?\s*(\d+)\s*[–-]\s*(\d+)\s*,?\s*(?:and\s*)?y\s*[=≈~]?\s*(\d+)\s*[–-]\s*(\d+)/;

interface Image { width: number; height: number; data: Uint8Array }
const pngCache = new Map<string, Image>();
async function png(path: string): Promise<Image> {
  const hit = pngCache.get(path); if (hit) return hit;
  const d = await decodePngPixels(readFileSync(path));
  const image = { width: d.width, height: d.height, data: new Uint8Array(d.data) };
  if (pngCache.size > 64) pngCache.clear();
  pngCache.set(path, image); return image;
}
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

/** sha256(RGBA) -> PNG path for every image a task's controller logged (source, issued candidates, effective masks). */
function taskImageIndex(controller: string): Map<string, string> {
  const index = new Map<string, string>();
  try { const c = json(join(controller, 'case.json')); if (c.source?.rgbaSha256 && c.source?.path) index.set(c.source.rgbaSha256, c.source.path); } catch { /* absent */ }
  const events = join(controller, 'events.jsonl');
  if (!existsSync(events)) return index;
  for (const line of readFileSync(events, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let e: { kind?: string; image?: { rgbaSha256?: string; path?: string }; effectiveMask?: { rgbaSha256?: string; path?: string } };
    try { e = JSON.parse(line); } catch { continue; }
    if (e.kind === 'candidate-issued' && e.image?.rgbaSha256 && e.image?.path) index.set(e.image.rgbaSha256, e.image.path);
    if (e.kind === 'image-dispatch' && e.effectiveMask?.rgbaSha256 && e.effectiveMask?.path) index.set(e.effectiveMask.rgbaSha256, e.effectiveMask.path);
  }
  return index;
}

const regionCache = new Map<string, { regions: CollateralRegions; protect: SelectiveProtectMask[] } | null>();
async function taskRegions(task: string, width: number, height: number) {
  const key = `${task}:${width}x${height}`;
  if (regionCache.has(key)) return regionCache.get(key)!;
  let value: { regions: CollateralRegions; protect: SelectiveProtectMask[] } | null = null;
  try {
    const entry = json(REGIONS)[task];
    if (entry && entry.width === width && entry.height === height) {
      const load = async (k: string) => Promise.all((entry.masks[k] ?? []).map(async (p: string) => { const m = await png(p); const out = new Uint8Array(width * height); for (let i = 0; i < out.length; i++) out[i] = m.data[i * 4]! > 127 ? 1 : 0; return out; }));
      const people = await load('people'), products = await load('products'), props = await load('props');
      const regions = buildCollateralRegions({ width, height, people, products, props, targets: await load('targets'), backgroundTargets: await load('bgtargets'), recolor: entry.recolor });
      value = { regions, protect: [...people, ...products, ...props].map(mask => ({ mask })) };
    }
  } catch { value = null; }
  regionCache.set(key, value); return value;
}

function luma(rgba: Uint8Array, i: number): number { return 0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!; }
function grad(rgba: Uint8Array, w: number, h: number, i: number): number { const x = i % w, y = (i - x) / w; const l = luma(rgba, i); return (x + 1 < w ? Math.abs(luma(rgba, i + 1) - l) : 0) + (y + 1 < h ? Math.abs(luma(rgba, i + w) - l) : 0); }
/** Mean excess gradient (candidate − source, floored at 0) on the 1-px ring where `support` changes. */
function seamExcess(out: Uint8Array, src: Uint8Array, support: Uint8Array, w: number, h: number): number {
  let total = 0, count = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, s = support[i];
    const edge = (x + 1 < w && support[i + 1] !== s) || (y + 1 < h && support[i + w] !== s) || (x > 0 && support[i - 1] !== s) || (y > 0 && support[i - w] !== s);
    if (!edge) continue;
    total += Math.max(0, grad(out, w, h, i) - grad(src, w, h, i)); count++;
  }
  return count ? total / count : 0;
}
function absDeltaIn(out: Uint8Array, src: Uint8Array, w: number, boxes: readonly GeneralImageInspectionRect[]): number {
  let total = 0;
  const seen = new Set<number>();
  for (const b of boxes) for (let y = b.y; y < b.y + b.height; y++) for (let x = b.x; x < b.x + b.width; x++) {
    const i = y * w + x; if (seen.has(i)) continue; seen.add(i);
    total += Math.abs(out[i * 4]! - src[i * 4]!) + Math.abs(out[i * 4 + 1]! - src[i * 4 + 1]!) + Math.abs(out[i * 4 + 2]! - src[i * 4 + 2]!);
  }
  return total;
}
const round = (v: number, d = 5) => Math.round(v * 10 ** d) / 10 ** d;

async function replayCall(wave: string, task: string, callDir: string, index: Map<string, string>, pngBudget: { left: number }) {
  const binding = json(join(callDir, 'runtime-auxiliary-binding.json'));
  const sourcePath = index.get(binding.inputSource?.rgbaSha256);
  const maskPath = binding.effectiveMask ? index.get(binding.effectiveMask.rgbaSha256) : null;
  if (!sourcePath || !existsSync(sourcePath) || binding.effectiveMask && (!maskPath || !existsSync(maskPath))) return { wave, task, call: callDir, skipped: 'source or mask not recoverable' };
  const sourceImage = await png(sourcePath);
  const { width, height } = sourceImage;
  const source = sourceImage.data;
  const mask = maskPath ? (await png(maskPath)).data : null;
  if (mask && mask.length !== source.length) return { wave, task, call: callDir, skipped: 'mask geometry' };
  const carrier = jpeg.decode(readFileSync(join(callDir, 'raw-carrier.jpg')), { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 8, maxMemoryUsageInMB: 512 });
  const decoded = new Uint8Array(carrier.data);
  const fw = binding.focusWindow;
  const focusMapping = fw ? createGeminiFrameMapping(fw.width, fw.height, carrier.width, carrier.height) : null;
  const focus: GeminiFocusWindow | null = fw && focusMapping ? Object.freeze({ sourceWidth: width, sourceHeight: height, x: fw.x, y: fw.y, width: fw.width, height: fw.height, mapping: focusMapping }) : null;
  const mapping = focus ? focus.mapping : createGeminiFrameMapping(width, height, carrier.width, carrier.height);
  if (!mapping) return { wave, task, call: callDir, skipped: 'mapping not admitted' };
  let prompt = '';
  try { prompt = json(join(callDir, 'actual-image-request.json')).prompt ?? ''; } catch { /* absent */ }
  const promptMatch = BOX.exec(prompt);
  const promptBox = promptMatch ? (() => { const [x0, x1, y0, y1] = promptMatch.slice(1).map(Number) as [number, number, number, number]; return [{ x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0) + 1, height: Math.abs(y1 - y0) + 1 }]; })() : null;
  const bindingRects: GeneralImageInspectionRect[] | null = Array.isArray(binding.targetRects) && binding.targetRects.length ? binding.targetRects : null;
  const task0 = await taskRegions(task, width, height);
  const run = (pasteMode: GeminiPasteMode, targetRects: readonly GeneralImageInspectionRect[] | null, protect: SelectiveProtectMask[] | null) => {
    const frame = mapGeminiFullFrame(decoded, mapping);
    const target = focus ? { source: cropGeminiFocusWindow(source, focus), mask: cropGeminiFocusWindow(mask!, focus), width: focus.width, height: focus.height } : { source: new Uint8Array(source), mask: mask ? new Uint8Array(mask) : null, width, height };
    return composeGeminiCarrierResult({ frame, source, mask, width, height, target, focus, fullFrame: true, driftMode: 'measure', pasteMode, gateMode: 'off', targetRects, protect });
  };
  const variants = {
    mask: run('mask', null, null),
    selective: run('selective', bindingRects, null),
    'selective-full': run('selective', bindingRects ?? promptBox, task0?.protect ?? []),
  };
  let fidelity: 'identical' | 'differs' | 'no-candidate' = 'no-candidate', fidelityPixels = 0;
  if (existsSync(join(callDir, 'candidate.png'))) {
    const saved = (await png(join(callDir, 'candidate.png'))).data;
    if (saved.length === variants.mask.pixels.length) { for (let i = 0; i < saved.length; i++) if (saved[i] !== variants.mask.pixels[i]) fidelityPixels++; fidelity = fidelityPixels ? 'differs' : 'identical'; }
  }
  const reference = variants.selective.selective!.support;
  const boxes = selectiveTargetBoxes(bindingRects ?? promptBox, width, height);
  const maskInBox = absDeltaIn(variants.mask.pixels, source, width, boxes);
  const record: Record<string, unknown> = { wave, task, call: callDir.split('/').pop(), source: sourcePath, focusWindow: !!focus, targetRects: bindingRects, promptBox, maskFraction: mask ? round(mask.filter((_, i) => i % 4 === 3 && mask[i]! > 0).length / (width * height)) : 1, fidelity, fidelityBytes: fidelityPixels };
  for (const [name, v] of Object.entries(variants)) {
    let outsideE = 0, changed = 0;
    for (let i = 0; i < width * height; i++) {
      const diff = v.pixels[i * 4] !== source[i * 4] || v.pixels[i * 4 + 1] !== source[i * 4 + 1] || v.pixels[i * 4 + 2] !== source[i * 4 + 2];
      if (diff) { changed++; if (!reference[i]) outsideE++; }
      if (v.pixels[i * 4 + 3] !== source[i * 4 + 3]) throw new Error(`alpha moved in ${callDir} ${name}`);
    }
    const ownSupport = v.selective ? v.selective.support : (() => { const s = new Uint8Array(width * height); for (let i = 0; i < s.length; i++) s[i] = (!mask || mask[i * 4 + 3]! > 0) && source[i * 4 + 3]! > 0 ? 1 : 0; return s; })();
    const gate = task0 ? evaluateCollateralGate(source, v.pixels, task0.regions) : null;
    record[name] = {
      changedFraction: round(changed / (width * height)), changedOutsideE: outsideE, changedOutsideEFraction: round(outsideE / (width * height)),
      seamGradientExcess: round(seamExcess(v.pixels, source, ownSupport, width, height), 3),
      inBoxChangeRetained: boxes.length && maskInBox ? round(absDeltaIn(v.pixels, source, width, boxes) / maskInBox, 4) : null,
      fallback: v.selective?.fallback ?? null, supportFraction: v.selective ? v.selective.measurements.selectiveSupportFraction : null,
      gate: gate ? { flagged: gate.flagged, ...Object.fromEntries(Object.entries(gate.metrics).map(([k, m]) => [k, round(m, 3)])), findings: gate.findings.slice(0, 4).map(f => ({ metric: f.metric, box: f.box })) } : null,
    };
  }
  const differs = variants.mask.pixels.some((value, i) => value !== variants['selective-full'].pixels[i]);
  if (differs && pngBudget.left > 0) {
    pngBudget.left--;
    const dir = join(OUT, 'png', wave, task); mkdirSync(dir, { recursive: true });
    const name = String(record.call);
    writeFileSync(join(dir, `${name}-before-mask.png`), encodeRgba8Png({ width, height, data: variants.mask.pixels }));
    writeFileSync(join(dir, `${name}-after-selective.png`), encodeRgba8Png({ width, height, data: variants.selective.pixels }));
    writeFileSync(join(dir, `${name}-after-selective-full.png`), encodeRgba8Png({ width, height, data: variants['selective-full'].pixels }));
    record.png = dir;
  }
  return record;
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const resultsPath = join(OUT, 'results.jsonl');
  writeFileSync(resultsPath, '');
  const pngBudget = { left: PNG_LIMIT };
  let count = 0;
  const started = Date.now();
  for (let w = W0; w <= W1; w++) {
    const wave = `wave${w}-001`, waveDir = join(RUNS, wave);
    if (!existsSync(join(waveDir, 'images'))) continue;
    for (const task of readdirSync(join(waveDir, 'images')).sort()) {
      const index = taskImageIndex(join(waveDir, 'controllers', task));
      const calls = readdirSync(join(waveDir, 'images', task)).filter(name => /^call-\d+$/.test(name)).sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)));
      for (const call of calls) {
        const dir = join(waveDir, 'images', task, call);
        if (!existsSync(join(dir, 'raw-carrier.jpg')) || !existsSync(join(dir, 'runtime-auxiliary-binding.json'))) continue;
        if (LIMIT && count >= LIMIT) break;
        let record: unknown;
        try { record = await replayCall(wave, task, dir, index, pngBudget); }
        catch (error) { record = { wave, task, call, error: String(error instanceof Error ? error.message : error) }; }
        appendFileSync(resultsPath, JSON.stringify(record) + '\n');
        count++;
        if (count % 20 === 0) console.log(`${count} calls, ${Math.round((Date.now() - started) / 1000)} s`);
      }
    }
  }
  summarize(resultsPath);
}

type VariantName = 'mask' | 'selective' | 'selective-full';
interface VariantRow { changedOutsideEFraction: number; seamGradientExcess: number; inBoxChangeRetained: number | null; gate: { flagged: boolean; d_meanshift_max: number; b_tile_max: number; b_face_mean_max: number } | null }
type Row = Partial<Record<VariantName, VariantRow>> & { targetRects?: unknown; promptBox?: unknown; fidelity?: string; skipped?: string; error?: string };
function summarize(resultsPath: string) {
  const rows: Row[] = readFileSync(resultsPath, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as Row);
  const ok = rows.filter(r => r.mask);
  const median = (values: number[]) => { const v = values.filter(x => Number.isFinite(x)).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
  const mean = (values: number[]) => { const v = values.filter(x => Number.isFinite(x)); return v.length ? round(v.reduce((a, b) => a + b, 0) / v.length, 4) : null; };
  const variantSummary = (name: VariantName, subset: Row[]) => ({
    calls: subset.length,
    medianChangedOutsideEFraction: median(subset.map(r => r[name]!.changedOutsideEFraction)),
    meanChangedOutsideEFraction: mean(subset.map(r => r[name]!.changedOutsideEFraction)),
    medianSeamGradientExcess: median(subset.map(r => r[name]!.seamGradientExcess)),
    medianInBoxChangeRetained: median(subset.map(r => r[name]!.inBoxChangeRetained ?? NaN)),
    gateFlagged: subset.filter(r => r[name]!.gate?.flagged).length,
    meanDMeanshift: mean(subset.map(r => r[name]!.gate?.d_meanshift_max ?? NaN)),
    meanBTile: mean(subset.map(r => r[name]!.gate?.b_tile_max ?? NaN)),
    meanFace: mean(subset.map(r => r[name]!.gate?.b_face_mean_max ?? NaN)),
  });
  const groups: Record<string, Row[]> = { all: ok, targeted: ok.filter(r => r.targetRects), promptBoxOnly: ok.filter(r => !r.targetRects && r.promptBox), untargeted: ok.filter(r => !r.targetRects && !r.promptBox) };
  const summary = {
    generatedAt: new Date().toISOString(), runs: RUNS, waves: `${W0}-${W1}`, calls: rows.length, replayed: ok.length,
    skipped: rows.filter(r => r.skipped).length, errors: rows.filter(r => r.error).length,
    fidelity: { identical: ok.filter(r => r.fidelity === 'identical').length, differs: ok.filter(r => r.fidelity === 'differs').length, noCandidate: ok.filter(r => r.fidelity === 'no-candidate').length },
    groups: Object.fromEntries(Object.entries(groups).map(([group, subset]) => [group, Object.fromEntries((['mask', 'selective', 'selective-full'] as const).map(name => [name, variantSummary(name, subset)]))])),
  };
  writeFileSync(join(OUT, 'summary.json'), JSON.stringify(summary, null, 1));
  console.log(JSON.stringify(summary, null, 1));
}

if (process.argv.includes('--summarize-only')) summarize(join(OUT, 'results.jsonl'));
else await main();
