import { expect, it, vi } from 'vitest';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { normalizeLayerProgramUpscale } from '@/lib/automation/generalImage/upscale';
import type { GeneralImageUpscaler } from '@/lib/automation/generalImage/upscaleRaster';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';

it('honors the scale-only upscale operation and refuses restricted or oversized requests before inference', async () => {
  const size = { width: 16, height: 12 };
  const roi = { x: 0, y: 0, ...size };
  const data = new Uint8Array(size.width * size.height * 4).fill(255);
  const source = { id: 'source', name: 'Photo', role: 'source' as const, ...encodeGeneralImagePixels(size.width, size.height, data)! };
  const signal = new AbortController().signal;
  const upscale = vi.fn<GeneralImageUpscaler>(async (_source, target) =>
    encodeGeneralImagePixels(target.width, target.height, new Uint8Array(target.width * target.height * 4).fill(222))!);
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(),
  };
  const run = createGeneralImageProgramWorkerSources(worker, {
    source, workingBytes: data, nativeSize: size, assets: [source], layerSources: [], sceneModel: null,
    taskId: 'upscale', signal, upscale, dispatchGenerativeSource: vi.fn(),
  });
  const crop = { ...size, roi, data };
  const full = new Uint8Array(size.width * size.height).fill(255);
  const band = new Uint8Array(full.length);
  const op = { op: 'upscale', params: { scale: 2, width: 0, height: 0 } } as const;
  const result = await run(op, crop, full, band);
  const expected = { width: 32, height: 24 };
  expect(upscale).toHaveBeenCalledWith(expect.objectContaining(size), expected, signal);
  expect(result).toMatchObject({ ...expected, roi: { x: 0, y: 0, ...expected } });
  const restricted = full.slice();
  restricted[0] = 0;
  await expect(run(op, crop, restricted, band)).rejects.toThrow();
  await expect(run({ ...op, params: { scale: 5, width: 0, height: 0 } }, crop, full, band)).rejects.toThrow();
  expect(upscale).toHaveBeenCalledTimes(1);
});

it('moves a legacy whole-photo upscale onto the geometry path without widening a protected operation', () => {
  const layer = { id: 'resize', kind: 'patch', where: { part: 'whole-photo' }, detail: 'none',
    source: { op: 'upscale', params: { scale: 2, width: 0, height: 0 } } } as const;
  const program: LayerProgram = {
    programId: 'upscale', sourceSha256: 'a'.repeat(64), steerEpoch: 0, pre: [layer], post: [],
    reframe: null, intent: [{ id: 'i', layerId: 'resize', say: 'Double the photo.' }], queries: [], attempts: [],
  };
  expect(normalizeLayerProgramUpscale(program)).toMatchObject({
    pre: [], reframe: { kind: 'upscale', scale: 2, width: 0, height: 0 }, intent: [{ layerId: 'reframe' }],
  });
  const protectedProgram = { ...program, pre: [{ ...layer, protect: { part: 'person' } }] };
  expect(normalizeLayerProgramUpscale(protectedProgram)).toBe(protectedProgram);
});
