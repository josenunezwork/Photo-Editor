import { describe, expect, it } from 'vitest';

import { applyMemoryFlags, rendererHeapMiB, rendererJsFlags } from './memoryFlags';
import { createSection, memoryLimits } from './sections/memory';
import { parseResponse } from '../../src/lib/platform/host/desktopBridgeContract';
import type { SectionContext } from './ipcRouter';

const GB = 1024 ** 3;

describe('renderer heap flags', () => {
  it('takes a quarter of RAM, clamped to 4-16 GiB', () => {
    expect(rendererHeapMiB(8 * GB)).toBe(4096);
    expect(rendererHeapMiB(16 * GB)).toBe(4096);
    expect(rendererHeapMiB(32 * GB)).toBe(8192);
    expect(rendererHeapMiB(64 * GB)).toBe(16384);
    expect(rendererHeapMiB(128 * GB)).toBe(16384);
  });

  it('falls back to the floor for a missing or broken reading', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(rendererHeapMiB(bad)).toBe(4096);
  });

  it('appends exactly one js-flags switch', () => {
    const switches: [string, string | undefined][] = [];
    applyMemoryFlags({ appendSwitch: (name, value) => { switches.push([name, value]); } }, 64 * GB);
    expect(switches).toEqual([['js-flags', '--max-old-space-size=16384']]);
    expect(rendererJsFlags(8 * GB)).toBe('--max-old-space-size=4096');
  });
});

describe('memory section', () => {
  it('answers real RAM and the effective heap, as the contract parses it', () => {
    const section = createSection({} as SectionContext, { totalMemoryBytes: () => 64 * GB });
    const reply = (section.handlers['memory.limits'] as unknown as () => unknown)();
    expect(reply).toEqual({ heapLimitBytes: 4 * GB, deviceMemoryBytes: 64 * GB });
    expect(parseResponse('memory.limits', { ok: true, value: reply })).toEqual({ ok: true, value: reply });
  });

  it('never answers more heap than the pointer-compression cage', () => {
    for (const ram of [8, 16, 64, 128]) expect(memoryLimits(ram * GB).heapLimitBytes).toBe(4 * GB);
  });

  it('passes its smoke check', async () => {
    const section = createSection({} as SectionContext, { totalMemoryBytes: () => 16 * GB });
    expect(await section.smoke!()).toEqual({ limits: true });
  });
});
