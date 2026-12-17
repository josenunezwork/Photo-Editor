// Hand-run: npx vite-node scripts/bench/heicDecodeTrial.ts [--width 4032] [--height 3024] [--runs 5] [--candidate-wasm path/to/libheif-simd.wasm] [--out path/to/report.json]
// Timing harness for HEIC decode on synthetic 12 MP images (untagged sRGB + ICC-tagged Display P3).
// Encodes synthetic RGBA pixels via a local encoder (sips on macOS, or heif-enc); skips cleanly with
// exit code 0 when neither encoder is installed. Never opens photo folders or held-out paths.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

import createLibheif from 'libheif-js/libheif-wasm/libheif.js';

import { embedPngIccProfile } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeForeignImageForOpen, decodeHeic, extractHeicColorProfile } from '@/lib/image/foreignImageDecode';
import { iccProfileForNclx } from '@/lib/image/nclxColorProfile';

export type LocalHeicEncoder = { readonly kind: 'sips'; readonly bin: string } | { readonly kind: 'heif-enc'; readonly bin: string };

export interface TimingStats {
  readonly runsMs: readonly number[];
  readonly medianMs: number;
  readonly minMs: number;
  readonly maxMs: number;
}

export interface PixelDiffSummary {
  readonly identical: boolean;
  readonly maxChannelDiff: number;
  readonly differingPixels: number;
  readonly iccIdentical: boolean;
}

export interface CandidateComparison {
  readonly wasmPath: string;
  readonly wasmBytes: number;
  readonly wasmSha256: string;
  readonly untagged: {
    readonly reference: TimingStats;
    readonly candidate: TimingStats;
    readonly speedup: number;
    readonly diff: PixelDiffSummary;
  };
  readonly displayP3: {
    readonly reference: TimingStats;
    readonly candidate: TimingStats;
    readonly speedup: number;
    readonly diff: PixelDiffSummary;
  };
  readonly meetsSpeedupGate: boolean;
}

export interface TrialResultSkipped {
  readonly status: 'skipped';
  readonly reason: string;
}

export interface TrialResultOk {
  readonly status: 'ok';
  readonly encoder: LocalHeicEncoder;
  readonly dimensions: { readonly width: number; readonly height: number };
  readonly runs: number;
  readonly files: {
    readonly untaggedBytes: number;
    readonly displayP3Bytes: number;
    readonly displayP3IccBytes: number;
  };
  readonly nodeDecodeHeic: {
    readonly untagged: TimingStats;
    readonly displayP3: TimingStats;
  };
  readonly workerOpenPath: {
    readonly untagged: TimingStats;
    readonly displayP3: TimingStats;
    readonly untaggedMatchesNode: boolean;
  };
  readonly colrProfileParity: {
    readonly untagged: boolean;
    readonly displayP3: boolean;
  };
  readonly nativeSipsDecode: TimingStats | null;
  readonly candidate: CandidateComparison | null;
  readonly rssBeforeMb: number;
  readonly rssAfterMb: number;
}

export type TrialResult = TrialResultSkipped | TrialResultOk;

export interface TrialOptions {
  readonly width?: number;
  readonly height?: number;
  readonly runs?: number;
  readonly warmup?: number;
  readonly candidateWasmPath?: string;
  readonly outPath?: string;
  readonly detectEncoder?: () => LocalHeicEncoder | null;
  readonly runEncoder?: (encoder: LocalHeicEncoder, pngPath: string, heicPath: string) => void;
  readonly runSipsDecode?: (sipsBin: string, heicPath: string, bmpPath: string) => void;
}

const DEFAULT_WIDTH = 4032;
const DEFAULT_HEIGHT = 3024;
const DEFAULT_RUNS = 5;
const DEFAULT_WARMUP = 1;
const SIMD_SPEEDUP_GATE = 1.5;

const FORBIDDEN_PATH_PATTERN = /(?:^|[/\\])(?:holdout|heldout|holdout-fixtures|smb)(?:$|[/\\])|tests[/\\]fixtures[/\\]photos/i;

/** Refuses any path touching held-out or shop-photo directories. */
export function refuseBenchPath(targetPath: string, label = 'path'): string {
  const normalized = targetPath.replaceAll('\\', '/');
  if (FORBIDDEN_PATH_PATTERN.test(normalized)) {
    throw new Error(`Refusing ${label} inside held-out or photo fixture folders: ${targetPath}`);
  }
  return targetPath;
}

/** Deterministic synthetic photographic RGBA raster (multi-frequency texture, shaded ellipsoid, crisp bars, sensor grain). */
export function generateSyntheticRgba(width: number, height: number, seed = 42): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  let state = seed >>> 0;
  const cx = width * 0.52;
  const cy = height * 0.46;
  const rx = width * 0.24;
  const ry = height * 0.28;
  const barTop = Math.floor(height * 0.82);
  const barHeight = Math.max(8, Math.floor(height * 0.05));
  for (let y = 0; y < height; y += 1) {
    const wy = Math.cos(y * 0.03) * 32;
    const grad = 175 + Math.round((y / Math.max(1, height - 1)) * 40);
    for (let x = 0; x < width; x += 1) {
      state = (state * 1664525 + 1013904223) >>> 0;
      const grain = ((state >>> 24) - 128) * 0.3;
      const wave = Math.sin(x * 0.04) * 32 + wy + Math.sin((x + y) * 0.17) * 18;
      const offset = (y * width + x) * 4;
      let r = grad + wave + grain;
      let g = grad - 4 + wave * 0.85 - grain * 0.7;
      let b = grad - 12 - wave * 0.5 + grain * 0.5;
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      if (dx * dx + dy * dy < 1) {
        const shade = 0.55 + 0.45 * (1 - dy) * 0.5;
        const ripple = Math.sin(x * 0.13 + seed) * Math.cos(y * 0.11) * 18 + grain * 1.1;
        r = 205 * shade + ripple;
        g = 115 * shade + ripple;
        b = 75 * shade + ripple;
      } else if (y >= barTop && y < barTop + barHeight && x > width * 0.12 && x < width * 0.88) {
        const cell = Math.max(4, Math.floor(barHeight * 0.5));
        if ((x % cell) / cell < 0.25) {
          r = 32;
          g = 36;
          b = 42;
        }
      }
      data[offset] = Math.max(0, Math.min(255, Math.round(r)));
      data[offset + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[offset + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[offset + 3] = 255;
    }
  }
  return data;
}

function commandOnPath(name: string): string | null {
  try {
    const found = execFileSync('/usr/bin/which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return found.length > 0 && existsSync(found) ? found : null;
  } catch {
    return null;
  }
}

/** Finds a local HEIC encoder (`sips` on macOS ImageIO, or `heif-enc` from libheif), or null when absent. */
export function detectHeicEncoder(): LocalHeicEncoder | null {
  if (existsSync('/usr/bin/sips')) return { kind: 'sips', bin: '/usr/bin/sips' };
  const sips = commandOnPath('sips');
  if (sips) return { kind: 'sips', bin: sips };
  const heifEnc = commandOnPath('heif-enc');
  if (heifEnc) return { kind: 'heif-enc', bin: heifEnc };
  return null;
}

export function encodeSyntheticHeic(encoder: LocalHeicEncoder, pngPath: string, heicPath: string): void {
  if (encoder.kind === 'sips') {
    execFileSync(encoder.bin, ['-s', 'format', 'heic', '-s', 'formatOptions', '85', pngPath, '--out', heicPath], { stdio: 'ignore' });
  } else {
    execFileSync(encoder.bin, ['-q', '85', pngPath, '-o', heicPath], { stdio: 'ignore' });
  }
}

function defaultSipsDecode(sipsBin: string, heicPath: string, bmpPath: string): void {
  execFileSync(sipsBin, ['-s', 'format', 'bmp', heicPath, '--out', bmpPath], { stdio: 'ignore' });
}

export function medianMs(samples: readonly number[]): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function summarize(runsMs: readonly number[]): TimingStats {
  const rounded = runsMs.map(v => Number(v.toFixed(2)));
  return {
    runsMs: rounded,
    medianMs: Number(medianMs(runsMs).toFixed(2)),
    minMs: Number(Math.min(...runsMs).toFixed(2)),
    maxMs: Number(Math.max(...runsMs).toFixed(2)),
  };
}

async function timeAsync(fn: () => Promise<unknown>, runs: number, warmup: number): Promise<TimingStats> {
  for (let i = 0; i < warmup; i += 1) await fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  return summarize(samples);
}

interface RawLibHeif {
  HeifDecoder: new () => {
    decoder: unknown;
    decode(bytes: Uint8Array): {
      handle: unknown;
      get_width(): number;
      get_height(): number;
      is_primary(): boolean;
      free(): void;
    }[];
  };
  heif_colorspace: { heif_colorspace_RGB: unknown };
  heif_chroma: { heif_chroma_interleaved_RGBA: unknown };
  heif_channel: { heif_channel_interleaved: unknown };
  heif_js_decode_image2(handle: unknown, cs: unknown, chroma: unknown): Promise<{
    code?: unknown;
    image?: unknown;
    channels?: { id: unknown; stride: number; width: number; height: number; data: Uint8Array }[];
  }> | {
    code?: unknown;
    image?: unknown;
    channels?: { id: unknown; stride: number; width: number; height: number; data: Uint8Array }[];
  };
  heif_image_release(image: unknown): void;
  heif_context_free(context: unknown): void;
}

async function decodeWithRawWasm(lib: RawLibHeif, bytes: Uint8Array): Promise<{ width: number; height: number; data: Uint8Array }> {
  const decoder = new lib.HeifDecoder();
  let images: ReturnType<typeof decoder.decode> = [];
  try {
    images = decoder.decode(bytes);
    const primary = images.find(img => img.is_primary()) ?? images[0];
    if (!primary) throw new Error('Candidate libheif decoded no image');
    const width = primary.get_width();
    const height = primary.get_height();
    const result = await lib.heif_js_decode_image2(
      primary.handle,
      lib.heif_colorspace.heif_colorspace_RGB,
      lib.heif_chroma.heif_chroma_interleaved_RGBA,
    );
    if (!result || result.code || !result.channels) throw new Error('Candidate libheif decode failed');
    try {
      const channel = result.channels.find(ch => ch.id === lib.heif_channel.heif_channel_interleaved);
      if (!channel) throw new Error('Candidate libheif missing interleaved channel');
      const rowBytes = width * 4;
      const data = new Uint8Array(rowBytes * height);
      if (channel.stride === rowBytes) data.set(channel.data.subarray(0, data.length));
      else for (let y = 0; y < height; y += 1) data.set(channel.data.subarray(y * channel.stride, y * channel.stride + rowBytes), y * rowBytes);
      return { width, height, data };
    } finally {
      if (result.image) lib.heif_image_release(result.image);
    }
  } finally {
    for (const img of images) img.free();
    if (decoder.decoder) { lib.heif_context_free(decoder.decoder); decoder.decoder = null; }
  }
}

export function diffRgba(
  refData: Uint8Array,
  candData: Uint8Array,
  refIcc: Uint8Array | null,
  candIcc: Uint8Array | null,
): PixelDiffSummary {
  const iccIdentical = (refIcc === null && candIcc === null)
    || (refIcc !== null && candIcc !== null && Buffer.compare(Buffer.from(refIcc), Buffer.from(candIcc)) === 0);
  if (refData.byteLength !== candData.byteLength) {
    return { identical: false, maxChannelDiff: 255, differingPixels: Math.max(refData.byteLength, candData.byteLength) >>> 2, iccIdentical };
  }
  let maxDiff = 0;
  let differingPixels = 0;
  for (let offset = 0; offset < refData.byteLength; offset += 4) {
    let pixelDiff = 0;
    for (let c = 0; c < 4; c += 1) {
      const d = Math.abs(refData[offset + c]! - candData[offset + c]!);
      if (d > pixelDiff) pixelDiff = d;
    }
    if (pixelDiff > 0) {
      differingPixels += 1;
      if (pixelDiff > maxDiff) maxDiff = pixelDiff;
    }
  }
  return { identical: differingPixels === 0 && iccIdentical, maxChannelDiff: maxDiff, differingPixels, iccIdentical };
}

function bytesEqual(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
}

export async function runHeicDecodeTrial(options: TrialOptions = {}): Promise<TrialResult> {
  if (options.candidateWasmPath) refuseBenchPath(options.candidateWasmPath, 'candidateWasmPath');
  if (options.outPath) refuseBenchPath(options.outPath, 'outPath');

  const encoder = (options.detectEncoder ?? detectHeicEncoder)();
  if (!encoder) {
    return {
      status: 'skipped',
      reason: 'No local HEIC encoder found (checked sips and heif-enc); install libheif (heif-enc) or run on macOS (sips).',
    };
  }

  const width = options.width ?? DEFAULT_WIDTH;
  const height = options.height ?? DEFAULT_HEIGHT;
  const runs = Math.max(1, options.runs ?? DEFAULT_RUNS);
  const warmup = Math.max(0, options.warmup ?? DEFAULT_WARMUP);
  const encode = options.runEncoder ?? encodeSyntheticHeic;
  const sipsDecode = options.runSipsDecode ?? defaultSipsDecode;

  const workDir = mkdtempSync(join(tmpdir(), 'gimpshop-heic-trial-'));
  try {
    const rgba = generateSyntheticRgba(width, height, 42);
    const untaggedPng = encodeRgba8Png({ width, height, data: rgba }, { level: 1 });
    const p3Profile = iccProfileForNclx({ colorPrimaries: 12, transferCharacteristics: 13 })!;
    const p3Png = await embedPngIccProfile(untaggedPng, p3Profile, 'Source ICC');

    const untaggedPngPath = join(workDir, 'synthetic-srgb.png');
    const p3PngPath = join(workDir, 'synthetic-p3.png');
    const untaggedHeicPath = join(workDir, 'synthetic-srgb.heic');
    const p3HeicPath = join(workDir, 'synthetic-p3.heic');
    writeFileSync(untaggedPngPath, untaggedPng);
    writeFileSync(p3PngPath, p3Png);

    encode(encoder, untaggedPngPath, untaggedHeicPath);
    encode(encoder, p3PngPath, p3HeicPath);

    const untaggedBytes = new Uint8Array(readFileSync(untaggedHeicPath));
    const p3Bytes = new Uint8Array(readFileSync(p3HeicPath));
    const untaggedFile = new File([untaggedBytes as Uint8Array<ArrayBuffer>], 'synthetic-srgb.heic', { type: 'image/heic' });
    const p3File = new File([p3Bytes as Uint8Array<ArrayBuffer>], 'synthetic-p3.heic', { type: 'image/heic' });

    const rssBeforeMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));

    const refUntagged = await decodeHeic(untaggedBytes);
    const refP3 = await decodeHeic(p3Bytes);

    const nodeUntagged = await timeAsync(() => decodeHeic(untaggedBytes), runs, warmup);
    const nodeP3 = await timeAsync(() => decodeHeic(p3Bytes), runs, warmup);

    const workerUntaggedReply = await decodeForeignImageForOpen({ foreign: 'surface', file: untaggedFile });
    const untaggedMatchesNode = 'pixels' in workerUntaggedReply
      && Buffer.compare(Buffer.from(workerUntaggedReply.pixels.data), Buffer.from(refUntagged.data)) === 0;

    const workerUntagged = await timeAsync(() => decodeForeignImageForOpen({ foreign: 'surface', file: untaggedFile }), runs, warmup);
    const workerP3 = await timeAsync(() => decodeForeignImageForOpen({ foreign: 'surface', file: p3File }), runs, warmup);

    const colrProfileParity = {
      untagged: bytesEqual(extractHeicColorProfile(untaggedBytes), refUntagged.iccProfile),
      displayP3: bytesEqual(extractHeicColorProfile(p3Bytes), refP3.iccProfile),
    };

    let nativeSipsDecode = null as TimingStats | null;
    if (encoder.kind === 'sips') {
      const bmpPath = join(workDir, 'decoded.bmp');
      nativeSipsDecode = await timeAsync(async () => {
        sipsDecode(encoder.bin, untaggedHeicPath, bmpPath);
      }, runs, warmup);
    }

    let candidate = null as CandidateComparison | null;
    if (options.candidateWasmPath) {
      const resolvedWasm = resolve(options.candidateWasmPath);
      const wasmBinary = new Uint8Array(readFileSync(resolvedWasm));
      const wasmSha256 = createHash('sha256').update(wasmBinary).digest('hex');
      const candLib = createLibheif({ wasmBinary }) as unknown as RawLibHeif;

      const compareOne = async (bytes: Uint8Array, ref: { data: Uint8Array; iccProfile: Uint8Array | null }) => {
        const candDecoded = await decodeWithRawWasm(candLib, bytes);
        const diff = diffRgba(ref.data, candDecoded.data, ref.iccProfile, extractHeicColorProfile(bytes));
        for (let i = 0; i < warmup; i += 1) {
          await decodeHeic(bytes);
          await decodeWithRawWasm(candLib, bytes);
        }
        const refSamples: number[] = [];
        const candSamples: number[] = [];
        for (let i = 0; i < runs; i += 1) {
          const t0 = performance.now();
          await decodeHeic(bytes);
          refSamples.push(performance.now() - t0);
          const t1 = performance.now();
          await decodeWithRawWasm(candLib, bytes);
          candSamples.push(performance.now() - t1);
        }
        const refStats = summarize(refSamples);
        const candStats = summarize(candSamples);
        const speedup = candStats.medianMs > 0 ? Number((refStats.medianMs / candStats.medianMs).toFixed(2)) : 0;
        return { reference: refStats, candidate: candStats, speedup, diff };
      };

      const untaggedCmp = await compareOne(untaggedBytes, refUntagged);
      const p3Cmp = await compareOne(p3Bytes, refP3);
      candidate = {
        wasmPath: options.candidateWasmPath,
        wasmBytes: wasmBinary.byteLength,
        wasmSha256,
        untagged: untaggedCmp,
        displayP3: p3Cmp,
        meetsSpeedupGate: untaggedCmp.speedup >= SIMD_SPEEDUP_GATE
          && p3Cmp.speedup >= SIMD_SPEEDUP_GATE
          && untaggedCmp.diff.identical
          && p3Cmp.diff.identical,
      };
    }

    const rssAfterMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));
    const result: TrialResultOk = {
      status: 'ok',
      encoder,
      dimensions: { width, height },
      runs,
      files: {
        untaggedBytes: untaggedBytes.byteLength,
        displayP3Bytes: p3Bytes.byteLength,
        displayP3IccBytes: refP3.iccProfile?.byteLength ?? 0,
      },
      nodeDecodeHeic: { untagged: nodeUntagged, displayP3: nodeP3 },
      workerOpenPath: { untagged: workerUntagged, displayP3: workerP3, untaggedMatchesNode },
      colrProfileParity,
      nativeSipsDecode,
      candidate,
      rssBeforeMb,
      rssAfterMb,
    };

    if (options.outPath) {
      const target = resolve(options.outPath);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, `${JSON.stringify(result, null, 2)}\n`);
    }
    return result;
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

export function parseCliArgs(argv: readonly string[]): TrialOptions {
  let width: number | undefined;
  let height: number | undefined;
  let runs: number | undefined;
  let warmup: number | undefined;
  let candidateWasmPath: string | undefined;
  let outPath: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1];
    if (flag === '--width' && next) { width = Number(next); i += 1; }
    else if (flag === '--height' && next) { height = Number(next); i += 1; }
    else if (flag === '--runs' && next) { runs = Number(next); i += 1; }
    else if (flag === '--warmup' && next) { warmup = Number(next); i += 1; }
    else if (flag === '--candidate-wasm' && next) { candidateWasmPath = next; i += 1; }
    else if (flag === '--out' && next) { outPath = next; i += 1; }
    else if (flag?.startsWith('--')) throw new Error(`Unknown flag: ${flag}`);
  }
  return { width, height, runs, warmup, candidateWasmPath, outPath };
}

async function main(): Promise<number> {
  const result = await runHeicDecodeTrial(parseCliArgs(process.argv.slice(2)));
  if (result.status === 'skipped') {
    console.log(`[heicDecodeTrial] SKIPPED: ${result.reason}`);
    return 0;
  }
  console.log(JSON.stringify(result, null, 2));
  return 0;
}

if (!process.env.VITEST) {
  main().then(code => { process.exitCode = code; }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
