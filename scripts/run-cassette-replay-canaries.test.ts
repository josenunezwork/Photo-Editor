import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { recordProviderCassetteV1 } from '../src/lib/automation/provider/providerCassette';
import {
  CASSETTE_CORPUS_UNGATED_NOTICE_V1,
  formatCiStatusSummaryV1,
} from './provider-cassette-corpus-claims';
import { CASSETTE_CORPUS_ROOT, readCassetteCorpus, writeCassetteToCorpus } from './provider-cassette-io';
import {
  main,
  runCassetteReplayCanaries,
  type ReplayRunnerDependenciesV1,
} from './run-cassette-replay-canaries';

let root = '';

// This was a real, now-obsolete recording. It must not return as a hand-edited
// attempt to make the current normalizer green: it represents a different
// request/response contract. New owner-recorded cassettes remain allowed.
const RETIRED_AGENT_RUN_FIXTURE_PATH = resolve(
  CASSETTE_CORPUS_ROOT,
  'agent-run-gemini-canary/flip-horizontal/000-8416a64ac0cf.json',
);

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
  it('does not restore the retired incompatible Agent Run fixture', async () => {
    // A recorded exchange is active compatibility evidence for the exact
    // request and response shape it captured. The fixture below predates the
    // current contract; rewriting it locally would fabricate live evidence.
    // This intentionally permits a future fresh --record cassette elsewhere
    // in the corpus.
    const corpus = await readCassetteCorpus(CASSETTE_CORPUS_ROOT);
    expect(corpus.paths).not.toContain(RETIRED_AGENT_RUN_FIXTURE_PATH);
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

  it('reports the ungated status to the CI step summary while keeping stdout a single unchanged JSON line', async () => {
    const runCanary = vi.fn();
    const annotate = vi.fn(async () => undefined);
    const out: string[] = [];
    expect(await main(
      (line) => out.push(line),
      () => undefined,
      dependencies(runCanary),
      annotate,
    )).toBe(0);
    expect(annotate).toHaveBeenCalledWith(CASSETTE_CORPUS_UNGATED_NOTICE_V1);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toStrictEqual({
      cassettes: 0, classification: 'cassette-corpus-empty', status: 'skipped',
    });
  });

  it('keeps the empty-corpus skip green when the CI summary cannot be written', async () => {
    const out: string[] = [];
    const warned: string[] = [];
    const annotate = vi.fn(async () => { throw new Error('summary-unwritable'); });
    expect(await main(
      (line) => out.push(line),
      (line) => warned.push(line),
      dependencies(vi.fn()),
      annotate,
    )).toBe(0);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toStrictEqual({
      cassettes: 0, classification: 'cassette-corpus-empty', status: 'skipped',
    });
    expect(warned.join('\n')).toContain('GITHUB_STEP_SUMMARY');
  });

  it('keeps reusable main independent of an ambient GitHub summary path', async () => {
    const summaryPath = join(root, 'ambient-step-summary.md');
    vi.stubEnv('GITHUB_STEP_SUMMARY', summaryPath);
    try {
      expect(await main(
        () => undefined,
        () => undefined,
        dependencies(vi.fn()),
      )).toBe(0);
      await expect(readFile(summaryPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('routes the production CLI entry to the GitHub step summary', async () => {
    const summaryPath = join(root, 'production-step-summary.md');
    const result = spawnSync(process.execPath, [
      resolve(process.cwd(), 'node_modules/vite-node/vite-node.mjs'),
      resolve(process.cwd(), 'scripts/run-cassette-replay-canaries.ts'),
    ], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: { ...process.env, GITHUB_STEP_SUMMARY: summaryPath },
    });
    expect(result.status).toBe(0);
    const stdoutLines = result.stdout.split(/\r?\n/gu).filter((line) => line !== '');
    expect(stdoutLines).toHaveLength(1);
    expect(JSON.parse(stdoutLines[0]!)).toStrictEqual({
      cassettes: 0, classification: 'cassette-corpus-empty', status: 'skipped',
    });
    expect(await readFile(summaryPath, 'utf8'))
      .toBe(formatCiStatusSummaryV1(CASSETTE_CORPUS_UNGATED_NOTICE_V1));
  });

  it('does not annotate a replay-passed run as ungated', async () => {
    await seed('agent-run-gemini-canary');
    const runCanary = vi.fn(async () => ({ exitCode: 0, stdout: '{"status":"accepted"}' }));
    const annotate = vi.fn(async () => undefined);
    const out: string[] = [];
    expect(await main(
      (line) => out.push(line),
      () => undefined,
      dependencies(runCanary),
      annotate,
    )).toBe(0);
    expect(annotate).not.toHaveBeenCalled();
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toMatchObject({ classification: 'replay-passed', status: 'passed' });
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

  it('does not label a nonempty unknown-only corpus as an empty-corpus summary', async () => {
    await seed('some-unrecognized-canary');
    const annotate = vi.fn(async () => undefined);
    const out: string[] = [];
    const warned: string[] = [];
    expect(await main(
      (line) => out.push(line),
      (line) => warned.push(line),
      dependencies(vi.fn()),
      annotate,
    )).toBe(0);
    expect(annotate).not.toHaveBeenCalled();
    expect(warned.join('\n')).toContain('none belong to a replay-manifest canary');
    expect(JSON.parse(out[0]!)).toMatchObject({
      cassettes: 1, classification: 'cassette-corpus-empty', status: 'skipped',
    });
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
