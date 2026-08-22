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
import { readCassetteCorpus, writeCassetteToCorpus } from './provider-cassette-io';
import { parseCassetteLadderArguments, runCassetteLadderEvidence } from './run-agent-ladder-cassette-evidence';
import type { ReplayRunnerDependenciesV1 } from './run-cassette-replay-canaries';

let root = '';

beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'cassette-ladder-')); });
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

interface LadderReportShape {
  version: string;
  status: string;
  results: { rung: string }[];
  cassetteEvidence?: {
    evidenceClass: string;
    status: string;
    classification: string;
    cassettes: number;
    canaries: { id: string; exitCode: number; cassettes: number; stdoutDigest: string }[];
    claimExclusions: string[];
    attestations: string[];
  };
}

describe('cassette evidence ladder wrapper', () => {
  it('loud-skips over an empty corpus: exit 0, stderr notice, skipped block, no canary or network call', async () => {
    const runCanary = vi.fn();
    const fetchSpy = vi.fn(() => { throw new Error('network'); });
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const out: string[] = [];
      const warned: string[] = [];
      expect(await runCassetteLadderEvidence([], (line) => out.push(line), (line) => warned.push(line), dependencies(runCanary))).toBe(0);
      expect(warned.join()).toContain('no provider cassettes are recorded');
      expect(warned.join()).toContain('--record');
      const report = JSON.parse(out[0]!) as LadderReportShape;
      expect(report.version).toBe('agent-run-evidence-ladder-v3');
      expect(report.status).toBe('completed');
      expect(report.results.map((result) => result.rung)).toEqual(['R1', 'R2', 'R3', 'R4', 'R5']);
      expect(report.cassetteEvidence).toMatchObject({ status: 'skipped', classification: 'cassette-corpus-empty', cassettes: 0, canaries: [] });
      expect(report.cassetteEvidence?.attestations).toContain('not-live-provider-proof');
      expect(runCanary).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it('reports the skipped tier to the CI step summary without changing the ladder report', async () => {
    const runCanary = vi.fn();
    const annotate = vi.fn(async () => undefined);
    const out: string[] = [];
    expect(await runCassetteLadderEvidence(
      [],
      (line) => out.push(line),
      () => undefined,
      dependencies(runCanary),
      annotate,
    )).toBe(0);
    expect(annotate).toHaveBeenCalledWith(CASSETTE_CORPUS_UNGATED_NOTICE_V1);
    expect(out).toHaveLength(1);
    const report = JSON.parse(out[0]!) as LadderReportShape;
    expect(report.version).toBe('agent-run-evidence-ladder-v3');
    expect(report.results.map((result) => result.rung)).toEqual(['R1', 'R2', 'R3', 'R4', 'R5']);
  });

  it('keeps the empty-corpus tier green when the CI summary cannot be written', async () => {
    const out: string[] = [];
    const warned: string[] = [];
    const annotate = vi.fn(async () => { throw new Error('summary-unwritable'); });
    expect(await runCassetteLadderEvidence(
      [],
      (line) => out.push(line),
      (line) => warned.push(line),
      dependencies(vi.fn()),
      annotate,
    )).toBe(0);
    expect(out).toHaveLength(1);
    expect((JSON.parse(out[0]!) as LadderReportShape).version).toBe('agent-run-evidence-ladder-v3');
    expect(warned.join('\n')).toContain('GITHUB_STEP_SUMMARY');
  });

  it('keeps reusable ladder evaluation independent of an ambient GitHub summary path', async () => {
    const summaryPath = join(root, 'ambient-step-summary.md');
    vi.stubEnv('GITHUB_STEP_SUMMARY', summaryPath);
    try {
      expect(await runCassetteLadderEvidence(
        [],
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
      '--script',
      resolve(process.cwd(), 'scripts/run-agent-ladder-cassette-evidence.ts'),
    ], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: { ...process.env, GITHUB_STEP_SUMMARY: summaryPath },
    });
    expect(result.status).toBe(0);
    const stdoutLines = result.stdout.split(/\r?\n/gu).filter((line) => line !== '');
    expect(stdoutLines).toHaveLength(1);
    const report = JSON.parse(stdoutLines[0]!) as LadderReportShape;
    expect(report.version).toBe('agent-run-evidence-ladder-v3');
    expect(report.status).toBe('completed');
    expect(report.results.map((result) => result.rung)).toEqual(['R1', 'R2', 'R3', 'R4', 'R5']);
    expect(report.cassetteEvidence).toMatchObject({
      cassettes: 0, classification: 'cassette-corpus-empty', status: 'skipped',
    });
    expect(await readFile(summaryPath, 'utf8'))
      .toBe(formatCiStatusSummaryV1(CASSETTE_CORPUS_UNGATED_NOTICE_V1));
  });

  it('does not publish an empty-corpus summary for a nonempty unknown-only corpus', async () => {
    await seed('some-unrecognized-canary');
    const annotate = vi.fn(async () => undefined);
    const out: string[] = [];
    const warned: string[] = [];
    expect(await runCassetteLadderEvidence(
      [],
      (line) => out.push(line),
      (line) => warned.push(line),
      dependencies(vi.fn()),
      annotate,
    )).toBe(0);
    expect(annotate).not.toHaveBeenCalled();
    expect(warned.join('\n')).toContain('none belong to a replay-manifest canary');
    expect((JSON.parse(out[0]!) as LadderReportShape).cassetteEvidence)
      .toMatchObject({ cassettes: 1, classification: 'cassette-corpus-empty', status: 'skipped' });
  });

  it('reports a replayed-recorded pass through digests only — raw canary stdout never reaches the output', async () => {
    await seed('agent-run-gemini-canary');
    const rawStdout = '{"status":"accepted","marker":"raw-canary-stdout-never-in-the-report"}';
    const runCanary = vi.fn(async () => ({ exitCode: 0, stdout: rawStdout }));
    const out: string[] = [];
    expect(await runCassetteLadderEvidence([], (line) => out.push(line), () => undefined, dependencies(runCanary))).toBe(0);
    // Parsing the printed line also proves the report cleared the canonical
    // protocol serializer's structural budget on the way out.
    const report = JSON.parse(out[0]!) as LadderReportShape;
    expect(report.cassetteEvidence).toMatchObject({ evidenceClass: 'replayed-recorded-provider-exchange', status: 'passed', classification: 'replay-passed', cassettes: 1 });
    expect(report.cassetteEvidence?.claimExclusions).toContain('live-provider');
    expect(report.cassetteEvidence?.canaries).toEqual([
      { id: 'agent-run-gemini-canary', exitCode: 0, cassettes: 1, stdoutDigest: expect.stringMatching(/^[0-9a-f]{64}$/) },
    ]);
    expect(out.join()).not.toContain('raw-canary-stdout-never-in-the-report');
  });

  it('exits 1 on a failed replay even though every deterministic rung passes', async () => {
    await seed('agent-run-gemini-canary');
    const runCanary = vi.fn(async () => ({ exitCode: 1, stdout: '{"classification":"cassette-miss","status":"failed"}' }));
    const out: string[] = [];
    expect(await runCassetteLadderEvidence([], (line) => out.push(line), () => undefined, dependencies(runCanary))).toBe(1);
    const report = JSON.parse(out[0]!) as LadderReportShape;
    // The report status stays rung-derived; the failure travels in the block
    // and the wrapper's exit code.
    expect(report.status).toBe('completed');
    expect(report.cassetteEvidence).toMatchObject({ status: 'failed', classification: 'replay-failed' });
  });

  it('refuses any argv with the closed classification', async () => {
    expect(parseCassetteLadderArguments([])).toBe(true);
    const runCanary = vi.fn();
    const out: string[] = [];
    expect(await runCassetteLadderEvidence(['--live'], (line) => out.push(line), () => undefined, dependencies(runCanary))).toBe(2);
    expect(out).toEqual([JSON.stringify({ status: 'skipped', classification: 'invalid-cassette-ladder-arguments' })]);
    expect(runCanary).not.toHaveBeenCalled();
  });

  it('lets a tampered-cassette rejection escape as a failure, never a skip', async () => {
    const runCanary = vi.fn();
    const tampering: ReplayRunnerDependenciesV1 = {
      ...dependencies(runCanary),
      readCorpus: async () => { throw Object.assign(new Error('bad'), { code: 'cassette-digest-mismatch' }); },
    };
    const out: string[] = [];
    await expect(runCassetteLadderEvidence([], (line) => out.push(line), () => undefined, tampering)).rejects.toMatchObject({ code: 'cassette-digest-mismatch' });
    expect(out).toEqual([]);
    expect(runCanary).not.toHaveBeenCalled();
  });
});
