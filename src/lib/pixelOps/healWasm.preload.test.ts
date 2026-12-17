/** Heal WASM load policy: "not loaded yet" is never a failure; only a real load failure latches JS. */
import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { healRegion, preloadHealWasm, registerHealWasmRuntime } from '@/tools/paint/heal';
import { healWasmCallCount, loadHealWasm, resetHealWasmForTests, setHealWasmEnabled } from './healWasm';

const realSource = async () =>
  new Uint8Array(await readFile(new URL('../../../native/heal-wasm/heal.wasm', import.meta.url)));

function pair(size: number): { source: Uint8ClampedArray; destination: Uint8ClampedArray; mask: Uint8Array } {
  const source = new Uint8ClampedArray(size * size * 4);
  const destination = new Uint8ClampedArray(size * size * 4);
  const mask = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i += 1) {
    const x = i % size, y = Math.floor(i / size);
    for (let c = 0; c < 3; c += 1) {
      source[i * 4 + c] = (x * 7 + y * 13 + c * 40) & 255;
      destination[i * 4 + c] = (x * 3 + y * 5 + c * 90 + 30) & 255;
    }
    source[i * 4 + 3] = 255;
    destination[i * 4 + 3] = 255;
    mask[i] = Math.hypot(x - size / 2, y - size / 2) < size / 4 ? 1 : 0;
  }
  return { source, destination, mask };
}

const run = (p: ReturnType<typeof pair>, size: number) =>
  healRegion(p.source, p.destination, p.mask, size, size, { linearLight: true, multigrid: true });

afterEach(() => {
  resetHealWasmForTests();
});

describe('heal WASM load policy', () => {
  it('a dab before load completes uses JS without latching; after preload a stroke runs WASM within 1/255 of JS', async () => {
    resetHealWasmForTests(realSource);
    registerHealWasmRuntime(null); // the lazy chunk has not registered yet
    const p = pair(64);
    const early = run(p, 64);
    expect(healWasmCallCount()).toBe(0);
    expect(await preloadHealWasm()).toBe(true);
    const later = run(p, 64);
    expect(healWasmCallCount()).toBe(1);
    setHealWasmEnabled(false);
    const js = run(p, 64);
    setHealWasmEnabled(true);
    let max = 0;
    for (let i = 0; i < js.length; i += 1) max = Math.max(max, Math.abs(js[i]! - later[i]!), Math.abs(js[i]! - early[i]!));
    expect(max).toBeLessThanOrEqual(1);
  });

  it('a dab while the module is still loading uses JS for that dab only, then WASM', async () => {
    resetHealWasmForTests(realSource);
    const p = pair(64);
    run(p, 64);
    expect(healWasmCallCount()).toBe(0);
    expect(await loadHealWasm()).toBe(true);
    run(p, 64);
    expect(healWasmCallCount()).toBe(1);
  });

  it('a forced load failure latches JS and later preload is a no-op', async () => {
    let fetches = 0;
    resetHealWasmForTests(async () => {
      fetches += 1;
      throw new Error('forced load failure');
    });
    registerHealWasmRuntime(null);
    expect(await preloadHealWasm()).toBe(false);
    expect(fetches).toBe(1);
    expect(await preloadHealWasm()).toBe(false);
    expect(fetches).toBe(1);
    run(pair(32), 32);
    expect(healWasmCallCount()).toBe(0);
  });
});
