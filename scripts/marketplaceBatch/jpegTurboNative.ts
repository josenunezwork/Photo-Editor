// Loads the optional libjpeg-turbo add-on (native/jpeg-turbo-node, built by its build.sh into .tmp/native/ and never
// committed) for the CLI/Method JPEG decoder in jpegWasmDecode.ts. The add-on uses libjpeg-turbo's accurate IDCT and
// fancy upsampling, so its pixels equal the mozjpeg WASM decode (jpegTurboNative.test.ts compares them byte for byte)
// at about a quarter of the time. Returns null when the file is absent, built for another platform or Node ABI, or from
// another version of turbo_decode.c: the caller then decodes with WASM exactly as before.
// One refusal lives here rather than in the add-on: a progressive JPEG whose scans leave any of the first ten
// coefficients of a component unrefined (a truncated or unusual scan script) is decoded with interblock smoothing, and
// libjpeg-turbo 3.1 smooths differently from the mozjpeg WASM build (up to 3 levels apart), so those files go to WASM.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The ABI the loader accepts; turbo_decode.c's TURBO_DECODE_ABI must equal it. */
export const JPEG_TURBO_ADDON_ABI = 3;

export interface JpegTurboAddon {
  /** Throws on invalid, truncated or warning-raising data. `data` owns a fresh, detachable ArrayBuffer. */
  decode(bytes: Uint8Array): { width: number; height: number; data: Uint8Array };
}

/** Coefficients libjpeg's block smoothing reads (SAVED_COEFS in libjpeg-turbo 3.1; 6 in older builds, a subset). */
const SMOOTHED_COEFFICIENTS = 10;

/**
 * Why the add-on must not decode this file, or null. Non-null only for a progressive (SOF2) JPEG in which, after every
 * scan, some component's coefficient 0..9 is unscanned or not refined to Al = 0: that is when libjpeg smooths blocks,
 * and the two libraries' smoothing differs. Walks the marker segments as libjpeg does (lengths, then entropy data up to
 * the next marker other than a stuffed FF00 or RSTn); anything unparsable in a progressive file also refuses.
 */
export function progressiveSmoothingRefusal(bytes: Uint8Array): string | null {
  const n = bytes.length;
  if (n < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;  // not a JPEG: the add-on rejects it itself
  let componentIds = null as number[] | null;
  let bits = null as number[][] | null;
  const unparsable = 'progressive JPEG the scan check could not parse';
  let i = 2;
  for (;;) {
    while (i < n && bytes[i] !== 0xff) i += 1;  // libjpeg skips stray bytes before a marker (and warns)
    while (i < n && bytes[i] === 0xff) i += 1;  // fill bytes
    if (i >= n) break;
    const marker = bytes[i]!;
    i += 1;
    if (marker === 0xd9) break;  // EOI
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;  // markers without a length
    if (i + 2 > n) return bits ? unparsable : null;
    const length = (bytes[i]! << 8) | bytes[i + 1]!;
    const end = i + length;
    if (length < 2 || end > n) return bits ? unparsable : null;
    if (marker === 0xc2) {
      const count = length >= 8 ? bytes[i + 7]! : 0;
      if (count < 1 || length < 8 + 3 * count) return unparsable;
      componentIds = Array.from({ length: count }, (_, c) => bytes[i + 8 + 3 * c]!);
      bits = componentIds.map(() => new Array<number>(SMOOTHED_COEFFICIENTS).fill(-1));
    } else if ((marker >= 0xc0 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return null;  // sequential (no smoothing) or a frame type the add-on refuses itself
    } else if (marker === 0xda) {
      if (!bits || !componentIds) return null;  // no frame header yet: libjpeg errors on this file
      const count = length >= 3 ? bytes[i + 2]! : 0;
      if (count < 1 || length !== 6 + 2 * count) return unparsable;
      const ss = bytes[i + 3 + 2 * count]!, se = bytes[i + 4 + 2 * count]!, al = bytes[i + 5 + 2 * count]! & 15;
      for (let c = 0; c < count; c += 1) {
        const index = componentIds.indexOf(bytes[i + 3 + 2 * c]!);
        if (index < 0) return unparsable;
        for (let k = ss; k <= Math.min(se, SMOOTHED_COEFFICIENTS - 1); k += 1) bits[index]![k] = al;
      }
      // Entropy-coded data: up to the next FF that is not a stuffed FF00 or a restart marker.
      let j = end;
      for (;;) {
        j = bytes.indexOf(0xff, j);
        if (j < 0 || j + 1 >= n) { j = n; break; }
        let k = j + 1;
        while (k < n && bytes[k] === 0xff) k += 1;
        if (k < n && (bytes[k] === 0x00 || (bytes[k]! >= 0xd0 && bytes[k]! <= 0xd7))) { j = k + 1; continue; }
        break;
      }
      i = j;
      continue;
    }
    i = end;
  }
  if (!bits) return null;
  return bits.every((row) => row.every((al) => al === 0))
    ? null
    : 'progressive JPEG with unrefined low coefficients (libjpeg-turbo smooths those blocks differently from the WASM decoder)';
}

/** The add-on's decode behind the progressive-smoothing refusal (a throw sends the file to the WASM path). */
function guarded(addon: JpegTurboAddon): JpegTurboAddon {
  return {
    decode(bytes) {
      const refusal = progressiveSmoothingRefusal(bytes);
      if (refusal) throw new Error(refusal);
      return addon.decode(bytes);
    },
  };
}

/** Where build.sh writes the add-on by default. */
export const JPEG_TURBO_ADDON_DEFAULT_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '../../.tmp/native/turbo_decode.node');

const require = createRequire(import.meta.url);
let addonPath = JPEG_TURBO_ADDON_DEFAULT_PATH;
let loaded = undefined as JpegTurboAddon | null | undefined;
/** Why the add-on did not load (null when it loaded or was never tried). */
let loadError = null as string | null;

/** The add-on, loaded once per process; null when it is unavailable. Never throws. */
export function loadJpegTurboAddon(): JpegTurboAddon | null {
  if (loaded !== undefined) return loaded;
  loaded = null;
  if (!existsSync(addonPath)) { loadError = 'missing ' + addonPath; return loaded; }
  try {
    const candidate = require(addonPath) as { decode?: unknown; abi?: unknown };
    if (typeof candidate.decode !== 'function') loadError = 'no decode export';
    else if (candidate.abi !== JPEG_TURBO_ADDON_ABI) loadError = 'abi ' + String(candidate.abi) + ' (want ' + JPEG_TURBO_ADDON_ABI + '): rebuild with native/jpeg-turbo-node/build.sh';
    else { loaded = guarded(candidate as JpegTurboAddon); loadError = null; }
  } catch (error) {
    loadError = error instanceof Error ? error.message : String(error);
  }
  return loaded;
}

/** Why the last load attempt gave null, for diagnostics. */
export function jpegTurboAddonLoadError(): string | null {
  return loadError;
}

/** For tests and benches: load from another path next time (null restores the default). */
export function setJpegTurboAddonPath(path: string | null): void {
  addonPath = path ?? JPEG_TURBO_ADDON_DEFAULT_PATH;
  loaded = undefined;
  loadError = null;
}
