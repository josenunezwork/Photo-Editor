import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { sampleWhiteBalancePatch, WHITE_BALANCE_PICK_COPY } from '@/lib/color/whiteBalancePick';
import { documentToSourcePoint } from '@/lib/layer/layerTransform';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore, type ScopeSourceData } from '@/state/editorStore';

export interface WhiteBalancePhotoPickerProps {
  layer: Layer;
  sample: ScopeSourceData;
  onPick: (value: { temperature: number; tint: number }) => void;
  onClose: () => void;
}

/**
 * Full-workspace click-to-neutralize overlay for Color Temperature.
 * Reads from the pre-node input sample (`useCurveInput`) so repeated picks
 * never compound a previous white-balance correction.
 */
export function WhiteBalancePhotoPicker({ layer, sample, onPick, onClose }: WhiteBalancePhotoPickerProps) {
  const overlay = useRef<HTMLDivElement | null>(null);
  const owner = useRef({ onClose });
  owner.current = { onClose };
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    overlay.current?.focus();
    const leaveWindow = () => owner.current.onClose();
    window.addEventListener('blur', leaveWindow);
    return () => {
      window.removeEventListener('blur', leaveWindow);
    };
  }, []);

  const workspace = document.getElementById('canvas-workspace');
  if (!workspace) return null;

  return createPortal(
    <div
      aria-description={WHITE_BALANCE_PICK_COPY.help}
      aria-label={WHITE_BALANCE_PICK_COPY.button}
      className="focus-ring absolute inset-0 z-[16] cursor-crosshair touch-none"
      data-automation-workspace-host="true"
      data-white-balance-photo-picker="true"
      ref={overlay}
      role="group"
      tabIndex={-1}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.button !== 0) return;
        event.preventDefault();
        const state = useEditorStore.getState();
        const rect = workspace.getBoundingClientRect();
        const point = {
          x: (event.clientX - rect.left - state.viewport.panX) / state.viewport.zoom,
          y: (event.clientY - rect.top - state.viewport.panY) / state.viewport.zoom,
        };
        const sourcePoint = layer.type === 'raster' ? documentToSourcePoint(layer, point) : point;
        const size = layer.type === 'raster'
          ? layerSourceSize(layer)
          : { w: state.document?.width ?? 1, h: state.document?.height ?? 1 };
        const result = sampleWhiteBalancePatch(sample, sourcePoint.x / size.w, sourcePoint.y / size.h);
        if (!result.ok) {
          setFeedback(result.message);
          event.currentTarget.focus();
          return;
        }
        onPick({ temperature: result.temperature, tint: result.tint });
        onClose();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onClose();
      }}
    >
      <p
        aria-live="polite"
        className="pointer-events-none absolute left-1/2 top-8 max-w-sm -translate-x-1/2 rounded border border-border bg-panel px-3 py-2 text-[12px] leading-4 text-primary shadow-lg"
        role="status"
      >
        {feedback ?? WHITE_BALANCE_PICK_COPY.help}
      </p>
    </div>,
    workspace,
  );
}
