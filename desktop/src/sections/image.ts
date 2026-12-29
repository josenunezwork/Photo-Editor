// The `image` section: decodes HEIC/HEIF with macOS ImageIO through `/usr/bin/sips`, so the desktop
// editor opens an iPhone photo without running the libheif WebAssembly decoder.
//
// - The renderer sends bytes only, never a path. They are size-checked and sniffed as HEIF before
//   anything touches disk, then written to `in.heic` inside this call's own `mkdtemp` folder, which is
//   removed on every outcome (success, failure, timeout).
// - One `execFile('/usr/bin/sips', …)`: no shell, a timeout, a small stdout/stderr buffer. sips converts
//   to PNG matched to the sRGB profile and applies the picture's orientation (`irot`/`imir` of the
//   primary item, read here, the same transforms libheif applies). The PNG's own orientation metadata
//   (eXIf, XMP) is then stripped so nothing downstream rotates it a second time.
// - The output is size-capped before it is read. Every failure is a coded `DesktopSectionError`; sips'
//   stderr, paths and messages never cross IPC.
// - At most MAX_IN_FLIGHT decodes run at once; beyond that the answer is `unavailable` and the renderer
//   decodes with libheif as on the web.
// Only on macOS: elsewhere every call answers `unavailable`.

import { execFile } from 'node:child_process';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { DESKTOP_MAX_TRANSFER_BYTES } from '../../../src/lib/platform/host/desktopBridgeContract';
import { DesktopSectionError, type DesktopSection, type SectionContext } from '../ipcRouter';
import { sweepStaleTempFolders } from '../staleTempFolders';

export const SIPS_PATH = '/usr/bin/sips';
export const SRGB_PROFILE_PATH = '/System/Library/ColorSync/Profiles/sRGB Profile.icc';
/** A 12 MP photo takes under a second; a 100 MP one a few seconds. */
export const DECODE_TIMEOUT_MS = 60_000;
export const MAX_IN_FLIGHT = 2;
const SIPS_OUTPUT_BUFFER = 64 * 1024;
const TEMP_PREFIX = 'gimpshop-heic-';

export interface ImageDeps {
  readonly platform: NodeJS.Platform;
  /** Runs `file` with `args`, no shell; rejects on a non-zero exit, a signal or the timeout. */
  readonly run: (file: string, args: readonly string[], options: { readonly timeout: number; readonly maxBuffer: number }) => Promise<void>;
  readonly makeTempDir: () => Promise<string>;
  readonly writeFile: (path: string, bytes: Uint8Array) => Promise<void>;
  readonly fileSize: (path: string) => Promise<number>;
  readonly readFile: (path: string) => Promise<Uint8Array>;
  readonly removeDir: (path: string) => Promise<void>;
}

function nodeDeps(): ImageDeps {
  return {
    platform: process.platform,
    run: (file, args, options) => new Promise((resolve, reject) => {
      execFile(file, [...args], { timeout: options.timeout, maxBuffer: options.maxBuffer, shell: false, windowsHide: true }, (error) => {
        if (error) reject(new Error('decode failed'));
        else resolve();
      });
    }),
    makeTempDir: () => nodeFs.mkdtemp(nodePath.join(tmpdir(), TEMP_PREFIX)),
    writeFile: (path, bytes) => nodeFs.writeFile(path, bytes, { flag: 'wx', mode: 0o600 }),
    fileSize: async path => (await nodeFs.lstat(path)).size,
    readFile: async path => new Uint8Array(await nodeFs.readFile(path)),
    removeDir: path => nodeFs.rm(path, { recursive: true, force: true }),
  };
}

// --- HEIF sniff and orientation --------------------------------------------------------------

const HEIF_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs', 'mif1', 'msf1']);

const fourcc = (bytes: Uint8Array, at: number): string => String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);

/** An ISO-BMFF file whose `ftyp` major brand is a HEIF one. */
export function isHeifBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 12 && fourcc(bytes, 4) === 'ftyp' && HEIF_BRANDS.has(fourcc(bytes, 8));
}

interface Box { readonly type: string; readonly start: number; readonly end: number }

/** The boxes laid end to end in `[from, to)`; stops at the first malformed one. */
function boxes(bytes: Uint8Array, view: DataView, from: number, to: number): Box[] {
  const found: Box[] = [];
  let at = from;
  while (at + 8 <= to) {
    let size = view.getUint32(at);
    let header = 8;
    if (size === 1) {
      if (at + 16 > to) break;
      const high = view.getUint32(at + 8);
      if (high !== 0) break;
      size = view.getUint32(at + 12);
      header = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < header || at + size > to) break;
    found.push({ type: fourcc(bytes, at + 4), start: at + header, end: at + size });
    at += size;
  }
  return found;
}

/** Display transform as a 2×2 integer matrix acting on (x, y) with y pointing down. */
type Matrix = readonly [number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1];
const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
];
const ROTATE_CW: Matrix = [0, -1, 1, 0];
const MIRROR_LEFT_RIGHT: Matrix = [-1, 0, 0, 1];
const MIRROR_TOP_BOTTOM: Matrix = [1, 0, 0, -1];

/**
 * The transform the primary item's `irot` and `imir` properties ask for, applied in their `ipma`
 * order as libheif does. Identity when the file has none or its boxes cannot be read.
 */
export function heifDisplayTransform(bytes: Uint8Array): Matrix {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const meta = boxes(bytes, view, 0, bytes.byteLength).find(box => box.type === 'meta');
    if (!meta) return IDENTITY;
    const inner = boxes(bytes, view, meta.start + 4, meta.end);
    const pitm = inner.find(box => box.type === 'pitm');
    const iprp = inner.find(box => box.type === 'iprp');
    if (!pitm || !iprp) return IDENTITY;
    const primary = bytes[pitm.start] === 0 ? view.getUint16(pitm.start + 4) : view.getUint32(pitm.start + 4);
    const properties = boxes(bytes, view, iprp.start, iprp.end);
    const ipco = properties.find(box => box.type === 'ipco');
    if (!ipco) return IDENTITY;
    const items = boxes(bytes, view, ipco.start, ipco.end);
    let transform = IDENTITY;
    for (const ipma of properties.filter(box => box.type === 'ipma')) {
      const version = bytes[ipma.start]!;
      const flags = view.getUint32(ipma.start) & 0xffffff;
      let at = ipma.start + 4;
      const count = view.getUint32(at);
      at += 4;
      for (let entry = 0; entry < count && at < ipma.end; entry += 1) {
        const id = version < 1 ? view.getUint16(at) : view.getUint32(at);
        at += version < 1 ? 2 : 4;
        const associations = bytes[at]!;
        at += 1;
        for (let index = 0; index < associations; index += 1) {
          const property = flags & 1 ? view.getUint16(at) & 0x7fff : bytes[at]! & 0x7f;
          at += flags & 1 ? 2 : 1;
          if (id !== primary || property === 0) continue;
          const box = items[property - 1];
          if (box?.type === 'irot') {
            // Anti-clockwise in quarter turns.
            const turns = (4 - (bytes[box.start]! & 3)) % 4;
            for (let turn = 0; turn < turns; turn += 1) transform = multiply(transform, ROTATE_CW);
          } else if (box?.type === 'imir') {
            // Axis 1 is a left-right flip in the files ImageIO writes and in the libheif the web path runs
            // (proven on synthetic orientations 2, 4, 5 and 7 against it); follow libheif, not the box name.
            transform = multiply(transform, bytes[box.start]! & 1 ? MIRROR_LEFT_RIGHT : MIRROR_TOP_BOTTOM);
          }
        }
      }
    }
    return transform;
  } catch {
    return IDENTITY;
  }
}

const same = (a: Matrix, b: Matrix) => a.every((value, index) => value === b[index]);

/**
 * sips arguments that apply `transform`. sips turns before it flips (`-r` then `-f`, whatever the
 * argument order; proven on all eight orientations against libheif), so each of the eight transforms
 * is a clockwise turn followed by a left-right flip or none.
 */
export function sipsTransformArgs(transform: Matrix): string[] {
  let turned = IDENTITY;
  for (let turns = 0; turns < 4; turns += 1) {
    for (const flip of [null, 'horizontal'] as const) {
      const matrix = flip === null ? turned : multiply(MIRROR_LEFT_RIGHT, turned);
      if (same(matrix, transform)) return [...(turns ? ['-r', String(turns * 90)] : []), ...(flip ? ['-f', flip] : [])];
    }
    turned = multiply(ROTATE_CW, turned);
  }
  return [];
}

// --- PNG metadata -----------------------------------------------------------------------------

/** Chunks that can carry an orientation or free text; dropped so the pixels are the whole story. */
const DROPPED_CHUNKS = new Set(['eXIf', 'iTXt', 'tEXt', 'zTXt', 'tIME']);

/** The PNG without its metadata chunks, and its IHDR size; null when it is not a well-formed PNG. */
export function stripPngMetadata(png: Uint8Array): { png: Uint8Array; width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.byteLength < 33 || !signature.every((byte, at) => png[at] === byte)) return null;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  if (fourcc(png, 12) !== 'IHDR') return null;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const kept: Uint8Array[] = [png.subarray(0, 8)];
  let at = 8;
  let ended = false;
  while (at + 12 <= png.byteLength) {
    const length = view.getUint32(at);
    const end = at + 12 + length;
    if (end > png.byteLength) return null;
    const type = fourcc(png, at + 4);
    if (!DROPPED_CHUNKS.has(type)) kept.push(png.subarray(at, end));
    at = end;
    if (type === 'IEND') { ended = true; break; }
  }
  if (!ended) return null;
  const out = new Uint8Array(kept.reduce((total, part) => total + part.byteLength, 0));
  let offset = 0;
  for (const part of kept) { out.set(part, offset); offset += part.byteLength; }
  return { png: out, width, height };
}

// --- The section ------------------------------------------------------------------------------

/** A 4×2 RGB PNG, the smoke check's source: converted to HEIC by sips, then decoded back. */
const SMOKE_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAGElEQVR42mM4oaGhscVGw+3Ohzs2DMgcAIdgCwWBKYIEAAAAAElFTkSuQmCC';

export function createSection(_context: SectionContext, deps: ImageDeps = nodeDeps()): DesktopSection {
  let inFlight = 0;

  const decodeHeic = async (bytes: Uint8Array): Promise<{ png: Uint8Array; width: number; height: number }> => {
    if (deps.platform !== 'darwin') throw new DesktopSectionError('unavailable');
    if (bytes.byteLength > DESKTOP_MAX_TRANSFER_BYTES) throw new DesktopSectionError('too-large');
    if (!isHeifBytes(bytes)) throw new DesktopSectionError('bad-request');
    if (inFlight >= MAX_IN_FLIGHT) throw new DesktopSectionError('unavailable');
    inFlight += 1;
    let folder = null as string | null;
    try {
      folder = await deps.makeTempDir().catch(() => { throw new DesktopSectionError('failed'); });
      const input = nodePath.join(folder, 'in.heic');
      const output = nodePath.join(folder, 'out.png');
      await deps.writeFile(input, bytes).catch(() => { throw new DesktopSectionError('failed'); });
      const args = ['-s', 'format', 'png', '--matchTo', SRGB_PROFILE_PATH, ...sipsTransformArgs(heifDisplayTransform(bytes)), input, '--out', output];
      await deps.run(SIPS_PATH, args, { timeout: DECODE_TIMEOUT_MS, maxBuffer: SIPS_OUTPUT_BUFFER }).catch(() => { throw new DesktopSectionError('failed'); });
      const size = await deps.fileSize(output).catch(() => { throw new DesktopSectionError('failed'); });
      if (size > DESKTOP_MAX_TRANSFER_BYTES) throw new DesktopSectionError('too-large');
      const stripped = stripPngMetadata(await deps.readFile(output).catch(() => { throw new DesktopSectionError('failed'); }));
      if (!stripped) throw new DesktopSectionError('failed');
      return stripped;
    } finally {
      inFlight -= 1;
      if (folder !== null) await deps.removeDir(folder).catch(() => undefined);
    }
  };

  return {
    start: () => { sweepStaleTempFolders(tmpdir(), TEMP_PREFIX); },
    handlers: {
      'image.decodeHeic': ({ bytes }) => decodeHeic(bytes),
    },
    // A tiny synthetic HEIC (made here by sips from a 4×2 PNG) decodes back to a 4×2 PNG.
    smoke: async (): Promise<Record<string, boolean>> => {
      if (deps.platform !== 'darwin') return {};
      const folder = await deps.makeTempDir();
      try {
        const png = nodePath.join(folder, 'smoke.png');
        const heic = nodePath.join(folder, 'smoke.heic');
        await deps.writeFile(png, Uint8Array.from(atob(SMOKE_PNG), character => character.charCodeAt(0)));
        await deps.run(SIPS_PATH, ['-s', 'format', 'heic', png, '--out', heic], { timeout: DECODE_TIMEOUT_MS, maxBuffer: SIPS_OUTPUT_BUFFER });
        const decoded = await decodeHeic(await deps.readFile(heic));
        return { decodeHeic: decoded.width === 4 && decoded.height === 2 };
      } finally {
        await deps.removeDir(folder).catch(() => undefined);
      }
    },
  };
}
