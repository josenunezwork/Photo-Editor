/**
 * Offline replay of the selective Gemini paste over saved lean-runner arms (CPU only; no network, no paid calls).
 *
 *   npx vite-node scripts/generalImageWorker/selectivePasteReplay.ts -- [--runs <dir>] [--out <dir>] [--waves 16-28]
 *     [--regions <manifest.json>] [--limit N] [--png-limit N] [--calls <list.json>]
 *     [--protect-erode products=6,people=10] [--prompt-boxes] [--gate] [--paste-mode protect [--protect-ramp 3]]
 *
 * For every saved call (images/<task>/call-N with raw-carrier.jpg and runtime-auxiliary-binding.json) it decodes the raw
 * carrier, maps it back exactly as the service did (full frame or focus window), and runs the shared post-decode
 * pipeline three ways:
 *   mask            today's paste (checked byte-for-byte against the saved candidate.png as a fidelity witness)
 *   selective       the production opt-in: target = binding targetRects (what the service reads from the request)
 *   selective-full  target = targetRects, else the box cited in the prompt; plus SAM protect masks from --regions
 * and writes metrics (changed px outside E, protected-object dE via the collateral gate, seam gradient excess, in-box
 * change retained) to <out>/results.jsonl and <out>/summary.json, with before/after PNGs for calls whose result changed.
 *
 * The service path (task regions): --protect-erode makes selective-full pass the region pack as taskRegions (oracle) with
 * that per-kind erosion, so the service builds the protect list itself; --prompt-boxes makes it pass the prompt, so the
 * service parses the cited boxes (parsePromptTargetBoxes) instead of the replay's own regex. selective-noprotect is the
 * same call without regions, isolating the protect effect. --gate also runs the mask variant with the collateral gate in
 * 'report' mode on the same inputs (pixels unchanged) and records its facts and measurements. Each record then carries
 * per-variant product dE (CIE76 over the full pack product mask, its 0-E px rim band, the erosion-9 interior), the seam
 * excess on the eroded product boundary, the raw-change retention outside protected interiors, and the change outside
 * the dilated target boxes. --calls replays only the listed call directories (relative to --runs).
 *
 * --paste-mode protect adds a 'protect' variant: the exact 'mask' paste with the region pack's eroded interiors ramped
 * back to the source by the service path (taskRegions with --protect-erode's erosion, else the default 6/10), exempting
 * objects the cited or prompt boxes target. --protect-ramp overrides PROTECT_RAMP_PX for the sensitivity sweep.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import * as jpeg from 'jpeg-js';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { GeneralImageInspectionRect } from '@/lib/automation/generalImage/types';
import { createGeminiFrameMapping, cropGeminiFocusWindow, mapGeminiFullFrame, type GeminiFocusWindow } from './geminiFrameMapping';
import { composeGeminiCarrierResult, GEMINI_TASK_PROTECT_ERODE, type GeminiTaskProtectErode, type GeminiTaskRegions } from './geminiImageService';
import { parsePromptTargetBoxes, selectivePasteParameters, selectiveTargetBoxes, squaredDistanceTransform, type GeminiPasteMode, type SelectiveProtectMask } from './selectivePaste';
import { buildCollateralRegions, erode, evaluateCollateralGate, type CollateralRegions } from './collateralGate';

const SCRATCH = '/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/a7d01ca6-0f1e-4b36-8eb4-a0f2fdaea3a9/scratchpad';
function arg(name: string, fallback: string): string { const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback; }
const RUNS = arg('runs', '/Users/josenunez/Projects/Photo Editor Research/20261103-lean/runs');
const OUT = arg('out', `${SCRATCH}/paste-replay`);
const REGIONS = arg('regions', '/Users/josenunez/Projects/Photo Editor Research/20261103-lean/regions/manifest.json');
const [W0, W1] = arg('waves', '16-28').split('-').map(Number) as [number, number];
const CALLS = arg('calls', '');
const PROTECT_ERODE: GeminiTaskProtectErode | null = process.argv.includes('--protect-erode') ? (() => {
  const parts = Object.fromEntries(arg('protect-erode', '').split(',').map(part => part.split('=')).filter(([k, v]) => k && v !== undefined).map(([k, v]) => [k!.trim(), Number(v)]));
  const out = { ...GEMINI_TASK_PROTECT_ERODE, ...parts };
  if (!Number.isFinite(out.products) || !Number.isFinite(out.people) || !Number.isFinite(out.props)) throw new Error('--protect-erode takes products=N,people=N[,props=N]');
  if (parts.products !== undefined && parts.props === undefined) out.props = out.products;
  return Object.freeze(out);
})() : null;
const PROMPT_BOXES = process.argv.includes('--prompt-boxes');
const GATE = process.argv.includes('--gate');
const PASTE_MODE = arg('paste-mode', '');
if (PASTE_MODE && PASTE_MODE !== 'protect') throw new Error('--paste-mode takes protect (mask and selective always run)');
const PROTECT_RAMP = process.argv.includes('--protect-ramp') ? Number(arg('protect-ramp', '')) : undefined;
if (PROTECT_RAMP !== undefined && !(PROTECT_RAMP > 0)) throw new Error('--protect-ramp takes a positive number');
const STRONG = 25;
const INTERIOR_CHECK_ERODE = 9;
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

interface TaskPack { regions: CollateralRegions; protect: SelectiveProtectMask[]; service: GeminiTaskRegions }
/** The same index over every wave's controller for the task: older waves did not log every effective mask they sent. */
const allWaves = new Map<string, Map<string, string>>();
function taskIndexAllWaves(task: string): Map<string, string> {
  let index = allWaves.get(task);
  if (index) return index;
  index = new Map();
  for (const wave of readdirSync(RUNS).filter(name => /^wave[\w-]+$/.test(name) && existsSync(join(RUNS, name, 'controllers', task))))
    for (const [hash, path] of taskImageIndex(join(RUNS, wave, 'controllers', task))) if (!index.has(hash) && existsSync(path)) index.set(hash, path);
  allWaves.set(task, index);
  return index;
}
const regionCache = new Map<string, TaskPack | null>();
async function taskRegions(task: string, width: number, height: number, sourceRgbaSha256: string | undefined) {
  const key = `${task}:${width}x${height}:${sourceRgbaSha256}`;
  if (regionCache.has(key)) return regionCache.get(key)!;
  let value: TaskPack | null = null;
  try {
    const pack = json(REGIONS), entry = (pack.tasks ?? pack)[task];
    // A pack entry that records its source sha must match the call's task source (as the runner's regions-pack.mjs checks).
    if (entry && entry.width === width && entry.height === height && (!entry.sourceRgbaSha256 || entry.sourceRgbaSha256 === sourceRgbaSha256)) {
      // Pack paths are relative to the manifest (absolute ones still resolve).
      const load = async (k: string) => Promise.all((entry.masks[k] ?? []).map(async (p: string) => { const m = await png(resolve(dirname(REGIONS), p)); const out = new Uint8Array(width * height); for (let i = 0; i < out.length; i++) out[i] = m.data[i * 4]! > 127 ? 1 : 0; return out; }));
      const people = await load('people'), products = await load('products'), props = await load('props'), targets = await load('targets'), backgroundTargets = await load('bgtargets');
      const regions = buildCollateralRegions({ width, height, people, products, props, targets, backgroundTargets, recolor: entry.recolor });
      value = { regions, protect: [...people, ...products, ...props].map(mask => ({ mask })), service: { width, height, people, products, props, targets, backgroundTargets, recolor: !!entry.recolor, oracle: true } };
    }
  } catch { value = null; }
  regionCache.set(key, value); return value;
}

/** product_de.py's Lab (sRGB, D65 white 0.9505/1/1.089), for CIE76 dE. */
function lab(rgba: Uint8Array, i: number): [number, number, number] {
  const c = [0, 1, 2].map(k => { const v = rgba[i * 4 + k]! / 255; return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92; }) as [number, number, number];
  const x = (0.4124 * c[0] + 0.3576 * c[1] + 0.1805 * c[2]) / 0.9505, y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], z = (0.0193 * c[0] + 0.1192 * c[1] + 0.9505 * c[2]) / 1.089;
  const f = (t: number) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}
function cie76(a: Uint8Array, b: Uint8Array, i: number): number { const p = lab(a, i), q = lab(b, i); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); }
function stats(values: number[]) {
  if (!values.length) return null;
  const v = [...values].sort((x, y) => x - y), at = (q: number) => v[Math.min(v.length - 1, Math.floor(q * v.length))]!;
  return { n: v.length, mean: round(v.reduce((x, y) => x + y, 0) / v.length, 3), p50: round(at(0.5), 3), p90: round(at(0.9), 3), max: round(v[v.length - 1]!, 3) };
}
const strongAt = (a: Uint8Array, b: Uint8Array, i: number) => Math.max(Math.abs(a[i * 4]! - b[i * 4]!), Math.abs(a[i * 4 + 1]! - b[i * 4 + 1]!), Math.abs(a[i * 4 + 2]! - b[i * 4 + 2]!)) > STRONG;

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
  let sourcePath = index.get(binding.inputSource?.rgbaSha256) ?? taskIndexAllWaves(task).get(binding.inputSource?.rgbaSha256) ?? null;
  const maskPath = binding.effectiveMask ? index.get(binding.effectiveMask.rgbaSha256) ?? taskIndexAllWaves(task).get(binding.effectiveMask.rgbaSha256) : null;
  let sourceImage: Image | null = sourcePath && existsSync(sourcePath) ? await png(sourcePath) : null;
  let mask: Uint8Array | null = maskPath && existsSync(maskPath) ? (await png(maskPath)).data : null;
  // Older waves did not log every input: fall back to the pixels saved in the call's own request, checked by sha256.
  if (!sourceImage || binding.effectiveMask && !mask) {
    try {
      const request = json(join(callDir, 'actual-image-request.json'));
      const pixels = (asset: { width?: number; rgbaBase64?: string } | null | undefined, pin: { width: number; height: number; rgbaSha256: string } | undefined) => {
        if (!asset?.rgbaBase64 || !pin) return null;
        const bytes = new Uint8Array(Buffer.from(asset.rgbaBase64, 'base64'));
        return bytes.length === pin.width * pin.height * 4 && createHash('sha256').update(bytes).digest('hex') === pin.rgbaSha256 ? bytes : null;
      };
      if (!sourceImage) { const data = pixels(request.source, binding.inputSource); if (data) { sourceImage = { width: binding.inputSource.width, height: binding.inputSource.height, data }; sourcePath = 'actual-image-request.json'; } }
      if (binding.effectiveMask && !mask) mask = pixels(request.mask, binding.effectiveMask);
    } catch { /* absent */ }
  }
  // A whole-task permission mask is white RGB over the source's alpha; rebuilt only when its sha256 matches the binding.
  if (sourceImage && binding.effectiveMask && !mask && binding.effectiveMask.width === sourceImage.width && binding.effectiveMask.height === sourceImage.height) {
    const rebuilt = new Uint8Array(sourceImage.data.length);
    for (let i = 0; i < rebuilt.length; i += 4) { rebuilt[i] = rebuilt[i + 1] = rebuilt[i + 2] = 255; rebuilt[i + 3] = sourceImage.data[i + 3]!; }
    if (createHash('sha256').update(rebuilt).digest('hex') === binding.effectiveMask.rgbaSha256) mask = rebuilt;
  }
  if (!sourceImage || binding.effectiveMask && !mask) return { wave, task, call: callDir, skipped: 'source or mask not recoverable' };
  const { width, height } = sourceImage;
  const source = sourceImage.data;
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
  const task0 = await taskRegions(task, width, height, binding.source?.rgbaSha256);
  type Extra = { taskRegions?: GeminiTaskRegions | null; protectErode?: GeminiTaskProtectErode; protectRampPx?: number; prompt?: string; gateMode?: 'off' | 'report' };
  const run = (pasteMode: GeminiPasteMode, targetRects: readonly GeneralImageInspectionRect[] | null, protect: SelectiveProtectMask[] | null | undefined, extra: Extra = {}) => {
    const frame = mapGeminiFullFrame(decoded, mapping);
    const target = focus ? { source: cropGeminiFocusWindow(source, focus), mask: cropGeminiFocusWindow(mask!, focus), width: focus.width, height: focus.height } : { source: new Uint8Array(source), mask: mask ? new Uint8Array(mask) : null, width, height };
    return composeGeminiCarrierResult({ frame, source, mask, width, height, target, focus, fullFrame: true, driftMode: 'measure', pasteMode, gateMode: extra.gateMode ?? 'off', targetRects, protect, taskRegions: extra.taskRegions, protectErode: extra.protectErode, protectRampPx: extra.protectRampPx, prompt: extra.prompt });
  };
  // The service path: regions as taskRegions (the service builds the protect list) and/or the prompt (the service parses it).
  const servicePath = PROTECT_ERODE !== null || PROMPT_BOXES;
  const serviceRects = PROMPT_BOXES ? bindingRects : bindingRects ?? promptBox;
  const serviceExtra: Extra = { ...(PROTECT_ERODE && task0 ? { taskRegions: task0.service, protectErode: PROTECT_ERODE } : {}), ...(PROMPT_BOXES ? { prompt } : {}) };
  const variants: Record<string, ReturnType<typeof run>> = {
    mask: GATE ? run('mask', bindingRects, null, { gateMode: 'report', taskRegions: task0?.service ?? null, ...(PROMPT_BOXES ? { prompt } : {}) }) : run('mask', null, null),
    selective: run('selective', bindingRects, null),
    'selective-full': servicePath ? run('selective', serviceRects, PROTECT_ERODE ? undefined : task0?.protect ?? [], serviceExtra) : run('selective', bindingRects ?? promptBox, task0?.protect ?? []),
    ...(servicePath ? { 'selective-noprotect': run('selective', serviceRects, null, PROMPT_BOXES ? { prompt } : {}) } : {}),
    // The service path as the runner would call it: binding rects, the prompt (parsed by the service), the region pack.
    ...(PASTE_MODE === 'protect' ? { protect: run('protect', bindingRects, undefined, { taskRegions: task0?.service ?? null, ...(PROTECT_ERODE ? { protectErode: PROTECT_ERODE } : {}), ...(PROTECT_RAMP !== undefined ? { protectRampPx: PROTECT_RAMP } : {}), prompt }) } : {}),
  };
  let fidelity: 'identical' | 'differs' | 'no-candidate' = 'no-candidate', fidelityPixels = 0;
  if (existsSync(join(callDir, 'candidate.png'))) {
    const saved = (await png(join(callDir, 'candidate.png'))).data;
    if (saved.length === variants.mask.pixels.length) { for (let i = 0; i < saved.length; i++) if (saved[i] !== variants.mask.pixels[i]) fidelityPixels++; fidelity = fidelityPixels ? 'differs' : 'identical'; }
  }
  const reference = variants.selective.selective!.support;
  const boxes = selectiveTargetBoxes(bindingRects ?? promptBox, width, height);
  const maskInBox = absDeltaIn(variants.mask.pixels, source, width, boxes);
  const parsedPromptBoxes = parsePromptTargetBoxes(prompt, width, height);
  const record: Record<string, unknown> = { wave, task, call: callDir.split('/').slice(-2).join('/'), source: sourcePath, inputIsTaskSource: binding.inputSource?.rgbaSha256 === binding.source?.rgbaSha256, focusWindow: !!focus, targetRects: bindingRects, promptBox, parsedPromptBoxes, maskFraction: mask ? round(mask.filter((_, i) => i % 4 === 3 && mask[i]! > 0).length / (width * height)) : 1, fidelity, fidelityBytes: fidelityPixels, regionsLoaded: !!task0, protectErode: PROTECT_ERODE, ...(PASTE_MODE ? { pasteMode: PASTE_MODE, protectRampPx: PROTECT_RAMP ?? null } : {}) };
  // Lane metrics: product dE (full mask, rim band, erosion-9 interior), eroded-boundary seam, raw-change retention outside
  // the protected interiors, and change outside the dilated target boxes.
  const N = width * height, erodeBy = PROTECT_ERODE ?? GEMINI_TASK_PROTECT_ERODE;
  const union = (masks: readonly Uint8Array[], radius: number) => { const out = new Uint8Array(N); for (const m of masks) { const e = erode(m, width, height, radius); for (let i = 0; i < N; i++) if (e[i]) out[i] = 1; } return out; };
  const products = task0 ? union(task0.service.products, 0) : null;
  const productInterior = task0 ? union(task0.service.products, erodeBy.products) : null;
  const productCheck = task0 ? union(task0.service.products, INTERIOR_CHECK_ERODE) : null;
  const interiors = new Uint8Array(N);
  if (task0) for (const [masks, radius] of [[task0.service.recolor ? [] : task0.service.products, erodeBy.products], [task0.service.props, erodeBy.props], [task0.service.people, erodeBy.people]] as const) { const u = union(masks, radius); for (let i = 0; i < N; i++) if (u[i]) interiors[i] = 1; }
  const raw = focus ? (() => { const placed = new Uint8Array(source), w = mapGeminiFullFrame(decoded, mapping); for (let row = 0; row < focus.height; row++) placed.set(w.subarray(row * focus.width * 4, (row + 1) * focus.width * 4), ((row + focus.y) * width + focus.x) * 4); return placed; })() : mapGeminiFullFrame(decoded, mapping);
  // strongSet excludes the protected interiors (what a protect paste must keep); strongAll includes them (what it removes).
  const strongSet: number[] = [], strongAll: number[] = [];
  for (let i = 0; i < N; i++) if ((!mask || mask[i * 4 + 3]! > 0) && source[i * 4 + 3]! > 0 && strongAt(raw, source, i)) { strongAll.push(i); if (!interiors[i]) strongSet.push(i); }
  const targetBoxes = selectiveTargetBoxes(bindingRects ?? (PROMPT_BOXES ? parsedPromptBoxes : promptBox), width, height);
  const nearBoxes = (() => { if (!targetBoxes.length) return null; const seeds = new Uint8Array(N); for (const b of targetBoxes) for (let y = b.y; y < b.y + b.height; y++) seeds.fill(1, y * width + b.x, y * width + b.x + b.width); const d = squaredDistanceTransform(seeds, width, height), limit = selectivePasteParameters(width, height).targetDilation ** 2; const out = new Uint8Array(N); for (let i = 0; i < N; i++) out[i] = d[i]! <= limit ? 1 : 0; return out; })();
  const laneMetrics = (out: Uint8Array) => {
    const metrics: Record<string, unknown> = { strongRaw: strongSet.length, strongRetained: strongSet.length ? round(strongSet.filter(i => strongAt(out, source, i)).length / strongSet.length, 4) : null, strongRawAll: strongAll.length, strongRetainedAll: strongAll.length ? round(strongAll.filter(i => strongAt(out, source, i)).length / strongAll.length, 4) : null };
    if (nearBoxes) { let outside = 0; for (let i = 0; i < N; i++) if (!nearBoxes[i] && (out[i * 4] !== source[i * 4] || out[i * 4 + 1] !== source[i * 4 + 1] || out[i * 4 + 2] !== source[i * 4 + 2])) outside++; metrics.changedOutsideBoxesFraction = round(outside / N); }
    if (products && productInterior && productCheck) {
      const full: number[] = [], rim: number[] = [], interior: number[] = [];
      for (let i = 0; i < N; i++) { if (!products[i]) continue; const d = cie76(out, source, i); full.push(d); if (productCheck[i]) interior.push(d); if (!productInterior[i]) rim.push(d); }
      metrics.productDE = stats(full); metrics.productRimDE = stats(rim); metrics.productInterior9DE = stats(interior);
      metrics.productSeamExcess = round(seamExcess(out, source, productInterior, width, height), 3);
    }
    return metrics;
  };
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
      ...laneMetrics(v.pixels),
      ...(name === 'mask' && GATE ? { serviceGateFacts: v.facts, serviceGate: Object.fromEntries(Object.entries(v.measurements).filter(([k]) => /^(collateral|taskRegions|promptTarget)/.test(k))) } : {}),
      ...(name === 'selective-full' && servicePath ? { serviceMeasurements: Object.fromEntries(Object.entries(v.measurements).filter(([k]) => /^(selective|taskRegions|promptTarget)/.test(k))) } : {}),
      ...(name === 'protect' ? { serviceMeasurements: Object.fromEntries(Object.entries(v.measurements).filter(([k]) => /^(protect|taskRegions|promptTarget)/.test(k))) } : {}),
    };
  }
  const differs = variants.mask.pixels.some((value, i) => value !== variants['selective-full'].pixels[i]);
  if (differs && pngBudget.left > 0) {
    pngBudget.left--;
    const dir = join(OUT, 'png', wave, task); mkdirSync(dir, { recursive: true });
    const name = String(record.call).replace('/', '-');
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
  // Call directories: --calls (relative to --runs: <wave>/images/<task>/[arm/]call-N), else every call in the wave range,
  // including the per-model arm folders (images/<task>/<arm>/call-N) of the routed waves.
  const jobs: { wave: string; task: string; dir: string }[] = [];
  if (CALLS) for (const rel of json(CALLS) as string[]) { const parts = rel.split('/'); jobs.push({ wave: parts[0]!, task: parts[2]!, dir: join(RUNS, rel) }); }
  else for (let w = W0; w <= W1; w++) {
    const wave = `wave${w}-001`, waveDir = join(RUNS, wave);
    if (!existsSync(join(waveDir, 'images'))) continue;
    for (const task of readdirSync(join(waveDir, 'images')).sort()) {
      const taskDir = join(waveDir, 'images', task), byNumber = (a: string, b: string) => Number(a.slice(5)) - Number(b.slice(5));
      for (const call of readdirSync(taskDir).filter(name => /^call-\d+$/.test(name)).sort(byNumber)) jobs.push({ wave, task, dir: join(taskDir, call) });
      for (const arm of readdirSync(taskDir).filter(name => !/^call-\d+$/.test(name) && existsSync(join(taskDir, name)) && !name.includes('.')).sort())
        try { for (const call of readdirSync(join(taskDir, arm)).filter(name => /^call-\d+$/.test(name)).sort(byNumber)) jobs.push({ wave, task, dir: join(taskDir, arm, call) }); } catch { /* not a directory */ }
    }
  }
  const indexes = new Map<string, Map<string, string>>();
  for (const { wave, task, dir } of jobs) {
    if (!existsSync(join(dir, 'raw-carrier.jpg')) || !existsSync(join(dir, 'runtime-auxiliary-binding.json'))) continue;
    if (LIMIT && count >= LIMIT) break;
    const key = `${wave}/${task}`;
    if (!indexes.has(key)) indexes.set(key, taskImageIndex(join(RUNS, wave, 'controllers', task)));
    let record: unknown;
    try { record = await replayCall(wave, task, dir, indexes.get(key)!, pngBudget); }
    catch (error) { record = { wave, task, call: dir.split('/').slice(-2).join('/'), error: String(error instanceof Error ? error.message : error) }; }
    appendFileSync(resultsPath, JSON.stringify(record) + '\n');
    count++;
    if (count % 20 === 0) console.log(`${count} calls, ${Math.round((Date.now() - started) / 1000)} s`);
  }
  summarize(resultsPath);
}

type VariantName = 'mask' | 'selective' | 'selective-full' | 'selective-noprotect' | 'protect';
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
    groups: Object.fromEntries(Object.entries(groups).map(([group, subset]) => [group, Object.fromEntries((['mask', 'selective', 'selective-full', 'selective-noprotect', 'protect'] as const).filter(name => subset.every(r => r[name])).map(name => [name, variantSummary(name, subset)]))])),
  };
  writeFileSync(join(OUT, 'summary.json'), JSON.stringify(summary, null, 1));
  console.log(JSON.stringify(summary, null, 1));
}

if (process.argv.includes('--summarize-only')) summarize(join(OUT, 'results.jsonl'));
else await main();
