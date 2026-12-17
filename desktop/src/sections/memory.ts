// The `memory` section: the real memory limits, where the renderer's own signals are capped
// (`navigator.deviceMemory` is rounded and capped by Chromium). `memory.limits` answers the
// machine's RAM (`os.totalmem()`) and the renderer's effective V8 heap ceiling.
//
// The heap ceiling is the smaller of the `js-flags` value main.ts sets (memoryFlags.ts) and V8's
// pointer-compression cage. Measured 2026-12-11 on Electron 45 (arm64, 64 GB Mac): with
// `--max-old-space-size` at 3000 the renderer reported a 3096 MiB `jsHeapSizeLimit`, at 8192 or
// 16384 it reported 4192 MiB, the same as with no flag. The answer is the old-space part, so it
// never claims more than the renderer can actually hold.

import { totalmem } from 'node:os';

import { rendererHeapMiB } from '../memoryFlags';
import type { DesktopSection, SectionContext } from '../ipcRouter';

const MIB = 1024 * 1024;

/** V8's pointer-compression cage bounds the old space at 4 GiB, whatever the flag asks for. */
export const POINTER_COMPRESSION_HEAP_MIB = 4 * 1024;

export interface MemoryDeps {
  readonly totalMemoryBytes: () => number;
}

export interface MemoryLimits {
  readonly heapLimitBytes: number;
  readonly deviceMemoryBytes: number;
}

export function memoryLimits(totalMemoryBytes: number): MemoryLimits {
  return {
    heapLimitBytes: Math.min(rendererHeapMiB(totalMemoryBytes), POINTER_COMPRESSION_HEAP_MIB) * MIB,
    deviceMemoryBytes: Math.floor(totalMemoryBytes),
  };
}

export function createSection(_context: SectionContext, deps?: MemoryDeps): DesktopSection {
  const totalMemoryBytes = deps?.totalMemoryBytes ?? totalmem;
  const limits = (): MemoryLimits => memoryLimits(totalMemoryBytes());
  return {
    handlers: { 'memory.limits': limits },
    smoke: () => {
      const answer = limits();
      return { limits: answer.deviceMemoryBytes > 0 && answer.heapLimitBytes > 0 };
    },
  };
}
