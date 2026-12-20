import type { CapabilitySetRastersInput } from './capability/capabilityBrowserSandbox';
import type { CapabilitySandboxFactory } from './capability/capabilityProof';
import {
  buildCapabilityDefinitionFromBinding,
  type LocalMethodCapabilitySessionHandle,
} from './methodLocalRunner';
import {
  isMethodCapabilityBindingEnabled,
  type GeneralImageMethodCapabilityBinding,
} from './methodRecipeTypes';

// Mirrors `CAPABILITY_HARD_CEILINGS.maxInputPixels` in `capabilityProtocol.ts` so session
// helpers stay decoupled from the capability compiler/sandbox graph until a capability runs.
const CAPABILITY_MAX_INPUT_PIXELS = 64_000_000;

export const CAPABILITY_SET_EDGE = 256;
export const CAPABILITY_SET_READ_CONCURRENCY = 3;
export const MAX_CAPABILITY_SET_TILES = Math.floor(
  CAPABILITY_MAX_INPUT_PIXELS / (CAPABILITY_SET_EDGE * CAPABILITY_SET_EDGE),
);

/** Box-averages an RGBA8 raster into a fixed 256×256 tile for set-reducer capabilities. */
export function downsampleCapabilitySetTile(
  width: number,
  height: number,
  rgba: Uint8Array,
): Uint8Array {
  const out = new Uint8Array(CAPABILITY_SET_EDGE * CAPABILITY_SET_EDGE * 4);
  for (let y = 0; y < CAPABILITY_SET_EDGE; y++) {
    const y0 = Math.floor((y * height) / CAPABILITY_SET_EDGE);
    const y1 = Math.max(y0 + 1, Math.ceil(((y + 1) * height) / CAPABILITY_SET_EDGE));
    for (let x = 0; x < CAPABILITY_SET_EDGE; x++) {
      const x0 = Math.floor((x * width) / CAPABILITY_SET_EDGE);
      const x1 = Math.max(x0 + 1, Math.ceil(((x + 1) * width) / CAPABILITY_SET_EDGE));
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const p = (sy * width + sx) * 4;
          r += rgba[p]!; g += rgba[p + 1]!; b += rgba[p + 2]!; a += rgba[p + 3]!;
        }
      }
      const count = (x1 - x0) * (y1 - y0);
      const dp = (y * CAPABILITY_SET_EDGE + x) * 4;
      out[dp] = Math.round(r / count);
      out[dp + 1] = Math.round(g / count);
      out[dp + 2] = Math.round(b / count);
      out[dp + 3] = Math.round(a / count);
    }
  }
  return out;
}

/** Packs 256×256 RGBA tiles into one contiguous set-reducer input buffer. */
export function packCapabilitySetRasters(
  tiles: readonly Uint8Array[],
): CapabilitySetRastersInput | null {
  if (tiles.length === 0) return null;
  const tileBytes = CAPABILITY_SET_EDGE * CAPABILITY_SET_EDGE * 4;
  const capped = tiles.length <= MAX_CAPABILITY_SET_TILES
    ? tiles
    : Array.from({ length: MAX_CAPABILITY_SET_TILES }, (_, i) =>
        tiles[Math.floor((i * (tiles.length - 1)) / (MAX_CAPABILITY_SET_TILES - 1))]!,
      );
  const combined = new Uint8Array(capped.length * tileBytes);
  for (let i = 0; i < capped.length; i++) {
    combined.set(capped[i]!, i * tileBytes);
  }
  return {
    count: capped.length,
    width: CAPABILITY_SET_EDGE,
    height: CAPABILITY_SET_EDGE,
    rgba: combined,
  };
}

/**
 * Downsamples every readable photo in a set into a bounded `256×256` tile stack for
 * `photo-and-set-summary` capabilities, respecting `MAX_CAPABILITY_SET_TILES`.
 */
export async function buildCapabilitySetRasters<T>(
  items: readonly T[],
  readRaster: (item: T) => Promise<{ readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null>,
  assertActive?: () => void,
): Promise<CapabilitySetRastersInput | null> {
  if (items.length === 0) return null;
  const sampled = items.length <= MAX_CAPABILITY_SET_TILES
    ? items
    : Array.from({ length: MAX_CAPABILITY_SET_TILES }, (_, i) =>
        items[Math.floor((i * (items.length - 1)) / (MAX_CAPABILITY_SET_TILES - 1))]!,
      );
  assertActive?.();
  // Read at most CAPABILITY_SET_READ_CONCURRENCY full-resolution rasters at once and store
  // each 256x256 tile by its sampled index so out-of-order reads cannot permute the tile stack.
  const slots = new Array<Uint8Array | null>(sampled.length).fill(null);
  let nextIndex = 0;
  let aborted = false;
  const checkActive = () => {
    try {
      assertActive?.();
    } catch (error) {
      aborted = true;
      throw error;
    }
  };
  const workerCount = Math.min(CAPABILITY_SET_READ_CONCURRENCY, sampled.length);
  const runWorker = async (): Promise<void> => {
    while (!aborted) {
      const idx = nextIndex;
      if (idx >= sampled.length) return;
      nextIndex += 1;
      checkActive();
      let raster: { readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null = null;
      try {
        raster = await readRaster(sampled[idx]!);
      } catch {
        if (aborted) return;
        checkActive();
        continue;
      }
      if (aborted) return;
      checkActive();
      if (raster) {
        try {
          slots[idx] = downsampleCapabilitySetTile(raster.width, raster.height, raster.rgba);
        } catch {
          if (aborted) return;
          checkActive();
        }
        raster = null;
      }
    }
  };
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  const tiles: Uint8Array[] = [];
  for (const tile of slots) {
    if (tile) tiles.push(tile);
  }
  return packCapabilitySetRasters(tiles);
}

/** Resolves an explicit sandbox factory or lazily loads the browser opaque-origin sandbox. */
export async function resolveBrowserCapabilitySandboxFactory(
  override?: CapabilitySandboxFactory,
): Promise<CapabilitySandboxFactory | undefined> {
  if (override) return override;
  if (typeof document === 'undefined') return undefined;
  const { openBrowserCapabilitySandbox } = await import('./capability/capabilityBrowserSandbox');
  return def => openBrowserCapabilitySandbox(def);
}

/** Closes every session in a map without letting one close error leak remaining sandboxes. */
export async function closeMethodCapabilitySessions(
  sessions: ReadonlyMap<string, LocalMethodCapabilitySessionHandle>,
): Promise<void> {
  for (const handle of sessions.values()) {
    try {
      await handle.session.close();
    } catch {
      // Never let one sandbox close error mask an outcome or leak remaining sandboxes.
    }
  }
}

/**
 * Opens one sandbox session per bound capability, runs `reduceSet` once for each
 * `photo-and-set-summary` binding when `setRasters` is supplied (or attaches any
 * precomputed summary), and closes all opened sessions if initialization fails or aborts.
 */
export async function openMethodCapabilitySessions(
  bindings: readonly GeneralImageMethodCapabilityBinding[],
  options: {
    readonly openSandbox: CapabilitySandboxFactory;
    readonly setRasters?: CapabilitySetRastersInput | null;
    readonly precomputedSummaries?: Readonly<Record<string, Uint8Array>>;
    readonly assertActive?: () => void;
  },
): Promise<{
  readonly sessions: Map<string, LocalMethodCapabilitySessionHandle>;
  close(): Promise<void>;
}> {
  const sessions = new Map<string, LocalMethodCapabilitySessionHandle>();
  try {
    for (const binding of bindings) {
      if (!isMethodCapabilityBindingEnabled(binding)) continue;
      options.assertActive?.();
      const definition = await buildCapabilityDefinitionFromBinding(binding);
      const session = await options.openSandbox(definition);
      const precomputed = options.precomputedSummaries?.[binding.capabilityId];
      sessions.set(binding.capabilityId, precomputed ? { session, setSummary: precomputed } : { session });
      if (binding.inputKind === 'photo-and-set-summary' && !precomputed && options.setRasters) {
        options.assertActive?.();
        const { summary } = await session.reduceSet(options.setRasters);
        sessions.set(binding.capabilityId, { session, setSummary: summary });
      }
    }
    return {
      sessions,
      close: () => closeMethodCapabilitySessions(sessions),
    };
  } catch (error) {
    await closeMethodCapabilitySessions(sessions);
    throw error;
  }
}
