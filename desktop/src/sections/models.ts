// The `models` section: native segmentation models on the Mac GPU, one supervised long-lived child per model.
//
// - Settings: `<userData>/desktop.json` `{ engineRepo, modelsPython, sam31Checkpoint?, sam31CodeRoot?, isnetModel? }`,
//   every path absolute. No `modelsPython` (the engine's venv) means `not-configured`, and the editor keeps its web path.
//   IS-Net runs `<engineRepo>/desktop/native/isnetNative.py` on the pinned LiteRT file the command-line runner caches
//   (`~/.cache/gimpshop/models/...`; the script checks its SHA-256 and length). SAM 3.1 runs the engine's own
//   `<engineRepo>/scripts/generalImageWorker/sam31Native.py`, read-only, which checks its checkpoint the same way.
//   Nothing is downloaded and nothing leaves the device: the children read stdin and write stdout only.
// - SAM trust, as the engine's sam31Runner.ts: before a SAM child starts, the BPE vocabulary under `sam31CodeRoot` must
//   be a plain file (not a link) with the pinned SHA-256 and the `muggled_sam` Python tree must have the pinned digest.
//   Anything else leaves sam31 out of `models.status` (IS-Net unaffected). Checked before every spawn, not each request.
// - Core ML: the child gets `--coreml-cache` under the same conditions the engine uses (macOS, a compiled encoder for
//   this checkpoint and OS major under `~/Library/Caches/GIMPshop Web/sam31-coreml`, built by the coremltools version
//   installed beside `modelsPython`); otherwise it encodes on MPS. The shell reads no engine setting or environment.
// - Spawn: `execFile`-style argument arrays, `shell: false`, `python -I`, a two-entry PATH, no inherited environment.
// - A child starts on the first `models.segment` (a person's editor action; ADR 0263), never on `status`, and stops
//   after IDLE_STOP_MS without a request and on quit. Only children this section spawned are ever signalled: the
//   section holds their process objects and never looks a PID up, so the engine's own SAM child is never touched.
// - Caps: one request runs per model and at most MAX_QUEUED wait (`unavailable` beyond); a reply line is capped; a
//   start or request that runs out of time ends the child (`timeout`); a crash ends the request (`failed`) and the next
//   request starts a fresh child. MAX_CRASHES within CRASH_WINDOW_MS turns the model off until the app restarts.
// - Every failure crosses as a code only; a child's stderr is never read.

import { spawn as nodeSpawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as nodeFs from 'node:fs';
import { homedir, release } from 'node:os';
import * as nodePath from 'node:path';

import {
  DESKTOP_MAX_NAMED_MASKS,
  DESKTOP_MAX_SEGMENT_MASKS,
  DESKTOP_MAX_TRANSFER_BYTES,
  DESKTOP_MODELS,
  DESKTOP_SAM31_CHECKPOINT_SHA256,
  type DesktopErrorCode,
  type DesktopModel,
  type DesktopSegmentMask,
  type DesktopSegmentRequest,
} from '../../../src/lib/platform/host/desktopBridgeContract';
import { DesktopSectionError, type DesktopSection, type SectionContext } from '../ipcRouter';

export const IDLE_STOP_MS = 5 * 60_000;
export const MAX_QUEUED = 2;
export const MAX_CRASHES = 3;
export const CRASH_WINDOW_MS = 10 * 60_000;
export const STOP_GRACE_MS = 2000;
/** IS-Net answers its model plane: 1024 square, as `salientObjectProbability`. */
export const ISNET_PLANE = 1024;
const HEADER_LINE_LIMIT = 4096;
const SAM_MAX_MASKS = DESKTOP_MAX_SEGMENT_MASKS;
const SAM_VERSION = 'sam3.1-selection-v1';
const HOLDOUT = /held-?out|hold-?out/iu;

export const MODEL_TIMEOUTS: Readonly<Record<DesktopModel, { readonly startMs: number; readonly requestMs: number }>> = Object.freeze({
  // Load is a 176 MB hash plus kernel warm-up (about 2 s measured); a 24 MP answer is under 2 s.
  isnet: { startMs: 60_000, requestMs: 60_000 },
  // The 3.3 GiB checkpoint is hashed and moved to the GPU before the ready line.
  sam31: { startMs: 240_000, requestMs: 90_000 },
});

export interface ModelsConfig {
  readonly engineRepo: string;
  readonly python: string;
  readonly isnetModel: string;
  readonly sam31Checkpoint: string | null;
  readonly sam31CodeRoot: string | null;
}

export interface ReadableLike { on(event: 'data', listener: (chunk: Buffer) => void): unknown }
export interface ModelChildLike {
  readonly stdin: { write(chunk: Uint8Array | string): boolean; end(): void; on(event: 'error', listener: () => void): unknown } | null;
  readonly stdout: ReadableLike | null;
  on(event: 'exit', listener: (code: number | null, signal: string | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  kill(signal: 'SIGTERM' | 'SIGKILL'): boolean;
}

export interface ModelsDeps {
  readonly platform: NodeJS.Platform;
  readonly userDataPath: string;
  readonly home: string;
  readonly isFile: (path: string) => boolean;
  readonly isDirectory: (path: string) => boolean;
  readonly readText: (path: string) => string | null;
  readonly spawn: (command: string, args: readonly string[], env: Readonly<Record<string, string>>) => ModelChildLike;
  readonly now: () => number;
  readonly setTimer: (callback: () => void, ms: number) => unknown;
  readonly clearTimer: (timer: unknown) => void;
  /** `os.release()`; the Core ML cache key carries its major. */
  readonly osRelease?: string;
  /** Whether the SAM code root may run; defaults to sam31RuntimeTrusted with the pinned digests. */
  readonly verifySam31?: (codeRoot: string) => boolean;
}

// --- SAM trust and Core ML, ported from scripts/generalImageWorker/sam31Runner.ts (drift-guarded by models.test.ts)

/** The pinned digests of the muggled_sam Python tree and its BPE vocabulary, as sam31Runner.ts. */
export const MUGGLED_SAM_TREE_SHA256 = 'd3e32dddf3a621756a3eae268da87e1d1a20d99923b73605dccd8bf85329cf79';
export const MUGGLED_SAM31_BPE_SHA256 = '0a2832453002b600dbf349ffed3ac7ed43b404da059b9229f2138313f473839b';
/** `~/<segments>` is where sam31CoremlConvert.py writes `<key>/{encoder.mlmodelc,manifest.json}`. */
export const SAM31_COREML_CACHE_SEGMENTS = Object.freeze(['Library', 'Caches', 'GIMPshop Web', 'sam31-coreml'] as const);

export function sam31VocabularyPath(codeRoot: string): string {
  return nodePath.resolve(codeRoot, 'muggled_sam', 'v3p1_sam', 'resources', 'samv3_bpe_vocab_table.txt.lzma');
}

/** sam31Runner's tree digest: every `.py` under `muggled_sam` (no `__pycache__`), sorted by path; a link throws. */
export function sam31TreeDigest(codeRoot: string): string {
  const root = nodePath.resolve(codeRoot, 'muggled_sam');
  const paths: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of nodeFs.readdirSync(directory, { withFileTypes: true })) {
      const path = nodePath.resolve(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error('untrusted-sam31-link');
      if (entry.isDirectory() && entry.name !== '__pycache__') visit(path);
      else if (entry.isFile() && entry.name.endsWith('.py')) paths.push(path);
    }
  };
  visit(root);
  const hash = createHash('sha256');
  for (const path of paths.sort()) {
    hash.update(path.slice(root.length + 1).replaceAll('\\', '/'));
    hash.update('\0');
    hash.update(nodeFs.readFileSync(path));
    hash.update('\0');
  }
  return hash.digest('hex');
}

/** True when the vocabulary is a plain file with the expected digest and the tree digest matches; false on any error. */
export function sam31RuntimeTrusted(codeRoot: string, expected: { readonly vocabulary: string; readonly tree: string } = { vocabulary: MUGGLED_SAM31_BPE_SHA256, tree: MUGGLED_SAM_TREE_SHA256 }): boolean {
  try {
    const vocabulary = sam31VocabularyPath(codeRoot);
    const stat = nodeFs.lstatSync(vocabulary);
    if (stat.isSymbolicLink() || !stat.isFile()) return false;
    if (createHash('sha256').update(nodeFs.readFileSync(vocabulary)).digest('hex') !== expected.vocabulary) return false;
    return sam31TreeDigest(codeRoot) === expected.tree;
  } catch { return false; }
}

/**
 * sam31Runner's `sam31CoremlCache`: the cache root when a compiled encoder exists for this checkpoint and OS major,
 * built by a coremltools version installed beside `python` (a venv's `bin/python`); null means MPS.
 */
export function sam31CoremlCacheRoot(python: string, cacheRoot: string, platform: NodeJS.Platform, osRelease: string): string | null {
  if (platform !== 'darwin') return null;
  const prefix = `sam31-${DESKTOP_SAM31_CHECKPOINT_SHA256.slice(0, 16)}-ct`, suffix = `-darwin${osRelease.split('.')[0]}`;
  const venvLib = nodePath.join(nodePath.dirname(nodePath.dirname(python)), 'lib');
  try {
    const sitePackages = nodeFs.readdirSync(venvLib).filter(name => /^python3\.\d+$/.test(name)).map(name => nodePath.join(venvLib, name, 'site-packages'));
    for (const name of nodeFs.readdirSync(cacheRoot)) {
      if (!name.startsWith(prefix) || !name.endsWith(suffix)) continue;
      const version = name.slice(prefix.length, -suffix.length);
      if (!/^[0-9][0-9A-Za-z.+-]{0,40}$/.test(version) || !nodeFs.existsSync(nodePath.join(cacheRoot, name, 'manifest.json')) || !nodeFs.existsSync(nodePath.join(cacheRoot, name, 'encoder.mlmodelc'))) continue;
      if (sitePackages.some(path => nodeFs.existsSync(nodePath.join(path, `coremltools-${version}.dist-info`)))) return cacheRoot;
    }
  } catch { return null; }
  return null;
}

function isTrustedPath(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 1024 && nodePath.isAbsolute(value) && !value.includes('\0') && !HOLDOUT.test(value)
    && nodePath.normalize(value) === value;
}

/** The settings, or null when there is no usable `modelsPython` and `engineRepo`. */
export function readModelsConfig(deps: Pick<ModelsDeps, 'userDataPath' | 'home' | 'readText'>): ModelsConfig | null {
  const text = deps.readText(nodePath.join(deps.userDataPath, 'desktop.json'));
  if (text === null) return null;
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!isTrustedPath(record.engineRepo) || !isTrustedPath(record.modelsPython)) return null;
  const optional = (key: string): string | null | undefined => {
    if (!(key in record)) return null;
    return isTrustedPath(record[key]) ? record[key] : undefined;
  };
  const isnetModel = optional('isnetModel'), checkpoint = optional('sam31Checkpoint'), codeRoot = optional('sam31CodeRoot');
  if (isnetModel === undefined || checkpoint === undefined || codeRoot === undefined) return null;
  return {
    engineRepo: record.engineRepo,
    python: record.modelsPython,
    isnetModel: isnetModel ?? nodePath.join(deps.home, '.cache', 'gimpshop', 'models', 'isnet-general-use-1024-f32.tflite'),
    sam31Checkpoint: checkpoint,
    sam31CodeRoot: codeRoot,
  };
}

/**
 * The exact argument array for a model's child, or null when its files are not all there. For sam31, `sam31` says
 * whether its code root is trusted and which Core ML cache to offer; without it SAM is not offered.
 */
export function childCommand(
  model: DesktopModel, config: ModelsConfig, deps: Pick<ModelsDeps, 'isFile' | 'isDirectory'>,
  sam31?: { readonly trusted: (codeRoot: string) => boolean; readonly coremlCache: () => string | null },
): readonly string[] | null {
  if (!deps.isFile(config.python)) return null;
  if (model === 'isnet') {
    const script = nodePath.join(config.engineRepo, 'desktop', 'native', 'isnetNative.py');
    return deps.isFile(script) && deps.isFile(config.isnetModel) ? ['-I', script, '--model', config.isnetModel] : null;
  }
  const script = nodePath.join(config.engineRepo, 'scripts', 'generalImageWorker', 'sam31Native.py');
  if (config.sam31Checkpoint === null || config.sam31CodeRoot === null || sam31 === undefined) return null;
  if (!(deps.isFile(script) && deps.isFile(config.sam31Checkpoint) && deps.isDirectory(config.sam31CodeRoot))) return null;
  if (!sam31.trusted(config.sam31CodeRoot)) return null;
  const coremlCache = sam31.coremlCache();
  return ['-I', script, '--checkpoint', config.sam31Checkpoint, '--code-root', config.sam31CodeRoot, ...(coremlCache === null ? [] : ['--coreml-cache', coremlCache])];
}

const CHILD_ENV = Object.freeze({ PATH: '/usr/bin:/bin', LANG: 'C' });

// --- Wire formats ----------------------------------------------------------------------------

export interface SegmentAnswer {
  readonly width: number;
  readonly height: number;
  readonly alpha: Uint8Array;
  readonly masks?: readonly DesktopSegmentMask[];
  readonly named?: readonly DesktopSegmentMask[];
}

/** What one request writes and how its reply is read: a line, then optionally a fixed number of raw bytes. */
interface Exchange {
  readonly frames: readonly (Uint8Array | string)[];
  readonly lineLimit: number;
  /** Reads the reply line: the number of raw bytes that follow, or an answer when none do; throws a code otherwise. */
  readonly onLine: (line: string) => number | SegmentAnswer;
  readonly onBytes: (bytes: Uint8Array) => SegmentAnswer;
}

function codeError(code: DesktopErrorCode): DesktopSectionError { return new DesktopSectionError(code); }

function parseLine(line: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(line); } catch { throw codeError('bad-reply'); }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw codeError('bad-reply');
  return value as Record<string, unknown>;
}

export function isnetExchange(id: number, request: DesktopSegmentRequest): Exchange {
  // IS-Net has no prompts; a box or a word it would ignore is refused rather than dropped.
  if (request.box !== undefined || request.text !== undefined) throw codeError('bad-request');
  return {
    frames: [`${JSON.stringify({ id, width: request.width, height: request.height })}\n`, request.rgba],
    lineLimit: HEADER_LINE_LIMIT,
    onLine: (line) => {
      const reply = parseLine(line);
      if (reply.id !== id) throw codeError('bad-reply');
      if (reply.ok === false) throw codeError('failed');
      if (reply.ok !== true || reply.width !== ISNET_PLANE || reply.height !== ISNET_PLANE) throw codeError('bad-reply');
      return ISNET_PLANE * ISNET_PLANE;
    },
    onBytes: alpha => ({ width: ISNET_PLANE, height: ISNET_PLANE, alpha }),
  };
}

/** Four base64 masks of the frame plus a margin for the JSON around them. */
export function samLineLimit(width: number, height: number): number {
  return SAM_MAX_MASKS * Math.ceil((width * height) / 3) * 4 + 64 * 1024;
}

/**
 * How many alternatives a reply carries at this frame size: all four unless `alpha` plus four masks would pass the
 * transfer cap. At the largest frame the 512 MiB `rgba` cap admits (16,384 x 8,192, 128 MiB a mask) that is three:
 * 128 MiB + 3 x 128 MiB = 512 MiB; four fit up to 107,374,182 pixels.
 */
export function samAlternativeCap(width: number, height: number): number {
  return Math.max(0, Math.min(SAM_MAX_MASKS, Math.floor(DESKTOP_MAX_TRANSFER_BYTES / (width * height)) - 1));
}

/** One mask of a reply line, checked. */
function samMask(entry: unknown, pixels: number): DesktopSegmentMask {
  const { alpha8Base64, score } = (entry ?? {}) as { alpha8Base64?: unknown; score?: unknown };
  if (typeof alpha8Base64 !== 'string' || typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) throw codeError('bad-reply');
  const alpha = new Uint8Array(Buffer.from(alpha8Base64, 'base64'));
  if (alpha.byteLength !== pixels) throw codeError('bad-reply');
  return { alpha, score };
}

/** Plain words in, everything they fit out. The script knows this as mode `text`; no find is an answer, not a failure. */
export function samTextExchange(id: number, request: DesktopSegmentRequest & { readonly text: string }): Exchange {
  const { width, height, text } = request, pixels = width * height, requestId = `desktop-${id}`;
  // Every find and all of them together have to fit one reply.
  const most = Math.min(DESKTOP_MAX_NAMED_MASKS, Math.floor(DESKTOP_MAX_TRANSFER_BYTES / pixels) - 1);
  if (most < 1) throw codeError('too-large');
  const sha256 = createHash('sha256').update(request.rgba).digest('hex');
  const rgbaBase64 = Buffer.from(request.rgba.buffer, request.rgba.byteOffset, request.rgba.byteLength).toString('base64');
  return {
    frames: [`${JSON.stringify({ version: SAM_VERSION, requestId, mode: 'text', source: { width, height, rgbaBase64, sha256 }, text })}\n`],
    lineLimit: (DESKTOP_MAX_NAMED_MASKS + 1) * Math.ceil(pixels / 3) * 4 + 128 * 1024,
    onLine: (line) => {
      const reply = parseLine(line);
      if (reply.requestId !== requestId || reply.sourceSha256 !== sha256 || reply.width !== width || reply.height !== height || !Array.isArray(reply.masks)) throw codeError('bad-reply');
      const named = (reply.masks as unknown[]).slice(0, most).map(entry => samMask(entry, pixels)), union = reply.acceptedUnion as { alpha8Base64?: unknown } | undefined;
      const alpha = union === undefined ? new Uint8Array(pixels) : samMask({ alpha8Base64: union.alpha8Base64, score: 0 }, pixels).alpha;
      for (const mask of named) for (let i = 0; i < pixels; i += 1) if (mask.alpha[i]! > alpha[i]!) alpha[i] = mask.alpha[i]!;
      return { width, height, alpha, named };
    },
    onBytes: () => { throw codeError('bad-reply'); },
  };
}

export function samExchange(id: number, request: DesktopSegmentRequest): Exchange {
  const points = request.points ?? [];
  const { width, height, box } = request;
  if (box === undefined && !points.some(point => point.positive)) throw codeError('bad-request');
  const requestId = `desktop-${id}`;
  const sha256 = createHash('sha256').update(request.rgba).digest('hex');
  const normalise = (point: { readonly x: number; readonly y: number }) => [point.x / width, point.y / height];
  const line = JSON.stringify({
    version: SAM_VERSION, requestId, mode: 'interactive',
    source: { width, height, rgbaBase64: Buffer.from(request.rgba.buffer, request.rgba.byteOffset, request.rgba.byteLength).toString('base64'), sha256 },
    prompts: {
      foreground: points.filter(p => p.positive).map(normalise),
      background: points.filter(p => !p.positive).map(normalise),
      // The child's box is two normalised corners, as the editor's own SAM box.
      box: box === undefined ? null : [normalise({ x: box.x0, y: box.y0 }), normalise({ x: box.x1, y: box.y1 })],
    },
  });
  return {
    frames: [`${line}\n`],
    lineLimit: samLineLimit(width, height),
    onLine: (text) => {
      const reply = parseLine(text);
      if (reply.requestId !== requestId || reply.sourceSha256 !== sha256 || reply.width !== width || reply.height !== height || !Array.isArray(reply.masks)) throw codeError('bad-reply');
      const masks: DesktopSegmentMask[] = [];
      let best = -1;
      for (const entry of reply.masks.slice(0, SAM_MAX_MASKS) as unknown[]) {
        const mask = samMask(entry, width * height);
        if (best < 0 || mask.score > masks[best]!.score) best = masks.length;
        masks.push(mask);
      }
      if (best < 0) throw codeError('failed');
      // The best mask is its own copy, so a page that edits one alternative never edits `alpha`.
      const alpha = masks[best]!.alpha.slice();
      // Over the cap, keep the highest-scored alternatives (the best always among them), in the child's order.
      const cap = samAlternativeCap(width, height);
      const kept = masks.length <= cap ? masks : (() => {
        const keep = new Set(masks.map((entry, at) => ({ at, score: entry.score })).sort((a, b) => b.score - a.score || a.at - b.at).slice(0, cap).map(entry => entry.at));
        return masks.filter((_, at) => keep.has(at));
      })();
      return kept.length === 0 ? { width, height, alpha } : { width, height, alpha, masks: kept };
    },
    onBytes: () => { throw codeError('bad-reply'); },
  };
}

// --- One supervised child --------------------------------------------------------------------

interface Pending {
  readonly exchange: Exchange;
  readonly resolve: (answer: SegmentAnswer) => void;
  readonly reject: (error: DesktopSectionError) => void;
}

type ChildState =
  | { readonly kind: 'stopped' }
  | { readonly kind: 'running'; readonly child: ModelChildLike; ready: boolean; readonly readyWaiters: Array<(ok: DesktopErrorCode | null) => void> };

export class ModelSupervisor {
  private state: ChildState = { kind: 'stopped' };
  private readonly queue: Pending[] = [];
  private active: Pending | null = null;
  private crashes: number[] = [];
  private disabled = false;
  private idleTimer: unknown = null;
  private requestTimer: unknown = null;
  private buffer: Buffer = Buffer.alloc(0);
  private expectBytes: number | null = null;
  /** Spawn count, for the tests and the report. */
  spawned = 0;

  constructor(
    readonly model: DesktopModel,
    private readonly command: () => readonly string[] | null,
    private readonly python: () => string | null,
    private readonly deps: ModelsDeps,
  ) {}

  isDisabled(): boolean { return this.disabled; }
  isRunning(): boolean { return this.state.kind === 'running'; }

  segment(makeExchange: () => Exchange): Promise<SegmentAnswer> {
    if (this.disabled) return Promise.reject(codeError('unavailable'));
    if (this.queue.length + (this.active === null ? 0 : 1) > MAX_QUEUED) return Promise.reject(codeError('unavailable'));
    let exchange: Exchange;
    try { exchange = makeExchange(); } catch (error) { return Promise.reject(error instanceof DesktopSectionError ? error : codeError('bad-request')); }
    return new Promise((resolve, reject) => {
      this.queue.push({ exchange, resolve, reject });
      this.clearIdle();
      void this.pump();
    });
  }

  private async pump(): Promise<void> {
    if (this.active !== null || this.queue.length === 0) return;
    const next = this.queue.shift()!;
    this.active = next;
    const startCode = await this.ensureReady();
    if (this.active !== next) return;
    if (startCode !== null) { this.finish(next, null, startCode); return; }
    if (this.state.kind !== 'running') { this.finish(next, null, 'failed'); return; }
    this.buffer = Buffer.alloc(0);
    this.expectBytes = null;
    this.requestTimer = this.deps.setTimer(() => {
      if (this.active !== next) return;
      this.finish(next, null, 'timeout');
      this.kill();
    }, MODEL_TIMEOUTS[this.model].requestMs);
    const stdin = this.state.child.stdin;
    try {
      for (const frame of next.exchange.frames) stdin?.write(frame);
    } catch {
      this.finish(next, null, 'failed');
      this.kill();
    }
  }

  private ensureReady(): Promise<DesktopErrorCode | null> {
    if (this.state.kind === 'running' && this.state.ready) return Promise.resolve(null);
    if (this.state.kind === 'stopped') {
      const args = this.command(), python = this.python();
      if (args === null || python === null) return Promise.resolve('unavailable');
      let child: ModelChildLike;
      try { child = this.deps.spawn(python, args, CHILD_ENV); } catch { this.recordCrash(); return Promise.resolve('failed'); }
      this.spawned += 1;
      const running: ChildState = { kind: 'running', child, ready: false, readyWaiters: [] };
      this.state = running;
      child.on('error', () => { this.onExit(child); });
      child.on('exit', () => { this.onExit(child); });
      child.stdin?.on('error', () => undefined);
      child.stdout?.on('data', chunk => { this.onData(child, chunk); });
      const timer = this.deps.setTimer(() => {
        if (this.state.kind === 'running' && this.state.child === child && !this.state.ready) {
          for (const waiter of this.state.readyWaiters.splice(0)) waiter('timeout');
          this.kill();
        }
      }, MODEL_TIMEOUTS[this.model].startMs);
      running.readyWaiters.push(() => { this.deps.clearTimer(timer); });
    }
    const state = this.state as Extract<ChildState, { kind: 'running' }>;
    return new Promise((resolve) => { state.readyWaiters.push(resolve); });
  }

  private onData(child: ModelChildLike, chunk: Buffer): void {
    if (this.state.kind !== 'running' || this.state.child !== child) return;
    this.buffer = this.buffer.byteLength === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    for (;;) {
      if (!this.state.ready) {
        const end = this.buffer.indexOf(0x0a);
        if (end < 0) { if (this.buffer.byteLength > HEADER_LINE_LIMIT) this.kill(); return; }
        const line = this.buffer.subarray(0, end).toString('utf8');
        this.buffer = this.buffer.subarray(end + 1);
        let kind: unknown;
        try { kind = (JSON.parse(line) as { kind?: unknown }).kind; } catch { kind = null; }
        if (kind !== 'ready') { this.kill(); return; }
        this.state.ready = true;
        for (const waiter of this.state.readyWaiters.splice(0)) waiter(null);
        continue;
      }
      const active = this.active;
      if (active === null) { if (this.buffer.byteLength > 0) this.kill(); return; }
      if (this.expectBytes === null) {
        const end = this.buffer.indexOf(0x0a);
        if (end < 0) { if (this.buffer.byteLength > active.exchange.lineLimit) { this.finish(active, null, 'too-large'); this.kill(); } return; }
        if (end > active.exchange.lineLimit) { this.finish(active, null, 'too-large'); this.kill(); return; }
        const line = this.buffer.subarray(0, end).toString('utf8');
        this.buffer = this.buffer.subarray(end + 1);
        let read: number | SegmentAnswer;
        try { read = active.exchange.onLine(line); } catch (error) {
          const code = error instanceof DesktopSectionError ? error.desktopCode : 'bad-reply';
          this.finish(active, null, code);
          // A coded `failed` from the child keeps the stream framed; anything else does not.
          if (code !== 'failed') this.kill();
          continue;
        }
        if (typeof read === 'number') { this.expectBytes = read; continue; }
        this.finish(active, read, null);
        continue;
      }
      if (this.buffer.byteLength < this.expectBytes) return;
      const bytes = new Uint8Array(this.buffer.subarray(0, this.expectBytes));
      this.buffer = this.buffer.subarray(this.expectBytes);
      this.expectBytes = null;
      let answer = null as SegmentAnswer | null;
      try { answer = active.exchange.onBytes(bytes); } catch { this.finish(active, null, 'bad-reply'); this.kill(); return; }
      this.finish(active, answer, null);
    }
  }

  private finish(pending: Pending, answer: SegmentAnswer | null, code: DesktopErrorCode | null): void {
    if (this.active !== pending) return;
    this.active = null;
    if (this.requestTimer !== null) { this.deps.clearTimer(this.requestTimer); this.requestTimer = null; }
    if (answer !== null) pending.resolve(answer); else pending.reject(codeError(code ?? 'failed'));
    if (this.queue.length > 0) void this.pump(); else this.armIdle();
  }

  private onExit(child: ModelChildLike): void {
    if (this.state.kind !== 'running' || this.state.child !== child) return;
    const waiters = this.state.readyWaiters.splice(0);
    this.state = { kind: 'stopped' };
    this.buffer = Buffer.alloc(0);
    this.expectBytes = null;
    this.clearIdle();
    if (!this.stopping) this.recordCrash();
    for (const waiter of waiters) waiter('failed');
    if (this.active !== null) this.finish(this.active, null, 'failed');
  }

  private recordCrash(): void {
    const now = this.deps.now();
    this.crashes = [...this.crashes.filter(at => now - at < CRASH_WINDOW_MS), now];
    if (this.crashes.length >= MAX_CRASHES) {
      this.disabled = true;
      for (const pending of this.queue.splice(0)) pending.reject(codeError('unavailable'));
    }
  }

  private stopping = false;

  /** Ends this section's own child: SIGTERM, then SIGKILL after STOP_GRACE_MS if it is still there. */
  private kill(): void {
    if (this.state.kind !== 'running') return;
    const child = this.state.child;
    try { child.stdin?.end(); } catch { /* already closed */ }
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
    this.deps.setTimer(() => {
      if (this.state.kind === 'running' && this.state.child === child) { try { child.kill('SIGKILL'); } catch { /* gone */ } }
    }, STOP_GRACE_MS);
  }

  private armIdle(): void {
    this.clearIdle();
    if (this.state.kind !== 'running') return;
    this.idleTimer = this.deps.setTimer(() => { this.idleTimer = null; if (this.active === null && this.queue.length === 0) void this.stop(); }, IDLE_STOP_MS);
  }

  private clearIdle(): void {
    if (this.idleTimer !== null) { this.deps.clearTimer(this.idleTimer); this.idleTimer = null; }
  }

  /** An intended stop (idle or quit): not a crash. Resolves when the child has exited or the grace ran out. */
  stop(): Promise<void> {
    this.clearIdle();
    for (const pending of this.queue.splice(0)) pending.reject(codeError('cancelled'));
    if (this.state.kind !== 'running') return Promise.resolve();
    const child = this.state.child;
    this.stopping = true;
    return new Promise((resolve) => {
      const done = () => { this.stopping = false; resolve(); };
      child.on('exit', done);
      this.deps.setTimer(done, STOP_GRACE_MS + 500);
      this.kill();
    });
  }
}

// --- The section -----------------------------------------------------------------------------

export function nodeDeps(context: Pick<SectionContext, 'userDataPath'>): ModelsDeps {
  const stat = (path: string) => { try { return nodeFs.statSync(path); } catch { return null; } };
  return {
    platform: process.platform,
    userDataPath: context.userDataPath,
    home: homedir(),
    isFile: path => stat(path)?.isFile() === true,
    isDirectory: path => stat(path)?.isDirectory() === true,
    readText: (path) => { try { return nodeFs.readFileSync(path, 'utf8'); } catch { return null; } },
    spawn: (command, args, env) => nodeSpawn(command, [...args], { shell: false, stdio: ['pipe', 'pipe', 'ignore'], env: { ...env }, windowsHide: true }) as unknown as ModelChildLike,
    now: () => Date.now(),
    setTimer: (callback, ms) => setTimeout(callback, ms),
    clearTimer: (timer) => { clearTimeout(timer as ReturnType<typeof setTimeout>); },
  };
}

export interface ModelsSection extends DesktopSection {
  /** For the tests: the supervisor of each model. */
  readonly supervisors: Readonly<Record<DesktopModel, ModelSupervisor>>;
  /** For the tests: how many times the SAM code root was verified (before every spawn, and for status when not cached). */
  readonly sam31Verifications: () => number;
}

export function createModelsSection(deps: ModelsDeps): ModelsSection {
  const config = () => (deps.platform === 'darwin' ? readModelsConfig(deps) : null);
  let nextId = 0;
  const verify = deps.verifySam31 ?? ((codeRoot: string) => sam31RuntimeTrusted(codeRoot));
  const coremlRoot = nodePath.join(deps.home, ...SAM31_COREML_CACHE_SEGMENTS);
  let verifications = 0;
  // The trust check runs immediately before every SAM child spawn (as sam31Runner does). The last passing verdict serves
  // the status display only; a failed check is never kept, so a repaired install shows up at the next status call.
  let trustedRoot = null as string | null;
  const check = (codeRoot: string): boolean => {
    verifications += 1;
    const trusted = verify(codeRoot);
    trustedRoot = trusted ? codeRoot : null;
    return trusted;
  };
  const trust = {
    spawn: check,
    display: (codeRoot: string): boolean => trustedRoot === codeRoot || check(codeRoot),
    // A request either reuses a running child (checked at its spawn) or spawns one, which checks then.
    request: (): boolean => true,
  };
  const samOptions = (python: string, trusted: (codeRoot: string) => boolean) => ({ trusted, coremlCache: () => sam31CoremlCacheRoot(python, coremlRoot, deps.platform, deps.osRelease ?? release()) });
  const supervisors: Record<DesktopModel, ModelSupervisor> = Object.fromEntries(DESKTOP_MODELS.map(model => [model, new ModelSupervisor(
    model,
    () => { const settings = config(); return settings === null ? null : childCommand(model, settings, deps, samOptions(settings.python, trust.spawn)); },
    () => config()?.python ?? null,
    deps,
  )])) as Record<DesktopModel, ModelSupervisor>;

  const status = (trusted: (codeRoot: string) => boolean): { available: DesktopModel[]; reason?: DesktopErrorCode } => {
    if (deps.platform !== 'darwin') return { available: [], reason: 'unavailable' as const };
    const settings = config();
    if (settings === null) return { available: [], reason: 'not-configured' as const };
    const available = DESKTOP_MODELS.filter(model => !supervisors[model].isDisabled() && childCommand(model, settings, deps, samOptions(settings.python, trusted)) !== null);
    return available.length === 0 ? { available, reason: 'unavailable' as const } : { available };
  };

  return {
    supervisors,
    sam31Verifications: () => verifications,
    handlers: {
      'models.status': () => status(trust.display),
      'models.segment': async (request) => {
        if (!status(trust.request).available.includes(request.model)) throw codeError('unavailable');
        const id = ++nextId;
        const { text } = request;
        const exchange = () => (request.model === 'isnet' ? isnetExchange(id, request) : text === undefined ? samExchange(id, request) : samTextExchange(id, { ...request, text }));
        return supervisors[request.model].segment(exchange);
      },
    },
    async stop() {
      await Promise.all(DESKTOP_MODELS.map(model => supervisors[model].stop()));
    },
    smoke: () => ({ 'no-child-at-launch': DESKTOP_MODELS.every(model => !supervisors[model].isRunning()) }),
  };
}

export function createSection(context: SectionContext): DesktopSection {
  return createModelsSection(nodeDeps(context));
}
