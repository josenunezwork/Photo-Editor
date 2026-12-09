import { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { ChevronDown, Keyboard, LayoutGrid } from 'lucide-react';
import { Tooltip } from '@/ui/primitives';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';
import { PROJECT_HEADER_GHOST_ICON, PROJECT_TOOLBAR_GHOST } from './projectToolbarStyles';

/** The grid's view controls: the View popover (size, square) and the By Product toggle. */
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
  return <>
    <Popover.Root>
      <Popover.Trigger asChild>
        <button className={PROJECT_TOOLBAR_GHOST} type="button">
          {COPY.view}<ChevronDown aria-hidden="true" className="h-3 w-3 text-muted" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" aria-label={COPY.view} sideOffset={6}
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
    {onGroupByProductChange ? (
      <Tooltip content={COPY.groupByProduct} side="bottom">
        <button
          aria-pressed={groupByProduct}
          className={PROJECT_TOOLBAR_GHOST}
          data-project-group-toggle="true"
          onClick={() => onGroupByProductChange(!groupByProduct)}
          type="button"
        >
          <LayoutGrid aria-hidden="true" className="h-3.5 w-3.5" />
          {COPY.byProduct}
        </button>
      </Tooltip>
    ) : null}
  </>;
}

/** The grid's keyboard hints, opened by activating the button as well as by hovering or focusing it. */
export function ProjectGridShortcutsButton() {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  return (
    <Tooltip content={<span className="block max-w-64 leading-5">{COPY.keyboard}</span>} side="bottom"
      open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
      <button aria-label={COPY.shortcuts} className={PROJECT_HEADER_GHOST_ICON}
        type="button" onClick={event => {
          // Activating the help button opens the hints, overriding the tooltip's usual click-to-dismiss behavior.
          event.preventDefault();
          setShortcutsOpen(true);
        }}>
        <Keyboard aria-hidden="true" className="h-4 w-4" />
      </button>
    </Tooltip>
  );
}
