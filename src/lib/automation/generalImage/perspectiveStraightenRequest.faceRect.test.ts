import { describe, expect, it } from 'vitest';
import { readPerspectiveStraightenRequest, readsPerspectiveFaceGeometry } from './perspectiveStraightenRequest';

// Face-geometry wording, as a first-turn goal and as a steer direction.
const FACE_REQUESTS = [
  'Make the front of the cabinet face-on and rectangular',
  'make the front face perfectly rectangular',
  'Also make the front face perfectly rectangular.',
  'also make the front face perfectly rectangular too',
  'Make the front face rectangular',
  'Get the side panel square-on',
  'Turn the top face dead-on, please',
  'Make the door straight-on',
  'make the door panel head-on as well',
  'Make the mailbox front fully rectangular',
  'Please make the front of the locker face on',
  'Can you make the front panel perfectly rectangular for the listing?',
  'Make the front face look perfectly rectangular, like a flat product drawing',
  'Remove the corner logo and make the front face rectangular',
];

// Wording that must keep reading as it does today (null).
const NOT_FACE = [
  'Make the image rectangular',
  'make the photo square-on',
  'Crop it square',
  'Make the label red',
  'Make the front of the image rectangular',
  'Make the canvas rectangular',
  'Make the frame face-on',
  'Make the crop rectangular',
  "Don't make the front face rectangular",
  'Do not make the door square-on',
  'Make the face brighter',
  'Make her face head-on',
  'Make the front door red',
  'Make the panel straight on the left side',
  'make it pop',
  'Make the background pure white',
];

describe('perspective face-geometry wording', () => {
  it.each(FACE_REQUESTS)('reads “%s” as unsupported-scope', text => {
    expect(readPerspectiveStraightenRequest(text)).toBe('unsupported-scope');
  });

  it.each(NOT_FACE)('leaves “%s” unread', text => {
    expect(readPerspectiveStraightenRequest(text)).toBeNull();
  });

  it('fires the face-geometry branch only on face-geometry rows (counter)', () => {
    const fired = [...FACE_REQUESTS, ...NOT_FACE].filter(readsPerspectiveFaceGeometry);
    expect(fired).toEqual(FACE_REQUESTS);
  });

  it('keeps every reading that already reads byte-identical', () => {
    const today: ReadonlyArray<readonly [string, ReturnType<typeof readPerspectiveStraightenRequest>]> = [
      ['Correct the perspective so the front face is dead-on and perfectly rectangular, like a flat orthographic product drawing.', 'unsupported-scope'],
      ['Straighten the verticals', 'crop'],
      ['Straighten the verticals and make the front face rectangular', 'unsupported-scope'],
      ['Straighten the verticals without cropping', 'full-view-choice'],
      ['Straighten the verticals, then brighten the photo', { kind: 'tone', position: 'post' }],
      ['Straighten the verticals and crop to 1200 × 900', { kind: 'output-crop', width: 1200, height: 900 }],
      ['Fix the perspective', 'crop'],
    ];
    for (const [text, reading] of today) expect(readPerspectiveStraightenRequest(text)).toEqual(reading);
  });
});
