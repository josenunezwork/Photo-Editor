// Loads the optional libjpeg-turbo add-on (native/jpeg-turbo-node, built by its build.sh into .tmp/native/ and never
// committed) for the CLI/Method JPEG decoder in jpegWasmDecode.ts. The add-on uses libjpeg-turbo's accurate IDCT and
// fancy upsampling, so its pixels equal the mozjpeg WASM decode (jpegTurboNative.test.ts compares them byte for byte)
// at about a quarter of the time. Returns null when the file is absent, built for another platform or Node ABI, or from
// another version of turbo_decode.c: the caller then decodes with WASM exactly as before.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The ABI the loader accepts; turbo_decode.c's TURBO_DECODE_ABI must equal it. */
export const JPEG_TURBO_ADDON_ABI = 1;

export interface JpegTurboAddon {
  /** Throws on invalid, truncated or warning-raising data. `data` owns a fresh, detachable ArrayBuffer. */
  decode(bytes: Uint8Array): { width: number; height: number; data: Uint8Array };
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
    else { loaded = candidate as JpegTurboAddon; loadError = null; }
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
