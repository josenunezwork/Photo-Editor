import { countNoun } from '@/lib/shell/copyFormat';
import { type Command, historyIconForCommand, type HistoryTimelineEntry } from '@/state/history';

/** Two of the same are quicker to read as two rows than to open. */
const HISTORY_RUN_MIN = 3;

export interface HistoryRun {
  readonly entries: readonly HistoryTimelineEntry[];
  /** False for one step, or too few alike to fold. */
  readonly folds: boolean;
}

export interface HistoryTimelineRow {
  /** The step the row stands for: a folded run shows the current step while History is inside it, else its last. */
  readonly entry: HistoryTimelineEntry;
  /** What a click or a drag onto the row goes to: always a folded run's last step. */
  readonly jumpIndex: number;
  /** Set on a folded row and on the first row of an opened run: the row that carries the toggle. */
  readonly run: HistoryRun | null;
  readonly folded: boolean;
}

/** Steps in a row that did the same thing. `foldable` keeps a step that must be read on its own out of any run. */
export function groupHistoryRuns(
  entries: readonly HistoryTimelineEntry[],
  foldable: (command: Command) => boolean,
): HistoryRun[] {
  const groups: HistoryTimelineEntry[][] = [];
  for (const entry of entries) {
    const group = groups[groups.length - 1];
    const before = group?.[0];
    if (group && before?.command && entry.command && before.label === entry.label
      && historyIconForCommand(before.command) === historyIconForCommand(entry.command)
      && foldable(before.command) && foldable(entry.command)) group.push(entry);
    else groups.push([entry]);
  }
  return groups.map((group) => ({ entries: group, folds: group.length >= HISTORY_RUN_MIN }));
}

export function historyTimelineRows(
  runs: readonly HistoryRun[],
  currentIndex: number,
  isOpen: (run: HistoryRun) => boolean,
): HistoryTimelineRow[] {
  return runs.flatMap((run): HistoryTimelineRow[] => {
    const last = run.entries[run.entries.length - 1]!;
    if (run.folds && !isOpen(run)) {
      return [{ entry: run.entries.find((entry) => entry.index === currentIndex) ?? last, jumpIndex: last.index, run, folded: true }];
    }
    return run.entries.map((entry, position) => ({
      entry, jumpIndex: entry.index, run: run.folds && position === 0 ? run : null, folded: false,
    }));
  });
}

/** "Brush" and "12 strokes"; "Move layer" and "5 times"; "7 of 12" while History stands inside the run. */
export function historyRunText(run: HistoryRun, currentIndex: number): { name: string; detail: string } {
  const label = run.entries[0]!.label;
  const count = run.entries.length;
  const stroke = / stroke$/i.test(label);
  const at = run.entries.findIndex((entry) => entry.index === currentIndex);
  return {
    name: stroke ? label.replace(/ stroke$/i, '') : label,
    detail: at >= 0 && at < count - 1 ? (at + 1).toString() + ' of ' + count.toString() : countNoun(count, stroke ? 'stroke' : 'time'),
  };
}
