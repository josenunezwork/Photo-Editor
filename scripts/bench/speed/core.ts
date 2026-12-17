// Pure parts of the speed benchmark: arguments, input refusal and hashing, statistics, the printed table,
// the receipt shape and CPU-profile hot spots. No browser, no child process; run.ts wires these to the world.
import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

/** Step ids in the order they run and print. */
export const SPEED_STEPS = ['cold-start', 'import-folder', 'first-thumbnail', 'open-photo', 'apply-edit', 'export-batch', 'cli-batch', 'ask-first-result'] as const;
export type SpeedStep = (typeof SPEED_STEPS)[number];

/**
 * Ask's send -> first draft painted, against the bench's own replay engine: editor and worker cost with a fixed,
 * zero-cost replayed model turn, never end-to-end Ask latency. Opt-in (`--steps ask-first-result`): it needs an
 * agentic build at --url, which the shared preview is not.
 */
export const ASK_STEP = 'ask-first-result' satisfies SpeedStep;
/** What a run without --steps measures, and what TOTAL and the worst step cover: the seven photo-set steps. */
export const DEFAULT_STEPS: readonly SpeedStep[] = SPEED_STEPS.filter(step => step !== ASK_STEP);

export const SPEED_STEP_LABELS: Readonly<Record<SpeedStep, string>> = {
  'cold-start': 'cold start',
  'import-folder': 'import a folder',
  'first-thumbnail': 'first thumbnail',
  'open-photo': 'open a photo',
  'apply-edit': 'apply an edit',
  'export-batch': 'export the batch',
  'cli-batch': 'CLI batch',
  'ask-first-result': 'Ask first result (replayed turn)',
};

/** Photo-set steps that run in the browser as one pass, one fresh context per run. The Ask step has its own pass. */
export const BROWSER_STEPS: readonly SpeedStep[] = DEFAULT_STEPS.filter(step => step !== 'cli-batch');
/** Steps that read the photo set; a run of only the Ask step reads no photo folder. */
export const PHOTO_STEPS: readonly SpeedStep[] = DEFAULT_STEPS;

export const DEFAULT_URL = 'http://127.0.0.1:4190/';
/** The loopback port the app's engine client calls (`VITE_GENERAL_IMAGE_WORKER_PORT`, default 48732). */
export const DEFAULT_ENGINE_PORT = 48732;
export const DEFAULT_RUNS = 3;
/** The fixed default photo set: the first 30 names of the sorted development mailbox list. */
export const DEFAULT_PHOTO_COUNT = 30;
export const RECEIPT_SCHEMA = 'speed-bench-v1';

export type ThrottleProfile = 'none' | 'adr0162';

export const BENCH_VIEWPORT = { width: 1440, height: 900 } as const;

/**
 * ADR 0162 profile (b), copied from STARTUP_TIMING_PROFILE in scripts/check-startup-timing.ts because importing
 * that file starts its own timing run. core.test.ts fails if the two drift apart.
 */
export const ADR0162_PROFILE = {
  viewport: BENCH_VIEWPORT,
  cpuRate: 4,
  network: {
    offline: false,
    latency: 40,
    downloadThroughput: (20 * 1_000_000) / 8,
    uploadThroughput: (5 * 1_000_000) / 8,
  },
} as const;

export interface SpeedBenchOptions {
  readonly url: string;
  readonly runs: number;
  readonly profile: ThrottleProfile;
  readonly folder: string | null;
  readonly list: string | null;
  readonly steps: readonly SpeedStep[];
  readonly cpuProfile: SpeedStep | null;
  readonly out: string | null;
  /** Where the Ask step's replay engine listens; must be the port the app at --url was built to call. */
  readonly enginePort: number;
}

const HELD_OUT = /hold[-_ ]?out|held[-_ ]?out/iu;

/** Throws on any path or name that names held-out data. Every input path and name passes through here. */
export function refuseHeldOutPath(value: string, what = 'path'): string {
  if (HELD_OUT.test(value)) throw new Error(`Refusing a held-out ${what}: the speed bench never reads holdout or heldout data.`);
  return value;
}

/** Only loopback URLs: the bench makes no request beyond this machine. */
export function requireLoopbackUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`--url is not a URL: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('--url must be http(s).');
  if (!isLoopbackHost(url.hostname)) throw new Error('--url must point at this machine (127.0.0.1, localhost or [::1]).');
  return url.href;
}

export function isLoopbackHost(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]' || hostname === '::1';
}

function parseStepList(value: string, flag: string): SpeedStep[] {
  const steps = value.split(',').map(part => part.trim()).filter(Boolean);
  for (const step of steps) {
    if (!(SPEED_STEPS as readonly string[]).includes(step)) throw new Error(`${flag}: unknown step "${step}". Steps: ${SPEED_STEPS.join(', ')}.`);
  }
  if (steps.length === 0) throw new Error(`${flag} needs at least one step.`);
  return SPEED_STEPS.filter(step => steps.includes(step));
}

export function parseSpeedBenchArgs(argv: readonly string[]): SpeedBenchOptions {
  let url = DEFAULT_URL;
  let runs = DEFAULT_RUNS;
  let profile: ThrottleProfile = 'none';
  let folder = null as string | null;
  let list = null as string | null;
  let steps: readonly SpeedStep[] = DEFAULT_STEPS;
  let cpuProfile = null as SpeedStep | null;
  let out = null as string | null;
  let enginePort = DEFAULT_ENGINE_PORT;
  const args = argv.filter(arg => arg !== '--');
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i]!;
    const value = (): string => {
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) throw new Error(`${flag} needs a value.`);
      i += 1;
      return next;
    };
    if (flag === '--url') url = requireLoopbackUrl(value());
    else if (flag === '--runs') {
      const n = Number(value());
      if (!Number.isInteger(n) || n < 1 || n > 25) throw new Error('--runs must be an integer from 1 to 25.');
      runs = n;
    } else if (flag === '--profile') {
      const name = value();
      if (name !== 'none' && name !== 'adr0162') throw new Error('--profile must be none or adr0162.');
      profile = name;
    } else if (flag === '--folder') folder = refuseHeldOutPath(value(), 'folder');
    else if (flag === '--list') list = refuseHeldOutPath(value(), 'list');
    else if (flag === '--steps') steps = parseStepList(value(), '--steps');
    else if (flag === '--cpu-profile') {
      const [step] = parseStepList(value(), '--cpu-profile');
      cpuProfile = step!;
    } else if (flag === '--out') out = value();
    else if (flag === '--engine-port') {
      const n = Number(value());
      if (!Number.isInteger(n) || n < 1024 || n > 65535) throw new Error('--engine-port must be an integer from 1024 to 65535.');
      enginePort = n;
    } else throw new Error(`Unknown flag: ${flag}. See docs/agents/speed-benchmark.md.`);
  }
  if (cpuProfile !== null && !steps.includes(cpuProfile)) steps = SPEED_STEPS.filter(step => steps.includes(step) || step === cpuProfile);
  return { url, runs, profile, folder, list, steps, cpuProfile, out, enginePort };
}

/** Names from a --list file: JSON string array, or one name per line (# comments allowed). */
export function parseListFile(source: string): string[] {
  const trimmed = source.trim();
  const names: unknown = trimmed.startsWith('[') ? JSON.parse(trimmed) : trimmed.split(/\r?\n/u).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  if (!Array.isArray(names) || !names.every((name): name is string => typeof name === 'string')) throw new Error('--list must be a JSON string array or one file name per line.');
  return validatePhotoNames(names);
}

const PHOTO_EXT = /\.(?:jpe?g|png|webp)$/iu;

export function validatePhotoNames(names: readonly string[]): string[] {
  if (names.length === 0) throw new Error('The photo list is empty.');
  for (const name of names) {
    refuseHeldOutPath(name, 'photo name');
    if (name !== basename(name) || name.includes('\0') || !PHOTO_EXT.test(name)) throw new Error('Photo list entries must be plain .jpg, .jpeg, .png or .webp file names.');
  }
  if (new Set(names).size !== names.length) throw new Error('The photo list repeats a name.');
  return [...names].sort();
}

/** The default set: sorted named list, first DEFAULT_PHOTO_COUNT by index. */
export function defaultPhotoNames(namedList: readonly string[]): string[] {
  const sorted = validatePhotoNames(namedList);
  if (sorted.length < DEFAULT_PHOTO_COUNT) throw new Error(`The named list has ${sorted.length.toString()} photos; the bench needs ${DEFAULT_PHOTO_COUNT.toString()}.`);
  return sorted.slice(0, DEFAULT_PHOTO_COUNT);
}

export interface InputPhoto {
  /** Absolute path; stays in memory only, never written to the receipt. */
  readonly path: string;
  /** Neutral name the bench hands to the app and the CLI: photo-01.jpg, photo-02.png, ... */
  readonly stagedName: string;
  readonly sha256: string;
  readonly bytes: number;
}

export function stagedNameFor(index: number, originalName: string): string {
  const ext = extname(originalName).toLowerCase();
  return `photo-${String(index + 1).padStart(2, '0')}${ext}`;
}

/** Resolves, refuses held-out paths (also after symlinks), and hashes each input in list order. */
export async function hashInputs(folder: string, names: readonly string[]): Promise<InputPhoto[]> {
  refuseHeldOutPath(folder, 'folder');
  const physicalFolder = refuseHeldOutPath(await realpath(folder), 'folder');
  const photos: InputPhoto[] = [];
  for (const [index, name] of names.entries()) {
    refuseHeldOutPath(name, 'photo name');
    const path = refuseHeldOutPath(await realpath(resolve(physicalFolder, name)), 'photo path');
    const info = await stat(path);
    if (!info.isFile()) throw new Error(`Input ${(index + 1).toString()} is not a file.`);
    const bytes = await readFile(path);
    photos.push({ path, stagedName: stagedNameFor(index, name), sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength });
  }
  return photos;
}

/** One digest over the ordered (sha256, bytes) pairs: equal digests mean the same inputs. */
export function inputSetDigest(inputs: readonly Pick<InputPhoto, 'sha256' | 'bytes'>[]): string {
  const hash = createHash('sha256');
  for (const input of inputs) hash.update(`${input.sha256}:${input.bytes.toString()}\n`);
  return hash.digest('hex');
}

export function median(values: readonly number[]): number {
  if (values.length === 0) throw new Error('median of an empty list');
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export interface StepStats {
  readonly median: number;
  readonly max: number;
  readonly min: number;
  /** max - min: the run-to-run spread this step must beat to claim a change. */
  readonly spread: number;
}

export function stepStats(seconds: readonly number[]): StepStats {
  const minValue = Math.min(...seconds);
  const maxValue = Math.max(...seconds);
  return { median: round3(median(seconds)), max: round3(maxValue), min: round3(minValue), spread: round3(maxValue - minValue) };
}

export function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * TOTAL is the sum of step medians a person waits through in sequence. Import and first thumbnail share one
 * start event, so they count once, as the longer of the two.
 */
export function totalSeconds(stats: Partial<Record<SpeedStep, StepStats>>): number {
  let total = 0;
  for (const step of DEFAULT_STEPS) {
    if (step === 'import-folder' || step === 'first-thumbnail') continue;
    total += stats[step]?.median ?? 0;
  }
  total += Math.max(stats['import-folder']?.median ?? 0, stats['first-thumbnail']?.median ?? 0);
  return round3(total);
}

/** The photo-set step with the largest median (the Ask step stands apart: its model turn is replayed). */
export function worstStep(stats: Partial<Record<SpeedStep, StepStats>>): SpeedStep | null {
  let worst = null as SpeedStep | null;
  for (const step of DEFAULT_STEPS) {
    const value = stats[step];
    if (value && (worst === null || value.median > stats[worst]!.median)) worst = step;
  }
  return worst;
}

export function formatTable(stats: Partial<Record<SpeedStep, StepStats>>, runs: Partial<Record<SpeedStep, readonly number[]>>): string {
  const rows = [['step', 'median s', 'max s', 'spread s', 'runs s']];
  for (const step of SPEED_STEPS) {
    const value = stats[step];
    if (!value) continue;
    rows.push([SPEED_STEP_LABELS[step], value.median.toFixed(3), value.max.toFixed(3), value.spread.toFixed(3), (runs[step] ?? []).map(n => n.toFixed(3)).join(' ')]);
  }
  const widths = rows[0]!.map((_, col) => Math.max(...rows.map(row => row[col]!.length)));
  const lines = rows.map(row => row.map((cell, col) => (col === 0 || col === 4 ? cell.padEnd(widths[col]!) : cell.padStart(widths[col]!))).join('  ').trimEnd());
  lines.splice(1, 0, widths.map(width => '-'.repeat(width)).join('  '));
  lines.push(`TOTAL ${totalSeconds(stats).toFixed(3)}s (median)`);
  if (stats[ASK_STEP]) lines.push(`(${SPEED_STEP_LABELS[ASK_STEP]} is outside TOTAL: editor+worker cost with a replayed model turn)`);
  return lines.join('\n');
}

export interface MachineInfo {
  readonly platform: string;
  readonly release: string;
  readonly arch: string;
  readonly cpuModel: string;
  readonly cpuCount: number;
  readonly memoryGiB: number;
}

export interface SpeedReceipt {
  readonly schema: typeof RECEIPT_SCHEMA;
  readonly createdAt: string;
  /** Commit the shared preview reports in /__meta.json: what the browser steps measured. */
  readonly previewCommit: string | null;
  /** Commit of the checkout that ran the bench: what the CLI step measured. */
  readonly checkoutCommit: string | null;
  readonly checkoutDirty: boolean | null;
  readonly machine: MachineInfo;
  readonly node: string;
  readonly chromium: string | null;
  readonly profile: ThrottleProfile;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly runsPerStep: number;
  readonly inputs: { readonly count: number; readonly totalBytes: number; readonly digest: string; readonly files: readonly { readonly sha256: string; readonly bytes: number }[] };
  readonly cli: { readonly command: string; readonly exitCodes: readonly number[]; readonly released: readonly number[]; readonly held: readonly number[] } | null;
  readonly steps: Partial<Record<SpeedStep, StepStats & { readonly runs: readonly number[] }>>;
  readonly totalSeconds: number;
  readonly worstStep: SpeedStep | null;
  /** Requests to anything but loopback seen during the run; must be 0. */
  readonly nonLoopbackRequests: number;
  /** Hot spots of one extra, untimed, profiled run of one step (--cpu-profile). */
  readonly cpuProfile: CpuProfileSummary | null;
  /** Present only when the Ask step ran: its stage breakdown. */
  readonly ask?: AskReceipt;
}

export interface CpuProfileSummary {
  readonly step: SpeedStep;
  readonly profiles: number;
  readonly totalMs: number;
  readonly gcMs: number;
  readonly hotSpots: readonly HotSpot[];
}

export interface ReceiptInput {
  readonly createdAt: Date;
  readonly previewCommit: string | null;
  readonly checkoutCommit: string | null;
  readonly checkoutDirty: boolean | null;
  readonly machine: MachineInfo;
  readonly node: string;
  readonly chromium: string | null;
  readonly profile: ThrottleProfile;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly runsPerStep: number;
  readonly inputs: readonly Pick<InputPhoto, 'sha256' | 'bytes'>[];
  readonly cli: SpeedReceipt['cli'];
  readonly runs: Partial<Record<SpeedStep, readonly number[]>>;
  readonly nonLoopbackRequests: number;
  readonly cpuProfile?: CpuProfileSummary | null;
  readonly askRuns?: readonly AskRun[];
}

/** Builds the receipt from numbers only: no file names, no paths, no images. */
export function buildReceipt(input: ReceiptInput): SpeedReceipt {
  const steps: Partial<Record<SpeedStep, StepStats & { runs: readonly number[] }>> = {};
  const stats: Partial<Record<SpeedStep, StepStats>> = {};
  for (const step of SPEED_STEPS) {
    const runs = input.runs[step];
    if (!runs || runs.length === 0) continue;
    stats[step] = stepStats(runs);
    steps[step] = { ...stats[step], runs: runs.map(round3) };
  }
  return {
    schema: RECEIPT_SCHEMA,
    createdAt: input.createdAt.toISOString(),
    previewCommit: input.previewCommit,
    checkoutCommit: input.checkoutCommit,
    checkoutDirty: input.checkoutDirty,
    machine: input.machine,
    node: input.node,
    chromium: input.chromium,
    profile: input.profile,
    viewport: input.viewport,
    runsPerStep: input.runsPerStep,
    inputs: {
      count: input.inputs.length,
      totalBytes: input.inputs.reduce((sum, file) => sum + file.bytes, 0),
      digest: inputSetDigest(input.inputs),
      files: input.inputs.map(file => ({ sha256: file.sha256, bytes: file.bytes })),
    },
    cli: input.cli,
    steps,
    totalSeconds: totalSeconds(stats),
    worstStep: worstStep(stats),
    nonLoopbackRequests: input.nonLoopbackRequests,
    cpuProfile: input.cpuProfile ?? null,
    ...(input.askRuns && input.askRuns.length > 0 ? { ask: buildAskReceipt(input.askRuns) } : {}),
  };
}

/** Receipt file name from a timestamp: 2026-12-06T12-30-05Z.json (no colons). */
export function receiptFileName(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/u, 'Z').replace(/:/gu, '-') + '.json';
}

export function resolveOut(out: string | null, repoRoot: string, at: Date): string {
  if (out === null) return resolve(repoRoot, '.tmp/bench/speed', receiptFileName(at));
  return isAbsolute(out) ? out : resolve(repoRoot, out);
}

// --- Ask first result ----------------------------------------------------------------------------------

/** What the Ask step measures, written into the receipt and the printed table so nobody reads it as Ask latency. */
export const ASK_STEP_MEANING = 'editor+worker cost with a replayed turn (bench replay engine, no model, no spend); not end-to-end Ask latency';
/** The fixed request. Not served on device, so Ask sends it to the engine; the replay answers it with a warm adjust. */
export const ASK_REQUEST = 'Turn the sky into a dramatic orange sunset';
export const ASK_PHOTO_NAME = 'photo-ask.png';
export const ASK_PHOTO_SIZE = { width: 1600, height: 1200 } as const;

/** Stage names in order; their seconds add up to the step's seconds. */
export const ASK_STAGES = ['request built', 'planner turn (replayed)', 'program run', 'review turns (replayed)', 'to first draw', 'first draft painted'] as const;
export type AskStage = (typeof ASK_STAGES)[number];

/** Page-clock milliseconds (performance.now) of one Ask send. */
export interface AskMarks {
  /** The send click's own event timeStamp. */
  readonly send: number;
  /** Each engine /v1/turn request: start and response end. */
  readonly turns: readonly { readonly start: number; readonly end: number }[];
  /** Workspace canvas draw calls and the animation frame that put each on screen, with the canvas size. */
  readonly draws: readonly { readonly draw: number; readonly frame: number; readonly width: number; readonly height: number }[];
}

export interface AskRun {
  readonly seconds: number;
  readonly stages: Readonly<Record<AskStage, number>>;
  /** Engine turns that finished before the first draft was drawn. */
  readonly turnsBeforeDraft: number;
  /** Size of the workspace canvas the first draft was drawn into (the first visible result, of any size). */
  readonly draftCanvas: { readonly width: number; readonly height: number };
  /** 1-minute load average when the run ended. */
  readonly loadAverage1m: number;
}

/**
 * Splits send -> first draft painted into stages. The first draft is the first workspace draw after the planner
 * turn's response: the editor has nothing new to draw before the engine answers.
 */
export function askStages(marks: AskMarks, loadAverage1m: number): AskRun {
  const turns = [...marks.turns].sort((a, b) => a.start - b.start);
  const planner = turns[0];
  if (!planner) throw new Error('Ask sent no engine turn: the request was not routed to the bench replay engine.');
  if (planner.start < marks.send) throw new Error('An engine turn started before the send click.');
  const first = [...marks.draws].sort((a, b) => a.draw - b.draw).find(draw => draw.draw > planner.end);
  if (!first) throw new Error('No draft was drawn on the canvas after the planner turn returned.');
  const later = turns.slice(1).filter(turn => turn.end <= first.draw);
  const lastEnd = later.length > 0 ? Math.max(...later.map(turn => turn.end)) : planner.end;
  const ms: Record<AskStage, number> = {
    'request built': planner.start - marks.send,
    'planner turn (replayed)': planner.end - planner.start,
    'program run': (later[0]?.start ?? first.draw) - planner.end,
    'review turns (replayed)': later[0] ? lastEnd - later[0].start : 0,
    'to first draw': later[0] ? first.draw - lastEnd : 0,
    'first draft painted': first.frame - first.draw,
  };
  const stages = Object.fromEntries(ASK_STAGES.map(stage => [stage, round3(ms[stage] / 1000)])) as Record<AskStage, number>;
  return { seconds: round3((first.frame - marks.send) / 1000), stages, turnsBeforeDraft: 1 + later.length, draftCanvas: { width: first.width, height: first.height }, loadAverage1m: round3(loadAverage1m) };
}

export interface AskReceipt {
  readonly meaning: typeof ASK_STEP_MEANING;
  readonly engine: 'replay';
  readonly request: typeof ASK_REQUEST;
  readonly photo: { readonly synthetic: true; readonly width: number; readonly height: number };
  readonly stages: Readonly<Record<AskStage, StepStats & { readonly runs: readonly number[] }>>;
  readonly slowestStage: AskStage;
  readonly turnsBeforeDraft: readonly number[];
  readonly draftCanvas: readonly { readonly width: number; readonly height: number }[];
  readonly loadAverage1m: readonly number[];
}

export function buildAskReceipt(runs: readonly AskRun[]): AskReceipt {
  if (runs.length === 0) throw new Error('No Ask runs to summarise.');
  const stages = Object.fromEntries(ASK_STAGES.map(stage => {
    const values = runs.map(run => run.stages[stage]);
    return [stage, { ...stepStats(values), runs: values }];
  })) as Record<AskStage, StepStats & { runs: number[] }>;
  const slowestStage = ASK_STAGES.reduce((worst, stage) => (stages[stage].median > stages[worst].median ? stage : worst), ASK_STAGES[0]);
  return {
    meaning: ASK_STEP_MEANING,
    engine: 'replay',
    request: ASK_REQUEST,
    photo: { synthetic: true, ...ASK_PHOTO_SIZE },
    stages,
    slowestStage,
    turnsBeforeDraft: runs.map(run => run.turnsBeforeDraft),
    draftCanvas: runs.map(run => run.draftCanvas),
    loadAverage1m: runs.map(run => run.loadAverage1m),
  };
}

export function formatAskStages(ask: AskReceipt): string {
  const rows = [['Ask stage', 'median s', 'spread s', 'runs s']];
  for (const stage of ASK_STAGES) {
    const value = ask.stages[stage];
    rows.push([stage, value.median.toFixed(3), value.spread.toFixed(3), value.runs.map(n => n.toFixed(3)).join(' ')]);
  }
  const widths = rows[0]!.map((_, col) => Math.max(...rows.map(row => row[col]!.length)));
  const lines = rows.map(row => row.map((cell, col) => (col === 0 || col === 3 ? cell.padEnd(widths[col]!) : cell.padStart(widths[col]!))).join('  ').trimEnd());
  lines.push(`slowest stage: ${ask.slowestStage} · ${ask.meaning} · load average ${ask.loadAverage1m.map(n => n.toFixed(1)).join(' ')}`);
  return lines.join('\n');
}

/** A deterministic synthetic RGBA PNG (gradients plus a horizon band): no photo is read for the Ask step. */
export function syntheticPhotoPng(width: number = ASK_PHOTO_SIZE.width, height: number = ASK_PHOTO_SIZE.height): Buffer {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0;
    const sky = y < height * 0.55;
    for (let x = 0; x < width; x += 1) {
      const o = y * stride + 1 + x * 4;
      raw[o] = sky ? 90 + Math.round((60 * y) / height) : 70 + Math.round((80 * x) / width);
      raw[o + 1] = sky ? 140 + Math.round((60 * y) / height) : 110 - Math.round((40 * y) / height);
      raw[o + 2] = sky ? 230 - Math.round((50 * y) / height) : 60;
      raw[o + 3] = 255;
    }
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// --- CPU profile hot spots ------------------------------------------------------------------------------

/** The subset of the V8 / Chrome DevTools .cpuprofile format the summary reads. */
export interface CpuProfile {
  readonly nodes: readonly {
    readonly id: number;
    readonly callFrame: { readonly functionName: string; readonly url: string; readonly lineNumber: number; readonly columnNumber?: number };
    readonly hitCount?: number;
  }[];
  readonly samples?: readonly number[];
  readonly timeDeltas?: readonly number[];
  readonly startTime: number;
  readonly endTime: number;
}

export interface HotSpot {
  readonly functionName: string;
  /** url or path as the profiler recorded it, with a 1-based line: "file:line". */
  readonly location: string;
  readonly selfMs: number;
  readonly selfShare: number;
}

const IDLE_FRAMES = new Set(['(idle)', '(program)', '(garbage collector)', '(root)']);

/**
 * Self time per function across one or more profiles. Uses sample deltas when present (accurate), else
 * hitCount x mean interval. Idle, program and root frames are left out; GC is reported separately.
 */
export function topSelfTime(profiles: readonly CpuProfile[], limit = 3, rootDir = ''): { hotSpots: HotSpot[]; totalMs: number; gcMs: number } {
  const selfUs = new Map<string, { functionName: string; location: string; us: number }>();
  let totalUs = 0;
  let gcUs = 0;
  for (const profile of profiles) {
    const byId = new Map(profile.nodes.map(node => [node.id, node]));
    const nodeUs = new Map<number, number>();
    if (profile.samples && profile.timeDeltas && profile.samples.length === profile.timeDeltas.length) {
      // timeDeltas[i] is the gap before sample i; attribute it to the sample it leads into.
      for (let i = 0; i < profile.samples.length; i += 1) {
        const id = profile.samples[i]!;
        nodeUs.set(id, (nodeUs.get(id) ?? 0) + Math.max(0, profile.timeDeltas[i]!));
      }
    } else {
      const hits = profile.nodes.reduce((sum, node) => sum + (node.hitCount ?? 0), 0);
      const interval = hits > 0 ? (profile.endTime - profile.startTime) / hits : 0;
      for (const node of profile.nodes) nodeUs.set(node.id, (node.hitCount ?? 0) * interval);
    }
    for (const [id, us] of nodeUs) {
      const node = byId.get(id);
      if (!node) continue;
      const frame = node.callFrame;
      if (frame.functionName === '(garbage collector)') gcUs += us;
      if (IDLE_FRAMES.has(frame.functionName)) continue;
      totalUs += us;
      const location = `${shortenLocation(frame.url, rootDir)}:${(frame.lineNumber + 1).toString()}`;
      const functionName = frame.functionName || '(anonymous)';
      const key = `${functionName}@${location}`;
      const entry = selfUs.get(key) ?? { functionName, location, us: 0 };
      entry.us += us;
      selfUs.set(key, entry);
    }
  }
  const hotSpots = [...selfUs.values()]
    .sort((a, b) => b.us - a.us)
    .slice(0, limit)
    .map(entry => ({ functionName: entry.functionName, location: entry.location, selfMs: round3(entry.us / 1000), selfShare: totalUs > 0 ? round3(entry.us / totalUs) : 0 }));
  return { hotSpots, totalMs: round3(totalUs / 1000), gcMs: round3(gcUs / 1000) };
}

/** Repo-relative path for file:// and absolute URLs under rootDir; anything else as recorded. */
export function shortenLocation(url: string, rootDir: string): string {
  if (!url) return '(native)';
  let path = url;
  if (path.startsWith('file://')) {
    try {
      path = decodeURIComponent(new URL(path).pathname);
    } catch {
      // keep the raw url
    }
  }
  const root = rootDir.endsWith('/') ? rootDir : rootDir + '/';
  if (rootDir && path.startsWith(root)) return path.slice(root.length);
  const nodeModules = path.lastIndexOf('/node_modules/');
  if (nodeModules >= 0) return path.slice(nodeModules + 1);
  try {
    const parsed = new URL(path);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.pathname.replace(/^\//u, '');
  } catch {
    // not a URL
  }
  return path;
}

/**
 * vite-node runs transformed TypeScript and --cpu-prof does not apply source maps, so profile lines for repo .ts
 * files are off. Finds the 1-based source line that defines `name` (function, const/let arrow, or method), or
 * null when the name is anonymous or not found exactly once.
 */
export function findDefinitionLine(source: string, name: string): number | null {
  if (!/^[A-Za-z_$][\w$]*$/u.test(name)) return null;
  const escaped = name.replace(/\$/gu, '\\$');
  const pattern = new RegExp(`(?:\\bfunction\\*?\\s+${escaped}\\s*[<(]|\\b(?:const|let|var)\\s+${escaped}\\s*(?::[^=]+)?=|^\\s*(?:(?:public|private|protected|static|async|readonly)\\s+)*${escaped}\\s*\\([^)]*\\)\\s*(?::[^{]+)?\\{)`, 'u');
  const hits: number[] = [];
  source.split('\n').forEach((line, index) => { if (pattern.test(line)) hits.push(index + 1); });
  return hits.length === 1 ? hits[0]! : null;
}
