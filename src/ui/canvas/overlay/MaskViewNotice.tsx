import { useEffect } from 'react';
import { Eye } from 'lucide-react';

import { useMaskTintStore } from '@/lib/layer/maskTint';
import { useMaskViewStore } from '@/lib/layer/maskViewStore';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { MaskTintSwatches } from '@/ui/canvas/overlay/MaskTintSwatches';
import { EDITOR_NOTICE_CLASS } from '@/ui/layout/EditorNoticeSeat';

const MASK_VIEW_BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press pointer-events-auto inline-flex min-h-8 shrink-0 items-center justify-center rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';

/** Top notice shown while inspecting a layer mask alone or as a rubylith overlay. */
export function MaskViewNotice({ document }: { document: Document | null }) {
  const mode = useMaskViewStore((state) => state.mode);
  const documentId = useMaskViewStore((state) => state.documentId);
  const layerId = useMaskViewStore((state) => state.layerId);
  const tint = useMaskTintStore((state) => state.tint);
  const clear = useMaskViewStore((state) => state.clear);
  const toggle = useMaskViewStore((state) => state.toggle);

  const viewing = document && mode !== null && documentId === document.id;
  const layer = viewing ? findLayerById(document.layers, layerId) : null;
  // The view belongs to the mask it was opened on: deleting that mask ends it, so a mask added later never opens in it.
  const stale = Boolean(viewing && !layer?.hasMask);
  useEffect(() => { if (stale) clear(); }, [clear, stale]);

  if (!viewing || !layer?.hasMask) {
    return null;
  }

  const alone = mode === 'alone';

  return (
    <div
      className={EDITOR_NOTICE_CLASS + ' border-accent-muted bg-panel'}
      data-mask-view-hud={mode}
    >
      <Eye aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-accent-hover" />
      <span className="flex min-w-0 items-center gap-2" role="status">
        <span className="min-w-0 truncate">
          <span className="font-medium">{alone ? 'Mask alone' : 'Mask overlay'}</span>{' · ' + layer.name}
        </span>
        <span className="shrink-0 text-secondary">{alone ? 'Black is hidden' : `${tint.label} is hidden`}</span>
      </span>
      {alone ? null : <MaskTintSwatches />}
      <button
        className={MASK_VIEW_BUTTON_CLASS}
        onClick={() => toggle(document.id, layer.id, alone ? 'overlay' : 'alone')}
        type="button"
      >
        {alone ? 'Show Overlay' : 'Show Alone'}
      </button>
      <button
        aria-keyshortcuts="Escape"
        className={MASK_VIEW_BUTTON_CLASS}
        onClick={clear}
        type="button"
      >
        Exit
      </button>
    </div>
  );
}
