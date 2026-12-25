import { downsampleWholePhotoRgba } from './wholePhotoScale';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { describe, expect, it } from 'vitest';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import { buildLayerProgramOperationRaster, issueLayerProgramFrameKeep, renderLayerProgramPublication } from './layerProgramKeep';
import type { LayerProgram, PartAtlas, PartRef, PixelRect, Raster, RunSourceFn } from './layerProgramTypes';
import { decodeGeneralImagePixels } from './pixels';
import { createLargeDocumentHost } from '@/test/generalImageNativeCanvasFixture';
import { useEditorStore } from '@/state/editorStore';
import { extractMatteCrop, projectWriteScope, resolveMatte } from './matteExpr';
import { runSource } from './sources';

function makePhoto(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      data[p] = 70 + ((x * 3) % 80);
      data[p + 1] = 85 + ((y * 2) % 70);
      data[p + 2] = 100 + (((x + y) * 2) % 60);
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

function rectMask(width: number, height: number, rect: PixelRect): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      if (x >= 0 && x < width && y >= 0 && y < height) mask[y * width + x] = 255;
    }
  }
  return mask;
}

function makeTestAtlas(size: { width: number; height: number }, parts: Readonly<Record<string, PixelRect>>): PartAtlas {
  const pickList = Object.keys(parts);
  const lookup = (ref: PartRef): PixelRect | null => {
    if ('part' in ref) return parts[ref.part] ?? null;
    const key = pickList[ref.pick - 1];
    return key ? parts[key] ?? null : null;
  };
  return {
    workingSize: size,
    nativeSize: size,
    getMask(ref) {
      const box = lookup(ref);
      return box ? rectMask(size.width, size.height, box) : null;
    },
    isReliable(ref) {
      return lookup(ref) !== null;
    },
    listPicks: () => pickList.map((_, idx) => idx + 1),
    listParts: () => pickList,
  };
}

describe('LayerProgram runner, cache, and slider steering', () => {

  it.each([
    [4000, 3000, 1930, 1448, 305],
    [4000, 3000, 1930, 1448, 30],
    [3000, 4000, 1448, 1930, 300],
  ])('preserves the photo and joins the right extension on %i × %i (%i × %i working, %i px added)', async (
    width, height, workingWidth, workingHeight, right,
  ) => {
    const native = makePhoto(width, height);
    const working = makePhoto(workingWidth, workingHeight);
    const atlas = { ...makeTestAtlas(working, {}), nativeSize: { width, height } };
    const program: LayerProgram = {
      programId: 'extension', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      intent: [], queries: [], attempts: [], pre: [],
      reframe: { kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding: 'auto',
        expand: { left: 0, top: 0, right, bottom: 0 } },
      post: [{ id: 'exterior', kind: 'patch', where: { part: 'frame-extension' }, source: { fill: [40, 80, 120] }, detail: 'none' }],
    };
    const execution = await executeLayerProgram({
      program, atlas, cache: createLayerRenderCache(), target: 'preview', workingSource: working,
      resolveMatte: adaptResolveMatteForRunner(), runSource,
    });
    const preview = execution.raster;
    const operation = buildLayerProgramOperationRaster(execution);
    const published = renderLayerProgramPublication(native, operation.programSteps!);
    expect(preview.height).toBe(workingHeight);
    expect(preview.height).toBeLessThanOrEqual(2160);
    const patch = execution.retainedPatches[0]!;
    expect(patch.roi).toMatchObject({ y: 0, height: workingHeight });
    expect(patch.roi.x + patch.alpha.findIndex(Boolean)).toBe(workingWidth);
    expect(patch.alpha.filter(Boolean).length).toBe((preview.width - workingWidth) * workingHeight);
    expect(published.after).toMatchObject({ width: width + right, height });
    for (const [photo, framed] of [[working, preview], [native, published.after]] as const) {
      let exact = true;
      const firstExtensionPixels = new Set<number>();
      for (let y = 0; y < photo.height; y++) {
        const start = y * framed.width * 4;
        const seam = start + photo.width * 4;
        const originalRow = photo.data.subarray(y * photo.width * 4, (y + 1) * photo.width * 4);
        exact &&= framed.data.subarray(start, seam).every((value, i) => value === originalRow[i]);
        firstExtensionPixels.add(new DataView(framed.data.buffer, seam, 4).getUint32(0));
      }
      expect(exact).toBe(true);
      expect(firstExtensionPixels).toEqual(new Set([0x285078ff]));
    }
  });

  it('retains native framing geometry for a post layer past the working-image limit', async () => {
    const native = makePhoto(2600, 2000);
    const program: LayerProgram = {
      programId: 'native-frame', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      intent: [], queries: [], attempts: [], pre: [],
      reframe: { kind: 'frame', width: 2700, height: 2000, square: false, margin: 0, marginPixels: null, padding: 'auto' },
      post: [{ id: 'patch', kind: 'patch', where: { pick: 1 }, source: { fill: [80, 120, 180] }, detail: 'none' }],
    };
    const execution = await executeLayerProgram({
      program, atlas: makeTestAtlas(native, { badge: { x: 40, y: 50, width: 30, height: 30 } }),
      cache: createLayerRenderCache(), target: 'native-keep', workingSource: native,
      resolveMatte: (where, protect, atlas, grid) => {
        const matte = resolveMatte(where, protect, atlas, grid);
        return { ...matte, ...extractMatteCrop(matte, atlas.nativeSize, matte.roi) };
      },
      runSource,
    });
    expect(execution.reframeFrame?.transform.output).toEqual({ width: 2700, height: 2000 });
    const offset = (60 * 2700 + 100) * 4;
    expect([...execution.raster.data.subarray(offset, offset + 4)]).toEqual([80, 120, 180, 255]);
    expect(execution.traces[0]?.outsideMatteMaxDelta).toBe(0);
  });
});

it.each([1000, 4000])('keeps the measured blend at %i px with zero writes across a protected edge', async nativeWidth => {
  const size = { width: 1000, height: 1000 };
  const nativeSize = { width: nativeWidth, height: nativeWidth };
  const working = { ...size, data: new Uint8Array(size.width * size.height * 4).fill(170) };
  const native = { ...nativeSize, data: new Uint8Array(nativeWidth * nativeWidth * 4).fill(170) };
  for (const raster of [working, native]) {
    for (let i = 3; i < raster.data.length; i += 4) raster.data[i] = 255;
  }
  const mark = rectMask(size.width, size.height, { x: 68, y: 64, width: 48, height: 40 });
  const hardware = rectMask(size.width, size.height, { x: 68, y: 74, width: 3, height: 18 });
  const scope = (ref: PartRef, grid: 'working' | 'native-roi', roi?: PixelRect) => {
    const output = grid === 'working' ? size : nativeSize;
    const mask = 'part' in ref && ref.part === 'hardware' ? hardware : mark;
    return projectWriteScope(mask, size, output, roi ?? { x: 0, y: 0, ...output });
  };
  const atlas: PartAtlas = {
    workingSize: size, nativeSize, getMask: scope, getWriteScope: () => (grid, roi) => scope({ part: 'mark' }, grid, roi),
    isReliable: () => true, listParts: () => ['mark', 'hardware'], listPicks: () => [],
    getPartMeta: () => ({ id: 'mark', kind: 'mark', label: 'Mark', reliable: true, coverage: 0.00192,
      nativeMarkGrounded: true, dominantRgb: [220, 20, 20], box: { left: 680, top: 640, right: 1160, bottom: 1040 } }),
  };
  const patch = { id: 'mark', kind: 'patch', where: { part: 'mark' }, protect: { part: 'hardware' },
    source: { op: 'remove-mark', params: {} }, detail: 'none' } as const;
  const program: LayerProgram = { programId: 'test-blend', sourceSha256: 'a'.repeat(64), steerEpoch: 0, reframe: null,
    queries: [], intent: [{ id: 'i', layerId: 'mark', say: 'Remove the mark.' }], attempts: [], pre: [patch], post: [] };
  const blend = { ...program, pre: [{ ...patch, blend: { poissonSeam: true } }] } as const;
  const port: RunSourceFn = (_source, crop) => ({ ...crop, data: crop.data.map((value, i) => i % 4 === 3 ? value : 150) });
  const input = { atlas, program, workingSource: working, nativeSource: native, goal: 'Remove the mark.',
    runSource: port, resolveMatte: adaptResolveMatteForRunner(), target: 'preview' as const };
  const cache = createLayerRenderCache();
  const control = await executeLayerProgram({ ...input, cache });
  const preview = await executeLayerProgram({ ...input, program: blend, cache });
  const warm = await executeLayerProgram({ ...input, program: blend, cache });
  expect(warm.traces[0]?.fromCache).toBe(true);
  expect(warm.raster.data).toEqual(preview.raster.data);
  const boundary = (70 * size.width + 68) * 4;
  expect(control.raster.data[boundary]).toBe(150);
  expect(preview.raster.data[boundary]).toBeGreaterThan(150);
  const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(preview).programSteps!).after;
  const cold = await executeLayerProgram({ ...input, program: blend, workingSource: native, target: 'native-keep',
    cache: createLayerRenderCache() });
  const n = nativeWidth / size.width;
  let changed = 0, maxDrift = 0, rejected = 0;
  for (let y = 63 * n; y < 105 * n; y++) {
    for (let x = 67 * n; x < 117 * n; x++) {
      const p = (y * native.width + x) * 4;
      const q = Math.floor(y / n) * size.width + Math.floor(x / n);
      maxDrift = Math.max(maxDrift, Math.abs(kept.data[p]! - cold.raster.data[p]!));
      if (kept.data[p] !== native.data[p]) changed++;
      if (hardware[q] || !mark[q]) {
        rejected++;
        expect(kept.data.subarray(p, p + 4)).toEqual(native.data.subarray(p, p + 4));
      }
    }
  }
  const reduced = n === 1 ? kept.data : downsampleWholePhotoRgba(kept.data, nativeWidth, nativeWidth, size.width, size.height);
  let previewDrift = 0;
  for (let y = 63; y < 105; y++) for (let x = 67; x < 117; x++) {
    const i = (y * size.width + x) * 4;
    for (let channel = 0; channel < 4; channel++) {
      previewDrift = Math.max(previewDrift, Math.abs(reduced[i + channel]! - preview.raster.data[i + channel]!));
    }
  }
  expect(changed).toBeGreaterThan(0);
  expect(rejected).toBeGreaterThan(0);
  expect(maxDrift).toBeLessThanOrEqual(1);
  expect(previewDrift).toBeLessThanOrEqual(1);
  const host = createLargeDocumentHost(nativeWidth, nativeWidth, native.data);
  const signal = new AbortController().signal;
  try {
    const capture = (await host.port.capture(signal))!;
    const grid = { width: capture.asset.width, height: capture.asset.height };
    const boundAtlas: PartAtlas = {
      ...atlas, workingSize: grid,
      getMask: (ref, gridName, roi) => {
        const output = gridName === 'native-roi' ? nativeSize : grid;
        const mask = 'part' in ref && ref.part === 'hardware' ? hardware : mark;
        return projectWriteScope(mask, size, output, roi ?? { x: 0, y: 0, ...output });
      },
      getWriteScope: () => (gridName, roi) => boundAtlas.getMask({ part: 'mark' }, gridName, roi)!,
    };
    const hostPreview = await executeLayerProgram({ ...input, program: blend, atlas: boundAtlas,
      workingSource: { ...grid, data: decodeGeneralImagePixels(capture.asset)! }, cache: createLayerRenderCache() });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const issued = issueLayerProgramFrameKeep({ binding: capture.binding, sourcePixels: capture.asset,
      execution: hostPreview, nativeSize })!;
    const publish = (frameKeep: typeof issued.frameKeep) => host.port.publish({
      binding: capture.binding, pixels: issued.pixels, frameKeep, signal, name: 'Blend patch', form: 'replacement',
    });
    await expect(publish({ ...issued.frameKeep })).resolves.toMatchObject({ status: 'invalid' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    await expect(publish(issued.frameKeep)).resolves.toMatchObject({ status: 'published' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toEqual(host.originalDoc);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(host.installedRasters.size).toBe(0);
  } finally {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ resourceBridge: null });
  }
  console.info('LayerProgram BlendSpec', { nativeWidth, reached: 1, triggered: changed, adversarialRejected: rejected, maxDrift, previewDrift,
    keepHistory: 1, undoHistory: 0 });
}, 180_000);
