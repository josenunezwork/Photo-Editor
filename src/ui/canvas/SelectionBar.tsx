import { Blend, Copy, Scan, X } from 'lucide-react';

import { selectionHudActionLabel, selectionHudActionTooltip, selectionHudEmptySummary, selectionHudSummary } from '@/lib/selection/selectionHud';
import { SHORTCUTS } from '@/lib/shell/keymap';
import type { Selection } from '@/model/Selection';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';

interface SelectionBarProps {
  readonly className: string;
  readonly onCopy: () => void;
  readonly onDeselect: () => void;
  readonly onFit: () => void;
  readonly onInvert: () => void;
  readonly outlineShown: boolean;
  readonly selection: Selection;
}

/** The selection's own bar, for where the next-steps strip is absent: Pro, Ask open, or a selection with nothing in it. */
export function SelectionBar({ className, onCopy, onDeselect, onFit, onInvert, outlineShown, selection }: SelectionBarProps) {
  const { bounds } = selection;
  return (
    <div
      className={className}
      data-selection-hud={!bounds ? 'empty' : 'active'}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className={`flex min-h-7 ${bounds ? '' : 'min-w-[min(12rem,100%)]'} flex-auto items-center gap-2 rounded bg-input px-2 text-[12px]`}>
        <span className="shrink-0 text-muted">Selection</span>
        <span className="numeric min-w-0 break-words text-secondary" role={!bounds ? 'status' : undefined}>
          {bounds
            ? selectionHudSummary(bounds, selection.feather ?? 0, outlineShown)
            : selectionHudEmptySummary()}
        </span>
      </div>
      <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1">
        {bounds ? (
          <Tooltip content={selectionHudActionTooltip('fit')} side="top">
            <IconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" label={selectionHudActionLabel('fit')} onClick={onFit} size="sm">
              <Scan aria-hidden="true" className="h-3.5 w-3.5" />
            </IconButton>
          </Tooltip>
        ) : null}
        <Tooltip content={selectionHudActionTooltip('deselect', SHORTCUTS.selectNone)} side="top">
          <IconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" label={selectionHudActionLabel('deselect')} onClick={onDeselect} size="sm">
            <X aria-hidden="true" className="h-3.5 w-3.5" />
          </IconButton>
        </Tooltip>
        <Tooltip content={selectionHudActionTooltip('invert', SHORTCUTS.selectInvert)} side="top">
          <IconButton className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" label={selectionHudActionLabel('invert')} onClick={onInvert} size="sm">
            <Blend aria-hidden="true" className="h-3.5 w-3.5" />
          </IconButton>
        </Tooltip>
        {bounds ? (
          <button
            className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center gap-1.5 rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11"
            onClick={onCopy}
            type="button"
          >
            <Copy aria-hidden="true" className="h-3.5 w-3.5" />
            {selectionHudActionLabel('copy')}
          </button>
        ) : null}
      </div>
    </div>
  );
}
