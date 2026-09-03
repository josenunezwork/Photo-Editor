import { describe, expect, it } from 'vitest';

import { parseDesignCandidateSpecV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import { DESIGN_EVALUATOR_IDS_V1 } from '@/lib/automation/studio/evaluators/evaluatorPort';
import { DESIGN_METRIC_CAVEATS_V1 } from '@/lib/automation/studio/evaluators/designEvaluation';
import { LAB_SUPPORTED_BLEND_MODES_V1 } from './labRaster';
import {
  buildDesignLabCorpusV1, designLabCasesV1, LAB_AWKWARDNESS_IDS_V1,
  LAB_DELIVERABLE_RULES_V1, LAB_LAYOUT_IDS_V1,
} from './labCorpus';
import { assertLabCandidateSourceV1, labCorpusSourceV1 } from './labCouncilSeam';
import {
  assessDesignLabRunV1, LAB_QUALITY_FLOORS_V1, LAB_SCORECARD_HEADER_V1,
  renderDesignLabScorecardV1, runDesignLabV1, type LabScorecardV1,
} from './labScorecard';

/**
 * One run, shared. The corpus takes about a second; running it once per
 * assertion would make this file the slowest in the suite for no extra
 * information. Determinism is asserted explicitly below, with a second run.
 */
let cached: LabScorecardV1 | null = null;
async function scorecard(): Promise<LabScorecardV1> {
  cached = cached ?? await runDesignLabV1();
  return cached;
}

describe('design-eval corpus', () => {
  it('carries at least thirty cases across every deliverable class', () => {
    const boards = buildDesignLabCorpusV1();
    const cases = designLabCasesV1(boards);
    expect(cases.length).toBeGreaterThanOrEqual(30);
    expect(new Set(cases.map((entry) => entry.id)).size).toBe(cases.length);
    const classes = new Set(boards.map((board) => board.deliverable));
    for (const klass of Object.keys(LAB_DELIVERABLE_RULES_V1)) expect(classes).toContain(klass);
    for (const board of boards) expect(board.cases.length).toBe(LAB_LAYOUT_IDS_V1.length);
  });

  it('carries the awkward cases on purpose, each represented', () => {
    const covered = new Set(buildDesignLabCorpusV1().flatMap((board) => [...board.awkwardness]));
    // The five the lane was asked for. `tiny-body-size` and
    // `unmodelled-brand-font` ride along on one board and are not required here.
    for (const id of ['very-long-copy', 'one-colour-brand', 'contradictory-references', 'no-image', 'copy-cannot-fit'] as const) {
      expect(covered, `missing awkward case ${id}`).toContain(id);
    }
    for (const id of covered) expect(LAB_AWKWARDNESS_IDS_V1).toContain(id);
  });

  it('is admitted whole by the shipped grammar', () => {
    for (const entry of designLabCasesV1(buildDesignLabCorpusV1())) {
      // A case the parser refuses is a corpus bug, not a finding: it would show
      // up in the scorecard as `unparsed` and quietly shrink the measured set.
      expect(parseDesignCandidateSpecV2(entry.spec), `${entry.id} is not a valid V2 spec`).not.toBeNull();
    }
  });

  it('only authors blend modes the lab can composite faithfully', () => {
    for (const entry of designLabCasesV1(buildDesignLabCorpusV1())) {
      const spec = parseDesignCandidateSpecV2(entry.spec)!;
      for (const element of spec.elements) {
        if (element.kind !== 'image' && element.kind !== 'shape') continue;
        expect(LAB_SUPPORTED_BLEND_MODES_V1, `${entry.id}/${element.id}`).toContain(element.blend);
      }
    }
  });

  it('hands the same boards back on every call', () => {
    const check = assertLabCandidateSourceV1(labCorpusSourceV1());
    expect(check.ok, check.ok ? '' : check.reason).toBe(true);
    if (check.ok) expect(check.caseCount).toBeGreaterThanOrEqual(30);
  });
});

describe('design-eval scorecard', () => {
  it('scores most of the corpus and refuses the rest for stated reasons', async () => {
    const card = await scorecard();
    expect(card.caseCount).toBeGreaterThanOrEqual(30);
    expect(card.unparsedCount).toBe(0);
    expect(card.scoredCount).toBeGreaterThan(0);
    // The one-colour-brand and no-kit boards ask the compiler for slots that do
    // not exist. A corpus with a zero refusal rate has stopped testing refusal.
    expect(card.compileRefusedCount).toBeGreaterThan(0);
    expect(card.renderRefusedCount).toBe(0);
    expect(card.scoredCount + card.compileRefusedCount + card.renderRefusedCount + card.unparsedCount)
      .toBe(card.caseCount);
  });

  it('never reports a pass rate for an evaluator that measured nothing', async () => {
    const card = await scorecard();
    expect(card.evaluatorStats.map((stat) => stat.evaluator)).toEqual([...DESIGN_EVALUATOR_IDS_V1]);
    for (const stat of card.evaluatorStats) {
      if (stat.findingCount === 0) {
        // Null, not zero and not 100%: "measured nothing" and "found nothing
        // wrong" are different facts and must stay different numbers.
        expect(stat.passRateBp, stat.evaluator).toBeNull();
      } else {
        expect(stat.passRateBp).toBe(Math.round((stat.passCount / stat.findingCount) * 10_000));
      }
      expect(stat.passCount + stat.advisoryCount + stat.concernCount + stat.blockerCount)
        .toBe(stat.findingCount);
    }
    // The two DT3 has not implemented are marked as such, not shown as silent.
    expect(card.evaluatorStats.filter((stat) => stat.pending).map((stat) => stat.evaluator).sort())
      .toEqual(['copy-fit', 'typography']);
  });

  it('measures adherence and distinctness over real work', async () => {
    const card = await scorecard();
    expect(card.findingCount).toBeGreaterThan(100);
    expect(card.passCount).toBeGreaterThan(0);
    // Both directions present: a corpus with no failures cannot detect a
    // regression, and one with no passes cannot detect an improvement.
    expect(card.passCount).toBeLessThan(card.findingCount);
    expect(card.totalPairs).toBeGreaterThan(0);
    expect(card.distinctPairs).toBeGreaterThan(0);
    expect(card.boardsAssessed).toBeGreaterThan(0);
  });

  it('holds its own absolute quality floors', async () => {
    const verdict = assessDesignLabRunV1(await scorecard());
    expect(verdict.reasons).toEqual([]);
    expect(verdict.ok).toBe(true);
  });

  it('fails a run whose distinctness collapses even at total adherence', async () => {
    const card = await scorecard();
    // The reward-hacking direction the evaluators cannot see about themselves:
    // every finding a pass, every candidate a variation of one composition.
    const collapsed: LabScorecardV1 = {
      ...card,
      passCount: card.findingCount,
      advisoryCount: 0,
      concernCount: 0,
      blockerCount: 0,
      distinctPairs: 0,
      fullyDistinctBoards: 0,
    };
    const verdict = assessDesignLabRunV1(collapsed);
    expect(verdict.ok).toBe(false);
    expect(verdict.reasons.join(' ')).toContain('distinctness collapsed');
  });

  it('fails a run that fills up with structurally degenerate candidates', async () => {
    const card = await scorecard();
    const ceiling = Math.ceil((LAB_QUALITY_FLOORS_V1.maxDegenerateShareBp / 10_000) * card.scoredCount);
    const degenerate: LabScorecardV1 = { ...card, degenerateCount: ceiling + 1 };
    const verdict = assessDesignLabRunV1(degenerate);
    expect(verdict.ok).toBe(false);
    expect(verdict.reasons.join(' ')).toContain('degenerate');
  });

  it('fails a run that measured nothing rather than calling it clean', async () => {
    const card = await scorecard();
    const empty: LabScorecardV1 = {
      ...card, scoredCount: 0, totalPairs: 0, distinctPairs: 0, ordinaryScoredCount: 0,
    };
    const verdict = assessDesignLabRunV1(empty);
    expect(verdict.ok).toBe(false);
    expect(verdict.reasons.length).toBeGreaterThanOrEqual(2);
  });

  it('is deterministic: two runs of the corpus produce identical metrics', async () => {
    const first = await runDesignLabV1();
    const second = await runDesignLabV1();
    expect(second.corpusDigest).toBe(first.corpusDigest);
    // Metrics compared whole, in order: a determinism check that compared only a
    // digest would pass on a run that had silently reordered its own output.
    expect(second.metrics).toEqual(first.metrics);
    expect(second.evaluatorStats).toEqual(first.evaluatorStats);
    expect(renderDesignLabScorecardV1(second)).toEqual(renderDesignLabScorecardV1(first));
    for (let index = 0; index < first.results.length; index += 1) {
      const left = first.results[index]!;
      const right = second.results[index]!;
      expect(right.caseId).toBe(left.caseId);
      expect(right.outcome).toEqual(left.outcome);
      expect(right.findings).toEqual(left.findings);
      expect(right.deliverableFailures).toEqual(left.deliverableFailures);
    }
  });

  it('states what it cannot prove in its own header', () => {
    const header = LAB_SCORECARD_HEADER_V1.join('\n');
    expect(header).toContain('WHAT THIS CANNOT PROVE');
    expect(header).toContain('does not claim senior-designer quality');
    // The three limitations that bound every number: hand-authored specs, a
    // modelled font, and an unrendered treatment layer.
    expect(header).toContain('hand-authored');
    expect(header).toContain('stem-coverage model');
    expect(header).toContain('treatment');
  });

  it('prints adherence beside distinctness, never adherence alone', async () => {
    const printed = renderDesignLabScorecardV1(await scorecard()).join('\n');
    expect(printed).toContain('ADHERENCE AND DISTINCTNESS');
    expect(printed).toContain('adherence alone is gameable');
    expect(printed).toContain('degenerate candidates');
    expect(printed).toContain('NOT DISCRIMINATING');
  });

  /**
   * The floored evaluator is the one most likely to be misread.
   *
   * `small-size-legibility` sits at 0% on this corpus, and a reader who is not
   * told the method concludes the corpus is illegible. It is not: the metric is
   * contrast retained after 4x and 8x box downsampling, and the lab paints
   * glyphs as sparse coverage bars, which lose far more under a box average
   * than a letterform does. So every caveated metric the run PRODUCED must
   * carry DT3's own method note.
   */
  it('prints DT3\'s method caveat for every caveated metric it actually produced', async () => {
    const card = await scorecard();
    const printed = renderDesignLabScorecardV1(card).join('\n');
    const produced = new Set(card.evaluatorStats.flatMap((stat) => stat.metrics));
    // Guard the guard: if the run produced no caveated metric, the assertions
    // below would pass over an empty set and prove nothing.
    const caveated = Object.keys(DESIGN_METRIC_CAVEATS_V1).filter((metric) => produced.has(metric as never));
    expect(caveated.length).toBeGreaterThan(0);
    expect(printed).toContain('METHOD CAVEATS');
    for (const metric of caveated) {
      expect(printed).toContain(DESIGN_METRIC_CAVEATS_V1[metric as never]!);
    }
    // And nothing is described that this run did not measure.
    for (const [metric, caveat] of Object.entries(DESIGN_METRIC_CAVEATS_V1)) {
      if (!produced.has(metric as never)) expect(printed).not.toContain(caveat!);
    }
  });

  /**
   * `metrics` must be what the evaluator EMITTED, not what it may emit. A stat
   * claiming a metric it produced no finding for would put a method caveat on
   * the scorecard for a measurement this run never made.
   */
  it('reports each evaluator\'s emitted metrics from its own findings', async () => {
    const card = await scorecard();
    for (const stat of card.evaluatorStats) {
      const fromFindings = new Set(
        card.results.flatMap((result) => result.findings)
          .filter((finding) => finding.evaluator === stat.evaluator)
          .map((finding) => finding.metric),
      );
      expect([...stat.metrics].sort()).toEqual([...fromFindings].sort());
      if (stat.findingCount === 0) expect(stat.metrics).toEqual([]);
    }
    // At least one evaluator must have emitted something, or the loop above is
    // asserting that a list of empty lists equals a list of empty lists.
    expect(card.evaluatorStats.some((stat) => stat.metrics.length > 0)).toBe(true);
  });
});
