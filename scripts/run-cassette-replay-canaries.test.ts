import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { recordProviderCassetteV1 } from '../src/lib/automation/provider/providerCassette';
import { CASSETTE_CORPUS_ROOT, readCassetteCorpus, writeCassetteToCorpus } from './provider-cassette-io';
import {
  main,
  runCassetteReplayCanaries,
  type ReplayRunnerDependenciesV1,
} from './run-cassette-replay-canaries';

let root = '';

beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'replay-runner-')); });
afterEach(async () => { await rm(root, { force: true, recursive: true }); });

async function seed(canaryId: string): Promise<void> {
  const cassette = await recordProviderCassetteV1({
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent',
    method: 'POST',
    recordedWith: canaryId,
    requestBody: '{"turn":1}',
    responseBody: '{"candidates":[{"finishReason":"STOP"}]}',
    status: 200,
  });
  await writeCassetteToCorpus(root, { canaryId, scenario: 'flip-horizontal' }, 0, cassette);
}

function dependencies(
  runCanary: ReplayRunnerDependenciesV1['runCanary'],
): ReplayRunnerDependenciesV1 {
  return { corpusRoot: root, readCorpus: readCassetteCorpus, runCanary };
}

describe('cassette replay runner', () => {
  it('keeps the shipped corpus empty until an owner records current compatibility evidence', async () => {
    // The repository intentionally ships no provider cassette. A recorded
    // exchange is active compatibility evidence for the exact request and
    // response shape it captured; leaving an obsolete recording here would
    // make the deterministic replay lane red, while rewriting it locally
    // would fabricate live-provider evidence. Tests that need recordings own
    // their temporary corpus explicitly.
    await expect(readCassetteCorpus(CASSETTE_CORPUS_ROOT)).resolves.toMatchObject({
      cassettes: [],
      paths: [],
    });
  });

  it('skips loudly and exits zero when no cassettes are recorded', async () => {
    const runCanary = vi.fn();
    const out: string[] = [];
    const warned: string[] = [];
    expect(await main((l) => out.push(l), (l) => warned.push(l), dependencies(runCanary))).toBe(0);
    expect(JSON.parse(out[0]!)).toStrictEqual({
      cassettes: 0, classification: 'cassette-corpus-empty', status: 'skipped',
    });
    expect(warned.join()).toContain('no provider cassettes are recorded');
    expect(runCanary).not.toHaveBeenCalled();
  });

  it('runs only the canaries that actually have a recording', async () => {
    await seed('agent-run-gemini-canary');
    const runCanary = vi.fn(async () => ({ exitCode: 0, stdout: '{"status":"accepted"}' }));
    const report = await runCassetteReplayCanaries(dependencies(runCanary));
    expect(report.status).toBe('passed');
    expect(report.canaries?.map((c) => c.id)).toStrictEqual(['agent-run-gemini-canary']);
    expect(runCanary).toHaveBeenCalledTimes(1);
  });

  it('passes the replay flag to every canary it runs', async () => {
    await seed('agent-run-gemini-canary');
    const seen: string[][] = [];
    const runCanary = vi.fn(async (_script: string, args: readonly string[]) => {
      seen.push([...args]);
      return { exitCode: 0, stdout: '' };
    });
    await runCassetteReplayCanaries(dependencies(runCanary));
    // The runner appends --replay itself in spawnCanary; the args it forwards
    // are the canary's own closed grammar, unchanged.
    expect(seen[0]).toStrictEqual(['--live', '--allow-remote-content', '--max-provider-dispatches=2']);
  });

  it('fails the run when a replayed canary exits nonzero', async () => {
    await seed('agent-run-gemini-canary');
    const runCanary = vi.fn(async () => ({
      exitCode: 1, stdout: '{"classification":"cassette-miss","status":"failed"}',
    }));
    const out: string[] = [];
    expect(await main((l) => out.push(l), () => undefined, dependencies(runCanary))).toBe(1);
    const report = JSON.parse(out[0]!) as { classification: string; status: string; canaries: unknown[] };
    expect(report.status).toBe('failed');
    expect(report.classification).toBe('replay-failed');
    expect(out.join()).toContain('cassette-miss');
  });

  it('skips rather than fails when a corpus exists but names no known canary', async () => {
    await seed('some-unrecognized-canary');
    const runCanary = vi.fn();
    const out: string[] = [];
    expect(await main((l) => out.push(l), () => undefined, dependencies(runCanary))).toBe(0);
    expect(JSON.parse(out[0]!)).toMatchObject({ classification: 'cassette-corpus-empty', status: 'skipped' });
    expect(runCanary).not.toHaveBeenCalled();
  });

  it('refuses a tampered cassette before running anything', async () => {
    await seed('agent-run-gemini-canary');
    const runCanary = vi.fn();
    const tampering: ReplayRunnerDependenciesV1 = {
      ...dependencies(runCanary),
      readCorpus: async () => { throw Object.assign(new Error('bad'), { code: 'cassette-digest-mismatch' }); },
    };
    await expect(runCassetteReplayCanaries(tampering)).rejects.toMatchObject({ code: 'cassette-digest-mismatch' });
    expect(runCanary).not.toHaveBeenCalled();
  });
});
