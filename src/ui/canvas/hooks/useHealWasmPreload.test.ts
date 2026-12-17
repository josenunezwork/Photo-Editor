// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { resetHealWasmForTests, healWasmBufferStatsForTests } from '@/lib/pixelOps/healWasm';
import { useHealWasmPreload } from './useHealWasmPreload';

afterEach(() => resetHealWasmForTests());

describe('useHealWasmPreload', () => {
  it('activating the heal tool starts loading heal.wasm; other tools do not', async () => {
    resetHealWasmForTests(async () => new Uint8Array(0));
    const { rerender } = renderHook(({ tool }) => useHealWasmPreload(tool), { initialProps: { tool: 'brush' as string } });
    await new Promise((r) => setTimeout(r, 20));
    expect(healWasmBufferStatsForTests().memoryBytes).toBe(0);
    let sourceCalls = 0;
    resetHealWasmForTests(async () => { sourceCalls += 1; return new Uint8Array(0); });
    rerender({ tool: 'heal' });
    await new Promise((r) => setTimeout(r, 50));
    expect(sourceCalls).toBe(1);
  });
});
