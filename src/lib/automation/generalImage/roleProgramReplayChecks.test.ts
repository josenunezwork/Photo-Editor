import { expect, it } from 'vitest';
import type { LayerProgram, Raster } from './layerProgramTypes';
import { hasMeasuredReplayExposureHeadroom } from './roleProgramReplayChecks';

it('accepts sparse new clipping and existing endpoints but rejects broad new clipping at either end', () => {
  const width = 40, height = 25;
  const roi = { x: 0, y: 0, width, height };
  const before: Raster = { width, height, data: new Uint8Array(width * height * 4).fill(128) };
  before.data.set([255, 255, 255, 255, 0, 0, 0, 255]);
  const after: Raster = { ...before, data: before.data.slice() };
  const matte = { roi, alpha: new Uint8Array(width * height).fill(255), band: new Uint8Array(width * height), reliable: true };
  const program: LayerProgram = {
    programId: 'exposure-replay', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [],
    pre: [{ id: 'exposure', kind: 'adjust', where: { part: 'subject' }, node: { type: 'exposure', params: { exposure: 0.2 } } }],
    reframe: null, post: [],
  };
  const check = () => hasMeasuredReplayExposureHeadroom({ program, before, after, mattes: [{ layerId: 'exposure', matte }] });
  expect(check()).toBe(true);
  after.data.set([255, 255, 255, 128], 8);
  expect(check()).toBe(true);
  for (let i = 3; i < 8; i++) after.data[i * 4] = 255;
  expect(check()).toBe(false);
  after.data.set(before.data);
  for (let i = 2; i < 8; i++) after.data[i * 4 + 1] = 0;
  expect(check()).toBe(false);
});
