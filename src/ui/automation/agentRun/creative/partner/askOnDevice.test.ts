import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { describe, expect, it } from 'vitest';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { askOnDeviceGraphV1, askOnDeviceServesV1 } from './askOnDevice';
import { ASK_ENGINE_STARTERS, ASK_STARTERS } from './askCopy';

const photo = { documentId: 'document-1', width: 1200, height: 800 } as const;

describe('askOnDeviceGraphV1 (MAGIC1 addition A: quick edits stay on the device)', () => {
  it('serves fixed starters; photo-aware Enhance waits for statistics', () => {
    for (const starter of ASK_STARTERS.filter(starter => starter.id !== 'enhance')) {
      const graph = askOnDeviceGraphV1(starter.text, photo);
      expect(graph?.operations.length, starter.text).toBeGreaterThan(0);
      expect(graph?.operations.every(operation => operation.scope.kind === 'whole-photo'), starter.text).toBe(true);
      expect(askOnDeviceGraphV1(starter.text, { source: creativeAssignmentSourceFixtureV1() }), starter.text).not.toBeNull();
    }
    expect(askOnDeviceGraphV1('enhance', photo)).toBeNull();
  });

  it('serves a plain "Warmer" and a combined quick edit', () => {
    expect(askOnDeviceGraphV1('Warmer', photo)?.operations.map(operation => operation.kind)).toEqual(['temperature']);
    expect(askOnDeviceGraphV1('warmer and brighter', photo)?.operations.map(operation => operation.kind).sort()).toEqual(['exposure', 'temperature']);
  });

  it('keeps a centered square crop and its requested output size in one on-device draft', () => {
    const words = 'Crop to a centered square and make it 1000 by 1000 for the product page';
    const lockerRoom = { ...photo, width: 1000, height: 667 };
    expect(askOnDeviceServesV1(words, lockerRoom)).toBe(true);
    expect(askOnDeviceGraphV1(words, lockerRoom)?.operations).toMatchObject([{
      kind: 'crop', leftPixels: 167, rightPixels: 166, topPixels: 0, bottomPixels: 0, outputSquarePixels: 1000,
    }]);
    expect(askOnDeviceGraphV1('crop to square 1000', { ...photo, width: 1200, height: 1200 })?.operations)
      .toMatchObject([{ kind: 'crop', outputSquarePixels: 1000 }]);
    expect(askOnDeviceServesV1('crop to square 1000', { ...photo, width: 1000, height: 1000 })).toBe(true);
  });

  it('recognizes both the exact listing size and the rest of the local request', () => {
    const square = { ...photo, width: 1000, height: 1000 };
    expect(askOnDeviceServesV1(
      'Make it a 1000 × 1000 square, turn the background white, and brighten the locker a little.', square,
    )).toBe(true);
    expect(askOnDeviceServesV1('Make it a 1000 × 1000 square', square)).toBe(true);
    expect(askOnDeviceGraphV1('Make it a 1000 × 1000 square', square)).toBeNull();
    expect(askOnDeviceGraphV1('Make it a 1000 × 1000 square and warm it a little', square)?.operations)
      .toMatchObject([{ kind: 'temperature' }]);
    expect(askOnDeviceGraphV1('Make it a 1000 × 1000 square', photo)?.operations)
      .toMatchObject([{ kind: 'crop', outputSquarePixels: 1000 }]);
    expect(askOnDeviceServesV1('Make it a 1000 × 900 square', square)).toBe(false);
  });

  it('serves named colour ranges and split toning on the device', () => {
    expect(askOnDeviceGraphV1('make the sky bluer', photo)?.operations).toMatchObject([{ kind: 'color-range', bluesSaturationPermille: 250 }]);
    expect(askOnDeviceGraphV1('teal and orange', photo)?.operations).toMatchObject([{ kind: 'split-tone', splitTonePermille: 400 }]);
  });

  it('does not serve what the device cannot make, including a mixed request as a whole', () => {
    expect(askOnDeviceGraphV1('remove the background', photo)).toBeNull();
    expect(askOnDeviceGraphV1('warmer and remove the background', photo)).toBeNull();
    expect(askOnDeviceGraphV1('make the dress bluer', photo)).toBeNull();
    for (const starter of ASK_ENGINE_STARTERS) expect(askOnDeviceGraphV1(starter.text, photo), starter.text).toBeNull();
    expect(askOnDeviceGraphV1('   ', photo)).toBeNull();
    expect(askOnDeviceGraphV1('Warmer', { documentId: 'd', width: 0, height: 10 })).toBeNull();
  });
});

it('uses ready measurements for Enhance and refuses to invent them', () => {
  const pixels = new Uint8Array(400).fill(45);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  const measured = analysePhotoStatistics(pixels);
  expect(askOnDeviceGraphV1('enhance', photo, measured)?.operations.length).toBeGreaterThan(0);
  expect(askOnDeviceGraphV1('enhance', photo, null)).toBeNull();
  expect(askOnDeviceServesV1('enhance', photo, null)).toBe(false);

  // Already-bright photo stays on the device (answers in one sentence rather than handing off to the engine).
  const bright = new Uint8Array(400).fill(238);
  for (let i = 3; i < bright.length; i += 4) bright[i] = 255;
  const brightStats = analysePhotoStatistics(bright);
  expect(askOnDeviceGraphV1('Make it brighter', photo, brightStats)).toBeNull();
  expect(askOnDeviceServesV1('Make it brighter', photo, brightStats)).toBe(true);
  expect(askOnDeviceServesV1('sharpen the eyes', photo, brightStats)).toBe(true);
  expect(askOnDeviceServesV1('whiten the teeth', photo, brightStats)).toBe(true);
  expect(askOnDeviceServesV1('remove the sign', photo, brightStats)).toBe(false);
  expect(askOnDeviceServesV1('remove the background', photo, brightStats)).toBe(false);
});

it('answers an already baked look on the device', () => {
  expect(askOnDeviceServesV1('same as before', photo)).toBe(false);
  expect(askOnDeviceServesV1('same as before', photo, null, {
    operations: [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }],
    wordings: ['warmer'], onPhoto: true, baked: true,
  })).toBe(true);
});
