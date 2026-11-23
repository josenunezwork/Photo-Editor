import { checkType } from './labelPack';
import type { CheckLabel } from './calibrationJudge';
import type { EvalReportTrial } from './report';
import { compareRubricScores, scoreRubricReceipts, type RubricObservation } from './score';

export type FamilyLabels = readonly [sol: CheckLabel | null, gemini: CheckLabel | null];
type ReadLabels = (trial: EvalReportTrial, checkId: string) => FamilyLabels;
type CheckOutcome = 'pass' | 'fail' | 'nondelivery' | 'contested' | 'uncertain' | 'missing';

export function receiptFamilyLabels({ record }: EvalReportTrial, checkId: string): FamilyLabels {
  const evidence = record?.judge?.error === null ? record.judge.candidateEvidence : undefined;
  return [
    evidence?.sol?.checks.find(check => check.id === checkId)?.label ?? null,
    evidence?.gemini?.checks.find(check => check.id === checkId)?.label ?? null,
  ];
}

function outcome(trial: EvalReportTrial, checkId: string, readLabels: ReadLabels): CheckOutcome {
  const { record } = trial;
  if (record && (!record.resultFile || record.modelRefusal)) return 'nondelivery';
  const [sol, gemini] = readLabels(trial, checkId);
  if (sol === null || gemini === null) return 'missing';
  if (sol !== gemini) return 'contested';
  return sol;
}

const unavailable = (value: CheckOutcome) => value === 'contested' || value === 'uncertain' || value === 'missing';

function toObservation(values: readonly CheckOutcome[], original: RubricObservation): RubricObservation {
  const passes = values.filter(value => value === 'pass').length;
  return { ...original, judged: original.delivered && !values.includes('nondelivery'), rubric: passes / values.length, pass: passes === values.length };
}

function coverageRow() {
  return {
    scheduled: 0, scored: 0, contested: 0, uncertain: 0, missing: 0,
    baselinePass: 0, candidatePass: 0,
  };
}

export function compareAgreedChecks(
  before: readonly EvalReportTrial[], after: readonly EvalReportTrial[],
  beforeLabels: ReadLabels = receiptFamilyLabels, afterLabels: ReadLabels = receiptFamilyLabels,
) {
  const baseline = scoreRubricReceipts(before);
  const candidate = scoreRubricReceipts(after);
  const baselineTrials = new Map(before.map(trial => [trial.item.runKey, trial]));
  const items = [...new Map([...before, ...after].map(({ item }) => [item.runKey, item])).values()];
  const agreedBaseline = new Map<string, RubricObservation>();
  const agreedCandidate = new Map<string, RubricObservation>();
  const dualBaseline = new Map<string, RubricObservation>();
  const dualCandidate = new Map<string, RubricObservation>();
  const byType = new Map<string, ReturnType<typeof coverageRow>>();
  const coverage = coverageRow();
  const contestedChecks: { runKey: string; checkId: string; type: string; baseline: CheckOutcome; candidate: CheckOutcome }[] = [];
  let pairs = 0;
  for (const candidateTrial of after) {
    const { task, runKey } = candidateTrial.item;
    const baselineTrial = baselineTrials.get(runKey);
    const registeredA = baseline.get(runKey);
    const registeredB = candidate.get(runKey);
    if (!baselineTrial || !registeredA || !registeredB) continue;
    pairs++;
    const outcomes = task.rubric.map(({ id }) => {
      const a = outcome(baselineTrial, id, beforeLabels);
      const b = outcome(candidateTrial, id, afterLabels);
      const type = checkType(task, id);
      if (a === 'contested' || b === 'contested') {
        contestedChecks.push({ runKey, checkId: id, type, baseline: a, candidate: b });
      }
      const row = byType.get(type) ?? coverageRow();
      byType.set(type, row);
      for (const counts of [coverage, row]) {
        counts.scheduled++;
        counts.contested += Number(a === 'contested' || b === 'contested');
        counts.uncertain += Number(a === 'uncertain' || b === 'uncertain');
        counts.missing += Number(a === 'missing' || b === 'missing');
        if (unavailable(a) || unavailable(b)) continue;
        counts.scored++;
        counts.baselinePass += Number(a === 'pass');
        counts.candidatePass += Number(b === 'pass');
      }
      return { a, b };
    });
    if (outcomes.every(({ a, b }) => a !== 'missing' && b !== 'missing')) {
      dualBaseline.set(runKey, toObservation(outcomes.map(({ a }) => a), registeredA));
      dualCandidate.set(runKey, toObservation(outcomes.map(({ b }) => b), registeredB));
    }
    // Both arms use the same check ids, so a disagreement cannot change only one denominator.
    const agreed = outcomes.filter(({ a, b }) => !unavailable(a) && !unavailable(b));
    if (!agreed.length) continue;
    agreedBaseline.set(runKey, toObservation(agreed.map(({ a }) => a), registeredA));
    agreedCandidate.set(runKey, toObservation(agreed.map(({ b }) => b), registeredB));
  }
  const sameTrials = items.filter(item => agreedBaseline.has(item.runKey) && dualBaseline.has(item.runKey));
  return {
    pairs,
    coverage,
    advisoryByType: Object.fromEntries([...byType].sort(([a], [b]) => a.localeCompare(b))),
    contestedChecks,
    registered: compareRubricScores(items, baseline, candidate, false),
    agreed: compareRubricScores(items, agreedBaseline, agreedCandidate, false),
    matchedSupport: {
      registered: compareRubricScores(sameTrials, baseline, candidate, false),
      twoFamilyFull: compareRubricScores(sameTrials, dualBaseline, dualCandidate, false),
      agreed: compareRubricScores(sameTrials, agreedBaseline, agreedCandidate, false),
    },
  };
}
