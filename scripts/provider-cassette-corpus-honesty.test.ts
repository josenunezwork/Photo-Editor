/**
 * Bidirectional repository-state guard: zero replayable manifest cassettes must
 * advertise the gate's vacuity, while replayable coverage must retract every
 * literal retained in EMPTY_CORPUS_CLAIMS_V1 as the empty-state checklist.
 */
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

import { recordProviderCassetteV1 } from '@/lib/automation/provider/providerCassette';
import {
  corpusClaimDisagreementsV1,
} from './provider-cassette-corpus-claims';
import {
  CASSETTE_CORPUS_ROOT,
  readCassetteCorpus,
  writeCassetteToCorpus,
} from './provider-cassette-io';
import { REPLAY_CANARIES_V1 } from './run-cassette-replay-canaries';

const REPLAYABLE_CANARY_IDS: ReadonlySet<string> = new Set(
  REPLAY_CANARIES_V1.map((canary) => canary.id),
);

function replayableCassetteCountV1(
  paths: readonly string[],
  corpusRoot: string = CASSETTE_CORPUS_ROOT,
): number {
  return paths.filter((path) => {
    const canaryId = relative(corpusRoot, path).split(sep)[0];
    return canaryId !== undefined && REPLAYABLE_CANARY_IDS.has(canaryId);
  }).length;
}

function isToleratedMacosMetadataEntryV1(path: string): boolean {
  const basename = path.split(sep).at(-1);
  return basename === '.DS_Store' || basename?.startsWith('._') === true;
}

async function visibleCorpusEntriesV1(corpusRoot: string): Promise<readonly string[]> {
  return (await readdir(corpusRoot, {
    encoding: 'utf8',
    recursive: true,
  }))
    .filter((path) => !isToleratedMacosMetadataEntryV1(path))
    .map((path) => path.split(sep).join('/'))
    .sort();
}

describe('provider cassette corpus honesty', () => {
  it('keeps the corpus, both docs, and both CI step names telling the same story', async () => {
    const corpus = await readCassetteCorpus(CASSETTE_CORPUS_ROOT);
    const [automationDoc, ciWorkflow, corpusReadme] = await Promise.all([
      readFile(resolve(CASSETTE_CORPUS_ROOT, '../../docs/AUTOMATION.md'), 'utf8'),
      readFile(resolve(CASSETTE_CORPUS_ROOT, '../../.github/workflows/static-checks.yml'), 'utf8'),
      readFile(join(CASSETTE_CORPUS_ROOT, 'README.md'), 'utf8'),
    ]);
    expect(corpusClaimDisagreementsV1({
      automationDoc,
      cassetteCount: replayableCassetteCountV1(corpus.paths),
      ciWorkflow,
      corpusReadme,
    })).toStrictEqual([]);
  });

  it('lets nothing but README.md live when the replay gate covers zero cassettes', async () => {
    const corpus = await readCassetteCorpus(CASSETTE_CORPUS_ROOT);
    const entries = await visibleCorpusEntriesV1(CASSETTE_CORPUS_ROOT);
    if (replayableCassetteCountV1(corpus.paths) === 0) {
      expect(entries).toStrictEqual(['README.md']);
    }
  });

  it('keeps a digest-valid cassette beneath a dot-prefixed directory visible to the zero-coverage guard', async () => {
    const corpusRoot = await mkdtemp(join(tmpdir(), 'cassette-hidden-honesty-'));
    try {
      await writeFile(join(corpusRoot, 'README.md'), 'temporary corpus\n', 'utf8');
      await writeFile(join(corpusRoot, '.DS_Store'), 'Finder metadata', 'utf8');
      await writeFile(join(corpusRoot, '._README.md'), 'AppleDouble metadata', 'utf8');
      const cassette = await recordProviderCassetteV1({
        endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent',
        method: 'POST',
        recordedWith: REPLAY_CANARIES_V1[0].id,
        requestBody: '{"turn":1}',
        responseBody: '{"candidates":[{"finishReason":"STOP"}]}',
        status: 200,
      });
      const cassettePath = await writeCassetteToCorpus(
        join(corpusRoot, '.hidden'),
        { canaryId: REPLAY_CANARIES_V1[0].id, scenario: 'audit-scenario' },
        0,
        cassette,
      );

      const corpus = await readCassetteCorpus(corpusRoot);
      const entries = await visibleCorpusEntriesV1(corpusRoot);
      expect(corpus.paths).toStrictEqual([cassettePath]);
      expect(replayableCassetteCountV1(corpus.paths, corpusRoot)).toBe(0);
      expect(entries).toContain(relative(corpusRoot, cassettePath).split(sep).join('/'));
      expect(entries).not.toStrictEqual(['README.md']);
      expect(entries).not.toContain('.DS_Store');
      expect(entries).not.toContain('._README.md');
    } finally {
      await rm(corpusRoot, { force: true, recursive: true });
    }
  });

  it('does not count an unknown-only cassette path as seeded replay coverage', () => {
    const unknown = join(
      CASSETTE_CORPUS_ROOT,
      'not-in-the-replay-manifest',
      'scenario',
      '000-unknown.json',
    );
    const known = join(
      CASSETTE_CORPUS_ROOT,
      REPLAY_CANARIES_V1[0].id,
      'scenario',
      '000-known.json',
    );
    expect(replayableCassetteCountV1([unknown])).toBe(0);
    expect(replayableCassetteCountV1([unknown, known])).toBe(1);
  });
});
