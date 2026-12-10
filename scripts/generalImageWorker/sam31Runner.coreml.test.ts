import { createHash } from 'node:crypto';
import { spawn as nodeSpawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, release, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Request } from '@/lib/segmentation/sam31Protocol';
import { assertMethodSubjectAdmission, methodSubjectAdmission } from '../catalogue/methodSubjectAdmission';
import type { CatalogueSubjectSupport } from '../catalogue/localMethod';
import { configuredSam31Encoder, resolveSam31CoremlSetting, sam31CoremlCache, Sam31Runner, type Sam31CoremlSetting, type Sam31Spawn } from './sam31Runner';

const KEY_PREFIX = `sam31-${SAM31_CHECKPOINT_SHA256.slice(0, 16)}-ct`;
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'sam31-coreml-'));
  vi.stubEnv('GIMPSHOP_SAM31_COREML', undefined);
  vi.stubEnv('GIMPSHOP_ENGINE_SETTINGS', join(root, 'engine.json'));
});
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

/** A venv whose site-packages holds `coremltools-<version>` and a cache holding a compiled model built by `built`. */
async function setUp(options: { installed?: string | null; built?: string | null; darwin?: string } = {}) {
  const python = join(root, 'venv', 'bin', 'python');
  const sitePackages = join(root, 'venv', 'lib', 'python3.12', 'site-packages');
  await mkdir(join(root, 'venv', 'bin'), { recursive: true }); await mkdir(sitePackages, { recursive: true });
  if (options.installed !== null) await mkdir(join(sitePackages, `coremltools-${options.installed ?? '9.0'}.dist-info`));
  const cache = join(root, 'cache');
  await mkdir(cache);
  if (options.built !== null) {
    const directory = join(cache, `${KEY_PREFIX}${options.built ?? '9.0'}-darwin${options.darwin ?? release().split('.')[0]}`);
    await mkdir(join(directory, 'encoder.mlmodelc'), { recursive: true });
    await writeFile(join(directory, 'manifest.json'), '{}');
  }
  return { python, cache };
}

describe('sam31-coreml setting', () => {
  it('defaults to auto, reads the saved engine setting, and lets GIMPSHOP_SAM31_COREML win', async () => {
    expect(resolveSam31CoremlSetting(process.env)).toBe('auto');
    await writeFile(join(root, 'engine.json'), JSON.stringify({ 'sam31-coreml': 'off' }));
    expect(resolveSam31CoremlSetting(process.env)).toBe('off');
    vi.stubEnv('GIMPSHOP_SAM31_COREML', 'auto');
    expect(resolveSam31CoremlSetting(process.env)).toBe('auto');
    vi.stubEnv('GIMPSHOP_SAM31_COREML', 'yes');
    expect(resolveSam31CoremlSetting(process.env)).toBe('off');
  });
});

describe('sam31CoremlCache', () => {
  it('offers the cache only for a model built by the coremltools version installed beside the python, on this OS', async () => {
    const ready = await setUp({ darwin: '27' });
    expect(sam31CoremlCache(ready.python, ready.cache, 'darwin', '27.3.0')).toBe(ready.cache);
    expect(sam31CoremlCache(ready.python, ready.cache, 'darwin', '28.0.0')).toBeNull();
    expect(sam31CoremlCache(ready.python, ready.cache, 'linux', '27.3.0')).toBeNull();
  });
  it.each([
    ['coremltools is not installed', { installed: null }],
    ['a different coremltools version is installed', { installed: '9.1' }],
    ['no model was converted', { built: null }],
  ] as const)('is null when %s', async (_label, options) => {
    const paths = await setUp({ ...options, darwin: '27' });
    expect(sam31CoremlCache(paths.python, paths.cache, 'darwin', '27.3.0')).toBeNull();
  });
});

interface FakeChild extends EventEmitter { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; killed: boolean; kill(): boolean }
function fakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.killed = false;
  child.kill = () => { child.killed = true; queueMicrotask(() => child.emit('close', null)); return true; };
  return child;
}
function source() {
  const rgba = Buffer.from([0, 0, 0, 255]);
  return { width: 1, height: 1, rgbaBase64: rgba.toString('base64'), sha256: createHash('sha256').update(rgba).digest('hex') };
}
function request(id: string): Sam31Request { return { version: SAM31_VERSION, requestId: id, source: source(), mode: 'interactive', prompts: { foreground: [[0.5, 0.5]], background: [], box: null } }; }

/** A runner over a scripted child: `encoders` is the encoder each reply names, in order. */
async function scripted(coreml: Sam31CoremlSetting, readyEncoder: string, encoders: readonly string[]) {
  const { python, cache } = await setUp();
  const child = fakeChild(); let replies = 0;
  child.stdin.on('data', (chunk: Buffer) => {
    const input = JSON.parse(chunk.toString()) as Sam31Request;
    const encoder = encoders[replies++];
    queueMicrotask(() => child.stdout.write(JSON.stringify({
      version: SAM31_VERSION, requestId: input.requestId, sourceSha256: input.source.sha256, width: 1, height: 1, modelId: SAM31_MODEL_ID,
      checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', ...(encoder === undefined ? {} : { encoder }), mode: 'interactive',
      masks: [{ alpha8Base64: '/w==', score: 0.7, scoreKind: 'predicted-iou' }], detectedCount: 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 },
    }) + '\n'));
  });
  const spawn = vi.fn<Sam31Spawn>(() => {
    queueMicrotask(() => child.stdout.write(JSON.stringify({ kind: 'ready', version: SAM31_VERSION, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', encoder: readyEncoder, capabilities: ['interactive', 'text'] }) + '\n'));
    return child as never;
  });
  vi.stubEnv('GIMPSHOP_SAM31_COREML', undefined);
  const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
  const runner = new Sam31Runner({ python, checkpoint: '/trusted/model.pt', codeRoot: '/trusted/code', spawn, verifyRuntime: async () => undefined, coreml, coremlCacheRoot: cache });
  return { runner, spawn, cache, child, restore: () => platform.mockRestore() };
}

describe('Sam31Runner Core ML wiring', () => {
  it('hands the child the cache under auto and records the Core ML encoder it reports', async () => {
    const { runner, spawn, cache, restore } = await scripted('auto', 'coreml-fp16', ['coreml-fp16']);
    const answer = await runner.segment(request('a'), new AbortController().signal);
    expect(spawn.mock.calls[0]![1].slice(-2)).toEqual(['--coreml-cache', cache]);
    expect(runner.encoder).toBe('coreml-fp16');
    expect(answer.encoder).toBe('coreml-fp16');
    restore(); await runner.close();
  });

  it('never offers the cache when the setting is off, and refuses a child that claims Core ML anyway', async () => {
    const { runner, spawn, restore } = await scripted('off', 'coreml-fp16', ['coreml-fp16']);
    await expect(runner.segment(request('a'), new AbortController().signal)).rejects.toThrow('sam31-unavailable');
    expect(spawn.mock.calls[0]![1]).not.toContain('--coreml-cache');
    restore(); await runner.close();
  });

  it('follows a Core ML child that fell back to MPS, and refuses one that switches back', async () => {
    const { runner, restore } = await scripted('auto', 'coreml-fp16', ['mps', 'coreml-fp16']);
    expect((await runner.segment(request('a'), new AbortController().signal)).encoder).toBe('mps');
    expect(runner.encoder).toBe('mps');
    await expect(runner.segment(request('b'), new AbortController().signal)).rejects.toThrow();
    restore(); await runner.close();
  });
});

describe('Method run subject admission', () => {
  const support = { segmenter: { segment: async () => { throw new Error('unused'); } } } as unknown as CatalogueSubjectSupport;
  it('binds the encoder when SAM is on and leaves it out when SAM is off', () => {
    expect(methodSubjectAdmission(support, () => 'coreml-fp16').sam31).toMatchObject({ enabled: true, backend: 'mps', encoder: 'coreml-fp16' });
    expect(methodSubjectAdmission(undefined, () => 'coreml-fp16').sam31).not.toHaveProperty('encoder');
  });
  it('refuses to resume a run made with the other encoder', () => {
    const saved = JSON.parse(JSON.stringify(methodSubjectAdmission(support, () => 'mps'))) as Record<string, unknown>;
    expect(() => assertMethodSubjectAdmission(saved, methodSubjectAdmission(support, () => 'coreml-fp16'))).toThrow(/SAM 3\.1 encoder changed/);
    expect(() => assertMethodSubjectAdmission(saved, methodSubjectAdmission(support, () => 'mps'))).not.toThrow();
  });
  it('reads a SAM-on run.json from before the encoder binding as the MPS encoder', () => {
    const old = JSON.parse(JSON.stringify(methodSubjectAdmission(support, () => 'mps'))) as Record<string, unknown>;
    delete (old.sam31 as Record<string, unknown>).encoder;
    expect(() => assertMethodSubjectAdmission(old, methodSubjectAdmission(support, () => 'mps'))).not.toThrow();
    expect(() => assertMethodSubjectAdmission(old, methodSubjectAdmission(support, () => 'coreml-fp16'))).toThrow(/SAM 3\.1 encoder changed/);
  });
  it('predicts MPS for the configured python when no compiled model fits it', async () => {
    const { python, cache } = await setUp({ installed: null });
    await writeFile(join(root, 'engine.json'), JSON.stringify({ 'sam31-python': python }));
    expect(configuredSam31Encoder(process.env, cache)).toBe('mps');
  });
});

// Real child, real weights: opt in with SAM31_COREML_LIVE=1 and SAM31_COREML_PYTHON=<a python with coremltools>, after
// `sam31CoremlConvert.py convert`. Synthetic pixels only.
const live = process.env.SAM31_COREML_LIVE === '1' ? (() => {
  const settings = JSON.parse(readFileSync(join(homedir(), '.config', 'gimpshop', 'engine.json'), 'utf8')) as Record<string, string>;
  return { enginePython: settings['sam31-python']!, coremlPython: process.env.SAM31_COREML_PYTHON!, checkpoint: settings['sam31-checkpoint']!, codeRoot: settings['sam31-code-root']! };
})() : null;
const CACHE = join(homedir(), 'Library', 'Caches', 'GIMPshop Web', 'sam31-coreml');

describe.runIf(live)('live SAM 3.1 child', () => {
  it('encodes a synthetic image both ways within cosine 0.999 and mask IoU 0.99', async () => {
    const child = nodeSpawn(live!.coremlPython, ['-I', resolve(import.meta.dirname, 'sam31CoremlConvert.py'), 'parity', '--checkpoint', live!.checkpoint, '--code-root', live!.codeRoot, '--cache', CACHE, '--images', '1'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = ''; child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString(); });
    await once(child, 'close');
    const result = JSON.parse(out.trim().split('\n').at(-1)!) as { encoder: string; minCosine: number; minIou: number; freedMpsEncoder: boolean };
    expect(result.encoder).toBe('coreml-fp16');
    expect(result.freedMpsEncoder).toBe(true);
    expect(result.minCosine).toBeGreaterThanOrEqual(0.999);
    expect(result.minIou).toBeGreaterThanOrEqual(0.99);
  }, 300_000);

  it('stays on MPS, with one stderr line, when the python has no coremltools even if handed the cache', async () => {
    expect(existsSync(CACHE)).toBe(true);
    const child = nodeSpawn(live!.enginePython, ['-I', resolve(import.meta.dirname, 'sam31Native.py'), '--checkpoint', live!.checkpoint, '--code-root', live!.codeRoot, '--coreml-cache', CACHE], { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin', LANG: 'C' } });
    let out = '', err = '';
    child.stderr.on('data', (chunk: Buffer) => { err += chunk.toString(); });
    await new Promise<void>(done => child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString(); if (out.includes('\n')) done(); }));
    child.kill('SIGKILL'); await once(child, 'close');
    expect(JSON.parse(out.split('\n')[0]!)).toMatchObject({ kind: 'ready', backend: 'mps', encoder: 'mps' });
    expect(err.match(/Core ML encoder unavailable/g)).toHaveLength(1);
  }, 300_000);
});
