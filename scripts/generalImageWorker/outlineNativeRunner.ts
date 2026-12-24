import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { access, stat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';

/**
 * BiRefNet V2 lite in a local child: a second opinion on a product outline (scripts/catalogue/secondOutline.ts). Opt-in
 * with `outline-python` and `outline-weights`; docs/OUTLINE_LOCAL_SETUP.md. The model file is never downloaded or shipped.
 */
export const OUTLINE_NATIVE_VERSION = 'outline-native-v1';
export const OUTLINE_NATIVE_MODEL_ID = 'birefnet-v2-lite';
export const OUTLINE_NATIVE_WEIGHTS_BYTES = 72_118_460;
/** The child refuses any other file before loading it. */
export const OUTLINE_NATIVE_WEIGHTS_SHA256 = 'e43369393a48ff4fd4d3ece9bc5fb42fab89a94777a2115787edae3b87891a31';
/** The model sees every photo at this size, squeezed to a square, as it was trained. */
export const OUTLINE_NATIVE_SIZE = 1024;
const SCRIPT = resolve(import.meta.dirname, 'outlineNative.py');
const STARTUP_TIMEOUT_MS = 120_000;
const PHOTO_TIMEOUT_MS = 180_000;
const MAX_LINE_BYTES = 8 * 1024 * 1024;

export interface OutlineNativeConfiguration { readonly python: string; readonly weights: string }

/** Null when neither setting is there. Throws the one thing to fix when they cannot be right. */
export function outlineNativeConfiguration(python: string | undefined, weights: string | undefined): OutlineNativeConfiguration | null {
  if (python === undefined && weights === undefined) return null;
  if (python === undefined || weights === undefined) throw new Error('outline-python and outline-weights must be set together');
  for (const path of [python, weights]) {
    if (!isAbsolute(path) || path.includes('\0') || /hold-?out|held-?out/iu.test(path)) throw new Error('outline-python and outline-weights must be absolute paths');
  }
  return { python, weights };
}

export interface NativeOutline { readonly alpha: Uint8Array; readonly elapsedMs: number; readonly peakRssBytes: number }
export interface NativeOutlineChild {
  /** `onnxruntime <version>`: the same photo may get slightly different edges from another one. */
  readonly runtime: string;
  /** One photo at a time. Any failure ends the child; open another to go on. */
  outline(rgb: Uint8Array): Promise<NativeOutline>;
  close(): Promise<void>;
}
export type OutlineNativeSpawn = (command: string, args: readonly string[]) => ChildProcessWithoutNullStreams;

/** Starts the child and returns once the model is loaded. */
export async function openNativeOutline(configuration: OutlineNativeConfiguration, ports: { readonly spawn?: OutlineNativeSpawn } = {}): Promise<NativeOutlineChild> {
  await access(configuration.python).catch(() => { throw new Error('outline-python was not found'); });
  const file = await stat(configuration.weights).catch(() => null);
  if (!file?.isFile()) throw new Error('outline-weights was not found');
  if (file.size !== OUTLINE_NATIVE_WEIGHTS_BYTES) throw new Error(`outline-weights is another file: ${file.size} bytes, not ${OUTLINE_NATIVE_WEIGHTS_BYTES}`);
  const child = (ports.spawn ?? ((command, args) => nodeSpawn(command, [...args], { shell: false, stdio: 'pipe', env: { PATH: '/usr/bin:/bin', LANG: 'C' },
    detached: process.platform !== 'win32' })))(configuration.python, ['-I', SCRIPT, configuration.weights]);
  const closed = new Promise<void>(done => { child.once('close', () => done()); child.once('error', () => done()); });
  let buffer = '', failed = null as Error | null;
  let waiting = null as { resolve(value: Record<string, unknown>): void; reject(error: Error): void } | null;
  const fail = (reason: string) => {
    failed ??= new Error(reason);
    const pending = waiting; waiting = null;
    pending?.reject(failed);
    if (child.exitCode === null && !child.killed) child.kill('SIGKILL');
  };
  child.stdout.on('data', (chunk: Buffer) => {
    if (failed) return;
    buffer += chunk.toString('latin1');
    if (buffer.length > MAX_LINE_BYTES) { fail('the outline model answered too much'); return; }
    const end = buffer.indexOf('\n');
    if (end < 0) return;
    const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
    let value: unknown;
    try { value = JSON.parse(line); } catch { value = null; }
    const pending = waiting; waiting = null;
    if (!pending || !value || typeof value !== 'object') { pending?.reject(new Error('the outline model gave an unreadable answer')); fail('the outline model gave an unreadable answer'); return; }
    pending.resolve(value as Record<string, unknown>);
  });
  child.stderr.resume();
  child.stdin.on('error', () => fail('the outline model stopped'));
  child.once('error', () => fail('outline-python could not be started'));
  child.once('close', () => fail('the outline model stopped (is onnxruntime installed in that Python, and is there enough memory?)'));
  const answer = async (timeoutMs: number): Promise<Record<string, unknown>> => {
    if (failed) throw failed;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await new Promise<Record<string, unknown>>((done, reject) => {
        waiting = { resolve: done, reject };
        timer = setTimeout(() => fail('the outline model took too long'), timeoutMs);
      });
    } finally { clearTimeout(timer); }
  };
  const close = async () => { fail('closed'); await closed; };
  try {
    const ready = await answer(STARTUP_TIMEOUT_MS);
    if (ready.kind === 'refused') throw new Error('outline-weights is another file: its SHA-256 is not the expected one');
    if (ready.kind !== 'ready' || ready.version !== OUTLINE_NATIVE_VERSION || ready.modelId !== OUTLINE_NATIVE_MODEL_ID
      || ready.weightsSha256 !== OUTLINE_NATIVE_WEIGHTS_SHA256 || typeof ready.runtime !== 'string') throw new Error('the outline model did not start as expected');
    let sequence = 0;
    return {
      runtime: ready.runtime,
      async outline(rgb) {
        if (rgb.length !== OUTLINE_NATIVE_SIZE ** 2 * 3) throw new Error('Invalid image for the outline model.');
        const id = String(++sequence);
        const reply = answer(PHOTO_TIMEOUT_MS);
        child.stdin.write(JSON.stringify({ id, rgbBase64: Buffer.from(rgb.buffer, rgb.byteOffset, rgb.byteLength).toString('base64') }) + '\n');
        const value = await reply;
        const alpha = value.kind === 'outline' && value.id === id && typeof value.alphaBase64 === 'string' ? Buffer.from(value.alphaBase64, 'base64') : null;
        if (alpha?.length !== OUTLINE_NATIVE_SIZE ** 2) { fail('the outline model gave an unreadable answer'); throw failed!; }
        return { alpha: new Uint8Array(alpha), elapsedMs: Number(value.elapsedMs) || 0, peakRssBytes: Number(value.peakRssBytes) || 0 };
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

/**
 * Resizes interleaved 8-bit channels with a tent filter that widens when shrinking, so nothing aliases: the resize the
 * model's outlines were graded with (Pillow's BILINEAR), horizontally first, rounded to 8 bits between the two passes.
 */
export function resizeTent(source: Uint8Array, width: number, height: number, channels: number, toWidth: number, toHeight: number): Uint8Array {
  const weights = (from: number, to: number) => Array.from({ length: to }, (_, i) => {
    const scale = from / to, reach = Math.max(scale, 1), centre = (i + 0.5) * scale;
    const start = Math.max(0, Math.floor(centre - reach + 0.5)), end = Math.min(from, Math.floor(centre + reach + 0.5));
    const values = Float64Array.from({ length: end - start }, (_unused, j) => Math.max(0, 1 - Math.abs(start + j + 0.5 - centre) / reach));
    const sum = values.reduce((a, b) => a + b, 0);
    return { start, values: values.map(value => value / sum) };
  });
  const wide = new Uint8Array(toWidth * height * channels);
  const columns = weights(width, toWidth), rows = weights(height, toHeight);
  for (let y = 0; y < height; y++) for (let x = 0; x < toWidth; x++) {
    const { start, values } = columns[x]!;
    for (let c = 0; c < channels; c++) {
      let sum = 0;
      for (let j = 0, at = (y * width + start) * channels + c; j < values.length; j++, at += channels) sum += source[at]! * values[j]!;
      wide[(y * toWidth + x) * channels + c] = Math.round(sum);
    }
  }
  const out = new Uint8Array(toWidth * toHeight * channels), stride = toWidth * channels, line = new Float64Array(stride);
  for (let y = 0; y < toHeight; y++) {
    const { start, values } = rows[y]!;
    line.fill(0);
    for (let j = 0; j < values.length; j++) for (let i = 0, at = (start + j) * stride, weight = values[j]!; i < stride; i++) line[i]! += wide[at + i]! * weight;
    for (let i = 0; i < stride; i++) out[y * stride + i] = Math.round(line[i]!);
  }
  return out;
}

/** The whole photo as the model wants it: transparency over white, squeezed to the model's square. */
export function outlineModelInput(photo: { readonly width: number; readonly height: number; readonly rgba: Uint8Array }): Uint8Array {
  const rgb = new Uint8Array(photo.width * photo.height * 3);
  for (let i = 0, from = 0; i < rgb.length; i += 3, from += 4) {
    const alpha = photo.rgba[from + 3]!;
    for (let c = 0; c < 3; c++) rgb[i + c] = alpha === 255 ? photo.rgba[from + c]! : Math.round((photo.rgba[from + c]! * alpha + 255 * (255 - alpha)) / 255);
  }
  return resizeTent(rgb, photo.width, photo.height, 3, OUTLINE_NATIVE_SIZE, OUTLINE_NATIVE_SIZE);
}
