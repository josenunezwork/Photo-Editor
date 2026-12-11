import { describe, expect, it } from 'vitest';
import { readPerspectiveStraightenRequest, readsPerspectiveFaceGeometry } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { askPerspectiveServedOnDevice } from './askPerspectiveFaceRoute';

const FACE_ROWS = [
  'make the front face perfectly rectangular',
  'Make the front of the cabinet face-on and rectangular',
  'Get the side panel square-on',
  'Make the door straight-on',
  'Remove the corner logo and make the front face rectangular',
  'Straighten the verticals and make the front face rectangular',
  // A perspective fix whose purpose clause names a face shape (ag-facedeadon).
  'Correct the perspective so the front face is dead-on and perfectly rectangular, like a flat orthographic product drawing.',
];
const OTHER_ROWS = [
  'Straighten the verticals', 'Fix the perspective.', 'Straighten the verticals and remove the corner badge',
  'Straighten the verticals without cropping. Allow transparent padding.',
  'make this red', 'remove this', 'brighten this area', 'blur the background here', 'Make the image rectangular', 'make it pop',
];

const today = (text: string) => readPerspectiveStraightenRequest(text) !== null;

describe('Ask perspective route', () => {
  it.each(FACE_ROWS)('hands a face-geometry request over a marked area to the engine: %s', text => {
    expect(askPerspectiveServedOnDevice(text, true)).toBe(false);
    expect(askPerspectiveServedOnDevice(text, false)).toBe(today(text));
    expect(today(text)).toBe(true);
  });

  it.each(OTHER_ROWS)('keeps today\'s value with and without an area: %s', text => {
    expect(askPerspectiveServedOnDevice(text, false)).toBe(today(text));
    expect(askPerspectiveServedOnDevice(text, true)).toBe(today(text));
  });

  it('changes only face-geometry rows with an area (counter)', () => {
    const changed = [...FACE_ROWS, ...OTHER_ROWS].filter(text => askPerspectiveServedOnDevice(text, true) !== today(text));
    expect(changed).toEqual(FACE_ROWS);
    expect(changed.every(readsPerspectiveFaceGeometry)).toBe(true);
  });
});
