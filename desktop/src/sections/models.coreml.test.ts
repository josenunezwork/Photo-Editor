import { createHash } from 'node:crypto';
import * as nodeFs from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Sam31Runner, SAM31_COREML_CACHE_ROOT, sam31CoremlCache } from '../../../scripts/generalImageWorker/sam31Runner';
import { DESKTOP_SAM31_CHECKPOINT_SHA256, parseRequest } from '../../../src/lib/platform/host/desktopBridgeContract';
import {
  createModelsSection,
  MUGGLED_SAM31_BPE_SHA256,
  MUGGLED_SAM_TREE_SHA256,
  SAM31_COREML_CACHE_SEGMENTS,
  sam31CoremlCacheRoot,
  sam31RuntimeTrusted,
  sam31TreeDigest,
  sam31VocabularyPath,
  type ModelChildLike,
  type ModelsDeps,
} from './models';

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
