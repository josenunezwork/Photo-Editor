import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { describe, expect, it, afterEach, vi } from 'vitest';
import {
  EMBED_NATIVE_MODEL_ID, EMBED_NATIVE_VERSION, EMBED_NATIVE_WEIGHTS_SHA256, EmbedNativeRunner,
} from './embedNativeRunner';
import { backgroundDeparture } from '../engine-eval/backgroundDeparture';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import {
  LAMA_NATIVE_MODEL_ID,
  LAMA_NATIVE_VERSION,
  LAMA_NATIVE_WEIGHTS_SHA256,
  LamaNativeRunner,
  lamaNativeConfiguration,
} from './lamaNativeRunner';

type FakeOptions = {
  weightsSha256?: string; backend?: string; firstLine?: string;
  /** Per request: 'tokens', 'refuse', 'crash' (exit without a reply), 'short' (a token grid of the wrong size). */
  behaviour?: readonly string[];
};

/**
 * A stand-in child speaking the embedNative.py line protocol. Token k of patch p is (p + k) / 1000 as float32, so the
 * decode can be checked exactly; each request also echoes back the byte count it received.
 */
function fakeChild(options: FakeOptions = {}) {
  const ready = options.firstLine ?? JSON.stringify({ kind: 'ready', version: EMBED_NATIVE_VERSION, modelId: EMBED_NATIVE_MODEL_ID,
    weightsSha256: options.weightsSha256 ?? EMBED_NATIVE_WEIGHTS_SHA256, backend: options.backend ?? 'mps', depth: 12 });
  const behaviour = JSON.stringify(options.behaviour ?? []);
  const script = `
    const readline = require('node:readline');
    console.log(${JSON.stringify(ready)});
    const plan = ${behaviour}; let n = 0;
    readline.createInterface({ input: process.stdin }).on('line', line => {
      const request = JSON.parse(line);
      const mode = plan[n++] ?? 'tokens';
      if (mode === 'crash') process.exit(9);
      if (mode === 'refuse') { console.log(JSON.stringify({ kind: 'refused', id: request.id, reason: 'block' })); return; }
      const grid = 2, dim = 3, count = grid * grid * dim - (mode === 'short' ? 1 : 0);
      const tokens = Buffer.alloc(count * 4);
      for (let i = 0; i < count; i++) tokens.writeFloatLE((Math.floor(i / dim) + i % dim) / 1000, i * 4);
      const received = Buffer.from(request.rgbBase64, 'base64').length;
      console.log(JSON.stringify({ kind: 'tokens', id: request.id, grid, dim, tokensBase64: tokens.toString('base64'),
        elapsedMs: 7 + received / 1e6 + request.block / 1e9, peakRssBytes: 1000 + n }));
    });`;
  const spawned: number[] = [];
  const runner = new EmbedNativeRunner({
    python: '/usr/bin/python3', weights: '/weights/model.safetensors', verifyRuntime: async () => {},
    spawn: () => spawn(process.execPath, ['-e', script], { stdio: 'pipe' }),
    onChildStarted: pid => spawned.push(pid), restartDelaysMs: [20, 20, 20],
  });
  return { runner, spawned };
}

const rgb = (side = 4) => new Uint8Array(side * side * 3).fill(90);
const wait = (ms: number) => new Promise(resolveWait => setTimeout(resolveWait, ms));

describe('EmbedNativeRunner', () => {
  it('sends one crop with its block and decodes the float32 token grid exactly', async () => {
    const { runner, spawned } = fakeChild();
    try {
      const result = await runner.embed(rgb(), 4, 4, 1);
      expect(result.kind).toBe('tokens');
      if (result.kind !== 'tokens') return;
      expect([result.grid, result.dim]).toEqual([2, 3]);
      expect(Array.from(result.tokens)).toEqual([0, 1, 2, 1, 2, 3, 2, 3, 4, 3, 4, 5].map(v => Math.fround(v / 1000)));
      // The child saw 48 RGB bytes and block 1.
      expect(result.elapsedMs).toBeCloseTo(7 + 48 / 1e6 + 1e-9, 12);
      expect(runner.stats()).toMatchObject({ state: 'ready', backend: 'mps', embedded: 1, refused: 0, failures: 0, peakRssBytes: 1001 });
      expect(runner.stats().startMs).toBeGreaterThanOrEqual(0);
      expect(spawned).toHaveLength(1);
    } finally { await runner.close(); }
  });

  it('passes a typed refusal through and keeps the warm child', async () => {
    const { runner, spawned } = fakeChild({ behaviour: ['refuse', 'tokens'] });
    try {
      expect(await runner.embed(rgb(), 4, 4, 1)).toEqual({ kind: 'refused', reason: 'block' });
      expect((await runner.embed(rgb(), 4, 4, 1)).kind).toBe('tokens');
      expect(runner.stats()).toMatchObject({ state: 'ready', embedded: 1, refused: 1, failures: 0 });
      expect(spawned).toHaveLength(1);
    } finally { await runner.close(); }
  });

  it('refuses a malformed request without starting a child', async () => {
    const { runner, spawned } = fakeChild();
    try {
      expect((await runner.embed(rgb(), 4, 5, 1)).kind).toBe('refused');
      expect((await runner.embed(rgb(), 4, 4, 0)).kind).toBe('refused');
      expect((await runner.embed(rgb(), 4.5, 4, 1)).kind).toBe('refused');
      expect(spawned).toHaveLength(0);
    } finally { await runner.close(); }
  });

  it('answers unavailable when the child dies mid-request, then restarts after the back-off', async () => {
    const { runner, spawned } = fakeChild({ behaviour: ['crash'] });
    try {
      expect(await runner.embed(rgb(), 4, 4, 1)).toEqual({ kind: 'unavailable', reason: 'Embedding child child-closed.' });
      expect(runner.stats()).toMatchObject({ state: 'backoff', failures: 1 });
      expect((await runner.embed(rgb(), 4, 4, 1)).kind).toBe('unavailable'); // inside the back-off: no wait, no spawn
      expect(spawned).toHaveLength(1);
      await wait(40);
      // The new child runs the plan from the start, so give it a fresh plan by crashing only once per child: its
      // first request crashes again, which proves a second child was spawned and fed.
      expect((await runner.embed(rgb(), 4, 4, 1)).kind).toBe('unavailable');
      expect(spawned).toHaveLength(2);
    } finally { await runner.close(); }
  });

  it('serves from a new child after a crash', async () => {
    const { runner, spawned } = fakeChild();
    try {
      await runner.warmup();
      // Kill the warm child from outside, as an out-of-memory exit would.
      process.kill(spawned[0]!, 'SIGKILL');
      await wait(100);
      expect(runner.stats()).toMatchObject({ state: 'backoff', failures: 1 });
      await wait(40);
      expect((await runner.embed(rgb(), 4, 4, 1)).kind).toBe('tokens');
      expect(spawned).toHaveLength(2);
      expect(runner.stats()).toMatchObject({ state: 'ready', embedded: 1 });
    } finally { await runner.close(); }
  });

  it.each([
    ['other weights', { weightsSha256: 'f'.repeat(64) }],
    ['an unknown backend', { backend: 'cuda' }],
    ['the child\'s own digest refusal', { firstLine: JSON.stringify({ kind: 'failed', reason: 'weights-digest' }) }],
    ['another model version', { firstLine: JSON.stringify({ kind: 'ready', version: 'embed-native-v0', modelId: EMBED_NATIVE_MODEL_ID, weightsSha256: EMBED_NATIVE_WEIGHTS_SHA256, backend: 'mps' }) }],
  ])('stops for good on a child that announces %s, with no restart', async (_name, options) => {
    const { runner, spawned } = fakeChild(options);
    try {
      expect((await runner.embed(rgb(), 4, 4, 1)).kind).toBe('unavailable');
      expect(runner.stats().state).toBe('unavailable');
      await wait(40);
      expect((await runner.embed(rgb(), 4, 4, 1)).kind).toBe('unavailable');
      expect(spawned).toHaveLength(1);
    } finally { await runner.close(); }
  });

  it('reports the digest refusal as the failure reason', async () => {
    const { runner } = fakeChild({ firstLine: JSON.stringify({ kind: 'failed', reason: 'weights-digest' }) });
    try {
      expect(await runner.warmup()).toBe(false);
      expect(runner.failureReason()).toBe('weights-digest');
    } finally { await runner.close(); }
  });

  it('treats a token grid of the wrong size as no tokens', async () => {
    const { runner } = fakeChild({ behaviour: ['short'] });
    try {
      expect(await runner.embed(rgb(), 4, 4, 1)).toEqual({ kind: 'unavailable', reason: 'The embedding child returned a token grid of the wrong size.' });
    } finally { await runner.close(); }
  });

  it('requires absolute configuration paths', () => {
    expect(() => new EmbedNativeRunner({ python: 'python3', weights: '/w' })).toThrow(TypeError);
    expect(() => new EmbedNativeRunner({ python: '/p', weights: 'model.safetensors' })).toThrow(TypeError);
  });
});

/**
 * The real child, only when EMBED_NATIVE_PYTHON and EMBED_NATIVE_WEIGHTS name an installed runtime and the pinned
 * weights. A skip here is not a pass: the protocol tests above use a fake child.
 */
const realPython = process.env.EMBED_NATIVE_PYTHON, realWeights = process.env.EMBED_NATIVE_WEIGHTS;
describe.skipIf(!realPython || !realWeights || !existsSync(realPython) || !existsSync(realWeights))('embedNative.py (real model)', () => {
  it('returns a 37 x 37 grid of unit tokens that E can score, and refuses a block past the model depth', async () => {
    const runner = new EmbedNativeRunner({ python: realPython!, weights: realWeights! });
    try {
      const side = 240, pixels = new Uint8Array(side * side * 3);
      for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 37 + (i >> 9)) & 255;
      const result = await runner.embed(pixels, side, side, 1);
      expect(result.kind).toBe('tokens');
      if (result.kind !== 'tokens') return;
      expect([result.grid, result.dim]).toEqual([37, 384]);
      let norm = 0;
      for (let d = 0; d < result.dim; d++) norm += result.tokens[d] ** 2;
      expect(norm).toBeCloseTo(1, 4);
      const inside = new Uint8Array(37 * 37); inside[18 * 37 + 18] = 1;
      const e = backgroundDeparture(result.tokens, result.tokens, inside, result.dim)!;
      expect(e).toBeGreaterThanOrEqual(-1e-6);
      expect(e).toBeLessThanOrEqual(2);
      expect(await runner.embed(pixels, side, side, 13)).toEqual({ kind: 'refused', reason: 'block' });
    } finally { await runner.close(); }
  }, 120_000);
});

describe('lamaNativeRunner', () => {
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
      expect((await cancelled).kind).toBe('unavailable');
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

/** A scripted child: announces ready at once, answers every tile with its own pixels, and can be made to close. */
function scriptedChild(readyLine = true, replies = true) {
  const child = new EventEmitter() as EventEmitter & Record<string, unknown>;
  const stdout = new PassThrough(), stdin = new PassThrough();
  Object.assign(child, { stdout, stdin, stderr: new PassThrough(), pid: 1000, exitCode: null, killed: false, kill: vi.fn(() => { child.killed = true; return true; }) });
  if (readyLine) stdout.write(JSON.stringify({ kind: 'ready', version: LAMA_NATIVE_VERSION, modelId: LAMA_NATIVE_MODEL_ID, weightsSha256: LAMA_NATIVE_WEIGHTS_SHA256, backend: 'mps' }) + '\n');
  if (replies) stdin.on('data', (data: Buffer) => {
    const request = JSON.parse(data.toString()) as { id: string; rgbaBase64: string };
    stdout.write(JSON.stringify({ kind: 'pixels', id: request.id, rgbaBase64: request.rgbaBase64, measurements: {}, elapsedMs: 1 }) + '\n');
  });
  return child;
}

describe('LamaNativeRunner restart', () => {
  afterEach(() => { vi.useRealTimers(); });
  const make = (spawnChild: () => unknown) => {
    let spawns = 0;
    const runner = new LamaNativeRunner({ python: '/usr/bin/python3', weights: '/w', verifyRuntime: async () => {}, spawn: (() => { spawns++; return spawnChild(); }) as never });
    return { runner, spawns: () => spawns };
  };
  const run = (runner: LamaNativeRunner, signal = new AbortController().signal) => { const { rgba, mask } = tile(); return runner.inpaintTile(rgba, mask, 4, 4, signal); };

  it('answers unavailable during the back-off and serves from a new child after it', async () => {
    vi.useFakeTimers();
    const children: ReturnType<typeof scriptedChild>[] = [];
    const { runner, spawns } = make(() => { const c = scriptedChild(); children.push(c); return c; });
    expect((await run(runner)).kind).toBe('pixels');
    children[0]!.emit('close');
    expect(runner.stats().state).toBe('backoff');
    expect((await run(runner)).kind).toBe('unavailable');
    expect(spawns()).toBe(1);
    await vi.advanceTimersByTimeAsync(999);
    expect((await run(runner)).kind).toBe('unavailable');
    await vi.advanceTimersByTimeAsync(1);
    expect((await run(runner)).kind).toBe('pixels');
    expect(spawns()).toBe(2);
    expect(runner.stats()).toMatchObject({ state: 'ready', failures: 1 });
    // A late close of the replaced child does not fail the new one.
    children[0]!.emit('close');
    expect(runner.stats().state).toBe('ready');
  });

  it('resolves the tile pending when the child died as unavailable', async () => {
    vi.useFakeTimers();
    const children: ReturnType<typeof scriptedChild>[] = [];
    const { runner } = make(() => { const c = scriptedChild(true, false); children.push(c); return c; });
    const pending = run(runner);
    await vi.advanceTimersByTimeAsync(0);
    children[0]!.emit('close');
    expect(await pending).toEqual({ kind: 'unavailable', reason: 'Native LaMa child-closed.' });
  });

  it('spends the SAM delays 1 s, 3 s, 8 s, then is unavailable for good with no further spawn', async () => {
    vi.useFakeTimers();
    const children: ReturnType<typeof scriptedChild>[] = [];
    const { runner, spawns } = make(() => { const c = scriptedChild(); children.push(c); return c; });
    for (const [index, delayMs] of [1000, 3000, 8000].entries()) {
      expect((await run(runner)).kind).toBe('pixels');
      expect(spawns()).toBe(index + 1);
      children[index]!.emit('close');
      await vi.advanceTimersByTimeAsync(delayMs - 1);
      expect((await run(runner)).kind).toBe('unavailable');
      expect(spawns()).toBe(index + 1);
      await vi.advanceTimersByTimeAsync(1);
    }
    expect((await run(runner)).kind).toBe('pixels');
    expect(spawns()).toBe(4);
    children[3]!.emit('close');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runner.stats()).toMatchObject({ state: 'unavailable', failures: 4 });
    expect((await run(runner)).kind).toBe('unavailable');
    expect(spawns()).toBe(4);
  });

  it('clears the failure count after five healthy minutes', async () => {
    vi.useFakeTimers();
    const children: ReturnType<typeof scriptedChild>[] = [];
    const { runner, spawns } = make(() => { const c = scriptedChild(); children.push(c); return c; });
    for (let index = 0; index < 6; index++) {
      expect((await run(runner)).kind).toBe('pixels');
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      children[index]!.emit('close');
      expect(runner.stats().state).toBe('backoff');
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(spawns()).toBe(6);
    expect((await run(runner)).kind).toBe('pixels');
  });

  it('resolves an abort while queued behind a slow tile at once', async () => {
    const { runner } = fakeChild({ delayFirstMs: 400 });
    try {
      await runner.warmup();
      const { rgba, mask } = tile();
      const slow = runner.inpaintTile(rgba, mask, 4, 4, new AbortController().signal);
      const controller = new AbortController();
      const queued = runner.inpaintTile(rgba, mask, 4, 4, controller.signal);
      const started = Date.now();
      controller.abort();
      expect(await queued).toEqual({ kind: 'unavailable', reason: 'Native LaMa tile cancelled.' });
      expect(Date.now() - started).toBeLessThan(200);
      expect((await slow).kind).toBe('pixels');
      expect(runner.stats().nativeTiles).toBe(1);
    } finally { await runner.close(); }
  });

  it('resolves an abort during the model load at once', async () => {
    const child = scriptedChild(false);
    const { runner } = make(() => child);
    const controller = new AbortController();
    const result = run(runner, controller.signal);
    await new Promise(resolveTick => setTimeout(resolveTick, 20));
    controller.abort();
    expect(await result).toMatchObject({ kind: 'unavailable', reason: 'Native LaMa tile cancelled.' });
    child.exitCode = 0;
    await runner.close();
  });
});

describe('LamaNativeRunner close during start', () => {
  afterEach(() => { vi.useRealTimers(); });
  /** A scripted child that exits when killed, like a real one. */
  const dyingChild = (readyLine: boolean) => {
    const child = scriptedChild(readyLine);
    (child.kill as ReturnType<typeof vi.fn>).mockImplementation(() => { child.killed = true; child.exitCode = null; queueMicrotask(() => { child.exitCode = 137; child.emit('close'); }); return true; });
    return child;
  };
  const deferred = () => { let release = () => {}; const promise = new Promise<void>(resolveCheck => { release = resolveCheck; }); return { promise, release }; };
  const make = (spawnChild: () => unknown, verifyRuntime: () => Promise<void>) => {
    const spawn = vi.fn(() => spawnChild());
    return { runner: new LamaNativeRunner({ python: '/usr/bin/python3', weights: '/w', verifyRuntime, spawn: spawn as never }), spawn };
  };

  it('never spawns when close() returned before the runtime check resolved, and the warmup settles', async () => {
    vi.useFakeTimers();
    const check = deferred();
    const { runner, spawn } = make(() => dyingChild(true), () => check.promise);
    let warmed = false;
    const warm = runner.warmup().then(() => { warmed = true; });
    await vi.advanceTimersByTimeAsync(0);
    const closing = runner.close();
    check.release();
    await closing;
    await warm;
    await vi.advanceTimersByTimeAsync(0);
    expect(warmed).toBe(true);
    expect(spawn).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(runner.stats().state).toBe('unavailable');
  });

  it('waits for the start to settle before close() returns', async () => {
    const check = deferred();
    const { runner } = make(() => dyingChild(true), () => check.promise);
    void runner.warmup();
    let closed = false;
    const closing = runner.close().then(() => { closed = true; });
    await new Promise(resolveTick => setTimeout(resolveTick, 20));
    expect(closed).toBe(false);
    check.release();
    await closing;
    expect(closed).toBe(true);
  });

  it('kills a child closed before it is ready, settles the warmup and leaves no timer pending', async () => {
    vi.useFakeTimers();
    const child = dyingChild(false);
    const { runner, spawn } = make(() => child, async () => {});
    let warmed = false;
    const warm = runner.warmup().then(() => { warmed = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await runner.close();
    await warm;
    expect(warmed).toBe(true);
    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('closes a normally started runner as before, and a second close() is a no-op', async () => {
    vi.useFakeTimers();
    const child = dyingChild(true);
    const { runner, spawn } = make(() => child, async () => {});
    await runner.warmup();
    expect(runner.stats().state).toBe('ready');
    await runner.close();
    expect(child.kill).toHaveBeenCalledTimes(1);
    expect(runner.stats().state).toBe('unavailable');
    await runner.close();
    expect(child.kill).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not restart after close() during a back-off', async () => {
    vi.useFakeTimers();
    const children: ReturnType<typeof scriptedChild>[] = [];
    const { runner, spawn } = make(() => { const c = scriptedChild(); children.push(c); return c; }, async () => {});
    await runner.warmup();
    children[0]!.emit('close');
    expect(runner.stats().state).toBe('backoff');
    await runner.close();
    await vi.advanceTimersByTimeAsync(5_000);
    await runner.warmup();
    expect(spawn).toHaveBeenCalledTimes(1);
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
});
