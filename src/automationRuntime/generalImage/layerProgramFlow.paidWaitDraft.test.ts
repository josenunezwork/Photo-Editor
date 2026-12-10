import { expect, it } from 'vitest';
import type { LayerProgramPartialFrame } from '@/lib/automation/generalImage/layerProgramRunner';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { runLayerProgramFlow } from './layerProgramFlow';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';

const plain = (value: unknown): unknown => typeof value === 'function' ? 'function'
  : ArrayBuffer.isView(value) ? Array.from(value as Uint8Array)
  : Array.isArray(value) ? value.map(plain)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)])) : value;

async function run(mode: 'single' | 'union', listen: boolean) {
  const f = createFixture(mode);
  const frames: LayerProgramPartialFrame[] = [];
  let repairStartedAt = -1;
  let framesAtDispatch = -1;
  const runSource = f.flowInput.runSource!;
  const result = await runLayerProgramFlow({
    ...f.flowInput,
    onRepairStarted: () => { repairStartedAt = frames.length; },
    runSource: (operation, ...rest) => {
      if ('generative' in operation) framesAtDispatch = frames.length;
      return runSource(operation, ...rest);
    },
    ...(listen ? { onPartialPreview: (frame: LayerProgramPartialFrame) => { frames.push(frame); } } : {}),
  });
  return { f, result, frames, repairStartedAt, framesAtDispatch };
}

const decode = (frame: LayerProgramPartialFrame): Raster => ({ ...size, data: decodeGeneralImagePixels(frame.pixels)! });

it.each(['single', 'union'] as const)('shows the %s on-device removal while its paid repair is dispatched, with unchanged results', async mode => {
  const live = await run(mode, true);
  const quiet = await run(mode, false);
  expect(live.f.dispatch).toHaveBeenCalledOnce();
  expect(live.result.status).toBe('completed');
  // Exactly one frame between the repair starting and the paid call: the local draft, under the paid layer's id.
  expect(live.framesAtDispatch).toBe(live.repairStartedAt + 1);
  const wait = live.frames[live.repairStartedAt]!;
  expect(wait.layerId).toBe('s1');
  // Drawn near-opaque by the canvas, and on an index none of the paid render's own step frames uses.
  expect(wait.index).toBeGreaterThanOrEqual(2);
  expect(live.frames.slice(live.repairStartedAt + 1).map(frame => frame.index)).not.toContain(wait.index);
  const pixels = decode(wait);
  const local = live.f.local!.raster;
  let markPixels = 0;
  for (let i = 0; i < size.width * size.height; i++) {
    const inMark = ['s1', 's2', 's3'].some(id => live.f.masks[id]?.[i]);
    const drawn = Array.from(pixels.data.subarray(i * 4, i * 4 + 4));
    if (inMark && mode === 'single' && !live.f.masks.s1![i]) continue;
    if (inMark) {
      markPixels++;
      expect(drawn).toEqual(Array.from(local.data.subarray(i * 4, i * 4 + 4)));
    } else {
      // Nothing outside the removal changes in the frame.
      expect(drawn).toEqual(Array.from(live.f.source.data.subarray(i * 4, i * 4 + 4)));
    }
  }
  expect(markPixels).toBeGreaterThan(0);

  // A listener is display only: the program, pixels, retained patches, paid calls and journal are the same without one.
  expect(quiet.f.dispatch).toHaveBeenCalledOnce();
  if (live.result.status !== 'completed' || quiet.result.status !== 'completed') throw new Error('Expected completion');
  expect(live.result.program).toEqual(quiet.result.program);
  expect(live.result.execution.outputDigest).toBe(quiet.result.execution.outputDigest);
  expect(plain(live.result.execution.retainedPatches)).toEqual(plain(quiet.result.execution.retainedPatches));
  expect(plain(live.result.execution.traces)).toEqual(plain(quiet.result.execution.traces));
  expect(plain(live.result.verdict)).toEqual(plain(quiet.result.verdict));
  expect({ model: live.result.modelCalls, repair: live.result.repairSteps })
    .toEqual({ model: quiet.result.modelCalls, repair: quiet.result.repairSteps });
  expect(live.f.journal.mock.calls).toEqual(quiet.f.journal.mock.calls);
  expect(plain(live.f.scope)).toEqual(plain(quiet.f.scope));
});

it('emits no draft frame when the steer epoch moves before the paid call', async () => {
  const f = createFixture('single');
  const frames: LayerProgramPartialFrame[] = [];
  let stale = false;
  let repairStartedAt = -1;
  await runLayerProgramFlow({
    ...f.flowInput,
    isSteerEpochCurrent: () => !stale,
    onRepairStarted: () => { repairStartedAt = frames.length; stale = true; },
    onPartialPreview: frame => { frames.push(frame); },
  });
  expect(repairStartedAt).toBeGreaterThanOrEqual(0);
  expect(frames).toHaveLength(repairStartedAt);
  expect(f.dispatch).not.toHaveBeenCalled();
});
