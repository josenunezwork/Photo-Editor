import { expect, it, vi } from 'vitest';
import type { RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel, createScenePartMaskHandle, pixelBoxToNormalizedBox } from '@/lib/automation/generalImage/sceneModel';
import type { ScenePartKind } from '@/lib/automation/generalImage/sceneModelTypes';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';

it('grounds a named person instead of the default product and preserves other people and holes in the edit matte', async () => {
  const size = { width: 64, height: 64 };
  const roi = { x: 0, y: 0, ...size };
  const data = new Uint8Array(size.width * size.height * 4).fill(255);
  for (let y = 6; y < 38; y++) {
    for (let x = 3; x < 15; x++) data.set([65, 95, 140], (y * size.width + x) * 4);
  }
  const photo = { ...size, data };
  const source = { id: 'source', name: 'Composite', role: 'source' as const, ...encodeGeneralImagePixels(size.width, size.height, data)! };
  const scene = buildTier0SceneModel({ pixels: source, nativeSize: size, documentRevision: 'composite' })!;
  const template = scene.listParts()[0]!;
  const register = (name: string, kind: ScenePartKind, box: typeof roi) => {
    const alpha = new Uint8Array(size.width * size.height);
    for (let y = box.y; y < box.y + box.height; y++) {
      alpha.fill(255, y * size.width + box.x, y * size.width + box.x + box.width);
    }
    const { unreliable: _unreliable, ...part } = template;
    scene.registerPart({
      ...part, name, kind, label: name, tier: 1, provenance: 'derived',
      bounds: { working: box, native: box, normalized: pixelBoxToNormalizedBox(box, size) },
      coverage: box.width * box.height / alpha.length,
      mask: createScenePartMaskHandle({ workingAlpha: alpha, working: size, native: size }),
    });
    return alpha;
  };
  register('product', 'product', { x: 3, y: 6, width: 12, height: 32 });
  const subject = register('target-person', 'person', { x: 20, y: 7, width: 15, height: 38 });
  register('target-alias', 'person', { x: 20, y: 7, width: 15, height: 38 });
  const other = register('other-person', 'person', { x: 33, y: 10, width: 14, height: 38 });
  scene.registerPart({
    ...scene.getPart('target-person')!, name: 'people', label: 'auto-people (2)', provenance: 'tier1-delivery-gate',
    mask: createScenePartMaskHandle({
      workingAlpha: subject.map((value, i) => Math.max(value, other[i]!)), working: size, native: size,
    }),
  });
  const floor = register('floor', 'floor', { x: 0, y: 40, width: 64, height: 24 });
  const alpha = subject.map((value, index) => Math.max(value, floor[index]!));
  const hole = 30 * size.width + 26;
  alpha[hole] = 0;
  const runLayerSource = vi.fn<NonNullable<GeneralImageWorkerPort['runLayerSource']>>(async request => {
    if (request.kind !== 'ground-composite') throw new Error('Expected a composite request.');
    return { kind: 'pixels', pixels: request.crop, summary: 'Composite', measurements: {} };
  });
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(), runLayerSource,
  };
  const run = createGeneralImageProgramWorkerSources(worker, {
    source, workingBytes: data, nativeSize: size, assets: [source], layerSources: ['ground-composite'], sceneModel: scene,
    taskId: 'composite', signal: new AbortController().signal, dispatchGenerativeSource: vi.fn(),
  });
  const stage = {
    raster: photo, atlas: scene.toPartAtlas(), grid: 'working', frame: null,
    where: { union: [{ part: 'target-person' }, { part: 'floor' }] },
  } as const satisfies NonNullable<Parameters<RunSourceFn>[4]>;

  await run({ op: 'ground-composite', params: {} }, { ...photo, roi }, alpha, new Uint8Array(alpha.length), stage);
  expect(runLayerSource).toHaveBeenCalledTimes(1);
  const request = runLayerSource.mock.calls[0]![0];
  if (request.kind !== 'ground-composite') throw new Error('Expected a composite request.');
  const sentSubject = Buffer.from(request.subjectAlpha8Base64, 'base64');
  const sentFloor = Buffer.from(request.floorAlpha8Base64, 'base64');
  expect(sentSubject[30 * size.width + 25]).toBe(255);
  expect(sentSubject[hole]).toBe(0);
  expect(sentSubject[15 * size.width + 8]).toBe(0);
  expect(sentSubject[30 * size.width + 33]).toBe(0);
  expect(sentFloor[46 * size.width + 38]).toBe(0);
  expect(sentFloor[46 * size.width + 23]).toBe(255);
});
