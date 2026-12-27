import { useEffect, useRef, useState } from 'react';

import { MEASURED_LABEL, noteMeasuredOnPhoto } from '@/lib/effect/measuredOnPhoto';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { useEditorStore } from '@/state/editorStore';
import { Tooltip } from '@/ui/primitives';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';

import type { ParamGroupGestureFactory } from './ParamControl';

interface LensCorrectionAutoRowProps {
  readonly createGroupGesture: ParamGroupGestureFactory;
  readonly node: AdjustmentNode;
}

/**
 * Auto button row for Lens Correction: measures radial bend off-thread from the pixels entering this node and writes
 * Curvature, Edge curvature, Zoom, and centered optical shift together as one Undo step.
 */
export function LensCorrectionAutoRow({ createGroupGesture, node }: LensCorrectionAutoRowProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const runRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const layerId = useEditorStore(state => state.document?.layers.find(entry => entry.effects.some(effect => effect.id === node.id))?.id ?? null);
  const bridge = useEditorStore(state => state.resourceBridge);
  const available = Boolean(layerId && (bridge?.captureCurveInputAsync || bridge?.captureCurveInput));

  const cancelPending = () => {
    runRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
  };

  // Cancel any in-flight run and clear status on node switch or manual geometry edits.
  useEffect(() => {
    cancelPending();
    setMessage('');
  }, [node.id, node.params.main, node.params.edge, node.params.zoom, node.params.xShift, node.params.yShift]);

  useEffect(() => () => { cancelPending(); }, []);

  // Escape cancels an in-flight measurement without touching the sliders or History.
  useEffect(() => {
    if (!busy) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      cancelPending();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => { window.removeEventListener('keydown', onKeyDown, true); };
  }, [busy]);

  const runAuto = () => {
    if (!available || !layerId || !bridge || busy) return;
    cancelPending();
    const run = ++runRef.current;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    abortRef.current = controller;
    const targetNodeId = node.id;
    setBusy(true);
    setMessage('');
    void (async () => {
      try {
        const [{ runAutoLensCorrection }, sample] = await Promise.all([
          import('@/tools/autoLensCorrectionClient'),
          bridge.captureCurveInputAsync
            ? bridge.captureCurveInputAsync(layerId, targetNodeId, controller?.signal)
            : Promise.resolve(bridge.captureCurveInput?.(layerId, targetNodeId) ?? null),
        ]);
        if (run !== runRef.current || controller?.signal.aborted) return;
        if (!sample) { setMessage('Could not read this photo.'); return; }
        const proposal = await runAutoLensCorrection(sample, controller?.signal);
        if (run !== runRef.current || controller?.signal.aborted) return;
        if (!proposal) { setMessage('No bend found.'); return; }
        const live = useEditorStore.getState().document;
        if (!live?.layers.some(entry => entry.id === layerId && entry.effects.some(effect => effect.id === targetNodeId))) return;
        // Reset optical shift to the geometric center the fit measured around, and zoom out pincushion edges.
        const next = { main: proposal.main, edge: proposal.edge, zoom: proposal.zoom, xShift: 0, yShift: 0 };
        const handle = createGroupGesture();
        if (!handle) return;
        if (!handle.preview(next)) { handle.cancel(); return; }
        handle.commit();
        noteMeasuredOnPhoto(targetNodeId, MEASURED_LABEL.autoLensCorrection, next);
      } catch {
        if (run === runRef.current && !controller?.signal.aborted) setMessage('Could not read this photo.');
      } finally {
        if (run === runRef.current) { abortRef.current = null; setBusy(false); }
      }
    })();
  };

  return (
    <div className="flex min-h-7 items-center justify-between gap-2" data-lens-correction-auto-row="true">
      <span aria-live="polite" className="min-w-0 flex-1 text-[11px] leading-4 text-secondary" role="status">
        {busy ? 'Measuring…' : message}
      </span>
      <Tooltip content={available ? 'Find lens bend from straight edges in this photo' : 'Works once the photo has loaded'}>
        <button
          aria-busy={busy || undefined}
          aria-disabled={!available || busy || undefined}
          aria-label="Auto"
          className={`${BUTTON_SECONDARY} !px-2.5 !text-[11px]`}
          data-lens-correction-auto="true"
          onClick={runAuto}
          type="button"
        >
          <span>Auto</span>
        </button>
      </Tooltip>
    </div>
  );
}
