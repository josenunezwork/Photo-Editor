import { expect, it } from 'vitest';
import { readEverydayAskWordsV1 } from './askEverydayWords';
import { readStraightenIntentV1 } from './geometryAndNoise';
import { readSubjectBackgroundRequest } from './regions/subjectBackgroundRequest';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeCreativeAssignmentHintV1, describeNearestOnDeviceV1, isNearestToolReplyV1 } from './replyLine';

const answerTo = (wording: string, inArea = false) => describeCreativeAssignmentHintV1({
  unserved: [{ wording, support: 'unsupported', ...(inArea ? { scope: { kind: 'region', regionId: 'r1' } } : {}) }], conversation: null,
})?.text;

it('reads everyday phrases and slips of the finger', () => {
  expect(readEverydayAskWordsV1('old film look')).toBe('vintage');
  // Another look than the vintage recipe, so it is not read as one.
  expect(readEverydayAskWordsV1('vintage film look')).toBe('vintage film look');
  expect(readStraightenIntentV1('straghten')).toEqual({ kind: 'auto' });
  expect(readSubjectBackgroundRequest('blur behind', 'local')?.[0]?.operations[0]?.kind).toBe('gaussian-blur');
  expect(readSubjectBackgroundRequest('blurr behind', 'local')?.[0]?.operations[0]?.kind).toBe('gaussian-blur');
  expect(readEverydayAskWordsV1('blur behind the car')).toBe('blur behind the car');
  expect(readSubjectBackgroundRequest('darker background', 'local')?.[0]?.operations[0]?.kind).toBe('exposure');
});

it('names the tool that can do what the words cannot', () => {
  expect(answerTo('bigger')).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestSize);
  expect(answerTo('make it bigger', true)).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestMoveResize);
  expect(answerTo('take the person out')).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestRetouch);
  expect(answerTo('a word on it')).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestTextFrame);
  expect(isNearestToolReplyV1(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestTextFrame)).toBe(true);
});

it('leaves a new garment to the image engine, and a new color of it to the device', () => {
  expect(describeNearestOnDeviceV1('change her outfit to a winter coat')).toMatch(/image engine/u);
  expect(describeNearestOnDeviceV1('change her shirt to blue')).toBeNull();
  expect(describeNearestOnDeviceV1('change the jacket to dark red')).toBeNull();
});
