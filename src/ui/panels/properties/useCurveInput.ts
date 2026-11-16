import { useEffect, useState } from 'react';
import { histogramFromPixels } from '@/engine/histogram';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { useEditorStore, type ScopeSourceData } from '@/state/editorStore';

/** Keep a bounded input sample steady while the curve itself is being steered. */
export function useCurveInput(nodeId?: string) {
  const document = useEditorStore(state => state.document);
  const bridge = useEditorStore(state => state.resourceBridge);
  const layer = document?.layers.find(entry => entry.effects.some(node => node.id === nodeId));
  const [input, setInput] = useState<{ owner: string; sample: ScopeSourceData; histogram: ReturnType<typeof histogramFromPixels> } | null>(null);
  const owner = document && layer && nodeId ? `${document.id}:${layer.id}:${nodeId}` : null;
  const revision = document?.revision ?? null;
  const layerId = layer?.id;
  useEffect(() => {
    if (!owner || !layerId || !nodeId || !bridge?.captureCurveInput) { setInput(null); return; }
    if (revision !== null && isTransientRenderRevision(revision)) return;
    const frame = requestAnimationFrame(() => {
      const sample = bridge.captureCurveInput?.(layerId, nodeId);
      setInput(sample ? { owner, sample, histogram: histogramFromPixels(sample.data, 256) } : null);
    });
    return () => cancelAnimationFrame(frame);
  }, [owner, revision, bridge, layerId, nodeId]);
  return { layer, sample: input?.owner === owner ? input.sample : null,
    histogram: input?.owner === owner ? input.histogram : null };
}
