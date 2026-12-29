import { prepareProjectMethodNativePixels } from './projectMethodNativePixels';
import { afterEach, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { applyProjectMethodCandidate, projectMethodResultDocument } from './projectMethodResources';
import {
  keepableSizeSuggestionNote,
  largestKeepableProjectMethodSize,
  projectMethodDeviceSnapshotLimit,
  projectMethodDocumentFitsDevice,
  unkeepableSizeMessage,
} from './projectMethodResultResources';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import * as snapshots from '@/lib/library/projectDocuments';
import { primeDeviceMemoryFromHost, resetDeviceMemoryForTests } from '@/lib/platform/deviceMemoryBudget';
import { installPlatformHost, webPlatformHost } from '@/lib/platform/host/platformHost';

const initial = useEditorStore.getState();
afterEach(() => useEditorStore.setState(initial, true));
async function setup() {
  const { trials } = await sampleTestProof(await sampleTestVersion());
  const result = trials[0]!.result;
  if (result.status !== 'checks-passed') throw new Error('No candidate');
  const c = result.candidate;
  const original = createRasterLayer({ name: 'Original', width: c.source.width, height: c.source.height });
  const before = createDocument({ name: 'Photo', width: c.source.width, height: c.source.height, layers: [original] });
  useEditorStore.getState().setDocument(before);
  const pixels = new Map<string, Uint8Array>(), masks = new Map<string, Float32Array>();
  const renderer = { uploadAndVerifyPixelsToLayerChecked: vi.fn((id: string, _w: number, _h: number, rgba: Uint8Array) => { pixels.set(id, rgba.slice()); return true; }),
    uploadMaskDataTopDown: vi.fn((id: string, _w: number, _h: number, mask: Float32Array) => { masks.set(id, mask.slice()); }),
    disposeLayerResource: vi.fn((id: string) => { pixels.delete(id); masks.delete(id); }), invalidate: vi.fn() };
  return { before, c, renderer, pixels, masks };
}
it('keeps full source/mask/transform/nodes in one History command and exactly restores on Undo/Redo', async () => {
  const { before, c, renderer, pixels, masks } = await setup();
  const kept = applyProjectMethodCandidate(c, before, renderer);
  expect(kept).not.toBeNull();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  const after = useEditorStore.getState().document!;
  expect([after.width, after.height]).toEqual([c.width, c.height]);
  expect(after.layers[0]).toMatchObject({ id: before.layers[0]!.id, visible: false });
  const subject = after.layers.at(-1)!;
  expect(subject.effects).toEqual(c.effects); expect(subject.hasMask).toBe(true);
  expect(subject.sourceSize).toEqual({ w: c.source.width, h: c.source.height });
  const native = prepareProjectMethodNativePixels(c);
  expect(pixels.get(subject.id)).toEqual(native.foreground);
  expect(masks.get(subject.id)).toEqual(native.alpha);
  const uploaded = pixels.get(subject.id)!.slice();
  c.source.rgba.fill(0);
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toBe(before); expect(pixels.size).toBe(0);
  useEditorStore.getState().redo();
  expect(useEditorStore.getState().document?.layers).toEqual(after.layers);
  expect(pixels.get(subject.id)).toEqual(uploaded);
});
it('keeps an output-grid contact shadow below the subject and removes it with one Undo', async () => {
  const { before, c, renderer, pixels, masks } = await setup();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  const shadowAlpha = new Uint8Array(c.width * c.height);
  shadowAlpha[shadowAlpha.length - 10] = 64;
  const kept = applyProjectMethodCandidate({ ...c, shadow: 'add', shadowAlpha }, before, renderer)!;
  const shadow = kept.after.layers.at(-2)!;
  expect(shadow).toMatchObject({ name: COPY.shadow, hasMask: true, sourceSize: { w: c.width, h: c.height }, offset: { x: 0, y: 0 } });
  expect(masks.get(shadow.id)).toEqual(Float32Array.from(shadowAlpha, value => value / 255));
  expect(pixels.get(shadow.id)?.slice(0, 4)).toEqual(Uint8Array.of(0, 0, 0, 255));
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toBe(before);
  expect(pixels.size).toBe(0);
});

it('disposes every newly uploaded resource when publication is refused or upload fails', async () => {
  const { before, c, renderer, pixels } = await setup();
  const reject = vi.spyOn(useEditorStore.getState(), 'commitCompletedDocumentResourceCommand').mockReturnValueOnce(null);
  expect(applyProjectMethodCandidate(c, before, renderer)).toBeNull();
  expect(pixels.size).toBe(0); reject.mockRestore();
  renderer.uploadAndVerifyPixelsToLayerChecked.mockReturnValueOnce(false);
  expect(() => applyProjectMethodCandidate(c, before, renderer)).toThrow();
  expect(pixels.size).toBe(0); expect(useEditorStore.getState().document).toBe(before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});
it('refuses a stale active document before allocating resources', async () => {
  const { before, c, renderer } = await setup();
  useEditorStore.getState().setDocument(createDocument({ name: 'Other', width: 10, height: 10 }));
  expect(applyProjectMethodCandidate(c, before, renderer)).toBeNull();
  expect(renderer.uploadAndVerifyPixelsToLayerChecked).not.toHaveBeenCalled();
});

it('uses opaque decontaminated foreground with one editable soft-alpha mask', async () => {
  const { before, c, renderer, pixels, masks } = await setup();
  const index = 25 * c.source.width + 25;
  c.source.rgba[index * 4 + 3] = 128; c.mask[index] = 128;
  const kept = applyProjectMethodCandidate(c, before, renderer)!;
  const subject = kept.after.layers.at(-1)!;
  expect(pixels.get(subject.id)![index * 4 + 3]).toBe(255);
  expect(masks.get(subject.id)![index]).toBeCloseTo(128 / 255);
});

it.each([[8495, 5663], [5792, 8688]])('fits an editable shadow result on a %i × %i original without allocating original pixels', (width, height) => {
  const sizes = { width, height };
  const original = createRasterLayer({ name: 'Original', ...sizes });
  const before = createDocument({ name: 'Photo', ...sizes, layers: [original] });
  const result = projectMethodResultDocument(before, {
    width: 1200,
    height: 1200,
    source: sizes,
    hasShadow: true,
    logo: { width: 240, height: 64, box: { x: 936, y: 1112, width: 240, height: 64 } },
  });
  expect(result.document.layers[0]).toEqual({ ...original, visible: false });
  expect(result.subject.sourceSize).toEqual({ w: width, h: height });
  expect(result.shadow?.sourceSize).toEqual({ w: 1200, h: 1200 });
  expect(result.shadow?.hasMask).toBe(true);
  expect(result.logo?.sourceSize).toEqual({ w: 240, h: 64 });
  expect(result.document.layers.at(-1)).toBe(result.logo);
  expect(snapshots.estimateProjectSnapshotBytes(result.document, 'editable')).toBeLessThan(snapshots.MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES);
});

it('keeps a corner Logo as its own editable layer in one History command with exact Undo and Redo', async () => {
  const { before, c, renderer, pixels } = await setup();
  const logoRgba = new Uint8Array(24 * 10 * 4);
  for (let i = 0; i < 24 * 10; i++) logoRgba.set([20, 70, 140, 255], i * 4);
  const logo = { width: 24, height: 10, rgba: logoRgba, box: { x: c.width - 28, y: c.height - 14, width: 24, height: 10 } };
  const kept = applyProjectMethodCandidate({ ...c, logo }, before, renderer)!;
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  const logoLayer = kept.after.layers.at(-1)!;
  expect(logoLayer.name).toBe('Logo');
  expect(logoLayer.offset).toEqual({ x: logo.box.x, y: logo.box.y });
  expect(pixels.get(logoLayer.id)).toEqual(logoRgba);
  logoRgba.fill(0);
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toBe(before);
  expect(pixels.size).toBe(0);
  useEditorStore.getState().redo();
  expect(pixels.get(logoLayer.id)?.slice(0, 4)).toEqual(new Uint8Array([20, 70, 140, 255]));
});

it('samples the compact editable shadow at output pixel centers with the framing translation', async () => {
  const { before, c, renderer, masks } = await setup();
  const budget = vi.spyOn(snapshots, 'estimateProjectSnapshotBytes').mockReturnValue(snapshots.MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES + 1);
  const shadowAlpha = new Uint8Array(c.source.width * c.source.height);
  shadowAlpha.set([0, 64]);
  shadowAlpha.set([128, 255], c.source.width);
  try {
    const { after } = applyProjectMethodCandidate({ ...c, shadowAlpha,
      transform: { ...c.transform, scale: 0.5, translateX: 1, translateY: 0 } }, before, renderer)!;
    const shadow = after.layers.at(-2)!;
    const mask = masks.get(shadow.id)!;
    expect(mask).toHaveLength(c.width * c.height);
    expect(mask[0]).toBe(0);
    expect(mask[1]).toBeCloseTo((64 + 128 + 255) / (4 * 255), 6);
  } finally { budget.mockRestore(); }
});

it('falls back to an output-size Shadow layer while preserving native Subject and topmost Logo under the 48 MP budget', async () => {
  // Verify the real 48 MP (8000 × 6000) snapshot budget triggers `shadowAtOutputSize` with a Logo layer present.
  const size48Mp = { width: 8000, height: 6000 };
  const original48 = createRasterLayer({ name: 'Original', ...size48Mp });
  const before48 = createDocument({ name: 'Camera48MP', ...size48Mp, layers: [original48] });
  const layout48 = projectMethodResultDocument(before48, {
    width: 1200,
    height: 1200,
    source: size48Mp,
    hasShadow: true,
    logo: { width: 226, height: 52, box: { x: 954, y: 1128, width: 226, height: 52 } },
  });
  expect(layout48.shadowAtOutputSize).toBe(true);
  expect(layout48.shadow?.sourceSize).toEqual({ w: 1200, h: 1200 });
  expect(layout48.subject.sourceSize).toEqual({ w: 8000, h: 6000 });
  expect(layout48.logo?.sourceSize).toEqual({ w: 226, h: 52 });
  expect(layout48.document.activeLayerId).toBe(layout48.subject.id);
  expect(layout48.document.layers.map(l => l.name)).toEqual(['Original', COPY.background, COPY.shadow, COPY.subject, COPY.logo]);
  expect(snapshots.estimateProjectSnapshotBytes(layout48.document, 'editable')).toBeLessThan(snapshots.MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES);

  // Also run `applyProjectMethodCandidate` end-to-end through the compact shadow fallback with a Logo layer present,
  // verifying layer order, uploaded resource dimensions, single History command, Undo disposal, and Redo restoration.
  const { before, c, renderer, pixels, masks } = await setup();
  const realEstimate = snapshots.estimateProjectSnapshotBytes;
  const budget = vi.spyOn(snapshots, 'estimateProjectSnapshotBytes').mockImplementationOnce(() => snapshots.MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES + 1)
    .mockImplementation(realEstimate);
  const shadowAlpha = new Uint8Array(c.source.width * c.source.height);
  shadowAlpha.set([0, 64]);
  shadowAlpha.set([128, 255], c.source.width);
  const logoRgba = new Uint8Array(12 * 6 * 4);
  for (let i = 0; i < 12 * 6; i++) logoRgba.set([28, 64, 124, 255], i * 4);
  const logo = { width: 12, height: 6, rgba: logoRgba, box: { x: 16, y: 22, width: 12, height: 6 } };
  try {
    const outW = c.source.width - 2, outH = c.source.height - 2;
    const kept = applyProjectMethodCandidate({
      ...c,
      width: outW,
      height: outH,
      shadowAlpha,
      logo,
      transform: { ...c.transform, scale: 0.5, translateX: 1, translateY: 0 },
    }, before, renderer)!;
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    const { after } = kept;
    expect(after.layers.map(l => l.name)).toEqual(['Original', COPY.background, COPY.shadow, COPY.subject, COPY.logo]);
    const shadowLayer = after.layers.at(-3)!;
    const subjectLayer = after.layers.at(-2)!;
    const logoLayer = after.layers.at(-1)!;
    expect(after.activeLayerId).toBe(subjectLayer.id);
    expect(shadowLayer.sourceSize).toEqual({ w: outW, h: outH });
    expect(subjectLayer.sourceSize).toEqual({ w: c.source.width, h: c.source.height });
    expect(logoLayer.offset).toEqual({ x: 16, y: 22 });
    const shadowMask = masks.get(shadowLayer.id)!;
    expect(shadowMask).toHaveLength(outW * outH);
    expect(shadowMask[1]).toBeCloseTo((64 + 128 + 255) / (4 * 255), 6);
    expect(pixels.get(logoLayer.id)).toEqual(logoRgba);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(pixels.size).toBe(0);
    expect(masks.size).toBe(0);

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers.map(l => l.name)).toEqual(['Original', COPY.background, COPY.shadow, COPY.subject, COPY.logo]);
    expect(masks.get(shadowLayer.id)).toHaveLength(outW * outH);
    expect(pixels.get(logoLayer.id)?.slice(0, 4)).toEqual(new Uint8Array([28, 64, 124, 255]));
  } finally {
    budget.mockRestore();
  }
});

it('caps a 24-photo 12–24 MP set to the largest keepable size on web, keeps full size on >= 16 GB desktop, and leaves small photos unchanged', async () => {
  const photos24 = [
    ...Array.from({ length: 19 }, () => ({ width: 4000, height: 3000, layerCount: 1 })),
    ...Array.from({ length: 5 }, () => ({ width: 4919, height: 4919, layerCount: 1 })),
  ];
  const webFit = largestKeepableProjectMethodSize({ width: 4919, height: 4919 }, photos24, { shadow: 'keep', ramBytes: null });
  expect(webFit.capped).toBe(true);
  expect(webFit.size).not.toBeNull();
  expect(webFit.size!.width).toBe(webFit.size!.height);
  expect(webFit.size!.width).toBeLessThan(4919);
  expect(keepableSizeSuggestionNote(webFit.size!)).toBe(`${webFit.size!.width} px, the largest this device can keep`);

  // Every photo in the 24-photo set fits under 640 MiB at the suggested size, and +1 px exceeds the budget.
  for (const photo of [{ width: 4000, height: 3000 }, { width: 4919, height: 4919 }]) {
    const before = createDocument({ name: 'Photo', ...photo, layers: [createRasterLayer({ name: 'Original', ...photo })] });
    const kept = projectMethodResultDocument(before, { ...webFit.size!, source: photo, hasShadow: true, shadow: 'keep', shadowOnOutput: true });
    expect(snapshots.estimateProjectSnapshotBytes(kept.document, 'editable')).toBeLessThanOrEqual(snapshots.MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES);
    expect(projectMethodDocumentFitsDevice(kept.document, null)).toBe(true);
  }
  const onePxLarger = largestKeepableProjectMethodSize({ width: webFit.size!.width + 1, height: webFit.size!.height + 1 }, photos24, { shadow: 'keep', ramBytes: null });
  expect(onePxLarger.capped).toBe(true);
  expect(onePxLarger.size).toEqual(webFit.size);

  // Desktop >= 16 GB (cx/mb-u5-bigproject) asks the host and keeps full 4919 px; 8 GB stays on web limits.
  const mac16Fit = largestKeepableProjectMethodSize({ width: 4919, height: 4919 }, photos24, { shadow: 'keep', ramBytes: 16 * 1024 ** 3 });
  expect(mac16Fit.capped).toBe(false);
  expect(mac16Fit.size).toEqual({ width: 4919, height: 4919 });
  const mac8Fit = largestKeepableProjectMethodSize({ width: 4919, height: 4919 }, photos24, { shadow: 'keep', ramBytes: 8 * 1024 ** 3 });
  expect(mac8Fit.capped).toBe(true);
  expect(mac8Fit.size).toEqual(webFit.size);

  // Single 50 MP photo: capped on web with working size named, untouched on 16 GB+ desktop.
  const photo50Mp = [{ width: 8192, height: 6144, layerCount: 1 }];
  const web50 = largestKeepableProjectMethodSize({ width: 8192, height: 6144 }, photo50Mp, { shadow: 'keep', ramBytes: null });
  expect(web50.capped).toBe(true);
  expect(web50.size).not.toBeNull();
  const before50 = createDocument({ name: 'Photo50', width: 8192, height: 6144, layers: [createRasterLayer({ name: 'Original', width: 8192, height: 6144 })] });
  const kept50 = projectMethodResultDocument(before50, { ...web50.size!, source: { width: 8192, height: 6144 }, hasShadow: true, shadow: 'keep', shadowOnOutput: true });
  expect(snapshots.estimateProjectSnapshotBytes(kept50.document, 'editable')).toBeLessThanOrEqual(snapshots.MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES);
  expect(unkeepableSizeMessage({ width: 8192, height: 6144 }, web50.size)).toContain(`${web50.size!.width} × ${web50.size!.height} px`);
  const mac50 = largestKeepableProjectMethodSize({ width: 8192, height: 6144 }, photo50Mp, { shadow: 'keep', ramBytes: 16 * 1024 ** 3 });
  expect(mac50.capped).toBe(false);
  expect(mac50.size).toEqual({ width: 8192, height: 6144 });

  // Small photos: nothing changes on web.
  const smallPhotos = Array.from({ length: 10 }, () => ({ width: 2000, height: 2000, layerCount: 1 }));
  const smallFit = largestKeepableProjectMethodSize({ width: 2000, height: 2000 }, smallPhotos, { shadow: 'keep', ramBytes: null });
  expect(smallFit.capped).toBe(false);
  expect(smallFit.size).toEqual({ width: 2000, height: 2000 });

  // Device limit is asked of the installed PlatformHost rather than hardcoded.
  try {
    resetDeviceMemoryForTests();
    installPlatformHost({
      ...webPlatformHost,
      memory: { limits: async () => ({ ok: true, value: { heapLimitBytes: 4 * 1024 ** 3, deviceMemoryBytes: 32 * 1024 ** 3 } }) },
    });
    await primeDeviceMemoryFromHost();
    expect(projectMethodDeviceSnapshotLimit().expanded).toBe(true);
    expect(projectMethodDeviceSnapshotLimit().totalBytes).toBe(2 * 1024 ** 3);
  } finally {
    installPlatformHost(webPlatformHost);
    resetDeviceMemoryForTests();
  }
  expect(projectMethodDeviceSnapshotLimit().expanded).toBe(false);
  expect(projectMethodDeviceSnapshotLimit().totalBytes).toBe(snapshots.MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES);
});
