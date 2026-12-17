// Hand-run measurement: does asking SAM 3.1 several text prompts in one `text-batch` line save Method wall time over
// asking them one at a time? (not in any gate). It drives the real local Sam31Runner from the saved engine settings
// (no network, no keys) on synthetic product-like frames generated here at the size a 12 MP photo reaches SAM in a
// Method run. Nothing is read from photo folders.
//
// Per frame, warm (the frame is encoded before timing) and with the arm order alternated per frame and repeat:
//   serial2 / batch2: `person`, `animal` asked as two lines vs one batch line
//   serial3 / batch3: the same plus the first subject noun
// Each arm decodes every returned mask the way the Method does (the serial arms decode before asking the next prompt).
// It records wall time, the child's own encode/decode times, the parent's share (wall minus child), the child's peak
// RSS during the arm, and whether serial and batched answers are byte-equal. It then runs resolveMethodSubject (the
// Method's SAM consumer) over the same frames through a counting port, to count requests by kind per photo.
// Usage: npx vite-node scripts/bench/samTextBatch/measure.ts [--frames 20] [--repeats 3] [--out <dir>]
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

import { METHOD_SAM_MAX_PIXELS, METHOD_SAM_VERSION, type MethodSamRequest, type MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import { SAM31_VERSION, type Sam31Request, type Sam31Response, type Sam31Source, type Sam31TextRequest } from '@/lib/segmentation/sam31Protocol';

/** The text prompts the Method asks first on every photo that reaches SAM (`EXCLUDED_NOUNS` in methodLocalSam.ts). */
export const EXCLUDED_PROMPTS = ['person', 'animal'] as const;
/** The subject noun the three-prompt arms add (the saved subject prompt a Method usually carries). */
export const SUBJECT_PROMPT = 'bottle';

/** The size a 4000x3000 (12 MP) photo is downscaled to before SAM (`downscaleForSam`). */
export function methodSamSize(width = 4000, height = 3000): { width: number; height: number } {
  const scale = Math.min(1, Math.sqrt(METHOD_SAM_MAX_PIXELS / (width * height)));
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

export interface Stats { readonly n: number; readonly median: number; readonly min: number; readonly max: number; readonly p10: number; readonly p90: number }

export function quantile(sorted: readonly number[], q: number): number {
  if (!sorted.length) return Number.NaN;
  const at = (sorted.length - 1) * q, lo = Math.floor(at), hi = Math.ceil(at);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (at - lo);
}

export function stats(values: readonly number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b);
  return { n: sorted.length, median: quantile(sorted, 0.5), min: sorted[0] ?? Number.NaN, max: sorted.at(-1) ?? Number.NaN,
    p10: quantile(sorted, 0.1), p90: quantile(sorted, 0.9) };
}

// ---------------------------------------------------------------------------------------------------------------
// Synthetic frames

export type Backdrop = 'plain' | 'gradient' | 'textured';
export type Shape = 'bottle' | 'box' | 'bag' | 'shoe';
export interface Frame { readonly width: number; readonly height: number; readonly rgba: Uint8Array; readonly backdrop: Backdrop; readonly shape: Shape }

const BACKDROPS: readonly Backdrop[] = ['plain', 'gradient', 'textured'];
const SHAPES: readonly Shape[] = ['bottle', 'box', 'bag', 'shoe'];

function prng(seed: number) {
  let state = seed >>> 0 || 1;
  return () => ((state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 2 ** 32);
}

/** Whether (u, v), in frame-relative units centred on the product, lies inside `shape`. */
function insideShape(shape: Shape, u: number, v: number): boolean {
  switch (shape) {
    case 'bottle': return (Math.abs(u) <= 0.16 && v >= -0.18 && v <= 0.42) || (Math.abs(u) <= 0.06 && v >= -0.42 && v < -0.18);
    case 'box': return Math.abs(u) <= 0.3 && Math.abs(v) <= 0.3;
    case 'bag': return u * u / 0.11 + (v - 0.05) ** 2 / 0.12 <= 1 || (Math.abs(Math.hypot(u, v + 0.22) - 0.17) <= 0.025 && v < -0.22);
    case 'shoe': return (Math.abs(u) <= 0.38 && v >= 0.05 && v <= 0.22) || ((u + 0.18) ** 2 / 0.04 + v * v / 0.05 <= 1 && v <= 0.05);
  }
}

/** A product-like shape on a plain, gradient or textured backdrop; deterministic per index. */
export function makeFrame(index: number, size = methodSamSize()): Frame {
  const random = prng(index * 7919 + 17);
  const backdrop = BACKDROPS[index % BACKDROPS.length]!, shape = SHAPES[Math.floor(index / BACKDROPS.length) % SHAPES.length]!;
  const { width, height } = size, rgba = new Uint8Array(width * height * 4);
  const base = [200 + random() * 50, 200 + random() * 50, 200 + random() * 50];
  const product = [20 + random() * 180, 20 + random() * 180, 20 + random() * 180];
  const cx = width * (0.4 + random() * 0.2), cy = height * (0.45 + random() * 0.1), scale = Math.min(width, height) * (0.7 + random() * 0.2);
  const cell = 24 + Math.floor(random() * 24);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4;
    let shade = 0;
    if (backdrop === 'gradient') shade = -60 * (y / height) + 20 * (x / width);
    else if (backdrop === 'textured') shade = (((x / cell) | 0) + ((y / cell) | 0)) % 2 ? -35 : 10;
    const inside = insideShape(shape, (x - cx) / scale, (y - cy) / scale);
    const lit = inside ? 25 * (1 - (y - cy + scale / 2) / scale) : 0;
    for (let c = 0; c < 3; c++) rgba[o + c] = Math.max(0, Math.min(255, Math.round(inside ? product[c]! + lit : base[c]! + shade)));
    rgba[o + 3] = 255;
  }
  return { width, height, rgba, backdrop, shape };
}

export function frameSource(frame: Pick<Frame, 'width' | 'height' | 'rgba'>): Sam31Source {
  return { width: frame.width, height: frame.height, rgbaBase64: Buffer.from(frame.rgba).toString('base64'),
    sha256: createHash('sha256').update(frame.rgba).digest('hex') };
}

// ---------------------------------------------------------------------------------------------------------------
// Arms

/** The slice of Sam31Runner the bench drives; tests pass a fake. */
export interface BenchRunner {
  segment(request: Sam31Request, signal: AbortSignal): Promise<Sam31Response>;
  segmentTextBatch(requests: readonly Sam31TextRequest[], signal: AbortSignal): Promise<readonly Sam31Response[]>;
  prewarmPhoto?(source: Sam31Source, signal: AbortSignal): Promise<void>;
  childProcessId?(): number | undefined;
}

export type ArmName = 'serial2' | 'batch2' | 'serial3' | 'batch3';
export const ARMS: readonly ArmName[] = ['serial2', 'batch2', 'serial3', 'batch3'];
export const armPrompts = (arm: ArmName): readonly string[] => arm.endsWith('3') ? [...EXCLUDED_PROMPTS, SUBJECT_PROMPT] : EXCLUDED_PROMPTS;

export interface ArmSample {
  readonly arm: ArmName;
  readonly frame: number;
  readonly repeat: number;
  readonly wallMs: number;
  /** The child's own reported encode + decode time over the arm's answers. */
  readonly childMs: number;
  readonly childEncodeMs: number;
  /** Parent time spent decoding mask base64 into bytes (what the Method's `decode` does per answer). */
  readonly parentDecodeMs: number;
  /** One digest per answer over its masks and scores, in prompt order. */
  readonly answerDigests: readonly string[];
  readonly peakRssMiB: number | null;
}

export function answerDigest(response: Pick<Sam31Response, 'masks' | 'detectedCount' | 'hasMore'>): string {
  const hash = createHash('sha256');
  hash.update(`${response.detectedCount}:${response.hasMore}`);
  for (const mask of response.masks) hash.update(`|${mask.score}|${mask.scoreKind}|${mask.alpha8Base64}`);
  return hash.digest('hex').slice(0, 16);
}

function decodeMasks(response: Sam31Response): number {
  let total = 0;
  for (const mask of response.masks) total += Buffer.from(mask.alpha8Base64, 'base64').length;
  return total;
}

const textRequest = (source: Sam31Source, text: string, id: string): Sam31TextRequest =>
  ({ version: SAM31_VERSION, requestId: id, source, mode: 'text', text });

/** Peak RSS of `pid` sampled every `everyMs` until `stop()`; null when ps cannot read it. */
export function sampleRss(pid: number | undefined, everyMs = 50, read: (pid: number) => Promise<number | null> = readRssKiB) {
  let peak = null as number | null, running = pid !== undefined;
  const loop = (async () => {
    while (running && pid !== undefined) {
      const kib = await read(pid);
      if (kib !== null) peak = Math.max(peak ?? 0, kib);
      await new Promise(done => setTimeout(done, everyMs));
    }
  })();
  return { async stop(): Promise<number | null> { running = false; await loop; return peak === null ? null : peak / 1024; } };
}

async function readRssKiB(pid: number): Promise<number | null> {
  try {
    const { stdout } = await promisify(execFile)('ps', ['-o', 'rss=', '-p', String(pid)]);
    const value = Number(stdout.trim());
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch { return null; }
}

export async function runArm(runner: BenchRunner, source: Sam31Source, arm: ArmName, frame: number, repeat: number,
  options: { now?: () => number; sampleMemory?: boolean } = {}): Promise<ArmSample> {
  const now = options.now ?? (() => performance.now());
  const signal = new AbortController().signal;
  const prompts = armPrompts(arm);
  const ids = prompts.map((prompt, index) => `bench-${frame}-${repeat}-${arm}-${index}`);
  const rss = options.sampleMemory === false ? null : sampleRss(runner.childProcessId?.());
  let decodeMs = 0;
  const decode = (response: Sam31Response) => { const at = now(); decodeMasks(response); decodeMs += now() - at; };
  const started = now();
  const responses: Sam31Response[] = [];
  if (arm.startsWith('serial')) {
    for (const [index, prompt] of prompts.entries()) {
      const response = await runner.segment(textRequest(source, prompt, ids[index]!), signal);
      decode(response);
      responses.push(response);
    }
  } else {
    for (const response of await runner.segmentTextBatch(prompts.map((prompt, index) => textRequest(source, prompt, ids[index]!)), signal)) {
      decode(response);
      responses.push(response);
    }
  }
  const wallMs = now() - started;
  const peakRssMiB = rss ? await rss.stop() : null;
  return {
    arm, frame, repeat, wallMs,
    childMs: responses.reduce((total, response) => total + response.elapsedMs.encode + response.elapsedMs.decode, 0),
    childEncodeMs: responses.reduce((total, response) => total + response.elapsedMs.encode, 0),
    parentDecodeMs: decodeMs,
    answerDigests: responses.map(answerDigest),
    peakRssMiB,
  };
}

/** Arm order for one frame and repeat: alternated so neither mode always runs first after the prewarm. */
export function armOrder(frame: number, repeat: number): readonly ArmName[] {
  return (frame + repeat) % 2 ? ['batch2', 'serial2', 'batch3', 'serial3'] : ['serial2', 'batch2', 'serial3', 'batch3'];
}

// ---------------------------------------------------------------------------------------------------------------
// Method request counting

export interface PhotoSamCount { readonly frame: number; readonly text: number; readonly interactive: number; readonly samMs: number; readonly route: string }

/** A MethodSamPort wrapper that counts requests by kind and the time spent waiting on them. */
export function countingPort(inner: { segment(request: MethodSamRequest, signal: AbortSignal): Promise<MethodSamResponse> }, now = () => performance.now()) {
  const tally = { text: 0, interactive: 0, samMs: 0 };
  return {
    tally,
    reset() { tally.text = 0; tally.interactive = 0; tally.samMs = 0; },
    port: {
      async segment(request: MethodSamRequest, signal: AbortSignal): Promise<MethodSamResponse> {
        tally[request.mode === 'text' ? 'text' : 'interactive']++;
        const at = now();
        try { return await inner.segment(request, signal); } finally { tally.samMs += now() - at; }
      },
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Report

export interface Report {
  readonly frames: number;
  readonly repeats: number;
  readonly size: { width: number; height: number };
  readonly arms: Readonly<Record<ArmName, { wall: Stats; child: Stats; parent: Stats; parentDecode: Stats; peakRssMiB: number | null }>>;
  /** Per frame and repeat, serial wall minus batched wall (positive = batch faster). */
  readonly saved2: Stats;
  readonly saved3: Stats;
  /** The same differences over the parent's share only (wall minus the child's reported compute): the IPC saving alone. */
  readonly savedParent2: Stats;
  readonly savedParent3: Stats;
  /** batch3 wall minus serial2 wall: what batching the subject noun costs when the early exit would have skipped it. */
  readonly batch3OverSerial2: Stats;
  readonly answersEqual: { readonly compared: number; readonly mismatched: number };
  readonly counting: { readonly photos: number; readonly reachedSam: number; readonly text: Stats; readonly interactive: Stats; readonly samMs: Stats } | null;
}

export function buildReport(samples: readonly ArmSample[], size: { width: number; height: number }, counts: readonly PhotoSamCount[] | null): Report {
  const by = (arm: ArmName) => samples.filter(sample => sample.arm === arm);
  const peak = (list: readonly ArmSample[]) => {
    const values = list.map(sample => sample.peakRssMiB).filter((value): value is number => value !== null);
    return values.length ? Math.max(...values) : null;
  };
  const arms = Object.fromEntries(ARMS.map(arm => [arm, {
    wall: stats(by(arm).map(sample => sample.wallMs)), child: stats(by(arm).map(sample => sample.childMs)),
    parent: stats(by(arm).map(sample => sample.wallMs - sample.childMs)), parentDecode: stats(by(arm).map(sample => sample.parentDecodeMs)),
    peakRssMiB: peak(by(arm)),
  }])) as Report['arms'];
  const key = (sample: ArmSample) => `${sample.frame}:${sample.repeat}`;
  const pair = (a: ArmName, b: ArmName) => {
    const right = new Map(by(b).map(sample => [key(sample), sample]));
    return by(a).flatMap(sample => { const other = right.get(key(sample)); return other ? [[sample, other] as const] : []; });
  };
  let compared = 0, mismatched = 0;
  for (const [serial, batch] of [...pair('serial2', 'batch2'), ...pair('serial3', 'batch3')]) {
    compared++;
    if (serial.answerDigests.join() !== batch.answerDigests.join()) mismatched++;
  }
  const reached = counts?.filter(count => count.text + count.interactive > 0) ?? [];
  return {
    frames: new Set(samples.map(sample => sample.frame)).size,
    repeats: new Set(samples.map(sample => sample.repeat)).size,
    size, arms,
    saved2: stats(pair('serial2', 'batch2').map(([serial, batch]) => serial.wallMs - batch.wallMs)),
    saved3: stats(pair('serial3', 'batch3').map(([serial, batch]) => serial.wallMs - batch.wallMs)),
    savedParent2: stats(pair('serial2', 'batch2').map(([serial, batch]) => (serial.wallMs - serial.childMs) - (batch.wallMs - batch.childMs))),
    savedParent3: stats(pair('serial3', 'batch3').map(([serial, batch]) => (serial.wallMs - serial.childMs) - (batch.wallMs - batch.childMs))),
    batch3OverSerial2: stats(pair('batch3', 'serial2').map(([batch, serial]) => batch.wallMs - serial.wallMs)),
    answersEqual: { compared, mismatched },
    counting: counts ? {
      photos: counts.length, reachedSam: reached.length,
      text: stats(reached.map(count => count.text)), interactive: stats(reached.map(count => count.interactive)), samMs: stats(reached.map(count => count.samMs)),
    } : null,
  };
}

const ms = (value: number) => Number.isFinite(value) ? value.toFixed(1) : '-';
const spread = (s: Stats) => `${ms(s.median)} [${ms(s.p10)}..${ms(s.p90)}]`;

export function formatReport(report: Report): string {
  const lines = [
    `frames ${report.frames} x repeats ${report.repeats} at ${report.size.width}x${report.size.height} (median [p10..p90], ms)`,
    'arm      wall                    child                   parent (wall-child)     parent decode     peak RSS MiB',
    ...ARMS.map(arm => {
      const a = report.arms[arm];
      return `${arm.padEnd(8)} ${spread(a.wall).padEnd(23)} ${spread(a.child).padEnd(23)} ${spread(a.parent).padEnd(23)} ${spread(a.parentDecode).padEnd(17)} ${a.peakRssMiB === null ? '-' : a.peakRssMiB.toFixed(0)}`;
    }),
    `saved by batching person+animal:          ${spread(report.saved2)}`,
    `saved by batching person+animal+noun:     ${spread(report.saved3)}`,
    `parent share saved, person+animal:        ${spread(report.savedParent2)}`,
    `parent share saved, person+animal+noun:   ${spread(report.savedParent3)}`,
    `batch3 minus serial2 (early-exit case):   ${spread(report.batch3OverSerial2)}`,
    `answers byte-equal: ${report.answersEqual.compared - report.answersEqual.mismatched}/${report.answersEqual.compared}`,
  ];
  if (report.counting) {
    const c = report.counting;
    lines.push(`method path: ${c.reachedSam}/${c.photos} photos reached SAM; per SAM photo text ${spread(c.text)}, interactive ${spread(c.interactive)}, SAM wait ${spread(c.samMs)} ms`);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Main

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1]! : fallback;
}

export function refuseHeldOutPath(path: string): string {
  if (/hold-?out|held-?out/i.test(path)) throw new Error('Refusing a held-out path.');
  return path;
}

async function main(): Promise<void> {
  const frames = Number(arg('frames', '20')), repeats = Number(arg('repeats', '3'));
  const repoRoot = resolve(import.meta.dirname, '../../..');
  const outDir = resolve(refuseHeldOutPath(arg('out', resolve(repoRoot, '.tmp/bench/samTextBatch'))));
  if (!Number.isInteger(frames) || frames < 1 || !Number.isInteger(repeats) || repeats < 1) throw new Error('--frames and --repeats must be positive integers.');
  const { engineSettingsPath, readEngineSettings } = await import('../../generalImageWorker/engineSettings');
  const { Sam31Runner } = await import('../../generalImageWorker/sam31Runner');
  const settings = await readEngineSettings(engineSettingsPath(process.env));
  const python = settings['sam31-python'], checkpoint = settings['sam31-checkpoint'], codeRoot = settings['sam31-code-root'];
  if (!python || !checkpoint || !codeRoot) throw new Error('SAM 3.1 is not set up in the engine settings.');
  const runner = new Sam31Runner({ python, checkpoint, codeRoot });
  const size = methodSamSize();
  const samples: ArmSample[] = [];
  const counts: PhotoSamCount[] = [];
  try {
    const signal = new AbortController().signal;
    // Load the child and warm the model on a throwaway frame first.
    await runner.prewarmPhoto(frameSource(makeFrame(9999, size)), signal);
    await runner.segment(textRequest(frameSource(makeFrame(9999, size)), 'person', 'bench-warm'), signal);
    for (let frame = 0; frame < frames; frame++) {
      const source = frameSource(makeFrame(frame, size));
      for (let repeat = 0; repeat < repeats; repeat++) {
        for (const arm of armOrder(frame, repeat)) {
          // Each arm starts warm: the frame's encoding is in the child's one-photo cache.
          await runner.prewarmPhoto(source, signal);
          samples.push(await runArm(runner, source, arm, frame, repeat));
        }
      }
      process.stdout.write(`frame ${frame + 1}/${frames}\n`);
    }
    // The Method's own requests per photo, through a counting port over the same child.
    const { resolveMethodSubject } = await import('@/lib/automation/generalImage/methodLocalSam');
    const { localMethodFixture } = await import('@/test/localMethodFixture');
    const { parseStoredGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
    const stored = await localMethodFixture() as unknown as Record<string, unknown> & { artifact: Record<string, unknown> };
    const parsed = parseStoredGeneralImageMethodDefinition({ ...stored, artifact: { ...stored.artifact, subjectPrompt: SUBJECT_PROMPT } });
    if (parsed?.schema !== 'general-image-method-v6') throw new Error('Expected a v6 look');
    const counter = countingPort({
      async segment(request, signal) {
        return { ...await runner.segment({ ...request, version: SAM31_VERSION } as Sam31Request, signal), version: METHOD_SAM_VERSION } as MethodSamResponse;
      },
    });
    for (let frame = 0; frame < frames; frame++) {
      counter.reset();
      const { record } = await resolveMethodSubject(parsed.artifact, makeFrame(frame, size), { segmenter: counter.port });
      counts.push({ frame, ...counter.tally, route: record.route });
    }
  } finally {
    await runner.close();
  }
  const report = buildReport(samples, size, counts);
  await mkdir(outDir, { recursive: true });
  await writeFile(resolve(outDir, 'samples.json'), JSON.stringify({ report, samples, counts }, null, 2));
  process.stdout.write(formatReport(report) + '\n');
}

// vite-node drops the script path from argv, so run unless imported by a test.
if (!process.env.VITEST) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
