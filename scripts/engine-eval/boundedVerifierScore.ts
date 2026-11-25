import { checkType } from './labelPack';
import type { EvalReportTrial } from './report';
import { compareRubricScores, scoreRubricReceipts } from './score';
import type { RecordedPlannerTurn } from './types';

// Two-family archival disagreement is at most 15% for these rubric types.
const uncontestedTypes = new Set([
  'badge removal', 'composite integration', 'dimensions', 'dimensions and background', 'framing',
  'glass appearance', 'interior realism', 'product and people preservation', 'product preservation', 'sharpness',
]);

function tokenCount(turns: readonly RecordedPlannerTurn[]): number | null {
  return turns.every(turn => turn.usage)
    ? turns.reduce((total, turn) => total + turn.usage!.inputTokens + turn.usage!.outputTokens, 0)
    : null;
}

function uncontestedRows(trials: readonly EvalReportTrial[]) {
  return trials.flatMap(({ item, record }) => {
    const task = item.task;
    const rubric = task.rubric.filter(check => uncontestedTypes.has(checkType(task, check.id)));
    return rubric.length ? [{ item: { ...item, task: { ...task, rubric } }, record }] : [];
  });
}

export function summarizeBoundedVerifierScore(
  trials: readonly EvalReportTrial[], main: readonly EvalReportTrial[],
) {
  const eligible = uncontestedRows(trials);
  const ready = eligible.filter(({ record }) => record?.finalPhase === 'ready' && record.resultFile && !record.modelRefusal);
  const withVerdicts = ready.filter(({ item, record }) => record?.judge?.error === null
    && item.task.rubric.every(check => record.judge!.checks.some(verdict => verdict.id === check.id)));
  const passing = withVerdicts.filter(({ item, record }) =>
    item.task.rubric.every(check => record?.judge?.checks.find(verdict => verdict.id === check.id)?.pass)).length;
  const allReady = trials.filter(({ record }) => record?.finalPhase === 'ready' && record.resultFile && !record.modelRefusal);
  const allReadyJudged = allReady.filter(({ item, record }) => record?.judge?.error === null
    && item.task.rubric.every(check => record.judge!.checks.some(verdict => verdict.id === check.id)));
  const allReadyPassing = allReadyJudged.filter(({ item, record }) =>
    item.task.rubric.every(check => record?.judge?.checks.find(verdict => verdict.id === check.id)?.pass)).length;
  const baseline = scoreRubricReceipts(uncontestedRows(main));
  const candidate = scoreRubricReceipts(eligible);
  const families = [...new Set(eligible.map(row => row.item.task.category))].sort().map(family => ({
    family,
    cohorts: compareRubricScores(eligible.filter(row => row.item.task.category === family).map(row => row.item), baseline, candidate, false)
      .map(({ cohort, planned, matched, allRequests }) => ({ cohort, planned, matched, allRequests })),
  }));
  const glass = trials.flatMap(({ record }) => record?.terminalReason === 'glass-pane-limit' ? [record] : []);
  const glassTokens = glass.flatMap(record => tokenCount(record.plannerTurns) ?? []);
  const turns = trials.flatMap(({ record }) => record?.plannerTurns.filter(turn => turn.boundedVerification) ?? []);
  return {
    ready: { eligible: ready.length, judged: withVerdicts.length, passing, precision: withVerdicts.length ? passing / withVerdicts.length : null },
    allChecksReady: { ready: allReady.length, judged: allReadyJudged.length, passing: allReadyPassing, precision: allReadyJudged.length ? allReadyPassing / allReadyJudged.length : null },
    families,
    glass: {
      stopped: glass.length,
      maximumMs: glass.length ? Math.max(...glass.map(record => record.totalMs)) : null,
      maximumTokens: glassTokens.length > 0 && glassTokens.length === glass.length ? Math.max(...glassTokens) : null,
    },
    verifier: {
      attempted: turns.length, answered: turns.filter(turn => turn.proposalKind === 'verification').length,
      totalMs: turns.reduce((sum, turn) => sum + turn.durationMs, 0), tokens: tokenCount(turns),
    },
  };
}
