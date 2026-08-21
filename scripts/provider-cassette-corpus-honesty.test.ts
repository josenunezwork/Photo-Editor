/**
 * Bidirectional repository-state guard: zero replayable manifest cassettes must
 * advertise the gate's vacuity, while replayable coverage must retract every
 * literal retained in EMPTY_CORPUS_CLAIMS_V1 as the empty-state checklist.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  corpusClaimDisagreementsV1,
} from './provider-cassette-corpus-claims';
import {
  CASSETTE_CORPUS_ROOT,
  readCassetteCorpus,
} from './provider-cassette-io';
import { REPLAY_CANARIES_V1 } from './run-cassette-replay-canaries';

const REPLAYABLE_CANARY_IDS: ReadonlySet<string> = new Set(
  REPLAY_CANARIES_V1.map((canary) => canary.id),
);

function replayableCassetteCountV1(paths: readonly string[]): number {
  return paths.filter((path) => {
    const canaryId = relative(CASSETTE_CORPUS_ROOT, path).split(sep)[0];
    return canaryId !== undefined && REPLAYABLE_CANARY_IDS.has(canaryId);
  }).length;
}

describe('provider cassette corpus honesty', () => {
  it('keeps the corpus, both docs, and both CI step names telling the same story', async () => {
    const corpus = await readCassetteCorpus(CASSETTE_CORPUS_ROOT);
    const [automationDoc, ciWorkflow, corpusReadme] = await Promise.all([
      readFile(resolve(CASSETTE_CORPUS_ROOT, '../../docs/AUTOMATION.md'), 'utf8'),
      readFile(resolve(CASSETTE_CORPUS_ROOT, '../../.github/workflows/ci.yml'), 'utf8'),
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
    const entries = (await readdir(CASSETTE_CORPUS_ROOT, {
      encoding: 'utf8',
      recursive: true,
    }))
      .filter((path) => !path.split(sep).some((segment) => segment.startsWith('.')))
      .map((path) => path.split(sep).join('/'))
      .sort();
    if (replayableCassetteCountV1(corpus.paths) === 0) {
      expect(entries).toStrictEqual(['README.md']);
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
