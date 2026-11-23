import { expect, it } from 'vitest';
import { summarizeLocalSkillCalibration } from './replayLocalSkillCalibration';

it('counts definitive agreement by evidence source while never promoting a binary proxy to rank variants', () => {
  const report = summarizeLocalSkillCalibration([
    { outputId: 'one', metric: 'recolor-delta-e', sourceDigest: 'photo-a', prediction: 'pass', saved: 'pass', consensus: 'fail' },
    { outputId: 'two', metric: 'recolor-delta-e', sourceDigest: 'photo-b', prediction: 'fail', saved: 'fail', consensus: 'fail' },
    { outputId: 'three', metric: 'recolor-delta-e', sourceDigest: 'photo-b', prediction: 'pass', saved: null, consensus: null },
  ]);
  expect(report['recolor-delta-e']).toMatchObject({
    savedSol: { agreements: 2, total: 2, positives: 1, negatives: 1, sourcePhotos: 2, agreement: 1 },
    threeFamily: { agreements: 1, total: 2, positives: 0, negatives: 2, agreement: 0.5 },
    eligibleToSelect: false,
  });
  expect(report.composite).toMatchObject({ savedSol: { total: 0, agreement: null }, eligibleToSelect: false });
});
