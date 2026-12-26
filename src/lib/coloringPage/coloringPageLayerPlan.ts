import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { drawnOnPhoto, planNewShapeLayer, vectorPathMapped } from '@/lib/vector/shapeSourcePlan';
import { renderVectorToPixels } from '@/lib/vector/vector';
import { replaceLayers, type Document } from '@/model/Document';
import { createGroupLayer, createId, createRasterLayer, layerSourceSize, type Layer } from '@/model/Layer';
import { validateVectorContent, type VectorContent } from '@/model/VectorContent';
import { layerName } from '@/state/editorStateHelpers';
import { flushPendingRasterCommit, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { insertionIndexAboveActive, parentForNewLayer } from '@/state/layerStateHelpers';

import { ColoringPageCancelledError, type ColoringPageResult } from './coloringPageTypes';

const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
const nextFrame = () => new Promise<void>((res) => (typeof window !== 'undefined' && window.requestAnimationFrame ? window.requestAnimationFrame(() => res()) : setTimeout(res, 0)));

export const estimateVectorLayersHistoryBytes = (layers: readonly Layer[]) =>
  layers.reduce((b, l) => b + 512 + (l.vector?.shapes ?? []).reduce((sb, s) => sb + 256 + s.path.subpaths.reduce((pb, sub) => pb + 64 + sub.anchors.length * 128, 0), 0), 4096);

export function buildColoringPageGroupPlan({ document: doc, result, maxTextureSize }: Readonly<{ document: Document; result: ColoringPageResult; maxTextureSize: number }>) {
  const parentId = parentForNewLayer(doc); const title = result.kind === 'paint-by-numbers' ? 'Paint by Numbers' : 'Coloring Page';
  const group = createGroupLayer({ name: layerName(doc, title), width: doc.width, height: doc.height, parentId });
  const sx = doc.width / Math.max(1, result.width); const sy = doc.height / Math.max(1, result.height); const ss = (sx + sy) * 0.5;
  const scale = (c: VectorContent): VectorContent => ({ shapes: c.shapes.map((s) => ({ ...s, id: createId('shape'), path: vectorPathMapped(s.path, ({ x, y }) => ({ x: r2(x * sx), y: r2(y * sy) })), stroke: s.stroke.enabled ? { ...s.stroke, width: Math.max(0.75, r2(s.stroke.width * ss)) } : s.stroke })) });
  const vectorLayers: Layer[] = [];
  const push = (name: string, content: VectorContent) => { const v = validateVectorContent(content); if (v?.shapes.length) vectorLayers.push(planNewShapeLayer(createRasterLayer({ width: doc.width, height: doc.height, name, parentId: group.id }), v, maxTextureSize)); };
  push('Paper', { shapes: [{ id: createId('paper'), path: { subpaths: [{ closed: true, anchors: [{ x: 0, y: 0 }, { x: doc.width, y: 0 }, { x: doc.width, y: doc.height }, { x: 0, y: doc.height }] }] }, fill: { color: '#ffffff', alpha: 1, enabled: true }, stroke: { color: '#000000', alpha: 0, width: 0, enabled: false } }] });
  const sIn = scale(result.innerLines); const sOut = scale(result.outerLines);
  if (result.kind === 'paint-by-numbers') { push('Field lines', { shapes: [...sIn.shapes, ...sOut.shapes] }); if (result.numberLines.shapes.length) push('Numbers', scale(result.numberLines)); }
  else { if (sIn.shapes.length) push('Inner lines', sIn); if (sOut.shapes.length) push('Outlines', sOut); }
  if (vectorLayers.length <= 1) return null;
  const at = insertionIndexAboveActive(doc, parentId);
  return { group, vectorLayers, after: replaceLayers(doc, [...doc.layers.slice(0, at), group, ...vectorLayers, ...doc.layers.slice(at)], group.id), historyLabel: title };
}

async function installLayers(bridge: LayerResourceBridge, layers: readonly Layer[], signal?: AbortSignal): Promise<void> {
  for (const l of layers) {
    if (signal?.aborted || useEditorStore.getState().resourceBridge !== bridge) throw new ColoringPageCancelledError();
    if (!l.vector) continue;
    const { w, h } = layerSourceSize(l);
    const px = l.name === 'Paper' && l.vector.shapes.length === 1 ? new Uint8Array(w * h * 4).fill(255)
      : (() => { const r = drawnOnPhoto(renderVectorToPixels, l)(l.vector, w, h); return new Uint8Array(r.buffer, r.byteOffset, r.byteLength); })();
    const ok = bridge.installLayerPixelsCheckedAsync ? await bridge.installLayerPixelsCheckedAsync(l, w, h, px, { ...(signal ? { signal } : {}), stripRows: 256 })
      : (bridge.replaceLayerPixelsChecked?.(l, w, h, px) === true || bridge.installLayerPixelsChecked?.(l, w, h, px) === true);
    if (signal?.aborted) throw new ColoringPageCancelledError();
    if (!ok) throw new Error('Could not draw the vector layer on the graphics card.');
    await nextFrame();
  }
}

const disposeAll = (bridge: LayerResourceBridge, layers: readonly Layer[]) => {
  if (useEditorStore.getState().resourceBridge !== bridge) return;
  for (let i = layers.length - 1; i >= 0; i -= 1) { try { bridge.disposeLayer(layers[i]!.id); } catch { /* ignore */ } }
};

export async function commitColoringPageGroup(before: Document, result: ColoringPageResult, maxTextureSize: number, signal?: AbortSignal) {
  flushPendingRasterCommit(); const store = useEditorStore.getState();
  if (store.document !== before) return { ok: false as const, reason: 'The photo changed while the coloring page was being made.' };
  const plan = buildColoringPageGroupPlan({ document: before, result, maxTextureSize });
  if (!plan) return { ok: false as const, reason: 'There were no outlines to keep for this photo.' };
  const admission = admitDocumentByteGrowth({ beforeDocument: before, afterDocument: plan.after, historyBytes: store.history.estimatedMemoryBytes, history: store.history });
  if (!admission.admitted) return { ok: false as const, reason: admission.refusal.message };
  const bridge = store.resourceBridge; const layers = plan.vectorLayers;
  if (bridge) {
    try { await installLayers(bridge, layers, signal); }
    catch (e) { disposeAll(bridge, layers); if (e instanceof ColoringPageCancelledError) throw e; return { ok: false as const, reason: e instanceof Error ? e.message : 'Not enough graphics memory for the coloring page.' }; }
  }
  if (signal?.aborted || useEditorStore.getState().document !== before || useEditorStore.getState().resourceBridge !== bridge) {
    if (bridge) disposeAll(bridge, layers); if (signal?.aborted) throw new ColoringPageCancelledError();
    return { ok: false as const, reason: 'The photo changed before the coloring page could be kept.' };
  }
  let redoAbort: AbortController | null = null;
  const redo = () => { redoAbort?.abort(); const active = useEditorStore.getState().resourceBridge; if (!active) return; const ac = new AbortController(); redoAbort = ac; void installLayers(active, layers, ac.signal).then(() => shopReadyPort()?.markDirty(), () => disposeAll(active, layers)).finally(() => { if (redoAbort === ac) redoAbort = null; }); };
  const undo = () => { redoAbort?.abort(); redoAbort = null; const active = useEditorStore.getState().resourceBridge; if (active) disposeAll(active, layers); };
  if (!useEditorStore.getState().commitCompletedDocumentResourceCommand(plan.historyLabel, before, plan.after, redo, undo, [], estimateVectorLayersHistoryBytes(layers))) { if (bridge) disposeAll(bridge, layers); return { ok: false as const, reason: 'The photo changed before the coloring page could be kept.' }; }
  return { ok: true as const, groupId: plan.group.id };
}
