import { useSyncExternalStore, type ReactNode } from 'react';
import { Eye, Minus, Plus } from 'lucide-react';

import { Compare } from '@/ui/icons/glyphs/correct';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { Tooltip, TooltipIconButton } from '@/ui/primitives';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { EXPORT_FLOW_COPY as COPY } from './exportFlowCopy';
import type { ExportPreviewView } from './exportPreviewView';

interface ExportPreviewToolbarProps {
  view: ExportPreviewView;
  actualPixelsUnavailable: string | null;
  /** Absent when the file keeps every pixel, so there is nothing to compare. */
  original: { disabledReason: string | null; prepare: () => void; hold: (held: boolean) => void;
    split: boolean; toggleSplit: () => void } | null;
  children?: ReactNode;
}

export function ExportPreviewToolbar({ view, actualPixelsUnavailable, original, children }: ExportPreviewToolbarProps) {
  const state = useSyncExternalStore(view.subscribe, view.get);
  const zoom = useSyncExternalStore(view.subscribe, view.getZoom);
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
      <ToggleGroup coarse="floor" label={COPY.previewMode}
        items={[{ value: 'fit', label: COPY.fit }, { value: 'actual', label: COPY.actualPixels,
          disabled: actualPixelsUnavailable !== null, disabledReason: actualPixelsUnavailable ?? undefined }]}
        value={state.mode === 'fit' ? 'fit' : state.zoom === 1 ? 'actual' : ''}
        onValueChange={(value) => { if (value === 'actual') view.actual(); else view.fit(); }} />
      <div className="flex items-center">
        <TooltipIconButton label={COPY.zoomOut} onClick={() => view.zoomBy(-1)} side="top" size="sm" tooltip={COPY.zoomOut}>
          <Minus aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
        <output aria-label={COPY.zoom} className="numeric w-10 text-center text-[12px] tabular-nums text-secondary">{Math.round(zoom * 100)}%</output>
        <TooltipIconButton label={COPY.zoomIn} onClick={() => view.zoomBy(1)} side="top" size="sm" tooltip={COPY.zoomIn}>
          <Plus aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
      </div>
      {children}
      {original ? <TooltipIconButton active={original.split} label={COPY.compareOriginal} onClick={original.toggleSplit}
        onPointerEnter={original.prepare} side="top" size="sm" tooltip={COPY.compareOriginal}>
        <Compare aria-hidden="true" className="h-4 w-4" />
      </TooltipIconButton> : null}
      {original ? <Tooltip
        content={original.disabledReason ?? COPY.holdOriginal}
        detail={original.disabledReason ? undefined : COPY.holdOriginalHint}
        side="top"
      ><button
        aria-disabled={original.disabledReason !== null || undefined}
        className={BUTTON_SECONDARY + ' !px-2 [@container(min-width:42rem)]:!px-2.5'}
        onBlur={() => original.hold(false)}
        onFocus={original.prepare}
        onKeyDown={(event) => {
          if (event.key !== ' ' && event.key !== 'Enter') return;
          event.preventDefault();
          if (!event.repeat && !original.disabledReason) original.hold(true);
        }}
        onKeyUp={(event) => {
          if (event.key !== ' ' && event.key !== 'Enter') return;
          event.preventDefault();
          original.hold(false);
        }}
        onPointerCancel={() => original.hold(false)}
        onPointerDown={(event) => {
          if (event.button !== 0 || original.disabledReason) return;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          original.hold(true);
        }}
        onPointerEnter={original.prepare}
        onPointerUp={() => original.hold(false)}
        type="button"
      >
        <Eye aria-hidden="true" className="h-3.5 w-3.5 [@container(min-width:42rem)]:hidden" />
        <span className="sr-only [@container(min-width:42rem)]:not-sr-only">{COPY.holdOriginal}</span>
      </button></Tooltip> : null}
    </div>
  );
}
