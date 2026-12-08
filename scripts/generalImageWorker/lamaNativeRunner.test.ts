import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { LAMA_NATIVE_MODEL_ID, LAMA_NATIVE_VERSION, LAMA_NATIVE_WEIGHTS_SHA256, LamaNativeRunner, lamaNativeConfiguration } from './lamaNativeRunner';

/** A stand-in child speaking the lamaNative.py line protocol: every tile comes back with RGB set to 77. */
function fakeChild(options: { weightsSha256?: string; backend?: string; delayFirstMs?: number } = {}) {
  const ready = JSON.stringify({ kind: 'ready', version: LAMA_NATIVE_VERSION, modelId: LAMA_NATIVE_MODEL_ID, weightsSha256: options.weightsSha256 ?? LAMA_NATIVE_WEIGHTS_SHA256, backend: options.backend ?? 'mps' });
  const script = `
    const readline = require('node:readline');
    console.log(${JSON.stringify(ready)});
    let first = true;
    readline.createInterface({ input: process.stdin }).on('line', line => {
      const request = JSON.parse(line);
      const rgba = Buffer.from(request.rgbaBase64, 'base64');
      for (let i = 0; i < rgba.length; i += 4) rgba.fill(77, i, i + 3);
      const reply = JSON.stringify({ kind: 'pixels', id: request.id, rgbaBase64: rgba.toString('base64'), measurements: {}, elapsedMs: 12, peakRssBytes: 123456 });
      const delay = first ? ${options.delayFirstMs ?? 0} : 0; first = false;
      setTimeout(() => console.log(reply), delay);
    });`;
  const spawned: number[] = [];
  const runner = new LamaNativeRunner({
    python: '/usr/bin/python3', weights: '/weights/big-lama.safetensors', verifyRuntime: async () => {},
    spawn: () => spawn(process.execPath, ['-e', script], { stdio: 'pipe' }),
    onChildStarted: pid => spawned.push(pid),
  });
  return { runner, spawned };
}

const tile = () => ({ rgba: new Uint8Array(4 * 4 * 4).fill(200), mask: new Uint8Array(16).fill(255) });

describe('LamaNativeRunner', () => {
  it('serves a tile from a ready child and reports its counts and memory', async () => {
    const { runner, spawned } = fakeChild();
    try {
      const { rgba, mask } = tile();
      const result = await runner.inpaintTile(rgba, mask, 4, 4, new AbortController().signal);
      expect(result.kind).toBe('pixels');
      if (result.kind === 'pixels') expect(Array.from(result.rgba.slice(0, 4))).toEqual([77, 77, 77, 200]);
      expect(runner.stats()).toMatchObject({ state: 'ready', nativeTiles: 1, failures: 0, peakRssBytes: 123456 });
      expect(spawned).toHaveLength(1);
    } finally { await runner.close(); }
  });

  it.each([
    ['other weights', { weightsSha256: 'f'.repeat(64) }],
    ['a CPU backend', { backend: 'cpu' }],
  ])('refuses a child that announces %s, so tiles go to the sandbox', async (_name, options) => {
    const { runner } = fakeChild(options);
    try {
      const { rgba, mask } = tile();
      expect((await runner.inpaintTile(rgba, mask, 4, 4, new AbortController().signal)).kind).toBe('unavailable');
      expect(runner.stats()).toMatchObject({ state: 'unavailable', nativeTiles: 0, failures: 1 });
    } finally { await runner.close(); }
  });

  it('drops the reply a cancelled tile still owes and keeps the warm child for the next tile', async () => {
    const { runner, spawned } = fakeChild({ delayFirstMs: 300 });
    try {
      await runner.warmup();
      const { rgba, mask } = tile();
      const controller = new AbortController();
      const cancelled = runner.inpaintTile(rgba, mask, 4, 4, controller.signal);
      setTimeout(() => controller.abort(), 50);
      await expect(cancelled).rejects.toThrow();
      const next = await runner.inpaintTile(rgba, mask, 4, 4, new AbortController().signal);
      expect(next.kind).toBe('pixels');
      expect(runner.stats()).toMatchObject({ state: 'ready', nativeTiles: 1, failures: 0 });
      expect(spawned).toHaveLength(1);
    } finally { await runner.close(); }
  });

  it('is unavailable when the runtime check fails, without spawning', async () => {
    let spawned = 0;
    const runner = new LamaNativeRunner({ python: '/missing/python', weights: '/missing/w', verifyRuntime: async () => { throw new Error('missing'); }, spawn: () => { spawned++; throw new Error('unreachable'); } });
    const { rgba, mask } = tile();
    expect((await runner.inpaintTile(rgba, mask, 4, 4, new AbortController().signal)).kind).toBe('unavailable');
    expect(spawned).toBe(0);
  });
});

describe('lamaNativeConfiguration', () => {
  const args = (values: Record<string, string>) => (name: string) => values[name] ?? null;
  it('opts in only with both paths, and --lama-runner docker forces the sandbox', () => {
    expect(lamaNativeConfiguration(args({}))).toBeNull();
    expect(lamaNativeConfiguration(args({ '--lama-python': '/p', '--lama-weights': '/w' }))).toEqual({ python: '/p', weights: '/w' });
    expect(lamaNativeConfiguration(args({ '--lama-python': '/p', '--lama-weights': '/w', '--lama-runner': 'docker' }))).toBeNull();
    expect(() => lamaNativeConfiguration(args({ '--lama-python': '/p' }))).toThrow(/together/);
    expect(() => lamaNativeConfiguration(args({ '--lama-runner': 'native' }))).toThrow(/needs/);
    expect(() => lamaNativeConfiguration(args({ '--lama-python': 'p', '--lama-weights': '/w' }))).toThrow(/absolute/);
    expect(() => lamaNativeConfiguration(args({ '--lama-runner': 'gpu' }))).toThrow(/native or docker/);
  });
});
