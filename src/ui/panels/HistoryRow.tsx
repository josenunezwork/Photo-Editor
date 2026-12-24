import { Bookmark, ChevronRight, FileText, Layers, MousePointerSquareDashed, Move, SquareDashed, type LucideIcon } from 'lucide-react';
import { clsx } from 'clsx';
import { memo, type KeyboardEvent } from 'react';

import { historyEntryActionLabel } from '@/lib/history/historyPanelView';
import type { HistoryThumbnailStatus } from '@/lib/history/historyVisuals';
import {
  type Command, historyCommandTitle, historyEntryPhase, type HistoryEntryPhase, type HistoryIcon, historyIconForCommand,
} from '@/state/history';
import { SlidersHorizontal, Sparkles } from '@/ui/icons/startupIcons';
import { Brush, PaintBucket, Pencil } from '@/ui/icons/toolIcons';
import { Tooltip } from '@/ui/primitives';
import { BUTTON_ICON_SMALL } from '@/ui/primitives/buttonStyles';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';

import {
  HISTORY_NOW_LABEL,
  HISTORY_RUN_KEYS_HINT,
  HISTORY_THUMBNAIL_PLACEHOLDER_LABEL,
  HISTORY_THUMBNAIL_UNAVAILABLE_LABEL,
  historyRunToggleLabel,
  historyTimelineRowTooltip,
} from './historyPanelCopy';
import type { HistoryRun } from './historyRuns';

/** What one installed source may say about one History row. */
export interface HistoryRowAnnotationV1 {
  /** Short visible marker, e.g. a badge word. Rendered `aria-hidden`. */
  readonly badge: string;
  /** Appended to the row's accessible name, so AT is told the same thing. */
  readonly accessibleSuffix: string;
}

interface HistoryRowProps {
  /** Supplied by the installed slot as data; `null` is the shipped default. */
  annotation: HistoryRowAnnotationV1 | null;
  command: Command | null;
  currentIndex: number;
  focusable: boolean;
  index: number;
  label: string;
  onJump: (index: number) => void;
  onFocus: (index: number, key: string) => void;
  onKeyDown: (index: number, event: KeyboardEvent<HTMLButtonElement>) => void;
  onRequestThumbnail: (index: number, key: string) => void;
  thumbnail: { dataUrl: string } | null;
  thumbnailKey: string;
  thumbnailStatus: HistoryThumbnailStatus;
  /** When the step first showed up in this session; null for the opening state. */
  timeLabel?: string | null;
  bookmarked?: boolean;
  /** The ends of the line that joins the rows. */
  first?: boolean;
  last?: boolean;
  /** Where the row leads when that is not the step it shows: a folded run's last step. */
  jumpIndex?: number;
  /** "40%": what the step set, shown after its name and never cut. */
  figure?: string;
  /** "12 strokes": set on a folded run, whose `label` is then the action alone. */
  runDetail?: string;
  /** The first step of the run this row can open or close. */
  runStart?: number;
}

function HistoryRowBase({
  annotation,
  command,
  currentIndex,
  focusable,
  index,
  label,
  onJump,
  onFocus,
  onKeyDown,
  onRequestThumbnail,
  thumbnail,
  thumbnailKey,
  thumbnailStatus,
  timeLabel = null,
  bookmarked = false,
  first = false,
  last = false,
  jumpIndex = index,
  runDetail,
  runStart,
  figure,
}: HistoryRowProps) {
  const ask = isAskStepLabel(label);
  const Icon = ask ? Sparkles : iconComponentForHistoryIcon(historyIconForCommand(command));
  const phase = historyEntryPhase(index, currentIndex);
  const actionLabel = historyEntryActionLabel(index, currentIndex);
  const current = phase === 'current';
  const nowMark = <span aria-hidden="true" className="ml-auto shrink-0 text-[11px] font-medium text-primary">{HISTORY_NOW_LABEL}</span>;
  const spoken = figure ? label + ' ' + figure : label;

  return (
    <Tooltip
      // Every other row says this on its card (HistoryHoverCard), beside its picture.
      content={current ? historyTimelineRowTooltip(index, runDetail ? spoken + ', ' + runDetail : (command && historyCommandTitle(command)) ?? spoken, actionLabel)
        + (timeLabel ? ' · ' + timeLabel : '') : null}
      side="left"
    >
      <button
        aria-current={current ? 'step' : undefined}
        aria-description={runDetail ? HISTORY_RUN_KEYS_HINT : undefined}
        aria-label={actionLabel + ': ' + spoken + (runDetail ? ', ' + runDetail : '') + (annotation ? '. ' + annotation.accessibleSuffix : '')}
        aria-selected={current}
        className={clsx(
          'focus-ring group/step relative flex min-h-9 w-full items-center gap-2 rounded pl-6 text-left [@media(pointer:coarse)]:min-h-11',
          'transition-[background-color,color,opacity] duration-[var(--mo-hover)] ease-pro hover:bg-control-fill-hover hover:text-primary',
          runStart === undefined ? 'pr-2.5' : 'pr-9',
          current ? 'bg-accent-surface-strong text-primary' : 'text-secondary active:bg-accent-surface',
          // Undone steps recede but stay readable; hover or focus brings one back to full strength.
          phase === 'future' && 'opacity-dim hover:opacity-100 focus-visible:opacity-100',
        )}
        data-history-index={index}
        data-history-jump={jumpIndex}
        data-history-run={runStart}
        data-history-phase={phase}
        data-history-key={thumbnailKey}
        onClick={() => onJump(jumpIndex)}
        onFocus={() => onFocus(index, thumbnailKey)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onRequestThumbnail(index, thumbnailKey);
            onJump(jumpIndex);
            return;
          }
          onKeyDown(index, event);
        }}
        onKeyUp={(event) => {
          // The key already jumped on its way down; a button's own click on the way up would jump again.
          if (event.key === 'Enter' || event.key === ' ') event.preventDefault();
        }}
        onMouseEnter={() => onRequestThumbnail(index, thumbnailKey)}
        role="option"
        tabIndex={focusable ? 0 : -1}
        type="button"
      >
        <HistoryRail first={first} last={last} phase={phase} run={runDetail !== undefined} />
        <HistoryThumbnail thumbnail={thumbnail} status={thumbnailStatus} />
        <Icon
          aria-hidden="true"
          className={clsx('h-3.5 w-3.5 shrink-0', current ? 'text-accent' : 'text-muted')}
          data-history-ask-step={ask ? '' : undefined}
        />
        {/* One line tall and wrapping: the name keeps about twelve letters (all of a shorter one), and what no longer fits
            beside it wraps out of sight whole, from the end, instead of cutting the name. The row's name and tooltip say it all. */}
        <span className="flex h-4 min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 gap-y-1 overflow-hidden text-[12px] leading-4">
          <span className={clsx('min-w-0 max-w-max flex-[1_1_5.25rem] truncate', current && 'font-medium')}>{label}</span>
          {figure ? <span className={clsx('numeric shrink-0', current && 'font-medium')} data-history-figure="">{figure}</span> : null}
          {runDetail ? <span className={clsx('numeric shrink-0 text-[11px]', current ? 'text-secondary' : 'text-muted')}>{runDetail}</span> : null}
          {current && runDetail ? nowMark : null}
        </span>
        {bookmarked ? <Bookmark aria-hidden="true" className="h-3 w-3 shrink-0 fill-current text-secondary" data-history-row-bookmark="" /> : null}
        {annotation ? (
          <span
            aria-hidden="true"
            className="shrink-0 rounded border border-hairline bg-control-fill px-1 text-[11px] uppercase tracking-wide text-muted"
            data-history-row-annotation="true"
          >
            {annotation.badge}
          </span>
        ) : null}
        {/* One word marks the place; every other row is numbered. A folded run gives the seat to its toggle. */}
        {current ? runDetail ? null : nowMark
          : runStart === undefined ? <span aria-hidden="true" className="numeric shrink-0 text-[11px] text-muted">{index + 2}</span> : null}
        <HistoryPhaseBadge phase={phase} />
      </button>
    </Tooltip>
  );
}

export function historyRowPropsAreEqual(previous: HistoryRowProps, next: HistoryRowProps): boolean {
  // Annotation producers may return equal new objects. Compare their displayed
  // values so row memoization does not depend on annotation object identity.
  if (previous.annotation?.badge !== next.annotation?.badge) return false;
  if (previous.annotation?.accessibleSuffix !== next.annotation?.accessibleSuffix) return false;
  return previous.command === next.command
    && previous.currentIndex === next.currentIndex   // phase: aria-current / aria-selected / opacity
    && previous.focusable === next.focusable
    && previous.index === next.index
    && previous.label === next.label
    && previous.thumbnail === next.thumbnail
    && previous.thumbnailKey === next.thumbnailKey
    && previous.thumbnailStatus === next.thumbnailStatus
    && (previous.timeLabel ?? null) === (next.timeLabel ?? null)
    && previous.bookmarked === next.bookmarked
    && previous.first === next.first
    && previous.last === next.last
    && previous.jumpIndex === next.jumpIndex
    && previous.runDetail === next.runDetail
    && previous.runStart === next.runStart
    && previous.figure === next.figure
    && previous.onJump === next.onJump
    && previous.onFocus === next.onFocus
    && previous.onKeyDown === next.onKeyDown
    && previous.onRequestThumbnail === next.onRequestThumbnail;
}

export const HistoryRow = memo(HistoryRowBase, historyRowPropsAreEqual);

/**
 * The line the steps hang on: solid as far as the photo has come, faint below the "now" line. Drawn inside each row
 * and taking no height, because a row that moved while a drag passed over it would put another step under the pointer.
 */
function HistoryRail({ first, last, phase, run }: { first: boolean; last: boolean; phase: HistoryEntryPhase; run: boolean }) {
  const line = 'absolute left-[11px] w-0.5 bg-accent';
  const done = 'opacity-dim';
  const ahead = 'opacity-20';
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0">
      {first ? null : <span className={clsx(line, 'bottom-1/2 top-0', phase === 'future' ? ahead : done)} />}
      {last ? null : <span className={clsx(line, 'bottom-0 top-1/2', phase === 'past' ? done : ahead)} />}
      <span
        className={clsx(
          'absolute left-3 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full',
          phase === 'current' ? 'w-2.5 bg-accent' : 'w-1.5 bg-muted group-hover/step:bg-accent',
          run ? 'h-4' : phase === 'current' ? 'h-2.5' : 'h-1.5',
        )}
      />
      {phase === 'current' && !last ? <span className="absolute inset-x-0 -bottom-px z-[1] h-0.5 rounded-full bg-accent" data-history-now-line="" /> : null}
    </span>
  );
}

/** Beside the row, not in it: a listbox option may hold no button. Left and Right on the row do the same from the keys. */
export function HistoryRunToggle({ folded, onToggle, run }: { folded: boolean; onToggle: (run: HistoryRun, open: boolean, fade: boolean) => void; run: HistoryRun }) {
  const label = historyRunToggleLabel(folded, run.entries.length);
  return (
    <Tooltip content={label} side="left">
      <button
        aria-label={label}
        className={`${BUTTON_ICON_SMALL} absolute right-1.5 top-1/2 -translate-y-1/2`}
        data-history-run-toggle=""
        onClick={() => onToggle(run, folded, true)}
        onMouseDown={(event) => event.preventDefault()}
        tabIndex={-1}
        type="button"
      >
        <ChevronRight aria-hidden="true" className={clsx('h-3.5 w-3.5', !folded && 'rotate-90')} />
      </button>
    </Tooltip>
  );
}

function HistoryThumbnail({ thumbnail, status }: { thumbnail: { dataUrl: string } | null; status: HistoryThumbnailStatus }) {
  if (thumbnail) {
    return (
      <img
        alt=""
        aria-hidden="true"
        className="h-7 w-9 shrink-0 rounded bg-canvas object-cover"
        draggable={false}
        src={thumbnail.dataUrl}
      />
    );
  }

  return (
    <span
      aria-label={status === 'unavailable' ? HISTORY_THUMBNAIL_UNAVAILABLE_LABEL : HISTORY_THUMBNAIL_PLACEHOLDER_LABEL}
      className="relative h-7 w-9 shrink-0 overflow-hidden rounded bg-panel-raised [:root[data-theme=light]_&]:bg-control-fill"
      data-history-thumbnail-status={status}
      role="img"
    >
      {status === 'pending' ? <span className="wait-quiet absolute inset-0"><SkeletonSheen /></span> : null}
    </span>
  );
}

function HistoryPhaseBadge({ phase }: { phase: HistoryEntryPhase }) {
  if (phase === 'current') {
    return (
      <span className="inline-flex shrink-0 items-center text-accent" data-history-phase-badge="current">
        <span className="sr-only">Current</span>
      </span>
    );
  }

  // A past row says "Undo" through its order and its accessible name; a pill on
  // every row only took width from the label.
  if (phase === 'past') return null;

  return (
    <span className="sr-only" data-history-phase-badge="future">Redo</span>
  );
}

/** Every Keep from Ask is named "Ask: …" (askDraftBarCopy, generalImageCanvasHost); its guessed kind would hide who made it. */
function isAskStepLabel(label: string): boolean {
  return /^ask: /i.test(label);
}

export function iconComponentForHistoryIcon(icon: HistoryIcon): LucideIcon {
  if (icon === 'brush') {
    return Brush;
  }

  if (icon === 'fill') {
    return PaintBucket;
  }

  if (icon === 'layer') {
    return Layers;
  }

  // The Layers panel's add-mask button; the Eraser's glyph made a mask step read as an erase.
  if (icon === 'mask') {
    return SquareDashed;
  }

  if (icon === 'adjustment') {
    return SlidersHorizontal;
  }

  if (icon === 'selection') {
    return MousePointerSquareDashed;
  }

  if (icon === 'transform') {
    return Move;
  }

  if (icon === 'file') {
    return FileText;
  }

  // Not an arrow: beside the Undo button, a counter-clockwise arrow on a row reads as a control.
  return Pencil;
}
