import { expect, it } from 'vitest';
import type { CalibrationOutput } from './calibrationData';
import type { CheckLabel } from './calibrationJudge';
import type { CalibrationVote } from './rejudge';
import { verifierConsensus, type BoundedVerifierPrediction } from './verifierConsensus';

const task: CalibrationOutput['task'] = {
  id: 'badge', category: 'old-badge', status: 'frontier', photoPaths: ['source.png'], approvedArea: 'engine-finds-it',
  cropBoxes: [], paidCallCap: 0, prompt: 'Remove the corner badge. Keep the product unchanged.',
  rubric: [{ id: 'badge-removed', check: 'The old badge is gone.' }],
};

function draft(index: number, pixels = `pixels-${index}`): CalibrationOutput {
  return {
    id: String(index), archive: 0, runKey: String(index), task, pixels, ready: true, savedPass: true, savedTonePass: null,
    assets: { source: { path: '/dev/source', sha256: 'source' }, result: { path: '/dev/result', sha256: 'result' } },
  };
}

function votesFor(output: CalibrationOutput, sol: CheckLabel, gemini: CheckLabel, claude?: CheckLabel): CalibrationVote[] {
  const labels = { 'codex-cli': sol, 'agy-cli': gemini, 'claude-cli': claude };
  return (['codex-cli', 'agy-cli', 'claude-cli'] as const).flatMap(family => {
    const label = labels[family];
    return label === undefined ? [] : [1, 2, 3].map(repeat => ({
      family, repeat, outputId: output.id, phase: 'rejudge' as const, durationMs: 1, error: null,
      checks: [{ id: 'badge-removed', label, reason: 'Visible evidence.' }],
    }));
  });
}

it('excludes family disagreements and counts missing and unclear predictions against agreement', () => {
  const drafts = Array.from({ length: 24 }, (_, index) => draft(index));
  const duplicate = draft(24, drafts[0]!.pixels);
  const votes = [
    ...drafts.flatMap((output, index) => votesFor(output, index === 22 ? 'fail' : 'pass', index === 23 ? 'fail' : 'pass')),
    ...votesFor(duplicate, 'pass', 'pass'),
  ];
  const predictions = new Map(drafts.map((output, index): [string, BoundedVerifierPrediction] => [output.pixels, {
    admitted: true, checks: index === 20 ? {} : { 'badge-removed': index === 21 ? 'unclear' : index >= 18 ? 'fail' : 'pass' },
  }]));
  const result = verifierConsensus([...drafts, duplicate], votes, predictions);
  expect(result.archive).toMatchObject({ eligible: 25, archivedChecks: 25, archivedContested: 2 });
  expect(result.drafts).toMatchObject({ total: 24, admitted: 24, complete: 0 });
  expect(result.readySummary).toMatchObject({
    consensusDrafts: 22,
    consensusPass: 22,
    consensusFail: 0,
    baseline: { ready: 22, passing: 22, falseAccept: 0, precision: 1, falseAcceptRate: 0 },
    verifierAllPass: { ready: 0, passing: 0, falseAccept: 0, precision: null, falseAcceptRate: null },
  });
  expect(result.checks.find(check => check.key === 'badge/badge-removed')).toMatchObject({
    total: 24, contested: 2, consensus: 22, matched: 18, unclear: 1, missing: 1, falseFail: 2, eligible: false,
  });
  // Primitive x layer kind calibration maps badge-removed -> edit-effect / patch-inpaint (all pass refs -> unmeasured defect recall -> advisory).
  expect(result.primitiveCalibration.overall.find(row => row.primitive === 'edit-effect')).toMatchObject({
    consensus: 22, passReference: 22, failReference: 0, tn: 18, fp: 2, gating: false,
  });
  expect(result.primitiveCalibration.byLayerKind.find(row => row.primitive === 'edit-effect' && row.layerKind === 'patch-inpaint')).toMatchObject({
    consensus: 22, gating: false,
  });
  predictions.set(drafts[18]!.pixels, {
    admitted: true,
    checks: { 'badge-removed': 'pass', 'locker-unchanged': 'pass', 'background-clean': 'pass' },
  });
  const calibrated = verifierConsensus([...drafts, duplicate], votes, predictions);
  expect(calibrated.calibration).toEqual({
    'badge/badge-removed': { matched: 19, consensus: 22 },
  });
  expect(calibrated.readySummary.verifierAllPass).toEqual({
    ready: 1, passing: 1, falseAccept: 0, precision: 1, falseAcceptRate: 0,
  });
});

it('requires all configured families and excludes conflicting repeat receipts for the same draft', () => {
  const a = draft(1);
  const b = draft(2, a.pixels);
  const votes = [...votesFor(a, 'pass', 'pass', 'fail'), ...votesFor(b, 'fail', 'fail')];
  const prediction = new Map([[a.pixels, { admitted: true, checks: { 'badge-removed': 'pass' as const } }]]);
  const two = verifierConsensus([a, b], votes, prediction);
  expect(two.checks.find(check => check.key === 'badge/badge-removed')).toMatchObject({ contested: 1, consensus: 0 });
  const three = verifierConsensus([a, b], votes, prediction, ['codex-cli', 'agy-cli', 'claude-cli']);
  expect(three.archive).toMatchObject({ eligible: 1, total: 2, archivedContested: 1 });
});
