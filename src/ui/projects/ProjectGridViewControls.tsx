import { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { ChevronDown, LayoutGrid } from 'lucide-react';
import { Tooltip } from '@/ui/primitives';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

const BUTTON = 'focus-ring inline-flex h-8 shrink-0 items-center justify-center rounded border border-border bg-input text-[12px] text-secondary hover:bg-hover hover:text-primary [@media(pointer:coarse)]:min-h-11';
const ACTIVE_BUTTON = 'focus-ring inline-flex h-8 shrink-0 items-center justify-center rounded border border-accent bg-accent-surface text-[12px] font-medium text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11';

export function ProjectGridViewControls({
  size,
  square,
  groupByProduct = false,
  onSizeChange,
  onSquareChange,
  onGroupByProductChange,
}: {
  size: number;
  square: boolean;
  groupByProduct?: boolean;
  onSizeChange: (size: number) => void;
  onSquareChange: (square: boolean) => void;
  onGroupByProductChange?: (groupByProduct: boolean) => void;
}) {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  return <>
    {onGroupByProductChange ? (
      <Tooltip content={COPY.groupByProduct} side="bottom">
        <button
          aria-pressed={groupByProduct}
          className={(groupByProduct ? ACTIVE_BUTTON : BUTTON) + ' gap-1.5 px-2.5'}
          data-project-group-toggle="true"
          onClick={() => onGroupByProductChange(!groupByProduct)}
          type="button"
        >
          <LayoutGrid aria-hidden="true" className="h-3.5 w-3.5" />
          {COPY.byProduct}
        </button>
      </Tooltip>
    ) : null}
    <Popover.Root>
      <Popover.Trigger asChild>
        <button className={BUTTON + ' gap-1.5 px-2.5'} type="button">
          {COPY.view}<ChevronDown aria-hidden="true" className="h-3 w-3" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" aria-label={COPY.view} sideOffset={6}
          className="z-40 space-y-2 rounded border border-border bg-panel-raised p-3 text-[12px] text-secondary shadow-xl">
          <label className="flex items-center gap-2">{COPY.size}
            <input aria-label={COPY.size} className="focus-ring w-20 accent-accent" type="range" min={0} max={2} step={1}
              value={size} onChange={event => onSizeChange(Number(event.currentTarget.value))} />
            <span aria-hidden="true" className="w-3">{COPY.sizes[size]}</span>
          </label>
          <label className="flex items-center gap-2"><input className="focus-ring accent-accent" type="checkbox" checked={square}
            onChange={event => onSquareChange(event.currentTarget.checked)} />{COPY.square}</label>
          {onGroupByProductChange ? <label className="flex items-center gap-2">
            <input className="focus-ring accent-accent" type="checkbox" checked={groupByProduct}
              data-project-group-by-product="true"
              onChange={event => onGroupByProductChange(event.currentTarget.checked)} />
            {COPY.groupByProduct}
          </label> : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
    <Tooltip content={<span className="block max-w-64 leading-5">{COPY.keyboard}</span>} side="bottom"
      open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
      <button aria-label={COPY.shortcuts} className={BUTTON + ' w-8 text-sm font-semibold [@media(pointer:coarse)]:min-w-11'}
        type="button" onClick={event => {
          // Activating the help button opens the hints, overriding the tooltip's usual click-to-dismiss behavior.
          event.preventDefault();
          setShortcutsOpen(true);
        }}>
        <span aria-hidden="true">?</span>
      </button>
    </Tooltip>
  </>;
}
