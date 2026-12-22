import { Fragment, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { ChevronDown, Keyboard } from 'lucide-react';
import { Switch, Tooltip } from '@/ui/primitives';
import { SEGMENT_TRACK_CLASS, segmentStateClass } from '@/ui/primitives/segmentStyles';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';
import { KEY_CAP } from './projectButtonStyles';
import { PROJECT_HEADER_GHOST_ICON, PROJECT_TOOLBAR_GHOST } from './projectToolbarStyles';

const SEGMENT = 'focus-ring mo-press inline-flex items-center justify-center h-6 whitespace-nowrap rounded-[6px] text-[12px] font-medium transition-colors duration-150 ease-pro [@media(pointer:coarse)]:min-h-11';

const ROW = 'flex min-h-7 items-center gap-3 whitespace-nowrap';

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
        className="z-40 max-h-[var(--radix-popover-content-available-height)] w-64 space-y-2 overflow-y-auto rounded-floating bg-elevated p-3.5 text-[12px] text-primary [box-shadow:var(--shadow-dialog)]">
        {/* One row per setting: its name on the left, its choices at the right edge. */}
        {onGroupByProductChange ? <div className={ROW}>{COPY.arrange}
          <div className={`${SEGMENT_TRACK_CLASS} ml-auto flex items-center`} role="group" aria-label={COPY.arrange}>
            <button aria-pressed={!groupByProduct} className={`${SEGMENT} px-2 ${segmentStateClass(!groupByProduct)}`} onClick={() => onGroupByProductChange(false)} type="button">{COPY.arrangeGrid}</button>
            <button aria-pressed={groupByProduct} className={`${SEGMENT} px-2 ${segmentStateClass(groupByProduct)}`} data-project-group-toggle="true" onClick={() => onGroupByProductChange(true)}
              title={COPY.groupByProduct} type="button">{COPY.byProduct}</button>
          </div>
        </div> : null}
        <div className={ROW}>{COPY.size}
          <div className={`${SEGMENT_TRACK_CLASS} ml-auto flex items-center`} role="group" aria-label={COPY.size}>
            {COPY.sizes.map((word, index) => <button aria-label={COPY.sizeNames[index]} aria-pressed={size === index} className={`${SEGMENT} w-7 ${segmentStateClass(size === index)}`} key={word}
              title={COPY.sizeNames[index]}
              onClick={() => onSizeChange(index)} type="button">{word}</button>)}
          </div>
        </div>
        <Switch checked={square} className="w-full" label={COPY.square} rowClassName="min-h-7 flex-row-reverse justify-between"
          onChange={event => onSquareChange(event.currentTarget.checked)} />
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

/** One key per line. Spans, because a tooltip's content is copied into the button's description. */
function ProjectGridShortcutList() {
  return <span className="grid grid-cols-[auto_auto] items-center gap-x-3 gap-y-1 py-0.5" data-project-grid-shortcuts="true">
    {COPY.keyboard.map(([key, does]) => <Fragment key={key}>
      <span><span className={KEY_CAP}>{key}</span>{' '}</span>
      <span className="text-secondary">{does}{' '}</span>
    </Fragment>)}
  </span>;
}

/** The grid's keyboard hints, opened by activating the button as well as by hovering or focusing it. */
export function ProjectGridShortcutsButton() {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  return (
    <Tooltip content={<ProjectGridShortcutList />} side="bottom"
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
