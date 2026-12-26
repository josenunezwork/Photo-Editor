import { useEffect, useRef, useState } from 'react';
import { histogramFromPixels } from '@/engine/histogram';
import { heldRenderRevision, isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { HistogramData } from '@/model/Histogram';
import { afterPhotoDrawn } from '@/ui/panels/afterPhotoDrawn';
import { opUsesThresholdTrack } from './custom/customControlRegistry';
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
  // Curves and Levels read their own pre-node input histogram via `useCurveInput`; only
  // threshold-track adjustments consume `tone.histogram` from the composite sample.
  const sampled = adjustment && opUsesThresholdTrack(type);
  // Only a sampled composite follows the revision; elsewhere a drag tick must not re-render the node editor.
  const revision = useEditorStore(state => sampled && state.document ? heldRenderRevision(state.document.revision) : undefined);
  useEffect(() => {
    if (!active || !sampled || !bridge) return;
    if (capturedOwner.current === owner && revision !== undefined && isTransientRenderRevision(revision)) return;
    const controller = new AbortController();
    const stop = afterPhotoDrawn(bridge, () => {
      if (controller.signal.aborted) return;
      const finish = (pixels: ReturnType<typeof bridge.captureCompositeSample>) => {
        if (controller.signal.aborted) return;
        capturedOwner.current = owner;
        setSample({ owner, histogram: pixels ? histogramFromPixels(pixels.data, 256) : null });
      };
      if (bridge.captureCompositeSampleAsync) {
        void bridge.captureCompositeSampleAsync(192, controller.signal).then(finish, () => finish(null));
      } else {
        finish(bridge.captureCompositeSample(192));
      }
    });
    return () => {
      controller.abort();
      stop();
    };
  }, [active, bridge, sampled, owner, revision]);
  return { composite, histogram: sampled ? bridge && sample?.owner === owner ? sample.histogram : null : fallback };
}
