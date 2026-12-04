import { expect, it } from 'vitest';
import { CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1 as ranges } from './modelOperationRanges';
import { CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1 as publicRanges, creativeAssignmentFieldRangesV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';

it('preserves every model bound and the public range-table identity', () => {
  expect(ranges).toEqual({
    exposure: [['exposureMilliEv', -2000, 2000]],
    'brightness-contrast': [['brightnessPermille', -300, 300], ['contrastPermille', -300, 300]],
    temperature: [['temperaturePermille', -600, 600], ['tintPermille', -250, 250]],
    vibrance: [['vibrancePermille', -400, 400], ['saturationPermille', -400, 400]],
    clarity: [['amountPermille', -300, 300], ['radiusPixels', 1, 64]],
    'gaussian-blur': [['stdDevMilliPixels', 0, 24000]],
    sharpen: [['stdDevMilliPixels', 240, 2000], ['scalePermille', 0, 1500], ['thresholdPermille', 0, 100]],
  });
  expect(Object.isFrozen(ranges)).toBe(true);
  expect(publicRanges).toBe(ranges);
  expect(creativeAssignmentFieldRangesV1('model')).toBe(ranges);
});
