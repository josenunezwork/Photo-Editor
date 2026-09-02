import { describe, expect, it } from 'vitest';

import { createTasteEventV1 } from '@/lib/automation/studio/memory/tasteMemory';
import type { DesignCopySourceV2 } from '@/lib/automation/studio/grammar/designResolutionV2';
import {
  assertBlindReviewSheetV1, blindReviewResultsTemplateV1, blindReviewTasteDraftsV1,
  buildBlindReviewSheetV1, BLIND_REVIEW_ADMISSIBILITY_V1, BLIND_REVIEW_PROTOCOL_V1,
  LAB_REVIEW_DIMENSIONS_V1, LAB_REVIEW_DIMENSION_IDS_V1, parseBlindReviewResultsV1,
  renderBlindReviewIndexHtmlV1, summariseBlindReviewV1,
  type BlindReviewResultsV1, type BlindReviewSheetV1,
} from './labBlindReview';
import { buildDesignLabCorpusV1 } from './labCorpus';
import { runDesignLabV1, type LabCaseResultV1, type LabScorecardV1 } from './labScorecard';

let cached: LabScorecardV1 | null = null;
async function scorecard(): Promise<LabScorecardV1> {
  cached = cached ?? await runDesignLabV1({ keepSamples: true });
  return cached;
}

function briefIndex(): ReadonlyMap<string, DesignCopySourceV2> {
  return new Map(buildDesignLabCorpusV1().map((board) => [board.id, board.brief] as const));
}

async function sheetFor(seed = 'test-seed-one', renderModel: 'lab-coverage-model' | 'shipped-renderer' = 'lab-coverage-model') {
  const card = await scorecard();
  return {
    card,
    ...buildBlindReviewSheetV1({ results: card.results, briefs: briefIndex(), renderModel, seed }),
  };
}

/** A completed review in which every sheet's total is driven by its position. */
function syntheticResults(sheet: BlindReviewSheetV1, reviewers = 3): BlindReviewResultsV1 {
  const scores = sheet.entries.flatMap((entry, index) => (
    Array.from({ length: reviewers }, (_unused, reviewer) => ({
      sheetId: entry.sheetId,
      reviewerId: `reviewer-${reviewer + 1}`,
      scores: Object.fromEntries(LAB_REVIEW_DIMENSION_IDS_V1.map((dimension) => [
        dimension, 1 + ((index + reviewer * 0) % 5),
      ])) as Record<(typeof LAB_REVIEW_DIMENSION_IDS_V1)[number], number>,
      note: null,
    }))
  ));
  return Object.freeze({ version: 'design-lab-blind-review-v1' as const, seed: sheet.seed, scores: Object.freeze(scores) });
}

describe('blind review protocol', () => {
  it('states the decisions that get quietly relaxed', () => {
    expect(BLIND_REVIEW_PROTOCOL_V1.minimumReviewers).toBeGreaterThanOrEqual(3);
    expect(BLIND_REVIEW_PROTOCOL_V1.ties).toContain('no tiebreak rule');
    expect(BLIND_REVIEW_PROTOCOL_V1.independence).toContain('no conferring');
    expect(BLIND_REVIEW_PROTOCOL_V1.claimUnderTest.length).toBeGreaterThan(40);
  });

  it('anchors every dimension a designer is asked to score', () => {
    expect(LAB_REVIEW_DIMENSIONS_V1).toHaveLength(6);
    for (const dimension of LAB_REVIEW_DIMENSIONS_V1) {
      expect(dimension.anchorLow.startsWith('1 —')).toBe(true);
      expect(dimension.anchorMid.startsWith('3 —')).toBe(true);
      expect(dimension.anchorHigh.startsWith('5 —')).toBe(true);
    }
    expect(LAB_REVIEW_DIMENSION_IDS_V1).toContain('typography');
    expect(LAB_REVIEW_DIMENSION_IDS_V1).toContain('brief-fit');
  });

  it('says outright that a lab-model pack cannot support the claim', () => {
    expect(BLIND_REVIEW_ADMISSIBILITY_V1['lab-coverage-model']).toContain('NOT ADMISSIBLE');
    expect(BLIND_REVIEW_ADMISSIBILITY_V1['shipped-renderer']).toContain('Admissible');
  });
});

describe('blind review export', () => {
  it('de-identifies every sheet, proven by search rather than asserted', async () => {
    const { card, sheet } = await sheetFor();
    expect(sheet.entries.length).toBeGreaterThan(0);
    const check = assertBlindReviewSheetV1(sheet, card.results);
    expect(check.ok, check.ok ? '' : `leaked: ${check.leaks.join(', ')}`).toBe(true);
  });

  it('catches a leak when one is planted', async () => {
    const { card, sheet } = await sheetFor();
    const leaked: BlindReviewSheetV1 = {
      ...sheet,
      entries: sheet.entries.map((entry, index) => (
        index === 0 ? { ...entry, briefKey: card.results[0]!.caseId } : entry
      )),
    };
    const check = assertBlindReviewSheetV1(leaked, card.results);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.leaks).toContain(card.results[0]!.caseId);
  });

  it('orders sheets by a stated seed, reproducibly and not in corpus order', async () => {
    const first = await sheetFor('seed-alpha');
    const again = await sheetFor('seed-alpha');
    const other = await sheetFor('seed-beta');
    const key = (value: Awaited<ReturnType<typeof sheetFor>>) => value.key.entries.map((entry) => entry.caseId);
    expect(key(again)).toEqual(key(first));
    expect(key(other)).not.toEqual(key(first));
    const corpusOrder = first.card.results
      .filter((result) => result.outcome.status === 'scored')
      .map((result) => result.caseId);
    expect(key(first)).not.toEqual(corpusOrder);
    expect([...key(first)].sort()).toEqual([...corpusOrder].sort());
  });

  it('keeps the de-blinding key out of the sheet', async () => {
    const { sheet, key } = await sheetFor();
    const serialized = JSON.stringify(sheet.entries.map((entry) => ({ ...entry, sample: null })));
    for (const entry of key.entries) expect(serialized).not.toContain(entry.caseId);
    expect(key.entries).toHaveLength(sheet.entries.length);
  });

  it('renders a self-contained page that leads with the render model', async () => {
    const { sheet } = await sheetFor();
    const html = renderBlindReviewIndexHtmlV1(sheet, (entry) => `${entry.sheetId}.bmp`);
    expect(html).toContain('NOT ADMISSIBLE');
    expect(html).toContain(sheet.seed);
    expect(html).toContain('S-001.bmp');
    // No network of any kind: a reviewer opens a folder, not a browser session.
    expect(html).not.toMatch(/https?:\/\//u);
    expect(html).not.toContain('<script');
  });

  it('emits a results template the parser accepts', async () => {
    const { sheet } = await sheetFor();
    const parsed = parseBlindReviewResultsV1(JSON.parse(blindReviewResultsTemplateV1(sheet, 'reviewer-1')));
    expect(parsed).not.toBeNull();
    expect(parsed!.scores).toHaveLength(sheet.entries.length);
  });
});

describe('blind review results', () => {
  it('refuses a malformed or duplicated submission whole', async () => {
    const { sheet } = await sheetFor();
    const good = JSON.parse(blindReviewResultsTemplateV1(sheet, 'reviewer-1'));
    expect(parseBlindReviewResultsV1({ ...good, scores: [{ ...good.scores[0], scores: { concept: 9 } }] })).toBeNull();
    expect(parseBlindReviewResultsV1({ ...good, scores: [good.scores[0], good.scores[0]] })).toBeNull();
    expect(parseBlindReviewResultsV1({ ...good, version: 'other' })).toBeNull();
  });

  it('reports no median below the protocol minimum instead of one opinion', async () => {
    const { sheet } = await sheetFor();
    const thin = syntheticResults(sheet, BLIND_REVIEW_PROTOCOL_V1.minimumReviewers - 1);
    for (const summary of summariseBlindReviewV1(thin)) expect(summary.medianTotal).toBeNull();
    const full = syntheticResults(sheet, BLIND_REVIEW_PROTOCOL_V1.minimumReviewers);
    for (const summary of summariseBlindReviewV1(full)) expect(summary.medianTotal).not.toBeNull();
  });

  it('produces taste drafts DT4 accepts, but only from an admissible review', async () => {
    const { card, sheet, key } = await sheetFor('taste-seed', 'shipped-renderer');
    const results = syntheticResults(sheet, BLIND_REVIEW_PROTOCOL_V1.minimumReviewers);
    const drafts = blindReviewTasteDraftsV1({
      key, results, cases: card.results, renderModel: 'shipped-renderer',
    });
    expect(drafts.length).toBeGreaterThan(0);
    // The compatibility claim, checked against the shipped constructor rather
    // than against the shape of the object this module happened to build.
    const event = await createTasteEventV1(drafts[0]!, 1_700_000_000_000);
    expect(event).not.toBeNull();
    expect(event!.chosenSpecDigest).not.toBe(event!.rejectedSpecDigest);

    // A review of bar-glyph mock-ups must never reach taste memory.
    expect(blindReviewTasteDraftsV1({
      key, results, cases: card.results, renderModel: 'lab-coverage-model',
    })).toEqual([]);
  });

  it('records nothing for a tie, and nothing across two different briefs', async () => {
    const { card, sheet, key } = await sheetFor('tie-seed', 'shipped-renderer');
    const flat: BlindReviewResultsV1 = Object.freeze({
      version: 'design-lab-blind-review-v1' as const,
      seed: sheet.seed,
      scores: Object.freeze(sheet.entries.flatMap((entry) => (
        Array.from({ length: BLIND_REVIEW_PROTOCOL_V1.minimumReviewers }, (_unused, reviewer) => ({
          sheetId: entry.sheetId,
          reviewerId: `reviewer-${reviewer + 1}`,
          scores: Object.fromEntries(LAB_REVIEW_DIMENSION_IDS_V1.map((dimension) => [dimension, 3])) as Record<(typeof LAB_REVIEW_DIMENSION_IDS_V1)[number], number>,
          note: null,
        }))
      ))),
    });
    expect(blindReviewTasteDraftsV1({ key, results: flat, cases: card.results, renderModel: 'shipped-renderer' })).toEqual([]);

    // Every draft that IS produced pairs two candidates from one brief.
    const boardOf = new Map(key.entries.map((entry) => [entry.caseId, entry.boardId] as const));
    const digestToBoard = new Map<string, string>();
    for (const result of card.results) {
      if (result.plan) digestToBoard.set(result.plan.specDigest, boardOf.get(result.caseId) ?? '');
    }
    const drafts = blindReviewTasteDraftsV1({
      key, results: syntheticResults(sheet, 3), cases: card.results, renderModel: 'shipped-renderer',
    });
    for (const draft of drafts) {
      expect(digestToBoard.get(draft.chosen.specDigest)).toBe(digestToBoard.get(draft.rejected.specDigest));
    }
  });
});

describe('blind review honesty', () => {
  it('never claims a review has been run', async () => {
    const { sheet } = await sheetFor();
    const html = renderBlindReviewIndexHtmlV1(sheet, (entry) => `${entry.sheetId}.bmp`);
    for (const forbidden of ['senior-designer quality', 'proven', 'validated by designers']) {
      expect(html.toLowerCase()).not.toContain(forbidden.toLowerCase());
    }
  });

  it('drops candidates with no pixels rather than showing a reviewer a blank', async () => {
    const card = await scorecard();
    const refused: readonly LabCaseResultV1[] = card.results.filter((result) => result.outcome.status !== 'scored');
    expect(refused.length).toBeGreaterThan(0);
    const { sheet } = await sheetFor();
    expect(sheet.entries).toHaveLength(card.results.filter((result) => result.sample !== null).length);
  });
});
