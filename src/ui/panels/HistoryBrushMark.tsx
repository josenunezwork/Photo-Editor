import { clsx } from 'clsx';

import { historyStartsAtOpening } from '@/lib/document/layerPixelRecord';
import { useEditorStore } from '@/state/editorStore';
import type { Command, HistoryTimelineEntry } from '@/state/history';
import { historyBrushStepOf, useHistoryBrushStore } from '@/state/historyBrushStore';
import { openedLayersOf } from '@/ui/canvas/hooks/openedLayers';
import { HistoryBrush } from '@/ui/icons/toolIcons';
import { Tooltip } from '@/ui/primitives';

import { HISTORY_STEP_MENU_COPY as COPY } from './historyStepMenuCopy';
import { historyStepName, markForHistoryBrush } from './historyStepActions';

type IsMarked = (command: Command | null) => boolean;

/** Which step the History Brush in hand paints from; null while another tool is. */
export function useHistoryBrushMark(): IsMarked | null {
  const inHand = useEditorStore((state) => state.activeTool === 'historyBrush');
  const documentId = useEditorStore((state) => state.document?.id);
  const marked = useHistoryBrushStore((state) => historyBrushStepOf(documentId, state));
  if (!inHand || !documentId) return null;
  if (marked) return (command) => command === marked.step;
  // No row stands for the opened photo once History starts at a later moment.
  const start = historyStartsAtOpening(documentId) || !openedLayersOf(documentId);
  return (command) => command === null && start;
}

/** On the line beside a row, as History Brush sources stand in Photoshop: the step the brush paints from, or a press that makes it this one. */
export function HistoryBrushMark({ currentIndex, isMarked, steps }: Readonly<{
  currentIndex: number;
  isMarked: IsMarked;
  /** The row's step, or every step of a folded run, which stands for its last one that is not undone. */
  steps: readonly HistoryTimelineEntry[];
}>) {
  const marked = steps.find(({ command }) => isMarked(command));
  const step = marked ?? steps.filter(({ index }) => index <= currentIndex).at(-1);
  if (!step) return null;
  const name = historyStepName(step.command);
  const label = marked ? COPY.brushPaintsFrom(name) : COPY.paintFrom(name);
  return (
    <Tooltip content={label} side="left">
      <button
        aria-label={label}
        aria-pressed={marked !== undefined}
        className="focus-ring group/mark absolute inset-y-0 left-0 grid w-6 place-items-center rounded"
        data-history-brush-mark=""
        // A second press takes the mark away: the brush then paints from the opened photo again.
        onClick={() => { if (marked) useHistoryBrushStore.setState({ marked: null }); else markForHistoryBrush(step.command); }}
        onMouseDown={(event) => event.preventDefault()}
        tabIndex={-1}
        type="button"
      >
        {/* Opaque: it covers the dot and the line of the row. */}
        <span className={clsx('grid h-[18px] w-[18px] place-items-center rounded-full',
          marked ? 'bg-action text-on-action' : 'border border-hairline bg-panel text-secondary opacity-0 group-hover/brush:opacity-100 group-hover/mark:text-primary')}
        >
          <HistoryBrush aria-hidden="true" className="h-3 w-3" />
        </span>
      </button>
    </Tooltip>
  );
}
