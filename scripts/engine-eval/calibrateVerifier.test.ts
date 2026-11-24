import { describe, expect, it } from 'vitest';
import { digest, type CalibrationOutput } from './calibrationData';
import { JUDGE_FAMILIES, type CheckLabel } from './calibrationJudge';
import { calibrateVerifier, parseVerifierPredictions } from './calibrateVerifier';
import type { CalibrationVote } from './rejudge';

const task: CalibrationOutput['task'] = {
  id: 'sample', status: 'frontier', category: 'old-badge', photoPaths: ['source.png'], approvedArea: 'engine-finds-it',
  cropBoxes: [], preservationCrops: [], paidCallCap: 0, notes: '', prompt: 'Remove the badge.',
  rubric: [{ id: 'badge-removed', check: 'The badge is gone.' }],
};
const output: CalibrationOutput = {
  id: 'one', archive: 0, runKey: 'one', task, ready: true, savedPass: true, savedTonePass: null,
  pixels: 'a'.repeat(64), assets: { source: { path: '/dev/source', sha256: 'source' }, result: { path: '/dev/result', sha256: 'result' } },
};
const prediction = (result: 'pass' | 'fail' | 'unclear' = 'pass') => ({
  taskDigest: digest(JSON.stringify(task)), pixels: output.pixels, admitted: true,
  checks: [{ id: 'candidate-check', checkId: 'badge-removed', result }],
});
const votes = (labels: readonly CheckLabel[] = ['pass', 'pass', 'pass']): CalibrationVote[] =>
  JUDGE_FAMILIES.flatMap((family, index) => ['rejudge', 'label'].flatMap(phase =>
    Array.from({ length: phase === 'rejudge' ? 3 : 1 }, (_, repeat) => ({
      outputId: output.id, family, phase: phase as CalibrationVote['phase'], repeat: repeat + 1, durationMs: 1,
      checks: [{ id: 'badge-removed', label: labels[index]!, reason: 'Evidence.' }], error: null,
    }))));

describe('offline verifier calibration', () => {
  it('qualifies a complete independently labelled binary agreement and counts unclear against agreement', () => {
    const pass = calibrateVerifier([output], [output], votes(), [prediction()], [output.id]);
    expect(pass.admission).toMatchObject({ admitted: 1, total: 1, passes: true });
    expect(pass.checks[0]).toMatchObject({ matched: 1, total: 1, eligible: true, solGeminiMatched: 1, solGeminiTotal: 1 });
    const unclear = calibrateVerifier([output], [output], votes(), [prediction('unclear')], [output.id]);
    expect(unclear.checks[0]).toMatchObject({ matched: 0, total: 1, unclear: 1, eligible: false });
  });

  it('keeps checks advisory when an independent label or family replay is missing', () => {
    const missingLabel = votes().filter(vote => !(vote.phase === 'label' && vote.family === 'claude-cli'));
    const report = calibrateVerifier([output], [output], missingLabel, [prediction()], [output.id]);
    expect(report.completeReference).toBe(false);
    expect(report.checks[0]).toMatchObject({ eligible: false, missing: 1, total: 0, solGeminiTotal: 1 });
    expect(calibrateVerifier([output], [output], votes(), [prediction()]).completeReference).toBe(false);
  });

  it('excludes contested blind labels, uncertain consensus, and mismatched raster identity', () => {
    expect(calibrateVerifier([output], [output], votes(['pass', 'pass', 'fail']), [prediction()], [output.id]).checks[0])
      .toMatchObject({ eligible: false, missing: 1 });
    expect(calibrateVerifier([output], [output], votes(['uncertain', 'uncertain', 'uncertain']), [prediction()], [output.id]).checks[0])
      .toMatchObject({ eligible: false, missing: 1 });
    const other = { ...output, pixels: 'b'.repeat(64) };
    expect(calibrateVerifier([output], [other], votes(), [prediction()], [output.id]).checks[0])
      .toMatchObject({ eligible: false, missing: 1 });
  });

  it('checks admission over all outputs and rejects malformed or unbound predictions', () => {
    const report = calibrateVerifier([output], [output], votes(), [], [output.id]);
    expect(report.admission).toMatchObject({ admitted: 0, total: 1, passes: false });
    expect(() => parseVerifierPredictions({ version: 1, outputs: [prediction(), prediction()] })).toThrow('Duplicate');
    expect(() => parseVerifierPredictions({ version: 1, outputs: [{ ...prediction(), admitted: false }] })).toThrow('unadmitted');
    expect(() => calibrateVerifier([output], [output], votes(), [{ ...prediction(), pixels: 'c'.repeat(64) }], [output.id])).toThrow('not bound');
    const second = { ...output, id: 'two', pixels: 'b'.repeat(64) };
    const omitted = calibrateVerifier([output, second], [output], votes(), [prediction()], [output.id]);
    expect(omitted.checks[0]).toMatchObject({ matched: 1, total: 1, missing: 1, eligible: false });
  });
});
