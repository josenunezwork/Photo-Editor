import type { GeneralImageLocalSkillKind } from '@/lib/automation/generalImage/operationRegistry';
import type { EvalReportTrial } from './report';
import { compareRubricScores, scoreRubricReceipts, type RubricObservation } from './score';
import type { EvalTaskDefinition, EvalTaskRunRecord, JudgeResult, RecordedCandidate } from './types';

const LOCAL_SKILL_FAMILIES = {
  'recolor-surface': 'color-variant',
  'ground-composite': 'composite',
  'cutout-background': 'background',
  'masked-tone': 'exposure',
} as const satisfies Record<GeneralImageLocalSkillKind, EvalTaskDefinition['category']>;

export function localSkillJudgeAgreement(votes: readonly JudgeResult['candidateEvidence'][]) {
  let shared = 0;
  let agree = 0;
  let uncertain = 0;
  for (const evidence of votes) {
    const gemini = new Map(evidence?.gemini?.checks.map(check => [check.id, check.label]));
    for (const { id, label } of evidence?.sol?.checks ?? []) {
      const other = gemini.get(id);
      if (other === undefined) continue;
      shared += 1;
      agree += Number(other === label);
      uncertain += Number(other === 'uncertain' || label === 'uncertain');
    }
  }
  return { shared, agree, uncertain, rate: shared > 0 ? agree / shared : null };
}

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

function measuredReview(rows: readonly EvalReportTrial[], scores: ReadonlyMap<string, RubricObservation>, route: NonNullable<RecordedCandidate['measuredRoute']>) {
  const routed = rows.filter(row => row.record?.candidates?.some(candidate => candidate.measuredRoute === route));
  const reviewed = routed.flatMap(({ record }) => {
    const ids = new Set(record!.candidates.filter(candidate => candidate.measuredRoute === route).map(candidate => candidate.id));
    const review = record!.plannerTurns.find(turn => turn.role === 'critic' && turn.reviewedCandidateIds?.some(id => ids.has(id)));
    return review ?? [];
  });
  const delivered = routed.filter(({ record }) => Boolean(record?.resultFile && !record.modelRefusal));
  const ready = routed.filter(({ record }) => record!.finalPhase === 'ready'
    && record!.candidates.some(candidate => candidate.id === record!.selectedCandidateId
      && candidate.measuredRoute === route && candidate.review === 'accepted'));
  const judged = ready.filter(row => scores.get(row.item.runKey)?.judged);
  const judgePass = judged.filter(row => scores.get(row.item.runKey)?.pass).length;
  return {
    routed: routed.length, delivered: delivered.length, reviewed: reviewed.length, ready: ready.length, judgedReady: judged.length, judgePass,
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
  const localSkills = Object.fromEntries(Object.entries(LOCAL_SKILL_FAMILIES).map(([skill, family]) => {
    const proposed = rows.filter(row => row.record?.plannerTurns.some(turn => turn.operations?.includes(skill)));
    const selected = covered.filter(row => row.record?.operationRoute?.operations.includes(skill));
    const familyRows = rows.filter(row => row.item.task.category === family);
    const selectedKeys = new Set(selected.map(row => row.item.runKey));
    const mainDelivered = main.filter(row => selectedKeys.has(row.item.runKey) && row.record?.resultFile && !row.record.modelRefusal);
    const deliveredKeys = new Set(mainDelivered.map(row => row.item.runKey));
    const resourcesCandidate = selected.filter(row => deliveredKeys.has(row.item.runKey) && row.record?.resultFile && !row.record.modelRefusal);
    const matchedKeys = new Set(resourcesCandidate.map(row => row.item.runKey));
    return [skill, {
      family, proposed: proposed.length, selected: selected.length,
      delivered: selected.filter(row => row.record?.resultFile && !row.record.modelRefusal).length,
      judgeAgreement: localSkillJudgeAgreement(selected.map(row => row.record?.judge?.candidateEvidence)),
      matchedDraftResources: { candidate: resources(resourcesCandidate), main: resources(mainDelivered.filter(row => matchedKeys.has(row.item.runKey))) },
      ...(mainScores ? { familyRubric: compareRubricScores(familyRows.map(row => row.item), mainScores, candidateScores, false) } : {}),
    }];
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
    measuredReview: {
      typed: measuredReview(rows, candidateScores, 'typed'),
      deviceFraming: measuredReview(rows, candidateScores, 'device-framing'),
      deviceBackground: measuredReview(rows, candidateScores, 'device-background'),
    },
    family, agreement, localSkills,
    removalMethods: Object.fromEntries(methods.map(method => [method, removal.filter(row => (row.operationRoute?.removal ?? 'fallback') === method).length])),
  };
}
