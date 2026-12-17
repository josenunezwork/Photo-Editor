// Lifetime of the SAM code-tree trust verdict: the check runs immediately before every child spawn, a cached verdict only
// serves the status display, and a failed check is never cached.
import { createHash } from 'node:crypto';
import * as nodeFs from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parseRequest } from '../../../src/lib/platform/host/desktopBridgeContract';
import { createModelsSection, sam31RuntimeTrusted, sam31TreeDigest, sam31VocabularyPath, type ModelChildLike, type ModelsDeps } from './models';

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
