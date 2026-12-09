import { useEffect, useRef, useState } from 'react';
import { histogramFromPixels } from '@/engine/histogram';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { HistogramData } from '@/model/Histogram';
import { useEditorStore } from '@/state/editorStore';

/** Adjustment layers own no pixels; tone controls explicitly sample the displayed composite. */
export function useAdjustmentHistogram(active: boolean, layerId: string, type: string, fallback: HistogramData | null) {
  const documentId = useEditorStore(state => state.document?.id);
  const replacementEpoch = useEditorStore(state => state.documentReplacementEpoch);
  const adjustment = useEditorStore(state => state.document?.layers.find(layer => layer.id === layerId)?.type === 'adjustment');
  const bridge = useEditorStore(state => state.resourceBridge);
  const [sample, setSample] = useState<{ owner: string; histogram: HistogramData | null } | null>(null);
  const capturedOwner = useRef<string | null>(null);
  const owner = JSON.stringify([documentId, replacementEpoch, layerId]);
  const composite = adjustment && (type === 'levels' || type === 'curves');
  // Only a composite sample follows the revision; elsewhere a drag tick must not re-render the node editor.
  const revision = useEditorStore(state => composite ? state.document?.revision : undefined);
  useEffect(() => {
    if (!active || !composite || !bridge) return;
    if (capturedOwner.current === owner && revision !== undefined && isTransientRenderRevision(revision)) return;
    const frame = requestAnimationFrame(() => {
      const pixels = bridge.captureCompositeSample(192);
      capturedOwner.current = owner;
      setSample({ owner, histogram: pixels ? histogramFromPixels(pixels.data, 256) : null });
    });
    return () => cancelAnimationFrame(frame);
  }, [active, bridge, composite, owner, revision]);
  return { composite, histogram: composite ? bridge && sample?.owner === owner ? sample.histogram : null : fallback };
}
