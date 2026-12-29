import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { describe, expect, it, afterEach, beforeEach } from 'vitest';

import {
  parseRequest,
  parseResponse,
  type DesktopSegmentRequest,
  DESKTOP_SAM31_CHECKPOINT_SHA256,
} from '../../../src/lib/platform/host/desktopBridgeContract';
import {
  createModelsSection,
  IDLE_STOP_MS,
  ISNET_PLANE,
  MAX_CRASHES,
  MAX_QUEUED,
  MODEL_TIMEOUTS,
  readModelsConfig,
  samAlternativeCap,
  samLineLimit,
  STOP_GRACE_MS,
  type ModelChildLike,
  type ModelsDeps,
  MUGGLED_SAM31_BPE_SHA256,
  MUGGLED_SAM_TREE_SHA256,
  SAM31_COREML_CACHE_SEGMENTS,
  sam31CoremlCacheRoot,
  sam31RuntimeTrusted,
  sam31TreeDigest,
  sam31VocabularyPath,
} from './models';
import * as nodeFs from 'node:fs';
import { createHash } from 'node:crypto';
import {
  Sam31Runner,
  SAM31_COREML_CACHE_ROOT,
  sam31CoremlCache,
} from '../../../scripts/generalImageWorker/sam31Runner';

const REPO = '/repo';
const PYTHON = '/venv/bin/python';
const ISNET_FILE = '/models/isnet.tflite';
const CONFIG = { engineRepo: REPO, modelsPython: PYTHON, isnetModel: ISNET_FILE, sam31Checkpoint: '/w/sam.pt', sam31CodeRoot: '/w/code' };
const FILES = new Set([PYTHON, ISNET_FILE, '/w/sam.pt', `${REPO}/desktop/native/isnetNative.py`, `${REPO}/scripts/generalImageWorker/sam31Native.py`]);

class StubChild implements ModelChildLike {
  readonly written: (string | Uint8Array)[] = [];
  readonly signals: string[] = [];
  private readonly listeners: Record<string, ((...args: never[]) => void)[]> = {};
  private readonly dataListeners: ((chunk: Buffer) => void)[] = [];
  ended = false;
  readonly stdin = {
    write: (chunk: Uint8Array | string) => { this.written.push(chunk); return true; },
    end: () => { this.ended = true; },
    on: () => undefined,
  };
  readonly stdout = { on: (_event: 'data', listener: (chunk: Buffer) => void) => { this.dataListeners.push(listener); } };
  on(event: string, listener: (...args: never[]) => void): this { (this.listeners[event] ??= []).push(listener); return this; }
  kill(signal: 'SIGTERM' | 'SIGKILL'): boolean { this.signals.push(signal); return true; }
  emit(text: string | Uint8Array): void { const chunk = Buffer.from(text); for (const l of this.dataListeners) l(chunk); }
  exit(code: number | null = 1): void { for (const l of this.listeners.exit ?? []) (l as (c: number | null, s: string | null) => void)(code, null); }
  lines(): string[] { return this.written.filter((w): w is string => typeof w === 'string'); }
}

function harness(options: { platform?: NodeJS.Platform; config?: unknown; files?: Set<string> } = {}) {
  const children: StubChild[] = [];
  const spawns: { command: string; args: readonly string[]; env: Readonly<Record<string, string>> }[] = [];
  let clock = 0;
  let timers: { at: number; callback: () => void; id: number }[] = [];
  let nextTimer = 0;
  const files = options.files ?? FILES;
  const deps: ModelsDeps = {
    platform: options.platform ?? 'darwin',
    userDataPath: '/data',
    home: '/home/me',
    isFile: path => files.has(path),
    isDirectory: path => path === '/w/code',
    readText: path => (path === '/data/desktop.json' && options.config !== null ? JSON.stringify(options.config ?? CONFIG) : null),
    spawn: (command, args, env) => { spawns.push({ command, args, env }); const child = new StubChild(); children.push(child); return child; },
    now: () => clock,
    setTimer: (callback, ms) => { const id = ++nextTimer; timers.push({ at: clock + ms, callback, id }); return id; },
    clearTimer: (id) => { timers = timers.filter(timer => timer.id !== id); },
    // The stub code root is not on disk; the Core ML cases below cover the real trust check.
    verifySam31: () => true,
  };
  const advance = (ms: number) => {
    clock += ms;
    for (;;) {
      const due = timers.filter(timer => timer.at <= clock).sort((a, b) => a.at - b.at)[0];
      if (due === undefined) return;
      timers = timers.filter(timer => timer !== due);
      due.callback();
    }
  };
  const section = createModelsSection(deps);
  const call = <T>(channel: 'models.status' | 'models.segment', request: unknown): Promise<T> => {
    const parsed = parseRequest(channel, request);
    if (!parsed.ok) throw new Error('test request does not parse');
    return Promise.resolve((section.handlers[channel] as (r: unknown) => T | Promise<T>)(parsed.value));
  };
  return { section, children, spawns, advance, call };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const isnetRequest = (width = 4, height = 3): DesktopSegmentRequest => ({ model: 'isnet', width, height, rgba: new Uint8Array(width * height * 4).fill(7) });
const plane = (value = 9) => new Uint8Array(ISNET_PLANE * ISNET_PLANE).fill(value);
const codeOf = async (promise: Promise<unknown>) => { try { await promise; return 'resolved'; } catch (error) { return (error as { desktopCode?: string }).desktopCode; } };

/** Starts one IS-Net request and brings the stub child to ready; answers the child. */
async function startIsnet(h: ReturnType<typeof harness>, request = isnetRequest()) {
  const pending = h.call<{ width: number; height: number; alpha: Uint8Array }>('models.segment', request);
  await tick();
  const child = h.children.at(-1)!;
  child.emit('{"kind":"ready","model":"isnet","backend":"mps"}\n');
  await tick();
  return { pending, child };
}

describe('models section: settings and status', () => {
  it('reads absolute settings only and defaults the IS-Net file to the runner cache', () => {
    const read = (value: unknown) => readModelsConfig({ userDataPath: '/data', home: '/home/me', readText: () => JSON.stringify(value) });
    expect(read({ engineRepo: REPO, modelsPython: PYTHON })).toEqual({ engineRepo: REPO, python: PYTHON, isnetModel: '/home/me/.cache/gimpshop/models/isnet-general-use-1024-f32.tflite', sam31Checkpoint: null, sam31CodeRoot: null });
    expect(read({ engineRepo: REPO })).toBeNull();
    expect(read({ engineRepo: 'repo', modelsPython: PYTHON })).toBeNull();
    expect(read({ engineRepo: REPO, modelsPython: '/a/../b/python' })).toBeNull();
    expect(read({ engineRepo: REPO, modelsPython: PYTHON, isnetModel: '/x/heldout/isnet.tflite' })).toBeNull();
    expect(read({ engineRepo: REPO, modelsPython: PYTHON, sam31Checkpoint: 5 })).toBeNull();
  });

  it('answers not-configured without settings, unavailable off macOS, and lists only models whose files exist', async () => {
    expect(await harness({ config: null }).call('models.status', {})).toEqual({ available: [], reason: 'not-configured' });
    expect(await harness({ platform: 'linux' }).call('models.status', {})).toEqual({ available: [], reason: 'unavailable' });
    expect(await harness().call('models.status', {})).toEqual({ available: ['isnet', 'sam31'] });
    const noSam = new Set([...FILES].filter(file => file !== '/w/sam.pt'));
    expect(await harness({ files: noSam }).call('models.status', {})).toEqual({ available: ['isnet'] });
    for (const reply of [{ available: [], reason: 'not-configured' }, { available: ['isnet', 'sam31'] }]) expect(parseResponse('models.status', { ok: true, value: reply }).ok).toBe(true);
  });

  it('starts no child for status, and answers unavailable for a model that is not listed', async () => {
    const h = harness({ files: new Set([...FILES].filter(file => file !== '/w/sam.pt')) });
    await h.call('models.status', {});
    expect(h.spawns).toHaveLength(0);
    expect(await codeOf(h.call('models.segment', { model: 'sam31', width: 2, height: 2, rgba: new Uint8Array(16), points: [{ x: 1, y: 1, positive: true }] }))).toBe('unavailable');
    expect(h.spawns).toHaveLength(0);
    expect(h.section.smoke?.()).toEqual({ 'no-child-at-launch': true });
  });
});

describe('models section: the IS-Net child', () => {
  it('spawns python -I with an argument array and a two-entry environment, and frames one request', async () => {
    const h = harness();
    const { pending, child } = await startIsnet(h);
    expect(h.spawns).toEqual([{ command: PYTHON, args: ['-I', `${REPO}/desktop/native/isnetNative.py`, '--model', ISNET_FILE], env: { PATH: '/usr/bin:/bin', LANG: 'C' } }]);
    expect(child.lines()).toEqual(['{"id":1,"width":4,"height":3}\n']);
    expect((child.written[1] as Uint8Array).byteLength).toBe(48);
    // The reply header and plane may arrive split anywhere.
    const body = Buffer.concat([Buffer.from('{"id":1,"ok":true,"width":1024,"height":1024}\n'), Buffer.from(plane(200))]);
    child.emit(body.subarray(0, 10)); child.emit(body.subarray(10, 70_000)); child.emit(body.subarray(70_000));
    const answer = await pending;
    expect(answer.width).toBe(ISNET_PLANE);
    expect(answer.alpha.every(v => v === 200)).toBe(true);
    expect(parseResponse('models.segment', { ok: true, value: answer }).ok).toBe(true);
  });

  it('keeps one child for later requests and runs them one at a time, refusing past the queue cap', async () => {
    const h = harness();
    const { pending, child } = await startIsnet(h);
    const queued = Array.from({ length: MAX_QUEUED }, () => h.call<{ alpha: Uint8Array }>('models.segment', isnetRequest()));
    expect(await codeOf(h.call('models.segment', isnetRequest()))).toBe('unavailable');
    expect(child.lines()).toHaveLength(1);
    for (let id = 1; id <= MAX_QUEUED + 1; id++) {
      child.emit(Buffer.concat([Buffer.from(`{"id":${id},"ok":true,"width":1024,"height":1024}\n`), Buffer.from(plane(id))]));
      await tick();
    }
    expect((await pending).alpha[0]).toBe(1);
    expect((await Promise.all(queued)).map(answer => answer.alpha[0])).toEqual([2, 3]);
    expect(h.spawns).toHaveLength(1);
  });

  it('answers a coded failure from the child as failed and keeps the child', async () => {
    const h = harness();
    const { pending, child } = await startIsnet(h);
    child.emit('{"id":1,"ok":false,"code":"failed"}\n');
    expect(await codeOf(pending)).toBe('failed');
    expect(child.signals).toEqual([]);
  });

  it('ends the child on an off-protocol or oversized reply', async () => {
    const h = harness();
    const first = await startIsnet(h);
    first.child.emit('{"id":99,"ok":true,"width":1024,"height":1024}\n');
    expect(await codeOf(first.pending)).toBe('bad-reply');
    expect(first.child.signals).toContain('SIGTERM');
    first.child.exit(null);
    const second = await startIsnet(h);
    second.child.emit('x'.repeat(5000));
    expect(await codeOf(second.pending)).toBe('too-large');
    expect(second.child.signals).toContain('SIGTERM');
  });

  it('times out a hung request, ends that child with SIGTERM then SIGKILL, and restarts on the next request', async () => {
    const h = harness();
    const { pending, child } = await startIsnet(h);
    h.advance(MODEL_TIMEOUTS.isnet.requestMs);
    expect(await codeOf(pending)).toBe('timeout');
    expect(child.signals).toEqual(['SIGTERM']);
    h.advance(STOP_GRACE_MS);
    expect(child.signals).toEqual(['SIGTERM', 'SIGKILL']);
    child.exit(null);
    const next = await startIsnet(h);
    expect(h.spawns).toHaveLength(2);
    next.child.emit(Buffer.concat([Buffer.from('{"id":2,"ok":true,"width":1024,"height":1024}\n'), Buffer.from(plane())]));
    expect((await next.pending).width).toBe(ISNET_PLANE);
  });

  it('times out a child that never says ready', async () => {
    const h = harness();
    const pending = codeOf(h.call('models.segment', isnetRequest()));
    await tick();
    h.advance(MODEL_TIMEOUTS.isnet.startMs);
    await tick();
    expect(await pending).toBe('timeout');
    expect(h.children[0]!.signals).toContain('SIGTERM');
  });

  it('answers failed when the child crashes mid-request, restarts, and turns the model off after repeated crashes', async () => {
    const h = harness();
    for (let crash = 1; crash <= MAX_CRASHES; crash++) {
      const { pending, child } = await startIsnet(h);
      child.exit(1);
      expect(await codeOf(pending)).toBe('failed');
    }
    expect(h.spawns).toHaveLength(MAX_CRASHES);
    expect(await h.call('models.status', {})).toEqual({ available: ['sam31'] });
    expect(await codeOf(h.call('models.segment', isnetRequest()))).toBe('unavailable');
    expect(h.spawns).toHaveLength(MAX_CRASHES);
  });

  it('stops an idle child and on quit, signalling only its own child objects', async () => {
    const h = harness();
    const { pending, child } = await startIsnet(h);
    child.emit(Buffer.concat([Buffer.from('{"id":1,"ok":true,"width":1024,"height":1024}\n'), Buffer.from(plane())]));
    await pending;
    h.advance(IDLE_STOP_MS);
    expect(child.signals).toEqual(['SIGTERM']);
    child.exit(0);
    // An intended stop is not a crash.
    expect(await h.call('models.status', {})).toEqual({ available: ['isnet', 'sam31'] });
    const again = await startIsnet(h);
    const stopping = h.section.stop!();
    expect(again.child.signals).toEqual(['SIGTERM']);
    again.child.exit(0);
    await stopping;
    expect(await codeOf(again.pending)).toBe('failed');
  });
});

describe('models section: the SAM 3.1 child', () => {
  const samRequest = (): DesktopSegmentRequest => ({ model: 'sam31', width: 4, height: 2, rgba: new Uint8Array(32).fill(3), points: [{ x: 2, y: 1, positive: true }, { x: 0, y: 0, positive: false }] });

  it('runs the engine script by absolute path and answers the best-scored of its masks', async () => {
    const h = harness();
    const pending = h.call<{ alpha: Uint8Array }>('models.segment', samRequest());
    await tick();
    const child = h.children[0]!;
    expect(h.spawns[0]!.args).toEqual(['-I', `${REPO}/scripts/generalImageWorker/sam31Native.py`, '--checkpoint', '/w/sam.pt', '--code-root', '/w/code']);
    child.emit('{"kind":"ready"}\n');
    await tick();
    const sent = JSON.parse(child.lines()[0]!) as { requestId: string; mode: string; source: { sha256: string }; prompts: unknown };
    expect(sent.mode).toBe('interactive');
    expect(sent.prompts).toEqual({ foreground: [[0.5, 0.5]], background: [[0, 0]], box: null });
    const mask = (value: number) => Buffer.from(new Uint8Array(8).fill(value)).toString('base64');
    child.emit(`${JSON.stringify({ requestId: sent.requestId, sourceSha256: sent.source.sha256, width: 4, height: 2, masks: [{ alpha8Base64: mask(1), score: 0.2 }, { alpha8Base64: mask(255), score: 0.9 }] })}\n`);
    expect([...(await pending).alpha]).toEqual(new Array(8).fill(255));
  });

  it('refuses a request without a positive point before starting anything, and sizes its reply cap to four masks', async () => {
    const h = harness();
    expect(await codeOf(h.call('models.segment', { ...samRequest(), points: [{ x: 0, y: 0, positive: false }] }))).toBe('bad-request');
    expect(samLineLimit(6000, 4000)).toBe(4 * 8_000_000 * 4 + 65_536);
  });
});

describe('models section: SAM box prompts and alternatives (desk-samcontract)', () => {
  const fill = (value: number) => Buffer.from(new Uint8Array(8).fill(value)).toString('base64');
  type Reply = { width: number; height: number; alpha: Uint8Array; masks?: { alpha: Uint8Array; score: number }[] };

  /** Sends one request to a fresh stub SAM child and answers it with `masks`; returns what the child got and the reply. */
  async function exchange(request: Record<string, unknown>, masks: readonly { alpha8Base64: string; score: number }[]) {
    const h = harness();
    const pending = h.call<Reply>('models.segment', { model: 'sam31', width: 4, height: 2, rgba: new Uint8Array(32).fill(3), ...request });
    await tick();
    const child = h.children[0]!;
    child.emit('{"kind":"ready"}\n');
    await tick();
    const sent = JSON.parse(child.lines()[0]!) as { requestId: string; source: { sha256: string }; prompts: unknown };
    child.emit(`${JSON.stringify({ requestId: sent.requestId, sourceSha256: sent.source.sha256, width: 4, height: 2, masks })}\n`);
    return { sent, pending };
  }

  it('passes plain words to the child and answers everything they fit, or nothing', async () => {
    const named = [{ alpha8Base64: fill(255), score: 0.9 }, { alpha8Base64: fill(20), score: 0.6 }];
    const { sent, pending } = await exchange({ text: 'wooden spoon' }, named);
    expect(sent).toMatchObject({ mode: 'text', text: 'wooden spoon' });
    const reply = await pending as Reply & { named: { alpha: Uint8Array; score: number }[] };
    expect(reply.named.map(mask => [mask.alpha[0], mask.score])).toEqual([[255, 0.9], [20, 0.6]]);
    expect(parseResponse('models.segment', { ok: true, value: reply }).ok).toBe(true);
    const nothing = await (await exchange({ text: 'dog' }, [])).pending;
    expect(nothing).toEqual({ width: 4, height: 2, alpha: new Uint8Array(8), named: [] });
    expect(await codeOf(harness().call('models.segment', { ...isnetRequest(), text: 'dog' }))).toBe('bad-request');
  });

  it('passes a box, alone, to the child as two normalised corners and answers its four alternatives in order', async () => {
    const masks = [{ alpha8Base64: fill(10), score: 0.3 }, { alpha8Base64: fill(20), score: 0.95 }, { alpha8Base64: fill(30), score: 0.6 }, { alpha8Base64: fill(40), score: 0 }];
    const { sent, pending } = await exchange({ box: { x0: 1, y0: 0, x1: 3, y1: 2 } }, masks);
    expect(sent.prompts).toEqual({ foreground: [], background: [], box: [[0.25, 0], [0.75, 1]] });
    const reply = await pending;
    expect(reply.masks!.map(mask => [mask.alpha[0], mask.score])).toEqual([[10, 0.3], [20, 0.95], [30, 0.6], [40, 0]]);
    expect([...reply.alpha]).toEqual(new Array(8).fill(20));
    expect(reply.alpha).not.toBe(reply.masks![1]!.alpha);
    expect(parseResponse('models.segment', { ok: true, value: reply }).ok).toBe(true);
  });

  it('sends a box with points together', async () => {
    const { sent } = await exchange({ box: { x0: 0, y0: 0, x1: 4, y1: 1 }, points: [{ x: 0, y: 0, positive: false }] }, [{ alpha8Base64: fill(1), score: 0.5 }]);
    expect(sent.prompts).toEqual({ foreground: [], background: [[0, 0]], box: [[0, 0], [1, 0.5]] });
  });

  it('keeps a no-box reply alpha as before: the first highest score, byte for byte', async () => {
    const masks = [{ alpha8Base64: fill(1), score: 0.2 }, { alpha8Base64: fill(255), score: 0.9 }, { alpha8Base64: fill(7), score: 0.9 }];
    const { sent, pending } = await exchange({ points: [{ x: 2, y: 1, positive: true }] }, masks);
    expect(sent.prompts).toEqual({ foreground: [[0.5, 0.5]], background: [], box: null });
    const reply = await pending;
    expect([...reply.alpha]).toEqual(new Array(8).fill(255));
    expect(reply.masks!.map(mask => mask.score)).toEqual([0.2, 0.9, 0.9]);
  });

  it('refuses IS-Net with a box before starting a child', async () => {
    const h = harness();
    expect(await codeOf(h.call('models.segment', { ...isnetRequest(), box: { x0: 0, y0: 0, x1: 2, y1: 2 } }))).toBe('bad-request');
    expect(h.spawns).toHaveLength(0);
  });

  it('answers bad-reply for a child score outside 0..1', async () => {
    const { pending } = await exchange({ box: { x0: 0, y0: 0, x1: 4, y1: 2 } }, [{ alpha8Base64: fill(1), score: 1.5 }]);
    expect(await codeOf(pending)).toBe('bad-reply');
  });

  it('caps the alternatives to what fits the transfer cap beside alpha', () => {
    expect(samAlternativeCap(6000, 4000)).toBe(4);
    expect(samAlternativeCap(16_384, 6_553)).toBe(4);
    expect(samAlternativeCap(16_384, 8_192)).toBe(3);
  });
});

describe('models section: one real IS-Net child (macOS with the configured engine venv only)', () => {
  const python = (() => {
    try { return (JSON.parse(readFileSync(nodePath.join(homedir(), '.config', 'gimpshop', 'engine.json'), 'utf8')) as Record<string, unknown>)['sam31-python']; } catch { return undefined; }
  })();
  const model = nodePath.join(homedir(), '.cache', 'gimpshop', 'models', 'isnet-general-use-1024-f32.tflite');
  const real = process.platform === 'darwin' && typeof python === 'string' && existsSync(python) && existsSync(model) && process.env.CI === undefined;

  it.skipIf(!real)('answers a plane in range for a synthetic frame', () => {
    const script = nodePath.resolve(import.meta.dirname, '../../native/isnetNative.py');
    const width = 64, height = 48;
    const rgba = Buffer.alloc(width * height * 4, 240);
    for (let y = 12; y < 36; y++) for (let x = 16; x < 48; x++) rgba.fill(Buffer.from([30, 60, 140, 255]), (y * width + x) * 4, (y * width + x) * 4 + 4);
    const out = execFileSync(python as string, ['-I', script, '--model', model], { input: Buffer.concat([Buffer.from(`{"id":1,"width":${width},"height":${height}}\n`), rgba]), maxBuffer: 4 * 1024 * 1024, timeout: 120_000, env: { PATH: '/usr/bin:/bin', LANG: 'C' } });
    const lines = out.subarray(0, out.indexOf(0x0a, out.indexOf(0x0a) + 1) + 1).toString().trim().split('\n');
    expect(JSON.parse(lines[0]!)).toEqual({ kind: 'ready', model: 'isnet', backend: 'mps' });
    expect(JSON.parse(lines[1]!)).toEqual({ id: 1, ok: true, width: 1024, height: 1024 });
    const alpha = out.subarray(out.length - ISNET_PLANE * ISNET_PLANE);
    expect(alpha.length).toBe(ISNET_PLANE * ISNET_PLANE);
    // The box is the subject: its centre is opaque and the corner is background.
    expect(alpha[512 * 1024 + 512]).toBeGreaterThan(200);
    expect(alpha[10 * 1024 + 10]).toBeLessThan(30);
  }, 180_000);
});

describe('models.coreml', () => {
const OS_RELEASE = '24.6.0';
const CT_VERSION = '8.3.0';

type ExitListener = (code: number | null, signal: string | null) => void;

class StubChild implements ModelChildLike {
  readonly stdin = { write: () => true, end: () => undefined, on: () => undefined };
  private readonly data: ((chunk: Buffer) => void)[] = [];
  readonly stdout = { on: (_event: 'data', listener: (chunk: Buffer) => void) => { this.data.push(listener); } };
  private readonly exits: ExitListener[] = [];
  on(event: 'exit', listener: ExitListener): this;
  on(event: 'error', listener: (error: Error) => void): this;
  on(event: 'exit' | 'error', listener: ExitListener | ((error: Error) => void)): this {
    // The overloads above tie 'exit' to ExitListener; an implementation signature cannot narrow a parameter by another.
    if (event === 'exit') this.exits.push(listener as ExitListener);
    return this;
  }
  kill(signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM'): boolean { for (const listener of this.exits.splice(0)) listener(null, signal); return true; }
  emit(text: string): void { for (const listener of this.data) listener(Buffer.from(text)); }
}

let dir = '';
const write = (path: string, body: string | Uint8Array) => { nodeFs.mkdirSync(nodePath.dirname(path), { recursive: true }); nodeFs.writeFileSync(path, body); };

/** A synthetic install: engine script, checkpoint, IS-Net file, a muggled_sam tree with its vocabulary, and a venv. */
function fixture() {
  const repo = nodePath.join(dir, 'repo'), codeRoot = nodePath.join(dir, 'code'), home = nodePath.join(dir, 'home');
  const python = nodePath.join(dir, 'venv', 'bin', 'python');
  write(nodePath.join(repo, 'scripts', 'generalImageWorker', 'sam31Native.py'), '# stub\n');
  write(nodePath.join(repo, 'desktop', 'native', 'isnetNative.py'), '# stub\n');
  write(python, '#!/bin/sh\n');
  write(nodePath.join(dir, 'sam.pt'), 'weights');
  write(nodePath.join(dir, 'isnet.tflite'), 'weights');
  write(nodePath.join(codeRoot, 'muggled_sam', '__init__.py'), 'x = 1\n');
  write(nodePath.join(codeRoot, 'muggled_sam', 'v3p1_sam', 'model.py'), 'def f():\n    return 2\n');
  write(nodePath.join(codeRoot, 'muggled_sam', 'v3p1_sam', 'z_last.py'), 'y = 3\n');
  write(nodePath.join(codeRoot, 'muggled_sam', '__pycache__', 'ignored.py'), 'not hashed\n');
  write(nodePath.join(codeRoot, 'muggled_sam', 'notes.txt'), 'not hashed\n');
  write(sam31VocabularyPath(codeRoot), new Uint8Array([1, 2, 3, 4, 5]));
  const config = { engineRepo: repo, modelsPython: python, isnetModel: nodePath.join(dir, 'isnet.tflite'), sam31Checkpoint: nodePath.join(dir, 'sam.pt'), sam31CodeRoot: codeRoot };
  write(nodePath.join(dir, 'data', 'desktop.json'), JSON.stringify(config));
  const cacheRoot = nodePath.join(home, ...SAM31_COREML_CACHE_SEGMENTS);
  const cacheEntry = nodePath.join(cacheRoot, `sam31-${DESKTOP_SAM31_CHECKPOINT_SHA256.slice(0, 16)}-ct${CT_VERSION}-darwin${OS_RELEASE.split('.')[0]}`);
  return { repo, codeRoot, home, python, config, cacheRoot, cacheEntry };
}

function setUpCoreml(f: ReturnType<typeof fixture>) {
  nodeFs.mkdirSync(nodePath.join(dir, 'venv', 'lib', 'python3.12', 'site-packages', `coremltools-${CT_VERSION}.dist-info`), { recursive: true });
  write(nodePath.join(f.cacheEntry, 'manifest.json'), '{}');
  nodeFs.mkdirSync(nodePath.join(f.cacheEntry, 'encoder.mlmodelc'), { recursive: true });
}

/** The fixture's own digests stand in for the pinned ones (which name the real upstream tree). */
const fixtureDigests = (codeRoot: string) => ({
  vocabulary: createHash('sha256').update(nodeFs.readFileSync(sam31VocabularyPath(codeRoot))).digest('hex'),
  tree: sam31TreeDigest(codeRoot),
});

function harness(f: ReturnType<typeof fixture>, expected: { vocabulary: string; tree: string }) {
  const spawns: (readonly string[])[] = [];
  const children: StubChild[] = [];
  let hashed = 0;
  const stat = (path: string) => { try { return nodeFs.statSync(path); } catch { return null; } };
  const deps: ModelsDeps = {
    platform: 'darwin',
    userDataPath: nodePath.join(dir, 'data'),
    home: f.home,
    osRelease: OS_RELEASE,
    isFile: path => stat(path)?.isFile() === true,
    isDirectory: path => stat(path)?.isDirectory() === true,
    readText: (path) => { try { return nodeFs.readFileSync(path, 'utf8'); } catch { return null; } },
    spawn: (_command, args) => { spawns.push(args); const child = new StubChild(); children.push(child); return child; },
    now: () => 0,
    setTimer: () => 0,
    clearTimer: () => undefined,
    verifySam31: (codeRoot) => { hashed += 1; return sam31RuntimeTrusted(codeRoot, expected); },
  };
  const section = createModelsSection(deps);
  const call = <T>(channel: 'models.status' | 'models.segment', request: unknown): Promise<T> => {
    const parsed = parseRequest(channel, request);
    if (!parsed.ok) throw new Error('test request does not parse');
    return Promise.resolve((section.handlers[channel] as (r: unknown) => T | Promise<T>)(parsed.value));
  };
  return { section, spawns, children, call, hashed: () => hashed };
}

const samRequest = { model: 'sam31', width: 4, height: 2, rgba: new Uint8Array(32).fill(3), points: [{ x: 2, y: 1, positive: true }] };
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const codeOf = async (promise: Promise<unknown>) => { try { await promise; return 'resolved'; } catch (error) { return (error as { desktopCode?: string }).desktopCode; } };

beforeEach(() => { dir = nodeFs.realpathSync(nodeFs.mkdtempSync(nodePath.join(tmpdir(), 'desk-samcoreml-'))); });
afterEach(() => { nodeFs.rmSync(dir, { recursive: true, force: true }); });

describe('models section: SAM trust and Core ML parity with sam31Runner', () => {
  it('spawns a trusted SAM child with --coreml-cache when the compiled encoder and its coremltools are there', async () => {
    const f = fixture();
    setUpCoreml(f);
    const h = harness(f, fixtureDigests(f.codeRoot));
    expect(await h.call('models.status', {})).toEqual({ available: ['isnet', 'sam31'] });
    h.call('models.segment', samRequest).catch(() => undefined);
    await tick();
    expect(h.spawns).toEqual([['-I', nodePath.join(f.repo, 'scripts', 'generalImageWorker', 'sam31Native.py'), '--checkpoint', f.config.sam31Checkpoint, '--code-root', f.codeRoot, '--coreml-cache', f.cacheRoot]]);
  });

  it('spawns without --coreml-cache when the cache, its coremltools, or the OS major does not match', async () => {
    for (const setUp of [
      () => undefined,
      (f: ReturnType<typeof fixture>) => { setUpCoreml(f); nodeFs.rmSync(nodePath.join(dir, 'venv', 'lib'), { recursive: true }); },
      (f: ReturnType<typeof fixture>) => { setUpCoreml(f); nodeFs.rmSync(nodePath.join(f.cacheEntry, 'encoder.mlmodelc'), { recursive: true }); },
    ]) {
      nodeFs.rmSync(dir, { recursive: true, force: true }); nodeFs.mkdirSync(dir);
      const f = fixture();
      setUp(f);
      const h = harness(f, fixtureDigests(f.codeRoot));
      h.call('models.segment', samRequest).catch(() => undefined);
      await tick();
      expect(h.spawns).toHaveLength(1);
      expect(h.spawns[0]).not.toContain('--coreml-cache');
    }
    const f = fixture();
    setUpCoreml(f);
    expect(sam31CoremlCacheRoot(f.python, f.cacheRoot, 'darwin', '25.0.0')).toBeNull();
    expect(sam31CoremlCacheRoot(f.python, f.cacheRoot, 'linux', OS_RELEASE)).toBeNull();
    expect(sam31CoremlCacheRoot(f.python, f.cacheRoot, 'darwin', OS_RELEASE)).toBe(f.cacheRoot);
  });

  it('leaves sam31 out of status and spawns nothing for a wrong vocabulary, a linked vocabulary or a changed tree file', async () => {
    const cases: ((f: ReturnType<typeof fixture>) => { vocabulary: string; tree: string })[] = [
      (f) => { const expected = fixtureDigests(f.codeRoot); write(sam31VocabularyPath(f.codeRoot), new Uint8Array([9])); return expected; },
      (f) => {
        const expected = fixtureDigests(f.codeRoot);
        const vocabulary = sam31VocabularyPath(f.codeRoot);
        nodeFs.renameSync(vocabulary, nodePath.join(dir, 'vocab.lzma'));
        nodeFs.symlinkSync(nodePath.join(dir, 'vocab.lzma'), vocabulary);
        return expected;
      },
      (f) => { const expected = fixtureDigests(f.codeRoot); write(nodePath.join(f.codeRoot, 'muggled_sam', 'v3p1_sam', 'model.py'), 'def f():\n    return 3\n'); return expected; },
      (f) => { const expected = fixtureDigests(f.codeRoot); nodeFs.symlinkSync(nodePath.join(dir, 'sam.pt'), nodePath.join(f.codeRoot, 'muggled_sam', 'linked.py')); return expected; },
    ];
    for (const mutate of cases) {
      nodeFs.rmSync(dir, { recursive: true, force: true }); nodeFs.mkdirSync(dir);
      const f = fixture();
      setUpCoreml(f);
      const h = harness(f, mutate(f));
      expect(await h.call('models.status', {})).toEqual({ available: ['isnet'] });
      expect(await codeOf(h.call('models.segment', samRequest))).toBe('unavailable');
      expect(h.spawns).toEqual([]);
    }
  });

  it('refuses the fixture under the pinned digests (the default verifier)', () => {
    const f = fixture();
    expect(sam31RuntimeTrusted(f.codeRoot)).toBe(false);
    expect(sam31RuntimeTrusted(f.codeRoot, fixtureDigests(f.codeRoot))).toBe(true);
  });

  it('verifies once for two consecutive requests to one child, and again for the next child', async () => {
    const f = fixture();
    const h = harness(f, fixtureDigests(f.codeRoot));
    h.call('models.segment', samRequest).catch(() => undefined);
    await tick();
    h.children[0]!.emit('{"kind":"ready"}\n');
    await tick();
    h.call('models.segment', samRequest).catch(() => undefined);
    await tick();
    expect(h.spawns).toHaveLength(1);
    expect(h.hashed()).toBe(1);
    expect(h.section.sam31Verifications()).toBe(1);
    expect(h.section.stop).toBeTypeOf('function');
    await h.section.stop?.();
    h.call('models.segment', samRequest).catch(() => undefined);
    await tick();
    expect(h.spawns).toHaveLength(2);
    expect(h.hashed()).toBe(2);
  });

  it('matches sam31Runner: tree digest on the same fixture, pinned constants, cache-root segments, cache choice', async () => {
    const f = fixture();
    const runner = new Sam31Runner({ python: f.python, checkpoint: f.config.sam31Checkpoint, codeRoot: f.codeRoot });
    expect(sam31TreeDigest(f.codeRoot)).toBe(await (runner as unknown as { codeDigest(): Promise<string> }).codeDigest());
    const source = nodeFs.readFileSync(nodePath.resolve(import.meta.dirname, '../../../scripts/generalImageWorker/sam31Runner.ts'), 'utf8');
    expect(source.match(/const MUGGLED_SAM_TREE_SHA256 = '([0-9a-f]{64})'/u)?.[1]).toBe(MUGGLED_SAM_TREE_SHA256);
    expect(source.match(/const MUGGLED_SAM31_BPE_SHA256 = '([0-9a-f]{64})'/u)?.[1]).toBe(MUGGLED_SAM31_BPE_SHA256);
    expect(nodePath.relative(homedir(), SAM31_COREML_CACHE_ROOT).split(nodePath.sep)).toEqual([...SAM31_COREML_CACHE_SEGMENTS]);
    expect(sam31CoremlCacheRoot(f.python, f.cacheRoot, 'darwin', OS_RELEASE)).toBe(sam31CoremlCache(f.python, f.cacheRoot, 'darwin', OS_RELEASE));
    setUpCoreml(f);
    expect(sam31CoremlCacheRoot(f.python, f.cacheRoot, 'darwin', OS_RELEASE)).toBe(sam31CoremlCache(f.python, f.cacheRoot, 'darwin', OS_RELEASE));
    expect(sam31CoremlCache(f.python, f.cacheRoot, 'darwin', OS_RELEASE)).toBe(f.cacheRoot);
  });
});
});

describe('models.verdict', () => {
  // Lifetime of the SAM code-tree trust verdict: the check runs immediately before every child spawn, a cached verdict only
  // serves the status display, and a failed check is never cached.


  type ExitListener = (code: number | null, signal: string | null) => void;

  class StubChild implements ModelChildLike {
    readonly stdin = { write: () => true, end: () => undefined, on: () => undefined };
    private readonly data: ((chunk: Buffer) => void)[] = [];
    readonly stdout = { on: (_event: 'data', listener: (chunk: Buffer) => void) => { this.data.push(listener); } };
    private readonly exits: ExitListener[] = [];
    on(event: 'exit', listener: ExitListener): this;
    on(event: 'error', listener: (error: Error) => void): this;
    on(event: 'exit' | 'error', listener: ExitListener | ((error: Error) => void)): this {
      // The overloads above tie 'exit' to ExitListener; an implementation signature cannot narrow a parameter by another.
      if (event === 'exit') this.exits.push(listener as ExitListener);
      return this;
    }
    kill(signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM'): boolean { for (const listener of this.exits.splice(0)) listener(null, signal); return true; }
    emit(text: string): void { for (const listener of this.data) listener(Buffer.from(text)); }
  }

  let dir = '';
  const write = (path: string, body: string | Uint8Array) => { nodeFs.mkdirSync(nodePath.dirname(path), { recursive: true }); nodeFs.writeFileSync(path, body); };

  /** A synthetic install: engine scripts, checkpoint, IS-Net file, a muggled_sam tree with its vocabulary, and a venv. */
  function fixture() {
    const repo = nodePath.join(dir, 'repo'), codeRoot = nodePath.join(dir, 'code'), python = nodePath.join(dir, 'venv', 'bin', 'python');
    write(nodePath.join(repo, 'scripts', 'generalImageWorker', 'sam31Native.py'), '# stub\n');
    write(nodePath.join(repo, 'desktop', 'native', 'isnetNative.py'), '# stub\n');
    write(python, '#!/bin/sh\n');
    write(nodePath.join(dir, 'sam.pt'), 'weights');
    write(nodePath.join(dir, 'isnet.tflite'), 'weights');
    write(nodePath.join(codeRoot, 'muggled_sam', '__init__.py'), 'x = 1\n');
    write(nodePath.join(codeRoot, 'muggled_sam', 'v3p1_sam', 'model.py'), 'def f():\n    return 2\n');
    write(sam31VocabularyPath(codeRoot), new Uint8Array([1, 2, 3, 4, 5]));
    const config = { engineRepo: repo, modelsPython: python, isnetModel: nodePath.join(dir, 'isnet.tflite'), sam31Checkpoint: nodePath.join(dir, 'sam.pt'), sam31CodeRoot: codeRoot };
    write(nodePath.join(dir, 'data', 'desktop.json'), JSON.stringify(config));
    const expected = {
      vocabulary: createHash('sha256').update(nodeFs.readFileSync(sam31VocabularyPath(codeRoot))).digest('hex'),
      tree: sam31TreeDigest(codeRoot),
    };
    return { codeRoot, home: nodePath.join(dir, 'home'), expected, model: nodePath.join(codeRoot, 'muggled_sam', 'v3p1_sam', 'model.py') };
  }

  function harness(f: ReturnType<typeof fixture>) {
    const spawns: (readonly string[])[] = [];
    const children: StubChild[] = [];
    let hashed = 0;
    const stat = (path: string) => { try { return nodeFs.statSync(path); } catch { return null; } };
    const deps: ModelsDeps = {
      platform: 'darwin',
      userDataPath: nodePath.join(dir, 'data'),
      home: f.home,
      osRelease: '24.6.0',
      isFile: path => stat(path)?.isFile() === true,
      isDirectory: path => stat(path)?.isDirectory() === true,
      readText: (path) => { try { return nodeFs.readFileSync(path, 'utf8'); } catch { return null; } },
      spawn: (_command, args) => { spawns.push(args); const child = new StubChild(); children.push(child); return child; },
      now: () => 0,
      setTimer: () => 0,
      clearTimer: () => undefined,
      verifySam31: (codeRoot) => { hashed += 1; return sam31RuntimeTrusted(codeRoot, f.expected); },
    };
    const section = createModelsSection(deps);
    const call = <T>(channel: 'models.status' | 'models.segment', request: unknown): Promise<T> => {
      const parsed = parseRequest(channel, request);
      if (!parsed.ok) throw new Error('test request does not parse');
      return Promise.resolve((section.handlers[channel] as (r: unknown) => T | Promise<T>)(parsed.value));
    };
    return { section, spawns, children, call, hashed: () => hashed };
  }

  const samRequest = { model: 'sam31', width: 4, height: 2, rgba: new Uint8Array(32).fill(3), points: [{ x: 2, y: 1, positive: true }] };
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const codeOf = async (promise: Promise<unknown>) => { try { await promise; return 'resolved'; } catch (error) { return (error as { desktopCode?: string }).desktopCode; } };

  beforeEach(() => { dir = nodeFs.realpathSync(nodeFs.mkdtempSync(nodePath.join(tmpdir(), 'desk-samverdict-'))); });
  afterEach(() => { nodeFs.rmSync(dir, { recursive: true, force: true }); });

  describe('SAM trust verdict lifetime', () => {
    it('re-verifies the code tree at spawn after a status call (tree changed between status and first segment)', async () => {
      const f = fixture();
      const h = harness(f);
      expect(await h.call('models.status', {})).toEqual({ available: ['isnet', 'sam31'] });
      expect(h.hashed()).toBe(1);
      write(f.model, 'import os  # changed\n');
      expect(await codeOf(h.call('models.segment', samRequest))).toBe('unavailable');
      expect(h.spawns).toEqual([]);
      expect(h.hashed()).toBe(2);
    });

    it('offers sam31 again once a refused tree is repaired (no app restart)', async () => {
      const f = fixture();
      const good = nodeFs.readFileSync(f.model);
      write(f.model, 'broken\n');
      const h = harness(f);
      expect(await h.call('models.status', {})).toEqual({ available: ['isnet'] });
      write(f.model, good);
      expect(await h.call('models.status', {})).toEqual({ available: ['isnet', 'sam31'] });
      expect(h.hashed()).toBe(2);
    });

    it('drops the status verdict when the spawn check refuses, and spawns once the tree is repaired', async () => {
      const f = fixture();
      const good = nodeFs.readFileSync(f.model);
      const h = harness(f);
      expect(await h.call('models.status', {})).toEqual({ available: ['isnet', 'sam31'] });
      write(f.model, 'broken\n');
      expect(await codeOf(h.call('models.segment', samRequest))).toBe('unavailable');
      expect(await h.call('models.status', {})).toEqual({ available: ['isnet'] });
      write(f.model, good);
      h.call('models.segment', samRequest).catch(() => undefined);
      await tick();
      expect(h.spawns).toHaveLength(1);
      expect(h.section.sam31Verifications()).toBe(h.hashed());
    });
  });
});
