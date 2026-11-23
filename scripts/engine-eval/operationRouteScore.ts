import type { EvalReportTrial } from './report';
import { compareRubricScores, scoreRubricReceipts, type RubricObservation } from './score';
import type { EvalTaskRunRecord } from './types';

function median(values: number[]) {
  values.sort((a, b) => a - b);
  const low = values[Math.floor((values.length - 1) / 2)];
  const high = values[Math.floor(values.length / 2)];
  return low === undefined || high === undefined ? null : (low + high) / 2;
}

function engineTokens(record: EvalTaskRunRecord) {
  return record.plannerTurns.every(turn => turn.usage)
    ? record.plannerTurns.reduce((total, turn) => total + turn.usage!.inputTokens + turn.usage!.outputTokens, 0) : null;
}

function resources(rows: readonly EvalReportTrial[]) {
  const records = rows.flatMap(row => row.record ?? []);
  const drafts = records.flatMap(row => row.firstDraftMs ?? []);
  const ready = records.flatMap(row => row.finalMs ?? []);
  const total = records.map(row => row.totalMs);
  const tokens = records.flatMap(record => engineTokens(record) ?? []);
  return {
    measuredFirstDraft: drafts.length, medianFirstDraftMs: median(drafts),
    measuredTimeToReady: ready.length, medianTimeToReadyMs: median(ready), medianTotalMs: median(total),
    measuredEngineTokens: tokens.length, medianEngineTokens: median(tokens),
  };
}

function measuredReview(rows: readonly EvalReportTrial[], scores: ReadonlyMap<string, RubricObservation>, route: 'typed' | 'device-framing') {
  const routed = rows.filter(row => row.record?.candidates?.some(candidate => candidate.measuredRoute === route));
  const reviewed = routed.flatMap(({ record }) => {
    const ids = new Set(record!.candidates.filter(candidate => candidate.measuredRoute === route).map(candidate => candidate.id));
    const review = record!.plannerTurns.find(turn => turn.role === 'critic' && turn.reviewedCandidateIds?.some(id => ids.has(id)));
    return review ?? [];
  });
  const ready = routed.filter(({ record }) => record!.finalPhase === 'ready'
    && record!.candidates.some(candidate => candidate.id === record!.selectedCandidateId
      && candidate.measuredRoute === route && candidate.review === 'accepted'));
  const judged = ready.filter(row => scores.get(row.item.runKey)?.judged);
  const judgePass = judged.filter(row => scores.get(row.item.runKey)?.pass).length;
  return {
    routed: routed.length, reviewed: reviewed.length, ready: ready.length, judgedReady: judged.length, judgePass,
    readyPrecision: judged.length ? judgePass / judged.length : null,
    medianCriticMs: median(reviewed.map(turn => turn.durationMs)),
    medianCriticTokens: median(reviewed.flatMap(turn => turn.usage ? [turn.usage.inputTokens + turn.usage.outputTokens] : [])),
    resources: resources(routed),
  };
}

export function summarizeOperationRouteScore(
  rows: readonly EvalReportTrial[], main: readonly EvalReportTrial[], mainScores: ReadonlyMap<string, RubricObservation> | undefined,
) {
  const records = rows.flatMap(row => row.record ?? []);
  const covered = rows.filter(row => row.record?.operationRoute?.route === 'measured');
  const candidateScores = scoreRubricReceipts(rows);
  const matched = covered.filter(row => candidateScores.get(row.item.runKey)?.delivered && mainScores?.get(row.item.runKey)?.delivered);
  const matchedKeys = new Set(matched.map(row => row.item.runKey));
  const keys = new Set(covered.map(row => row.item.runKey));
  const comparison = mainScores ? compareRubricScores(covered.map(row => row.item), mainScores, candidateScores) : undefined;
  const family = [...new Set(rows.map(row => row.item.task.category))].map(name => {
    const candidate = covered.filter(row => row.item.task.category === name);
    const matchedKeys = new Set(candidate.map(row => row.item.runKey));
    const matchedMain = main.filter(row => matchedKeys.has(row.item.runKey));
    return { family: name, planned: rows.filter(row => row.item.task.category === name).length,
      covered: candidate.length, candidate: resources(candidate), main: resources(matchedMain),
      ...(mainScores ? { rubric: compareRubricScores(candidate.map(row => row.item), mainScores, candidateScores, false) } : {}) };
  });
  const operations = ['frame', 'straighten', 'replace-background', 'adjust-tone-colour', 'remove-corner-mark', 'replace-logo', 'upscale', 'remove-mark'];
  const agreement = Object.fromEntries(operations.map(operation => {
    const trials = covered.filter(row => row.record?.operationRoute?.operations.includes(operation));
    const judged = trials.filter(row => candidateScores.get(row.item.runKey)?.judged);
    const judgePass = judged.filter(row => candidateScores.get(row.item.runKey)?.pass).length;
    return [operation, { measuredPass: trials.length, judged: judged.length, judgePass, agreement: judged.length ? judgePass / judged.length : null }];
  }));
  const fallThrough = records.filter(record => record.operationRoute?.route === 'fall-through');
  const overhead = fallThrough.flatMap(row => row.plannerTurns.filter(turn => turn.typedPlan));
  const removal = records.filter(record => record.category === 'mark-removal');
  const methods = ['clean-sample-fill', 'unmix', 'lama', 'fallback'];
  return {
    planned: rows.length, recorded: records.length, measured: covered.length,
    device: records.filter(row => row.operationRoute?.route === 'device').length,
    cannot: records.filter(row => row.operationRoute?.route === 'cannot').length,
    fallThrough: fallThrough.length,
    fallThroughWithPlan: fallThrough.filter(row => row.plannerTurns.some(turn => turn.typedPlan)).length,
    fallThroughPlanMedianMs: median(overhead.map(turn => turn.durationMs)),
    fallThroughPlanMedianTokens: median(overhead.flatMap(turn => turn.usage ? [turn.usage.inputTokens + turn.usage.outputTokens] : [])),
    coveredRubric: comparison,
    coveredTiming: { candidate: resources(covered), main: resources(main.filter(row => keys.has(row.item.runKey))) },
    matchedTiming: { candidate: resources(matched), main: resources(main.filter(row => matchedKeys.has(row.item.runKey))) },
    measuredReview: { typed: measuredReview(rows, candidateScores, 'typed'), deviceFraming: measuredReview(rows, candidateScores, 'device-framing') },
    family, agreement,
    removalMethods: Object.fromEntries(methods.map(method => [method, removal.filter(row => (row.operationRoute?.removal ?? 'fallback') === method).length])),
  };
}
