import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import * as nodePath from 'node:path';
import { describe, expect, it } from 'vitest';

import { parseRequest, parseResponse, type DesktopSegmentRequest } from '../../../src/lib/platform/host/desktopBridgeContract';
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
} from './models';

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
    // The stub code root is not on disk; models.coreml.test.ts covers the real trust check.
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
