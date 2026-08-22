import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  appendCiStatusSummary,
  CASSETTE_CORPUS_UNGATED_NOTICE_V1,
  corpusClaimDisagreementsV1,
  EMPTY_CORPUS_CLAIMS_V1,
  formatCiStatusSummaryV1,
  type CorpusClaimSourcesV1,
} from './provider-cassette-corpus-claims';

let root = '';

beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'cassette-claims-')); });
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { force: true, recursive: true });
});

function sourcesWithAllClaims(cassetteCount: number): CorpusClaimSourcesV1 {
  return {
    automationDoc: EMPTY_CORPUS_CLAIMS_V1.automationDoc,
    cassetteCount,
    ciWorkflow: [
      'jobs:',
      '  verification:',
      '    steps:',
      '      ' + EMPTY_CORPUS_CLAIMS_V1.ciLadderStep,
      '      ' + EMPTY_CORPUS_CLAIMS_V1.ciReplayStep,
    ].join('\n'),
    corpusReadme: EMPTY_CORPUS_CLAIMS_V1.corpusReadme,
  };
}

describe('empty-corpus claim agreement', () => {
  it('accepts an empty corpus when all four empty-state claims are present', () => {
    expect(corpusClaimDisagreementsV1(sourcesWithAllClaims(0))).toStrictEqual([]);
  });

  it('rejects an empty corpus when the README drops its empty-state claim', () => {
    expect(corpusClaimDisagreementsV1({
      ...sourcesWithAllClaims(0),
      corpusReadme: '',
    })).toStrictEqual(['corpusReadme']);
  });

  it('rejects a seeded corpus while any empty-state claim remains', () => {
    expect(corpusClaimDisagreementsV1(sourcesWithAllClaims(1))).toStrictEqual([
      'automationDoc',
      'ciLadderStep',
      'ciReplayStep',
      'corpusReadme',
    ]);
  });

  it('accepts a seeded corpus after all empty-state claims are retracted', () => {
    expect(corpusClaimDisagreementsV1({
      automationDoc: '',
      cassetteCount: 1,
      ciWorkflow: '',
      corpusReadme: '',
    })).toStrictEqual([]);
  });

  it('rejects Markdown claims that survive only in a comment or code shadow', () => {
    const claim = EMPTY_CORPUS_CLAIMS_V1.corpusReadme;
    for (const shadow of [
      `<!-- ${claim} -->`,
      ['<!--', claim].join('\n'),
      ['```text', claim, '```'].join('\n'),
      ['````text', '```', claim, '````'].join('\n'),
      ['> ```text', '> ' + claim, '> ```'].join('\n'),
      ['- ```text', '  ' + claim, '  ```'].join('\n'),
      ['> quoted paragraph', claim].join('\n'),
      ['<pre>', claim, '</pre>'].join('\n'),
      ['<pre', 'class=x>', claim, '</pre>'].join('\n'),
      '`' + claim + '`',
      '    ' + claim,
    ]) {
      expect(corpusClaimDisagreementsV1({
        ...sourcesWithAllClaims(0),
        corpusReadme: shadow,
      })).toStrictEqual(['corpusReadme']);
    }
  });

  it('rejects a commented CI step shadow instead of treating it as active', () => {
    expect(corpusClaimDisagreementsV1({
      ...sourcesWithAllClaims(0),
      ciWorkflow: [
        'jobs:',
        '  verification:',
        '    steps:',
        '      # ' + EMPTY_CORPUS_CLAIMS_V1.ciLadderStep,
        '      ' + EMPTY_CORPUS_CLAIMS_V1.ciReplayStep,
      ].join('\n'),
    })).toStrictEqual(['ciLadderStep']);
  });

  it('rejects a CI step-name shadow inside a YAML block scalar', () => {
    expect(corpusClaimDisagreementsV1({
      ...sourcesWithAllClaims(0),
      ciWorkflow: [
        'jobs:',
        '  verification:',
        '    env:',
        '      SHADOW: |',
        '        ' + EMPTY_CORPUS_CLAIMS_V1.ciLadderStep,
        '    steps:',
        '      ' + EMPTY_CORPUS_CLAIMS_V1.ciReplayStep,
      ].join('\n'),
    })).toStrictEqual(['ciLadderStep']);
  });

  it('rejects a CI step-name literal outside root jobs.*.steps', () => {
    expect(corpusClaimDisagreementsV1({
      ...sourcesWithAllClaims(0),
      ciWorkflow: [
        'notsteps:',
        '  ' + EMPTY_CORPUS_CLAIMS_V1.ciLadderStep,
        'jobs:',
        '  verification:',
        '    steps:',
        '      ' + EMPTY_CORPUS_CLAIMS_V1.ciReplayStep,
      ].join('\n'),
    })).toStrictEqual(['ciLadderStep']);
  });

  it('rejects duplicate visible claims rather than accepting either copy as authoritative', () => {
    expect(corpusClaimDisagreementsV1({
      ...sourcesWithAllClaims(0),
      corpusReadme: [
        EMPTY_CORPUS_CLAIMS_V1.corpusReadme,
        '',
        EMPTY_CORPUS_CLAIMS_V1.corpusReadme,
      ].join('\n'),
    })).toStrictEqual(['corpusReadme']);
  });

  it('formats deterministic GitHub Markdown with one bullet per detail', () => {
    const summary = formatCiStatusSummaryV1(CASSETTE_CORPUS_UNGATED_NOTICE_V1);
    expect(summary).toBe([
      `### ${CASSETTE_CORPUS_UNGATED_NOTICE_V1.title}`,
      '',
      `**${CASSETTE_CORPUS_UNGATED_NOTICE_V1.headline}**`,
      '',
      ...CASSETTE_CORPUS_UNGATED_NOTICE_V1.detail.map((detail) => `- ${detail}`),
      '',
    ].join('\n'));
    expect(summary.startsWith('### ')).toBe(true);
    expect(summary).toContain('UNGATED');
    expect(summary.split('\n').filter((line) => line.startsWith('- ')))
      .toHaveLength(CASSETTE_CORPUS_UNGATED_NOTICE_V1.detail.length);
  });

  it('appends successive notices instead of overwriting the step summary', async () => {
    const summaryPath = join(root, 'step-summary.md');
    await appendCiStatusSummary(CASSETTE_CORPUS_UNGATED_NOTICE_V1, summaryPath);
    await appendCiStatusSummary(CASSETTE_CORPUS_UNGATED_NOTICE_V1, summaryPath);
    const expected = formatCiStatusSummaryV1(CASSETTE_CORPUS_UNGATED_NOTICE_V1);
    expect(await readFile(summaryPath, 'utf8')).toBe(expected + expected);
  });

  it('does nothing when the runner supplies no summary path', async () => {
    vi.stubEnv('GITHUB_STEP_SUMMARY', '');
    await expect(appendCiStatusSummary(
      CASSETTE_CORPUS_UNGATED_NOTICE_V1,
      undefined,
    )).resolves.toBeUndefined();
    expect(await readdir(root)).toStrictEqual([]);
  });
});
