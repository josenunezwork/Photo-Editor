import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  EMBED_NATIVE_MODEL_ID, EMBED_NATIVE_VERSION, EMBED_NATIVE_WEIGHTS_SHA256, EmbedNativeRunner,
} from './embedNativeRunner';
import { backgroundDeparture } from '../engine-eval/backgroundDeparture';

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
