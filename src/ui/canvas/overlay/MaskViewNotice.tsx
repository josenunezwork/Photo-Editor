import { Eye } from 'lucide-react';

import { useMaskViewStore } from '@/lib/layer/maskViewStore';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { EDITOR_NOTICE_CLASS } from '@/ui/layout/EditorNoticeSeat';

const MASK_VIEW_EXIT_CLASS = 'btn btn-quiet focus-ring mo-press pointer-events-auto inline-flex min-h-8 shrink-0 items-center justify-center rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';

/** Top notice shown while inspecting a layer mask alone or as a rubylith overlay. */
export function MaskViewNotice({ document }: { document: Document | null }) {
  const mode = useMaskViewStore((state) => state.mode);
  const documentId = useMaskViewStore((state) => state.documentId);
  const layerId = useMaskViewStore((state) => state.layerId);
  const clear = useMaskViewStore((state) => state.clear);

  if (!document || mode === null || documentId !== document.id) {
    return null;
  }

  const layer = findLayerById(document.layers, layerId);
  if (!layer?.hasMask) {
    return null;
  }

  const label = mode === 'alone'
    ? `Viewing mask alone — ${layer.name}`
    : `Mask overlay — ${layer.name}`;

  return (
    <div
      className={EDITOR_NOTICE_CLASS + ' border-accent-muted bg-panel'}
      data-mask-view-hud={mode}
      role="status"
    >
      <Eye aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-accent-hover" />
      <span className="min-w-0 truncate">{label}</span>
      <button
        aria-keyshortcuts="Escape"
        className={MASK_VIEW_EXIT_CLASS}
        onClick={clear}
        type="button"
      >
        Exit
      </button>
    </div>
  );
}
