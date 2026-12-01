import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as digest from '@/lib/automation/core/digest';
import * as documentBytes from '@/lib/document/documentTabs';
import { createGeneralImageNativeAdjustmentClient, admitGeneralImageNativeAdjustmentBaseWitness } from '@/lib/automation/generalImage/nativeAdjustmentStepClient';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset } from '@/lib/automation/generalImage/types';
import type { GeneralImageNativeAdjustmentStep, GeneralImageNativeAdjustmentBaseRequest, GeneralImageNativeAdjustmentBaseAttestation } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { deferProjectPhotoKeepHistory } from '@/state/projectPhotoKeepHistory';
import { createGeneralImageCanvasPort } from './generalImageCanvasHost';
import { captureNativeStageAddedState } from './generalImageNativeAdjustmentStage';

const original = new Uint8Array([10, 20, 30, 1, 40, 50, 60, 255, 70, 80, 90, 255]);
const current = new Uint8Array([10, 20, 30, 1, 80, 70, 60, 255, 70, 80, 90, 255]);
const nativeResult = new Uint8Array([10, 20, 30, 1, 90, 70, 60, 255, 70, 80, 90, 255]);
const tone = { adjustment: 'brightness-contrast' as const, values: { brightness: 0.1, contrast: 0 }, name: 'Tone' };
function harness() {
  const root = createRasterLayer({ id: 'root', name: 'Original root', width: 3, height: 1 });
  const hidden = { ...createRasterLayer({ id: 'hidden', name: 'Already hidden', width: 3, height: 1 }), visible: false };
  const document = createDocument({ id: 'native-original', name: 'Original', width: 3, height: 1, layers: [root, hidden], activeLayerId: root.id });
  useEditorStore.getState().setDocument(document);
  let rendered = original.slice();
  const maskPixels = new Map<string, Uint8Array>();
  const resources = new Set<string>(), uploaded: Float32Array[] = [], installed = new Map<string, Uint8Array>();
  const bridge = {
    installLayerPixelsChecked: vi.fn((layer: Layer, _width: number, _height: number, pixels: Uint8Array) => { resources.add(layer.id); installed.set(layer.id, pixels.slice()); return true; }),
    createMask: vi.fn((layer: Layer) => { resources.add(layer.id); }),
    uploadMask: vi.fn((_id: string, _width: number, _height: number, mask: Float32Array) => { uploaded.push(mask.slice()); maskPixels.set(_id, new Uint8Array([...mask].flatMap(value => { const byte = Math.round(Math.min(1, Math.max(0, value)) * 255); return [byte, byte, byte, 255]; }))); }),
    disposeLayer: vi.fn((id: string) => { resources.delete(id); installed.delete(id); maskPixels.delete(id); }),
    captureDrawableTiles: vi.fn((id: string, _kind: 'layer' | 'mask', _sourceId: string, rects: readonly { x: number; y: number; width: number; height: number }[]) => rects.map(rect => ({ ...rect, glY: 0, role: 'resource-mask' as const, storage: 'rgba8' as const, data: maskPixels.get(id)!.slice() }))),
  };
  useEditorStore.setState({ resourceBridge: bridge as unknown as LayerResourceBridge });
  const compositor = {
    readCompositePixelsSrgb: vi.fn((draft: typeof document) => ({ width: 3, height: 1, data: draft.layers.length === document.layers.length ? original.slice() : rendered.slice() })),
    captureDocumentResourceWitness: vi.fn(() => Object.freeze({})), documentResourceWitnessMatches: vi.fn(() => true),
    layerResourceAbsent: vi.fn((id: string) => !resources.has(id)),
    captureLayerResourceWitness: vi.fn((id: string) => resources.has(id) ? Object.freeze({ id }) : null),
    layerResourceWitnessMatches: vi.fn((witness: { id: string }) => resources.has(witness.id)),
  };
  const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 1 });
  return { document, bridge, compositor, port, resources, installed, uploaded, render: (pixels: Uint8Array) => { rendered = pixels.slice(); } };
}
async function region(source: GeneralImageAsset, id = 'region', alpha = [0, 255, 0]): Promise<GeneralImageRegionResource> {
  return { id, taskId: 'task', intentEpoch: 0, sourceAssetId: source.id, sourceSha256: await digest.sha256Bytes(decodeGeneralImagePixels(source)!), maskSha256: await digest.sha256Bytes(new Uint8Array(alpha)), width: 3, height: 1,
    provenance: 'model', modelId: 'sam', checkpointSha256: 'a'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 3, height: 1 }, coverage: 1 / 3, score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(...alpha)) };
}
async function currentBase(source: GeneralImageAsset, permission: GeneralImageAsset | null, footprint: GeneralImageAsset | null, parent = current) {
  let alive = true;
  const pixels = encodeGeneralImagePixels(3, 1, parent)!;
  const scope = { taskId: 'task', intentEpoch: 0, width: 3, height: 1, sourceSha256: await digest.sha256Bytes(original), protectionMaskSha256: permission ? await digest.sha256Bytes(decodeGeneralImagePixels(permission)!) : null, serviceContextDigest: null, goal: 'Continue the accepted result', userDirections: [], requirements: [{ id: 'req-1', text: 'Preserve prior work' }] };
  const request: GeneralImageNativeAdjustmentBaseRequest = { ...scope, version: GENERAL_IMAGE_PROTOCOL, purpose: 'native-adjustment', outputId: 'accepted-python-output', acceptedReviewId: 'accepted-review', selectionRevision: 2, scopeDigest: await digestGeneralImageWorkingScope(scope), candidate: pixels, footprint: footprint === permission ? { kind: 'original-permission', maskSha256: null } : { kind: 'registered-effective-mask', maskSha256: await digest.sha256Bytes(decodeGeneralImagePixels(footprint!)!) } };
  const { candidate: _candidate, ...body } = request;
  const attestation: GeneralImageNativeAdjustmentBaseAttestation = { ...body, attestationId: 'native-attestation', candidatePixelDigest: await digest.sha256Bytes(parent), candidatePngDigest: await digest.sha256Bytes(encodeRgba8Png({ width: 3, height: 1, data: parent })), expiresAt: Date.now() + 60_000 };
  const transport = vi.fn(async (path: string, value: unknown) => path.endsWith('attest-base') ? attestation : { ...(value as object), consumed: true });
  const client = createGeneralImageNativeAdjustmentClient(transport);
  const signal = new AbortController().signal;
  const issued = await client.attestNativeAdjustmentBase(request, signal);
  const consumption = await client.consumeNativeAdjustmentBase({ version: GENERAL_IMAGE_PROTOCOL, purpose: 'native-adjustment', taskId: 'task', intentEpoch: 0, attestationId: issued.attestationId, selectionRevision: 2, scopeDigest: request.scopeDigest }, signal);
  const witness = await admitGeneralImageNativeAdjustmentBaseWitness({ attestation: issued, consumption, source, protectionMask: permission, pixels, footprint, isCurrent: () => alive });
  if (!witness) throw new Error('Missing privately admitted native base.');
  return { witness, transport, expireParent: () => { alive = false; } };
}
function mask(id: string, alpha: readonly number[]): GeneralImageAsset {
  return { ...encodeGeneralImagePixels(3, 1, new Uint8Array(alpha.flatMap(value => [0, 0, 0, value])))!, id, name: id, role: 'mask' };
}
beforeEach(() => { useEditorStore.getState().setDocument(null); useEditorStore.setState({ resourceBridge: null }); });
afterEach(() => { vi.restoreAllMocks(); });

describe('checked editable native adjustment staging', () => {
  it('can withdraw a native project Keep and release its masks after a refused save', async () => {
    const h = harness(), signal = new AbortController().signal, capture = await h.port.capture(signal);
    if (!capture) throw new Error('Missing capture.');
    h.render(nativeResult);
    const staged = await h.port.stageNativeAdjustmentStep!({ binding: capture.binding, source: capture.asset,
      step: { base: 'ORIGINAL', operations: [{ ...tone, kind: 'masked-adjustment', regionId: 'region' }] },
      regions: [await region(capture.asset)], protectionMask: null, base: null, signal });
    if (!staged) throw new Error('Missing stage.');
    const before = useEditorStore.getState();
    const token = before.acquireDocumentIsolation(h.document.id);
    const tentative = deferProjectPhotoKeepHistory(token);
    try {
      expect(await h.port.publishComposition!({ stagedId: staged.stagedId, signal }, tentative.options)).toMatchObject({ status: 'published' });
      const command = commandPublishedForDocument(useEditorStore.getState().document!);
      if (!command) throw new Error('Missing Keep command.');
      tentative.rollback(command);
      expect(useEditorStore.getState().document).toBe(before.document);
      expect(useEditorStore.getState().history).toBe(before.history);
      expect(useEditorStore.getState().dirty).toBe(before.dirty);
      expect(h.resources.size).toBe(0);
    } finally { before.releaseDocumentIsolation(token, () => true); }
  });
  it('refuses a foreign wrong-size resource ID without adopting or disposing it', async () => {
    const h = harness(), signal = new AbortController().signal, capture = await h.port.capture(signal);
    if (!capture) throw new Error('Missing capture');
    let foreignId = '';
    h.compositor.layerResourceAbsent.mockImplementation(id => { foreignId = id; h.resources.add(id); return false; });
    // A dimensioned witness reports null for the occupied wrong-size ID, while the namespace probe reports occupied.
    h.compositor.captureLayerResourceWitness.mockImplementation(id => id === foreignId ? null : h.resources.has(id) ? { id } : null);
    const staged = await h.port.stageNativeAdjustmentStep!({ binding: capture.binding, source: capture.asset,
      step: { base: 'ORIGINAL', operations: [{ ...tone, kind: 'masked-adjustment', regionId: 'region' }] },
      regions: [await region(capture.asset)], protectionMask: null, base: null, signal });
    expect(staged).toBeNull(); expect(foreignId).not.toBe(''); expect(h.resources.has(foreignId)).toBe(true);
    expect(h.compositor.captureLayerResourceWitness(foreignId)).toBeNull();
    expect(h.bridge.createMask).not.toHaveBeenCalled(); expect(h.bridge.installLayerPixelsChecked).not.toHaveBeenCalled();
    expect(h.bridge.disposeLayer).not.toHaveBeenCalled(); expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
  it('stages four real ORIGINAL adjustment layers in order and publishes one reversible history command', async () => {
    const h = harness(), signal = new AbortController().signal, capture = await h.port.capture(signal);
    if (!capture) throw new Error('Missing capture.');
    h.render(nativeResult);
    const operations = [0.1, 0.2, 0.3, 0.4].map((brightness, index) => ({ ...tone, kind: 'masked-adjustment' as const, regionId: 'region', values: { brightness, contrast: 0 }, name: `Tone ${index}` }));
    const staged = await h.port.stageNativeAdjustmentStep!({ binding: capture.binding, source: capture.asset, step: { base: 'ORIGINAL', operations }, regions: [await region(capture.asset)], protectionMask: null, base: null, signal });
    expect(staged).not.toBeNull(); expect(useEditorStore.getState().document).toBe(h.document); expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(h.uploaded).toHaveLength(4); for (const coverage of h.uploaded) expect([...coverage]).toEqual([0, 1, 0]);
    expect(await h.port.publishComposition!({ stagedId: staged!.stagedId, signal })).toMatchObject({ status: 'published', form: 'overlay' });
    const published = useEditorStore.getState().document!;
    expect(published.layers.slice(2).map(layer => layer.effects[0]?.params.brightness)).toEqual([0.1, 0.2, 0.3, 0.4]);
    expect(published.layers.slice(2).every(layer => layer.type === 'adjustment' && layer.hasMask)).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo(); expect(useEditorStore.getState().document?.layers.map(layer => [layer.id, layer.visible])).toEqual(h.document.layers.map(layer => [layer.id, layer.visible]));
    useEditorStore.getState().redo(); expect(useEditorStore.getState().document?.layers).toHaveLength(6);
  });
  it('uses one exact CURRENT footprint for all editable layers and retains roots without retaining parent authority in history', async () => {
    const h = harness(), signal = new AbortController().signal, capture = await h.port.capture(signal);
    if (!capture) throw new Error('Missing capture.');
    const permission = mask('permission', [0, 255, 255]), footprint = mask('footprint', [0, 128, 0]);
    const base = await currentBase(capture.asset, permission, footprint); h.render(nativeResult);
    const staged = await h.port.stageNativeAdjustmentStep!({ binding: capture.binding, source: capture.asset, step: { base: 'CURRENT', operations: [tone, tone, tone, tone] }, regions: [], protectionMask: permission, base: base.witness, signal });
    expect(staged).not.toBeNull(); expect(Object.isFrozen(footprint)).toBe(true);
    expect(h.uploaded).toHaveLength(4); for (const coverage of h.uploaded) expect([...coverage]).toEqual([0, Math.fround(128 / 255), 0]);
    expect(new Set(h.bridge.uploadMask.mock.calls.map(call => call[3])).size).toBe(1);
    for (const call of h.bridge.uploadMask.mock.calls) expect([...call[3]]).toEqual([0, 0, 0]);
    base.expireParent();
    expect(await h.port.publishComposition!({ stagedId: staged!.stagedId, signal })).toMatchObject({ status: 'published', form: 'replacement' });
    const published = useEditorStore.getState().document!;
    expect(published.layers.slice(0, 2).map(layer => layer.visible)).toEqual([false, false]);
    expect(published.layers[2]?.type).toBe('raster'); expect([...h.installed.values()][0]).toEqual(current);
    expect(published.layers.slice(3).every(layer => layer.type === 'adjustment' && layer.hasMask)).toBe(true);
    useEditorStore.getState().undo(); expect(useEditorStore.getState().document?.layers.map(layer => layer.visible)).toEqual([true, false]);
    useEditorStore.getState().redo(); expect(base.transport).toHaveBeenCalledTimes(2);
    expect(h.uploaded.slice(4).every(coverage => coverage[1] === Math.fround(128 / 255))).toBe(true);
  });
  it('resolves explicit original-permission footprint without applying fractional permission twice', async () => {
    const h = harness(), signal = new AbortController().signal, capture = await h.port.capture(signal);
    if (!capture) throw new Error('Missing capture.');
    const permission = mask('permission', [0, 128, 0]), base = await currentBase(capture.asset, permission, permission); h.render(nativeResult);
    const staged = await h.port.stageNativeAdjustmentStep!({ binding: capture.binding, source: capture.asset, step: { base: 'CURRENT', operations: [tone] }, regions: [], protectionMask: permission, base: base.witness, signal });
    expect(staged).not.toBeNull(); expect(h.uploaded[0]?.[1]).toBe(Math.fround(128 / 255));
    await h.port.releaseComposition!(staged!.stagedId); expect(h.resources.size).toBe(0);
  });
  it.each(['outside', 'alpha'] as const)('refuses the actual ORIGINAL draft after %s preservation fails and releases its resources', async failure => {
    const h = harness(), signal = new AbortController().signal, capture = await h.port.capture(signal);
    if (!capture) throw new Error('Missing capture.');
    const bad = nativeResult.slice(); bad[failure === 'outside' ? 0 : 7]++;
    h.render(bad);
    expect(await h.port.stageNativeAdjustmentStep!({ binding: capture.binding, source: capture.asset, step: { base: 'ORIGINAL', operations: [{ ...tone, kind: 'masked-adjustment', regionId: 'region' }] }, regions: [await region(capture.asset)], protectionMask: null, base: null, signal })).toBeNull();
    expect(h.resources.size).toBe(0); expect(useEditorStore.getState().document).toBe(h.document); expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
  it('refuses CURRENT output changes outside the registered footprint even inside original permission', async () => {
    const h = harness(), signal = new AbortController().signal, capture = await h.port.capture(signal);
    if (!capture) throw new Error('Missing capture.');
    const permission = mask('permission', [0, 255, 255]), footprint = mask('footprint', [0, 255, 0]), base = await currentBase(capture.asset, permission, footprint);
    const bad = nativeResult.slice(); bad[8]++; h.render(bad);
    expect(await h.port.stageNativeAdjustmentStep!({ binding: capture.binding, source: capture.asset, step: { base: 'CURRENT', operations: [tone] }, regions: [], protectionMask: permission, base: base.witness, signal })).toBeNull(); expect(h.resources.size).toBe(0);
  });
  it('refuses a raw DTO witness before GPU allocation and rejects CURRENT region-bearing operations', async () => {
    const h = harness(), signal = new AbortController().signal, capture = await h.port.capture(signal);
    if (!capture) throw new Error('Missing capture.');
    const base = await currentBase(capture.asset, null, null);
    const input = { binding: capture.binding, source: capture.asset, step: { base: 'CURRENT' as const, operations: [tone] }, regions: [], protectionMask: null, base: { ...base.witness }, signal };
    expect(await h.port.stageNativeAdjustmentStep!(input)).toBeNull();
    expect(await h.port.stageNativeAdjustmentStep!({ ...input, base: base.witness, step: { base: 'CURRENT', operations: [{ ...tone, kind: 'masked-adjustment', regionId: 'region' }] } as unknown as GeneralImageNativeAdjustmentStep })).toBeNull();
    expect(h.bridge.createMask).not.toHaveBeenCalled();
  });
  it('cleans partial mask allocations and refunds a refused stage before a later attempt', async () => {
    const h = harness(), signal = new AbortController().signal, capture = await h.port.capture(signal);
    if (!capture) throw new Error('Missing capture.');
    const resource = await region(capture.asset); h.render(nativeResult);
    h.bridge.createMask.mockImplementationOnce((layer: Layer) => { h.resources.add(layer.id); throw new Error('partial mask'); });
    const input = { binding: capture.binding, source: capture.asset, step: { base: 'ORIGINAL' as const, operations: [{ ...tone, kind: 'masked-adjustment' as const, regionId: 'region' }] }, regions: [resource], protectionMask: null, base: null, signal };
    expect(await h.port.stageNativeAdjustmentStep!(input)).toBeNull(); expect(h.resources.size).toBe(0);
    expect(await h.port.stageNativeAdjustmentStep!(input)).not.toBeNull();
  });
  it('uses the union of distinct ORIGINAL operation masks rather than the broader task permission', async () => {
    const h = harness(), signal = new AbortController().signal, capture = await h.port.capture(signal);
    if (!capture) throw new Error('Missing capture.');
    const first = await region(capture.asset, 'first', [255, 0, 0]), second = await region(capture.asset, 'second', [0, 255, 0]); h.render(nativeResult);
    const staged = await h.port.stageNativeAdjustmentStep!({ binding: capture.binding, source: capture.asset, step: { base: 'ORIGINAL', operations: [{ ...tone, kind: 'masked-adjustment', regionId: 'first' }, { ...tone, kind: 'masked-adjustment', regionId: 'second' }] }, regions: [first, second], protectionMask: null, base: null, signal });
    expect(staged).not.toBeNull(); expect(h.uploaded.map(coverage => [...coverage])).toEqual([[1, 0, 0], [0, 1, 0]]);
    await h.port.releaseComposition!(staged!.stagedId); expect(h.resources.size).toBe(0);
  });
  it('refuses Stop after asynchronous source verification and releases a held native stage on cancelled Keep', async () => {
    const h = harness(), stop = new AbortController(), capture = await h.port.capture(stop.signal);
    if (!capture) throw new Error('Missing capture.');
    const resource = await region(capture.asset); h.render(nativeResult);
    const hash = digest.sha256Bytes;
    const hashing = vi.spyOn(digest, 'sha256Bytes').mockImplementationOnce(async bytes => { const value = await hash(bytes); stop.abort(); return value; });
    const input = { binding: capture.binding, source: capture.asset, step: { base: 'ORIGINAL' as const, operations: [{ ...tone, kind: 'masked-adjustment' as const, regionId: 'region' }] }, regions: [resource], protectionMask: null, base: null, signal: stop.signal };
    expect(await h.port.stageNativeAdjustmentStep!(input)).toBeNull(); expect(h.resources.size).toBe(0); expect(h.bridge.createMask).not.toHaveBeenCalled(); hashing.mockRestore();
    const keep = new AbortController(), staged = await h.port.stageNativeAdjustmentStep!({ ...input, signal: keep.signal });
    expect(staged).not.toBeNull(); keep.abort();
    expect(await h.port.publishComposition!({ stagedId: staged!.stagedId, signal: keep.signal })).toMatchObject({ status: 'cancelled' });
    expect(h.resources.size).toBe(0); expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
  it('refuses a CURRENT parent whose changes exceed its attested footprint before allocating native layers', async () => {
    const h = harness(), signal = new AbortController().signal, capture = await h.port.capture(signal);
    if (!capture) throw new Error('Missing capture.');
    const permission = mask('permission', [0, 255, 255]), footprint = mask('footprint', [0, 255, 0]);
    const broad = current.slice(); broad[8] = 71;
    const base = await currentBase(capture.asset, permission, footprint, broad);
    expect(await h.port.stageNativeAdjustmentStep!({ binding: capture.binding, source: capture.asset, step: { base: 'CURRENT', operations: [tone] }, regions: [], protectionMask: permission, base: base.witness, signal })).toBeNull();
    expect(h.bridge.createMask).not.toHaveBeenCalled(); expect(h.bridge.installLayerPixelsChecked).not.toHaveBeenCalled();
  });

  it('counts actual GPU growth for a mixed legacy/native staging pair before installation', async () => {
    const h = harness(), signal = new AbortController().signal, capture = await h.port.capture(signal);
    if (!capture) throw new Error('Missing capture.');
    vi.spyOn(documentBytes, 'estimateDocumentRetainedBytes').mockImplementation(document => document.layers.length > h.document.layers.length ? 96 * 1024 * 1024 : 0);
    h.render(nativeResult); const resource = await region(capture.asset);
    const native = await h.port.stageNativeAdjustmentStep!({ binding: capture.binding, source: capture.asset, step: { base: 'ORIGINAL', operations: [{ ...tone, kind: 'masked-adjustment', regionId: 'region' }] }, regions: [resource], protectionMask: null, base: null, signal });
    expect(native).not.toBeNull(); const installs = h.bridge.createMask.mock.calls.length;
    const legacy = { binding: capture.binding, source: capture.asset, plan: { ...tone, kind: 'masked-adjustment' as const, regionId: 'region' }, regions: [resource], protectionMask: null, signal };
    expect(await h.port.stageComposition!(legacy)).toBeNull(); expect(h.bridge.createMask).toHaveBeenCalledTimes(installs);
    await h.port.releaseComposition!(native!.stagedId);
    expect(await h.port.stageComposition!(legacy)).not.toBeNull();
  });
});

describe('captureNativeStageAddedState GPU mask check', () => {
  // 3 x 2 mask; coverage rows are bottom-up as uploaded, the GPU check reads top-down bytes.
  const coverage = () => new Float32Array([0, 0.5, 1, 0.2, Number.POSITIVE_INFINITY, -1]);
  const layer = { ...createRasterLayer({ id: 'masked', name: 'Masked', width: 3, height: 2 }), hasMask: true };
  const compositor = {
    captureLayerResourceWitness: vi.fn(() => Object.freeze({})),
    layerResourceWitnessMatches: vi.fn(() => true),
  } as unknown as Parameters<typeof captureNativeStageAddedState>[0];

  it('checks every mask byte on the GPU, flipped to top-down rows, without a tile readback', () => {
    const seen: Uint8Array[] = [];
    const bridge = {
      layerMaskMatchesAlpha8: vi.fn((_id: string, _w: number, _h: number, alpha8: Uint8Array) => { seen.push(alpha8.slice()); return true; }),
      captureDrawableTiles: vi.fn(() => { throw new Error('tile readback is the slow path'); }),
    } as unknown as LayerResourceBridge;
    const verified = captureNativeStageAddedState(compositor, bridge, [{ kind: 'added', layer, pixels: null, mask: coverage() }]);
    expect(verified?.()).toBe(true);
    expect(bridge.layerMaskMatchesAlpha8).toHaveBeenCalledWith('masked', 3, 2, expect.any(Uint8Array));
    expect([...seen[0]!]).toEqual([51, 255, 0, 0, 128, 255]);
    expect(bridge.captureDrawableTiles).not.toHaveBeenCalled();
  });

  it('fails closed on a GPU mismatch and on coverage that has no exact byte', () => {
    const refusing = { layerMaskMatchesAlpha8: vi.fn(() => false) } as unknown as LayerResourceBridge;
    expect(captureNativeStageAddedState(compositor, refusing, [{ kind: 'added', layer, pixels: null, mask: coverage() }])).toBeNull();
    const accepting = { layerMaskMatchesAlpha8: vi.fn(() => true) } as unknown as LayerResourceBridge;
    const nan = coverage();
    nan[3] = Number.NaN;
    expect(captureNativeStageAddedState(compositor, accepting, [{ kind: 'added', layer, pixels: null, mask: nan }])).toBeNull();
    expect(accepting.layerMaskMatchesAlpha8).not.toHaveBeenCalled();
  });
});
