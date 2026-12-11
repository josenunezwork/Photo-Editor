// The renderer's V8 heap ceiling, sized from the machine's RAM. Chromium's own 64-bit default is
// about 4 GiB whatever the machine has; a 64 GB Mac editing 24 MP layers can hold far more.
//
// 25% of RAM: the renderer is one process among the GPU process, the image engine and the person's
// other apps, and most of an edit's pixels live outside the V8 heap (GPU textures, ArrayBuffers),
// so a quarter keeps the heap's own growth well clear of swap. Clamped to 4-16 GiB: never below
// Chromium's default (an 8 GB Mac is unchanged), and never above 16 GiB, past which a full GC
// pause grows long enough to feel like a hang. Only working memory: nothing here touches a cap
// that guards stored data or exports.

const MIB = 1024 * 1024;

export const RENDERER_HEAP_FRACTION = 0.25;
export const RENDERER_HEAP_MIN_MIB = 4 * 1024;
export const RENDERER_HEAP_MAX_MIB = 16 * 1024;

/** The renderer's old-space ceiling in MiB for a machine with `totalMemoryBytes` of RAM. */
export function rendererHeapMiB(totalMemoryBytes: number): number {
  if (!Number.isFinite(totalMemoryBytes) || totalMemoryBytes <= 0) return RENDERER_HEAP_MIN_MIB;
  const share = Math.floor((totalMemoryBytes * RENDERER_HEAP_FRACTION) / MIB);
  return Math.min(RENDERER_HEAP_MAX_MIB, Math.max(RENDERER_HEAP_MIN_MIB, share));
}

/** The `js-flags` value the shell appends before `ready`. */
export function rendererJsFlags(totalMemoryBytes: number): string {
  return `--max-old-space-size=${rendererHeapMiB(totalMemoryBytes)}`;
}

export interface CommandLineLike {
  appendSwitch(name: string, value?: string): void;
}

/** Appends exactly one switch, `js-flags`; must run before the app's `ready`. */
export function applyMemoryFlags(commandLine: CommandLineLike, totalMemoryBytes: number): void {
  commandLine.appendSwitch('js-flags', rendererJsFlags(totalMemoryBytes));
}
