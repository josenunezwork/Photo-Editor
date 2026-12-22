import { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { ChevronDown, Keyboard } from 'lucide-react';
import { Switch, Tooltip } from '@/ui/primitives';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';
import { PROJECT_HEADER_GHOST_ICON, PROJECT_TOOLBAR_GHOST } from './projectToolbarStyles';

// Section label for the popover; the shared grid copy file belongs to another lane.
const DISPLAY_LABEL = 'Display';

/** A segmented choice inside the View popover: the pressed one takes the accent surface. */
const SEGMENT = 'focus-ring mo-press inline-flex items-center justify-center whitespace-nowrap rounded text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-pressed:bg-accent-surface aria-pressed:text-primary [@media(pointer:coarse)]:min-h-11';

/** The grid's view controls: one View popover holding the arrangement (Grid or By Product), thumbnail size and square crop. */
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
  return <Popover.Root>
    <Popover.Trigger asChild>
      <button className={PROJECT_TOOLBAR_GHOST} type="button">
        {groupByProduct ? COPY.viewGrouped : COPY.view}<ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
      </button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align="start" aria-label={COPY.view} sideOffset={6}
        collisionPadding={8}
        className="z-40 w-60 max-h-[var(--radix-popover-content-available-height)] overflow-y-auto space-y-3 rounded-floating bg-elevated p-3.5 text-[12px] text-secondary [box-shadow:var(--shadow-dialog)]">
        {onGroupByProductChange ? <>
          <p className={DIALOG_SECTION_LABEL_CLASS}>{COPY.arrange}</p>
          <div className="flex items-center gap-1" role="group" aria-label={COPY.arrange}>
            <button aria-pressed={!groupByProduct} className={SEGMENT + ' h-7 px-3'} onClick={() => onGroupByProductChange(false)} type="button">{COPY.arrangeGrid}</button>
            <button aria-pressed={groupByProduct} className={SEGMENT + ' h-7 px-3'} data-project-group-toggle="true" onClick={() => onGroupByProductChange(true)}
              title={COPY.groupByProduct} type="button">{COPY.byProduct}</button>
          </div>
        </> : null}
        <p className={DIALOG_SECTION_LABEL_CLASS}>{DISPLAY_LABEL}</p>
        <div className="flex items-center gap-3">{COPY.size}
          <div className="ml-auto flex items-center gap-1" role="group" aria-label={COPY.size}>
            {COPY.sizes.map((word, index) => <button aria-pressed={size === index} className={SEGMENT + ' h-6 w-6'} key={word}
              onClick={() => onSizeChange(index)} type="button">{word}</button>)}
          </div>
        </div>
        <Switch checked={square} label={COPY.square}
          onChange={event => onSquareChange(event.currentTarget.checked)} />
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

/** The grid's keyboard hints, opened by activating the button as well as by hovering or focusing it. */
export function ProjectGridShortcutsButton() {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  return (
    <Tooltip content={COPY.keyboard} side="bottom"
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
