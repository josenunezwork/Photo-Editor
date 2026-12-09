import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { describe, expect, it } from 'vitest';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { askOnDeviceGraphV1, askOnDeviceServesV1, createAskOnDeviceGraphCacheV1 } from './askOnDevice';
import { ASK_ENGINE_STARTERS, ASK_STARTERS } from './askCopy';

const photo = { documentId: 'document-1', width: 1200, height: 800 } as const;

describe('Ask routing on saved compound requests', () => {
  it.each([
    ['FT05', 3600, 'Recolor the dark grey pen barrel to warm copper (#B85D3B) with natural metallic shading and texture. Keep the glossy black top clicker, the soft shadow below, and the white background unchanged.'],
    ['FT06', 1000, 'Change the grey wood-grain locker doors and side panel to a warm golden oak wood stain (#B68246) while preserving the wood grain, dark locks, black base, and white background.'],
    ['FT06b', 1000, 'Recolor the grey wood-grain locker doors to a warm golden oak stain (#B68246), keeping the natural wood grain texture, black base plinth, and dark locks unchanged.'],
    ['FT09', 1000, 'Make this Amazon-ready: remove both gray captions on the left and the corner logo, lift the locker brightness slightly, and center the locker bank on a pure white 1000 × 1000 square with 8% margin.'],
  ])('leaves %s intact for the paired engine when no local step can draft', (_id, size, words) => {
    expect(askOnDeviceServesV1(words, { ...photo, width: size, height: size })).toBe(false);
  });

  it('keeps the FT07 exposure step on the device', () => {
    const words = 'Brighten the dark black adapter slightly so the STUDIO NEAT lettering and surface texture are easier to see, while keeping the background pure white.';
    expect(askOnDeviceServesV1(words, { ...photo, width: 4000, height: 4000 })).toBe(true);
  });

  it('keeps a single-step clarification in Ask', () => {
    expect(askOnDeviceServesV1('Sharpen the eyes', photo)).toBe(true);
  });

  it('routes an unsupported edit with an unbound protection clause as one request', () => {
    expect(askOnDeviceServesV1('Add a plant, but keep the labels unchanged', photo)).toBe(false);
    expect(askOnDeviceServesV1('Warm it, but keep the labels unchanged', photo)).toBe(true);
  });

  it('offers the engine when a square crop is already satisfied and the other edit cannot draft', () => {
    expect(askOnDeviceServesV1('Make it a 1000 × 1000 square and add a balloon', { ...photo, width: 1000, height: 1000 })).toBe(false);
  });
});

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

it('reuses the last on-device reading only while its words, photo and measurements are unchanged', () => {
  const pixels = new Uint8Array(400).fill(45);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  const measured = analysePhotoStatistics(pixels);
  const read = createAskOnDeviceGraphCacheV1();
  const first = read('enhance', photo, measured);
  expect(first).toEqual(askOnDeviceGraphV1('enhance', photo, measured));
  expect(read('enhance', { ...photo }, measured)).toBe(first);

  const remeasured = analysePhotoStatistics(pixels);
  const again = read('enhance', photo, remeasured);
  expect(again).not.toBe(first);
  expect(again).toEqual(askOnDeviceGraphV1('enhance', photo, remeasured));
  expect(read('enhance', photo, null)).toBeNull();
  expect(read('warmer', photo, null)).toEqual(askOnDeviceGraphV1('warmer', photo, null));
  expect(read('enhance', { ...photo, width: 640 }, measured)).toEqual(askOnDeviceGraphV1('enhance', { ...photo, width: 640 }, measured));

  const source = creativeAssignmentSourceFixtureV1();
  const fromSource = read('warmer', { source }, null);
  expect(read('warmer', { source: { ...source } }, null)).toBe(fromSource);
  const later = { ...source, revision: source.revision + 1 };
  const reread = read('warmer', { source: later }, null);
  expect(reread).not.toBe(fromSource);
  expect(reread).toEqual(askOnDeviceGraphV1('warmer', { source: later }, null));
  expect(read('warmer', { documentId: source.documentId, width: source.width, height: source.height }, null)).not.toBe(reread);
});
