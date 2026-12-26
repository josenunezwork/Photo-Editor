import { useSyncExternalStore, type ReactNode } from 'react';
import { Minus, Plus } from 'lucide-react';

import { Compare } from '@/ui/icons/glyphs/correct';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { TooltipIconButton } from '@/ui/primitives';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { EXPORT_FLOW_COPY as COPY } from './exportFlowCopy';
import type { ExportPreviewView } from './exportPreviewView';

/** With the backdrop choice on it the row needs 43rem for its full words; a narrower one says Original alone. */
const IN_WIDE_ROW = 'hidden [@container(min-width:43rem)]:inline';
const IN_NARROW_ROW = '[@container(min-width:43rem)]:hidden';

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
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <ToggleGroup coarse="floor" label={COPY.previewMode}
        items={[{ value: 'fit', label: COPY.fit }, { value: 'actual', label: COPY.actualPixels,
          disabled: actualPixelsUnavailable !== null, disabledReason: actualPixelsUnavailable ?? undefined }]}
        value={state.mode === 'fit' ? 'fit' : state.zoom === 1 ? 'actual' : ''}
        onValueChange={(value) => { if (value === 'actual') view.actual(); else view.fit(); }} />
      <div className="flex items-center">
        <TooltipIconButton label={COPY.zoomOut} onClick={() => view.zoomBy(-1)} side="top" size="sm" tooltip={COPY.zoomOut}>
          <Minus aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
        <output aria-label={COPY.zoom} className="numeric w-11 text-center text-[12px] tabular-nums text-secondary">{Math.round(zoom * 100)}%</output>
        <TooltipIconButton label={COPY.zoomIn} onClick={() => view.zoomBy(1)} side="top" size="sm" tooltip={COPY.zoomIn}>
          <Plus aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
      </div>
      {children}
      {original ? <TooltipIconButton active={original.split} label={COPY.compareOriginal} onClick={original.toggleSplit}
        onPointerEnter={original.prepare} side="top" size="sm" tooltip={COPY.compareOriginal}>
        <Compare aria-hidden="true" className="h-4 w-4" />
      </TooltipIconButton> : null}
      {original ? <button
        aria-disabled={original.disabledReason !== null || undefined}
        aria-label={COPY.holdOriginal}
        className={BUTTON_SECONDARY}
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
        title={original.disabledReason ?? COPY.holdOriginalHint}
        type="button"
      >{children ? <><span className={IN_WIDE_ROW}>{COPY.holdOriginal}</span><span className={IN_NARROW_ROW}>{COPY.original}</span></> : COPY.holdOriginal}</button> : null}
    </div>
  );
}
