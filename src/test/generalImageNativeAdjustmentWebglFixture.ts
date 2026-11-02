import { Compositor } from '@/engine/Compositor';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { admitGeneralImageNativeAdjustmentBaseWitness, createGeneralImageNativeAdjustmentClient } from '@/lib/automation/generalImage/nativeAdjustmentStepClient';
import type { GeneralImageNativeAdjustmentBaseAttestation, GeneralImageNativeAdjustmentBaseRequest, GeneralImageNativeCurrentAdjustment, GeneralImageNativeOriginalAdjustment } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createGeneralImageCanvasPort } from '@/ui/canvas/agent/generalImage/generalImageCanvasHost';

export type NativeAdjustmentWebglCase = 'ordered-original' | 'accepted-current' | 'mixed-capacity';

/** Real GL rendering and history; deterministic masks and mocked attestation transport are qualification fixtures only. */
export async function qualifyNativeAdjustmentWebgl(scenario: NativeAdjustmentWebglCase) {
  const width = 32, height = 24, count = width * height;
  const failures: string[] = [], checks: string[] = [];
  const images: { label: string; pngBase64: string; digest: string; width: number; height: number }[] = [];
  const allocations = new Set<WebGLTexture>();
  const installed = new Map<string, Layer>();
  const stagedIds: string[] = [];
  let created = 0, deleted = 0, maskInstalls = 0, parentRequests = 0;
  let publishedLayers: { name: string; type: string; visible: boolean; hasMask: boolean; effects: string[] }[] = [];
  let orderDifference = 0;
  const check = (condition: boolean, message: string) => { if (!condition) throw new Error(message); checks.push(message); };
  const same = (left: Uint8Array, right: Uint8Array) => left.length === right.length && left.every((value, index) => value === right[index]);
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  canvas.style.cssText = 'width:384px;height:288px;image-rendering:pixelated'; document.body.appendChild(canvas);
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
  if (!gl) throw new Error('WebGL2 unavailable');
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const backend = { renderer: String(gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)), vendor: String(gl.getParameter(debug?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR)), floatColor: gl.getExtension('EXT_color_buffer_float') !== null };
  const create = gl.createTexture.bind(gl), remove = gl.deleteTexture.bind(gl);
  gl.createTexture = () => { const value = create(); if (value) { allocations.add(value); created++; } return value; };
  gl.deleteTexture = value => { remove(value); if (value && allocations.delete(value)) deleted++; };
  const renderer = new Compositor(canvas);
  // This bridge delegates every used resource operation to the actual compositor, including Undo/Redo installs.
  const bridge = {
    installLayerPixelsChecked(layer: Layer, w: number, h: number, pixels: Uint8Array) { const result = renderer.installLayerPixelsChecked(layer, w, h, pixels); if (result) installed.set(layer.id, layer); return result; },
    createMask(layer: Layer, fill: number) { renderer.createMask(layer, fill); installed.set(layer.id, layer); maskInstalls++; },
    uploadMask(id: string, w: number, h: number, coverage: Float32Array) { renderer.resources.uploadMaskData(id, w, h, coverage); renderer.invalidate(); },
    disposeLayer(id: string) { renderer.disposeLayerResource(id); installed.delete(id); },
    invalidateEffectCaches(ids: Iterable<string>) { renderer.invalidateEffectCaches(ids); },
  } as LayerResourceBridge;
  const root = createRasterLayer({ id: 'original-root', name: 'Original root', width, height });
  const hidden = { ...createRasterLayer({ id: 'hidden-root', name: 'Previously hidden root', width, height }), visible: false };
  const originalDocument = createDocument({ id: `native-webgl-${scenario}`, name: scenario, width, height, layers: [root, hidden], activeLayerId: root.id });
  const pixels = new Uint8Array(count * 4), footprintAlpha = new Uint8Array(count), permissionAlpha = new Uint8Array(count);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = y * width + x, offset = index * 4;
    const inside = x >= 8 && x < 24 && y >= 6 && y < 18;
    pixels.set([35 + x * 5, 45 + y * 6, 70 + (x + y) % 80, inside ? 255 : [0, 1, 127, 255][(x + y) % 4]!], offset);
    permissionAlpha[index] = x >= 4 && x < 28 && y >= 4 && y < 20 ? 255 : 0;
    footprintAlpha[index] = inside ? x === 8 || y === 6 ? 128 : 255 : 0;
  }
  renderer.uploadPixelsToLayer(root.id, width, height, pixels);
  renderer.uploadPixelsToLayer(hidden.id, width, height, pixels);
  useEditorStore.getState().setDocument(originalDocument); useEditorStore.getState().setResourceBridge(bridge);
  const port = createGeneralImageCanvasPort({ compositor: () => renderer, generation: () => 1 });
  const signal = new AbortController().signal;
  const read = (model: Document) => { renderer.invalidate(); renderer.render(model, { zoom: 1, panX: 0, panY: 0 }, { width, height, dpr: 1 }); return renderer.readCompositePixelsSrgb(model).data.slice(); };
  const save = async (label: string, bytes: Uint8Array) => {
    const png = encodeRgba8Png({ width, height, data: bytes });
    images.push({ label, pngBase64: btoa(String.fromCharCode(...png)), digest: await sha256Bytes(bytes), width, height });
  };
  const mask = (id: string, alpha: Uint8Array): GeneralImageAsset => {
    const rgba = new Uint8Array(count * 4); alpha.forEach((value, index) => { rgba[index * 4 + 3] = value; });
    return { ...encodeGeneralImagePixels(width, height, rgba)!, id, name: id, role: 'mask' };
  };
  const permission = mask('original-permission', permissionAlpha), footprint = mask('registered-footprint', footprintAlpha);
  const operations: GeneralImageNativeCurrentAdjustment[] = [
    { adjustment: 'brightness-contrast', name: 'First brighten', values: { brightness: 0.18, contrast: -0.2 } },
    { adjustment: 'brightness-contrast', name: 'Then contrast', values: { brightness: -0.05, contrast: 0.4 } },
  ];
  const originalOperations: GeneralImageNativeOriginalAdjustment[] = operations.map(operation => ({ ...operation, kind: 'masked-adjustment', regionId: 'fixture-region' }));
  const reference = (base: Uint8Array, reverse = false) => {
    const baseLayer = createRasterLayer({ name: 'Independent oracle base', width, height });
    check(renderer.installLayerPixelsChecked(baseLayer, width, height, base), 'Independent oracle raster installs');
    const oracleLayers = [baseLayer];
    const coverage = new Float32Array(count);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) coverage[(height - 1 - y) * width + x] = footprintAlpha[y * width + x]! / 255;
    for (const operation of reverse ? [...operations].reverse() : operations) {
      const effect = createAdjustmentNode('brightness-contrast');
      if (operation.adjustment !== 'brightness-contrast') throw new Error('Unexpected fixture operation');
      const layer = { ...createAdjustmentLayer({ name: operation.name, width, height, adjustmentSelection: 'ignore', effects: [{ ...effect, params: { ...effect.params, ...operation.values } }] }), hasMask: true };
      renderer.createMask(layer, 1); renderer.resources.uploadMaskData(layer.id, width, height, coverage); oracleLayers.push(layer);
    }
    try { return read(createDocument({ name: 'Independent ordered oracle', width, height, layers: oracleLayers })); }
    finally { for (const layer of oracleLayers) renderer.disposeLayerResource(layer.id); }
  };
  try {
    const capture = await port.capture(signal); check(capture !== null, 'Actual compositor capture admitted'); if (!capture) throw new Error('No capture');
    const original = decodeGeneralImagePixels(capture.asset)!;
    await save('source', original);
    const region: GeneralImageRegionResource = { id: 'fixture-region', taskId: 'fixture-task', intentEpoch: 0, sourceAssetId: capture.asset.id, sourceSha256: await sha256Bytes(original), maskSha256: await sha256Bytes(footprintAlpha), width, height,
      provenance: 'model', modelId: 'fixture-segmentation', checkpointSha256: 'a'.repeat(64), version: 1, bounds: { x: 0, y: 0, width, height }, coverage: footprintAlpha.filter(value => value > 0).length / count, score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(...footprintAlpha)) };
    if (scenario === 'mixed-capacity') {
      const input = { binding: capture.binding, source: capture.asset, regions: [region], protectionMask: permission, signal };
      const native = await port.stageNativeAdjustmentStep!({ ...input, step: { base: 'ORIGINAL', operations: originalOperations }, base: null });
      check(native !== null, 'Native stage occupies first shared slot'); if (!native) throw new Error('Native stage refused'); stagedIds.push(native.stagedId);
      const legacy = await port.stageComposition!({ ...input, plan: originalOperations[0]! });
      check(legacy !== null && !('kind' in legacy), 'Legacy stage occupies second shared slot'); if (!legacy || 'kind' in legacy) throw new Error('Legacy stage refused'); stagedIds.push(legacy.stagedId);
      const beforeMasks = maskInstalls, beforeResources = [...installed.keys()];
      const refused = await port.stageNativeAdjustmentStep!({ ...input, step: { base: 'ORIGINAL', operations: originalOperations }, base: null });
      check(refused === null && maskInstalls === beforeMasks && JSON.stringify([...installed.keys()]) === JSON.stringify(beforeResources), 'Third mixed stage refuses before native allocation');
      for (const id of stagedIds.splice(0)) await port.releaseComposition!(id);
      check(installed.size === 0 && beforeResources.every(id => renderer.layerResourceAbsent(id)), 'Released mixed stages leave no layer resources');
      const retry = await port.stageNativeAdjustmentStep!({ ...input, step: { base: 'ORIGINAL', operations: originalOperations }, base: null });
      check(retry !== null, 'Released slot and budget admit fresh stage'); if (retry) { stagedIds.push(retry.stagedId); await save('restaged', decodeGeneralImagePixels(retry.pixels)!); }
      check(useEditorStore.getState().document === originalDocument && useEditorStore.getState().history.undoStack.length === 0, 'Refusal and release leave native document and history unchanged');
    } else {
      const basePixels = original.slice();
      if (scenario === 'accepted-current') for (let index = 0; index < count; index++) if (footprintAlpha[index]) { basePixels[index * 4] = Math.min(255, basePixels[index * 4]! + 25); basePixels[index * 4 + 2] = Math.max(0, basePixels[index * 4 + 2]! - 15); }
      let witness: import('@/lib/automation/generalImage/nativeAdjustmentStepTypes').GeneralImageNativeAdjustmentBaseWitness | null = null;
      if (scenario === 'accepted-current') {
        const candidate = encodeGeneralImagePixels(width, height, basePixels)!;
        const scope = { taskId: 'fixture-task', intentEpoch: 0, width, height, sourceSha256: await sha256Bytes(original), protectionMaskSha256: await sha256Bytes(decodeGeneralImagePixels(permission)!), serviceContextDigest: null, goal: 'Continue the deterministic accepted fixture', userDirections: [], requirements: [{ id: 'req-1', text: 'Preserve prior work within exact authority' }] };
        const request: GeneralImageNativeAdjustmentBaseRequest = { ...scope, version: GENERAL_IMAGE_PROTOCOL, purpose: 'native-adjustment', outputId: 'fixture-accepted-output', acceptedReviewId: 'fixture-accepted-review', selectionRevision: 1, scopeDigest: await digestGeneralImageWorkingScope(scope), candidate, footprint: { kind: 'registered-effective-mask', maskSha256: await sha256Bytes(decodeGeneralImagePixels(footprint)!) } };
        const { candidate: _candidate, ...body } = request;
        const attestation: GeneralImageNativeAdjustmentBaseAttestation = { ...body, attestationId: 'fixture-attestation', candidatePixelDigest: await sha256Bytes(basePixels), candidatePngDigest: await sha256Bytes(encodeRgba8Png({ width, height, data: basePixels })), expiresAt: Date.now() + 60_000 };
        const client = createGeneralImageNativeAdjustmentClient(async (path, value) => { parentRequests++; return path.endsWith('attest-base') ? attestation : { ...(value as object), consumed: true }; });
        const issued = await client.attestNativeAdjustmentBase(request, signal);
        const consumption = await client.consumeNativeAdjustmentBase({ version: GENERAL_IMAGE_PROTOCOL, purpose: 'native-adjustment', taskId: scope.taskId, intentEpoch: 0, attestationId: issued.attestationId, selectionRevision: 1, scopeDigest: request.scopeDigest }, signal);
        witness = await admitGeneralImageNativeAdjustmentBaseWitness({ attestation: issued, consumption, source: capture.asset, protectionMask: permission, pixels: candidate, footprint, isCurrent: () => true });
        check(witness !== null, 'Exact synthetic accepted-base receipts admit private witness');
        await save('accepted-parent', basePixels);
      }
      const expected = reference(basePixels), reversed = reference(basePixels, true);
      orderDifference = expected.reduce((max, value, index) => Math.max(max, Math.abs(value - reversed[index]!)), 0);
      check(orderDifference > 3, 'Reversed operation order changes actual GL pixels');
      await save('independent-oracle', expected); await save('reversed-oracle', reversed);
      const staged = await port.stageNativeAdjustmentStep!({ binding: capture.binding, source: capture.asset, step: scenario === 'accepted-current' ? { base: 'CURRENT', operations } : { base: 'ORIGINAL', operations: originalOperations }, regions: scenario === 'accepted-current' ? [] : [region], protectionMask: permission, base: witness, signal });
      check(staged !== null, 'Actual native staged document passes preservation'); if (!staged) throw new Error('Staging refused'); stagedIds.push(staged.stagedId);
      const stagedPixels = decodeGeneralImagePixels(staged.pixels)!;
      await save('staged', stagedPixels);
      check(same(stagedPixels, expected), 'Staged pixels equal independent ordered GL document');
      let changed = 0;
      for (let index = 0; index < count; index++) {
        const offset = index * 4;
        check(stagedPixels[offset + 3] === original[offset + 3], `Exact alpha at ${index}`);
        for (let channel = 0; channel < 4; channel++) {
          if (!footprintAlpha[index]) check(stagedPixels[offset + channel] === basePixels[offset + channel], `Exact outside footprint at ${index}:${channel}`);
          if (!permissionAlpha[index]) check(stagedPixels[offset + channel] === original[offset + channel], `Exact original protection at ${index}:${channel}`);
        }
        if (stagedPixels[offset] !== basePixels[offset] || stagedPixels[offset + 1] !== basePixels[offset + 1] || stagedPixels[offset + 2] !== basePixels[offset + 2]) changed++;
      }
      check(changed > 0, 'Native operations produce new changes against selected base');
      check(useEditorStore.getState().document === originalDocument && useEditorStore.getState().history.undoStack.length === 0, 'Staging is not publication');
      const publication = await port.publishComposition!({ stagedId: staged.stagedId, signal });
      check(publication.status === 'published', 'Keep publishes actual editable layers'); stagedIds.length = 0;
      const published = useEditorStore.getState().document!;
      publishedLayers = published.layers.map(layer => ({ name: layer.name, type: layer.type, visible: layer.visible, hasMask: layer.hasMask, effects: layer.effects.map(effect => effect.type) }));
      check(published.layers.length === (scenario === 'accepted-current' ? 5 : 4), 'Keep retains original roots and expected editable layer count');
      check(published.layers.slice(-2).every(layer => layer.type === 'adjustment' && layer.hasMask) && published.layers.slice(-2).map(layer => layer.name).join('|') === operations.map(operation => operation.name).join('|'), 'Published adjustment layers retain declared order');
      check(published.layers[0]!.visible === (scenario !== 'accepted-current') && !published.layers[1]!.visible, 'Publication retains correct original root visibility');
      check(same(read(published), stagedPixels), 'Keep pixels equal actual staged pixels'); await save('kept', read(published));
      check(useEditorStore.getState().history.undoStack.length === 1, 'Keep creates one history entry');
      useEditorStore.getState().undo(); const undone = useEditorStore.getState().document!;
      check(undone.layers.length === 2 && undone.layers[0]!.visible && !undone.layers[1]!.visible && same(read(undone), original), 'Undo restores original pixels and root structure'); await save('undo', read(undone));
      check(installed.size === 0, 'Undo releases all published added layer resources');
      useEditorStore.getState().redo(); const redone = useEditorStore.getState().document!;
      check(redone.layers.length === published.layers.length && same(read(redone), stagedPixels), 'Redo restores editable structure and exact kept pixels'); await save('redo', read(redone));
      check(scenario !== 'accepted-current' || parentRequests === 2, 'History replay does not reacquire accepted-base authority');
    }
    check(gl.getError() === gl.NO_ERROR, 'No WebGL error');
  } catch (error) { failures.push(error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error)); }
  finally {
    for (const id of stagedIds) await port.releaseComposition!(id).catch(error => failures.push(String(error)));
    for (const id of [...installed.keys()]) bridge.disposeLayer(id);
    useEditorStore.getState().setResourceBridge(null); useEditorStore.getState().setDocument(null);
    renderer.dispose();
    if (allocations.size !== 0) failures.push(`Compositor disposal retained ${allocations.size} tracked textures`);
    canvas.remove();
  }
  return { scenario, backend, width, height, failures, checks, images, orderDifference, publishedLayers, parentRequests, textures: { created, deleted, live: allocations.size }, evidenceScope: 'Actual WebGL compositor/staging/publication/history; synthetic masks and mocked accepted-base transport; no live provider or SAM quality claim.' };
}
