import { useEffect, useMemo, useRef, useState } from 'react';
import { histogramFromPixels, selectionSampleWeights } from '@/engine/histogram';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { flattenLayerTreeTopDown, type Document } from '@/model/Document';
import { useEditorStore, type ScopeSourceData } from '@/state/editorStore';
import { canvasArea } from '@/ui/canvas/measuredArea';
import { afterPhotoDrawn } from '@/ui/panels/afterPhotoDrawn';

function serializeEnabledEffects(effects: readonly AdjustmentNode[], lutAssets: Document['lutAssets']) {
  return effects.filter(effect => effect.enabled).map(effect => ({
    id: effect.id,
    type: effect.type,
    opacity: effect.opacity ?? 1,
    params: effect.params,
    area: effect.area ?? null,
    lutDigest: effect.type === '3d-lut' && typeof effect.params.assetId === 'string'
      ? lutAssets[effect.params.assetId]?.digest ?? null
      : null,
  }));
}

/**
 * Serializes only the upstream state that changes the pixels entering `nodeId`.
 * Editing the target node itself, effects after it, or layers above it leaves
 * the signature unchanged so pointer commits do not trigger redundant readbacks.
 */
export function buildCurveInputSignature(
  document: Document | null,
  layerId: string | undefined,
  nodeId: string | undefined,
  getSourceRevision?: (layerId: string) => number,
): string | null {
  if (!document || !layerId || !nodeId) return null;
  const layer = document.layers.find(entry => entry.id === layerId);
  const index = layer?.effects.findIndex(node => node.id === nodeId) ?? -1;
  if (!layer || index < 0) return null;

  if (layer.type === 'raster') {
    return JSON.stringify({
      kind: 'raster',
      docId: document.id,
      layerId: layer.id,
      nodeId,
      sourceRevision: getSourceRevision?.(layer.id) ?? 0,
      size: layer.size,
      sourceSize: layer.sourceSize ?? null,
      // Only what the canvas shows is counted, so a crop or a move counts again.
      place: { offset: layer.offset, rotation: layer.rotation, quad: layer.quad ?? null, width: document.width, height: document.height },
      content: { text: layer.text ?? null, vector: layer.vector ?? null, smartObject: layer.smartObject ?? null },
      effects: serializeEnabledEffects(layer.effects.slice(0, index), document.lutAssets),
    });
  }

  if (layer.type !== 'adjustment') return null;

  const ordered = flattenLayerTreeTopDown({
    ...document,
    layers: document.layers.map(entry => entry.type === 'group' ? { ...entry, collapsed: false } : entry),
  });
  const startIndex = ordered.findIndex(entry => entry.id === layer.id);
  const below = new Set(startIndex >= 0 ? ordered.slice(startIndex).map(entry => entry.id) : [layer.id]);
  let parentId = layer.parentId;
  while (parentId && !below.has(parentId)) {
    below.add(parentId);
    parentId = document.layers.find(entry => entry.id === parentId)?.parentId ?? null;
  }

  const layers = document.layers.filter(entry => below.has(entry.id)).map(entry => {
    const effects = entry.id === layer.id ? entry.effects.slice(0, index) : entry.effects;
    const enabledEffects = serializeEnabledEffects(effects, document.lutAssets);
    if (!entry.visible) {
      return { id: entry.id, visible: false, parentId: entry.parentId, clipToBelow: entry.clipToBelow };
    }
    return {
      id: entry.id,
      type: entry.type,
      parentId: entry.parentId,
      visible: true,
      opacity: entry.opacity,
      blendMode: entry.blendMode,
      clipToBelow: entry.clipToBelow,
      offset: entry.offset,
      size: entry.size,
      sourceSize: entry.sourceSize ?? null,
      rotation: entry.rotation,
      quad: entry.quad ?? null,
      content: { text: entry.text ?? null, vector: entry.vector ?? null, smartObject: entry.smartObject ?? null },
      hasMask: entry.hasMask,
      maskEnabled: entry.maskEnabled,
      maskLinked: entry.maskLinked,
      maskProperties: entry.maskProperties ?? null,
      blendIf: entry.blendIf ?? null,
      adjustmentScope: entry.adjustmentScope ?? null,
      effects: enabledEffects,
      styles: entry.styles.filter(style => style.enabled),
      sourceRevision: getSourceRevision?.(entry.id) ?? 0,
    };
  });

  return JSON.stringify({
    kind: 'adjustment',
    docId: document.id,
    width: document.width,
    height: document.height,
    layerId: layer.id,
    nodeId,
    layers,
  });
}

/** Which samples of a photo layer the canvas shows. Null counts them all: an adjustment layer's input is the canvas itself. */
function shownSamples(layerId: string, { height, width }: ScopeSourceData): Uint8Array | null {
  const { document } = useEditorStore.getState();
  const layer = document?.layers.find(entry => entry.id === layerId);
  if (!document || layer?.type !== 'raster') return null;
  return selectionSampleWeights(canvasArea(document), width, height, prepareSourceToDocumentPoint({ ...layer, sourceSize: { w: width, h: height } }));
}

/** Keep a bounded input sample steady while the curve itself is being steered. */
export function useCurveInput(nodeId?: string) {
  const document = useEditorStore(state => state.document);
  const bridge = useEditorStore(state => state.resourceBridge);
  const layer = document?.layers.find(entry => entry.effects.some(node => node.id === nodeId));
  // Bumped when the GPU pixels moved after the signature was read (see `apply`).
  const [recheck, setRecheck] = useState(0);
  const [input, setInput] = useState<{ owner: string; signature: string; sample: ScopeSourceData; histogram: ReturnType<typeof histogramFromPixels> } | null>(null);
  const owner = document && layer && nodeId ? `${document.id}:${layer.id}:${nodeId}` : null;
  const layerId = layer?.id;
  const isTransient = document !== null && isTransientRenderRevision(document.revision);
  const committedRef = useRef<{ owner: string; signature: string } | null>(null);
  const rawSignature = useMemo(() => {
    // `recheck` counts forced re-reads of the live per-layer pixel revisions.
    if (recheck < 0 || !owner || !document || !layerId || !nodeId || isTransient) return null;
    const readSourceRevision = bridge?.getLayerSourceRevision
      ? (id: string) => bridge.getLayerSourceRevision!(id)
      : undefined;
    return buildCurveInputSignature(document, layerId, nodeId, readSourceRevision);
  }, [owner, isTransient, document, layerId, nodeId, bridge, recheck]);
  const signature = isTransient
    ? (committedRef.current?.owner === owner ? committedRef.current.signature : null)
    : rawSignature;
  if (!isTransient) {
    committedRef.current = owner && rawSignature ? { owner, signature: rawSignature } : null;
  }
  const hasCapture = Boolean(bridge?.captureCurveInputAsync || bridge?.captureCurveInput);

  useEffect(() => {
    if (!owner || !layerId || !nodeId || !signature || !hasCapture || !bridge) {
      setInput(null);
      return;
    }
    let cancelled = false;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    // Draw the new adjustment frame first, then measure the 512 px input sample afterwards so
    // the histogram readback never stalls the photo's first paint on a large document.
    const stop = afterPhotoDrawn(bridge, () => {
      if (cancelled) return;
      const apply = (sample: ScopeSourceData | null | undefined) => {
        if (cancelled) return;
        setInput(sample ? { owner, signature, sample, histogram: histogramFromPixels(sample.data, 256, shownSamples(layerId, sample)) } : null);
        // Pixels can move on the GPU without a later document render (late
        // pixel restore, async commit). Re-read the live signature once the
        // sample lands and capture again if it no longer matches.
        const live = useEditorStore.getState().document;
        if (!live || isTransientRenderRevision(live.revision)) return;
        const readRevision = bridge.getLayerSourceRevision
          ? (id: string) => bridge.getLayerSourceRevision!(id)
          : undefined;
        if (buildCurveInputSignature(live, layerId, nodeId, readRevision) !== signature) setRecheck(count => count + 1);
      };
      if (bridge.captureCurveInputAsync) {
        void bridge.captureCurveInputAsync(layerId, nodeId, controller?.signal).then(apply, () => {
          if (!cancelled) setInput(null);
        });
        return;
      }
      apply(bridge.captureCurveInput?.(layerId, nodeId));
    });
    return () => {
      cancelled = true;
      controller?.abort();
      stop();
    };
  }, [owner, signature, bridge, hasCapture, layerId, nodeId]);

  return {
    layer,
    // Only ever show a sample taken for the pixels that enter this node now.
    sample: input?.owner === owner && input.signature === signature ? input.sample : null,
    histogram: input?.owner === owner && input.signature === signature ? input.histogram : null,
  };
}
