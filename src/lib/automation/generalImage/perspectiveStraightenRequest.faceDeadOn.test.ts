import { describe, expect, it } from 'vitest';
import { askPerspectiveServedOnDevice } from '@/ui/automation/agentRun/creative/partner/host/askPerspectiveFaceRoute';
import { readPerspectiveStraightenRequest, readsPerspectiveFaceGeometry } from './perspectiveStraightenRequest';

// A perspective fix whose purpose clause names a face shape, as a first-turn goal and as a steer direction.
const FACE_PURPOSE_REQUESTS = [
  'Correct the perspective so the front face is dead-on and perfectly rectangular, like a flat orthographic product drawing.',
  'Correct the perspective so the front face is dead-on',
  'Fix the perspective so that the door looks square-on',
  'Straighten the perspective until the front panel is rectangular',
  'fix the perspective so the front of the cabinet appears perfectly rectangular',
  'Correct the keystone so the side panel is head-on.',
  'Please adjust the perspective so that the front face looks completely square-on',
  'Also correct the perspective so the door is face-on',
  'correct the perspective so the front face is fully rectangular, please',
  'Fix the perspective so the top face looks straight-on',
  'Can you correct the perspective until the front door is dead-on?',
  'Undo the keystoning so the front panel is perfectly rectangular',
  'Remove the corner logo and correct the perspective so the front face is dead-on',
];

// Wording that keeps main's reading: photo/frame nouns, negated clauses, verticals and walls.
const MAIN_READINGS: ReadonlyArray<readonly [string, ReturnType<typeof readPerspectiveStraightenRequest>]> = [
  ['Correct the perspective so the photo is square', 'crop'],
  ['Fix the perspective so the image is rectangular', 'crop'],
  ['Correct the perspective so the canvas is square-on', 'crop'],
  ['Fix the perspective so the crop is rectangular', 'crop'],
  ['Correct the perspective so the frame is square-on', 'crop'],
  ['Correct the perspective so the front of the photo is rectangular', 'crop'],
  ['Correct the perspective so the front face is not dead-on', 'crop'],
  ["Fix the perspective so the front face isn't rectangular", 'crop'],
  ["Don't correct the perspective so the front face is dead-on", null],
  ['Correct the perspective so the verticals are straight', 'crop'],
  ['Correct the perspective so the walls are upright', 'crop'],
  ['Fix the perspective so the front wall is square-on', 'crop'],
  ['Correct the perspective so the vertical edges are plumb', 'crop'],
  ['Correct the perspective so her face is head-on', 'crop'],
  ['Fix the perspective', 'crop'],
  ['Straighten the verticals', 'crop'],
  ['Make the front face rectangular', 'unsupported-scope'],
  ['make it pop', null],
];

describe('perspective fix with a face-shape purpose clause', () => {
  it.each(FACE_PURPOSE_REQUESTS)('reads “%s” as face geometry for the planner', text => {
    expect(readPerspectiveStraightenRequest(text)).toBe('unsupported-scope');
    expect(readsPerspectiveFaceGeometry(text)).toBe(true);
    // Over a marked area Ask sends it to the engine rather than serving it on the device.
    expect(askPerspectiveServedOnDevice(text, true)).toBe(false);
  });

  it.each(MAIN_READINGS)('keeps main’s reading of “%s”', (text, reading) => {
    expect(readPerspectiveStraightenRequest(text)).toEqual(reading);
  });

  it('fires the purpose-clause branch only on face rows (counter)', () => {
    const fired = [...FACE_PURPOSE_REQUESTS, ...MAIN_READINGS.map(([text]) => text)].filter(readsPerspectiveFaceGeometry);
    expect(fired).toEqual([...FACE_PURPOSE_REQUESTS, 'Make the front face rectangular']);
  });
});
