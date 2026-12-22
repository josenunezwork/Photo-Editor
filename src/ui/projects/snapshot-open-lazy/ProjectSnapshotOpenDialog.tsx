import { useEffect, useMemo, useRef, useState } from 'react';

import {
  ArrowRight,
  Check,
  CheckCircle2,
  FolderOpen,
  Image as ImageIcon,
  ListChecks,
  TriangleAlert,
} from 'lucide-react';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import {
  DialogChoiceCards,
  DialogDetails,
  DialogEmptyState,
  DialogIconTile,
  DialogStatRow,
  type DialogChoice,
  type DialogTone,
} from '@/ui/primitives/dialogParts';
import { PROJECT_SNAPSHOT_OPEN_COPY as COPY } from '@/ui/projects/projectSnapshotOpenCopy';
import { useLibraryThumbnailSource } from '@/ui/projects/useLibraryThumbnailSource';
import type { SnapshotOpenBodyProps, SnapshotOpenRow } from './snapshotOpenModel';

const MAX_SUPPORTED_TABS = 24;

type AfterOpenBehavior = 'review' | 'editor';

const AFTER_OPEN_CHOICES: readonly DialogChoice<AfterOpenBehavior>[] = [
  {
    value: 'review',
    label: 'Review results first',
    hint: 'Stay here to inspect each photo before editing',
    icon: ListChecks,
  },
  {
    value: 'editor',
    label: 'Jump to editor',
    hint: 'Switch straight to the opened tabs when all succeed',
    icon: ArrowRight,
  },
];

function rowSourceLabel(row: SnapshotOpenRow): string {
  if (row.target.kind === 'handle') return COPY.linked;
  if (row.target.kind !== 'snapshot') return COPY.missing;
  const fidelity = row.fidelity ?? row.target.fidelity;
  if (fidelity === 'editable') return COPY.editable;
  if (fidelity === 'flattened') return COPY.flattened;
  return COPY.unknownFidelity;
}

function rowStatusMeta(status: SnapshotOpenRow['status']): {
  label: string;
  pillClass: string;
  icon: 'check' | 'warn' | null;
} {
  switch (status) {
    case 'opened':
      return {
        label: COPY.opened,
        pillClass: 'bg-success-surface text-success',
        icon: 'check',
      };
    case 'opening':
      return {
        label: COPY.opening,
        pillClass: 'bg-accent-surface text-accent',
        icon: null,
      };
    case 'refused':
      return {
        label: COPY.refusedLabel,
        pillClass: 'bg-danger-surface text-ai-error-raised',
        icon: 'warn',
      };
    case 'unconfirmed':
      return {
        label: COPY.unconfirmedLabel,
        pillClass: 'bg-warn-surface text-warn',
        icon: 'warn',
      };
    default:
      return {
        label: COPY.notStarted,
        pillClass: 'bg-control-fill-hover text-secondary',
        icon: null,
      };
  }
}

function shouldTakeInitialFocus(container: HTMLDivElement | null): boolean {
  const active = document.activeElement;
  if (!active || active === document.body) return true;
  const dialog = container?.closest('[role="dialog"]');
  if (!dialog) return false;
  if (active === dialog) return true;
  // Move initial focus off the host Dialog's header × close button onto our primary action.
  const closeButton = dialog.querySelector('button[aria-label^="Close "]');
  return closeButton !== null && active === closeButton;
}

function SnapshotRowThumbnail({ thumbnail }: { thumbnail: string | null | undefined }) {
  const source = useLibraryThumbnailSource(thumbnail);
  if (source) {
    return (
      <img
        alt=""
        className="h-9 w-9 shrink-0 rounded bg-inset object-cover"
        src={source}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-inset text-muted"
    >
      <ImageIcon className="h-4 w-4" strokeWidth={2} />
    </span>
  );
}

/** The resident dialog owns focus; loading this body never remounts its shell. */
export function ProjectSnapshotOpenDialog({ view, start, stop, continueEditing }: SnapshotOpenBodyProps) {
  const tabCount = useDocumentTabsStore((state) => state.tabs.length);
  const projectDocs = useLibraryStore((state) => {
    const byHub = state.hubProjectId
      ? state.projects.find((project) => project.id === state.hubProjectId)
      : undefined;
    if (byHub && byHub.name === view.projectName) return byHub.documents;
    return state.projects.find((project) => project.name === view.projectName)?.documents;
  });

  const [afterOpen, setAfterOpen] = useState<AfterOpenBehavior>('review');
  const containerRef = useRef<HTMLDivElement>(null);
  const primaryActionRef = useRef<HTMLButtonElement>(null);
  const stopActionRef = useRef<HTMLButtonElement>(null);
  const didInitialFocusRef = useRef(false);
  const prevPhaseRef = useRef(view.phase);
  const autoContinuedRef = useRef(false);

  const docsById = useMemo(() => {
    const map = new Map<string, LibraryDocumentRef>();
    if (!projectDocs) return map;
    for (const ref of projectDocs) {
      map.set(ref.id, ref);
    }
    return map;
  }, [projectDocs]);

  const openedCount = view.rows.filter((row) => row.status === 'opened').length;
  const issueCount = view.rows.filter((row) => row.status === 'refused' || row.status === 'unconfirmed').length;
  const remainingCount = view.rows.filter((row) => row.status === 'not-started').length;
  const canContinue =
    view.phase === 'settled' &&
    view.rows.some((row) => row.status === 'opened' || row.status === 'unconfirmed');
  // Open, Stop and Continue share the footer's last seat: a press aimed at one must not do the next.
  const seatHeld = useHeldAfterSwap(view.phase === 'review' ? 'open' : view.phase === 'running' ? 'stop' : canContinue ? 'continue' : null);
  const remainingTabSlots = Math.max(0, MAX_SUPPORTED_TABS - tabCount);

  // Move initial focus off header × onto the primary action once the lazy body mounts.
  useEffect(() => {
    if (didInitialFocusRef.current) return;
    const target =
      view.phase === 'review' || canContinue
        ? primaryActionRef.current
        : view.phase === 'running'
          ? stopActionRef.current
          : null;
    if (!target) return;
    didInitialFocusRef.current = true;
    if (shouldTakeInitialFocus(containerRef.current)) {
      target.focus();
    }
  }, [view.phase, canContinue]);

  // Honor "Jump to editor" only after a clean, unstopped run where every photo opened.
  useEffect(() => {
    const prevPhase = prevPhaseRef.current;
    prevPhaseRef.current = view.phase;
    if (prevPhase !== 'running' || view.phase !== 'settled') return;

    const allOpenedCleanly =
      !view.stopped &&
      view.rows.length > 0 &&
      view.rows.every((row) => row.status === 'opened');

    if (afterOpen === 'editor' && allOpenedCleanly && !autoContinuedRef.current) {
      autoContinuedRef.current = true;
      continueEditing();
      return;
    }

    if (canContinue && shouldTakeInitialFocus(containerRef.current)) {
      primaryActionRef.current?.focus();
    }
  }, [view.phase, view.stopped, view.rows, afterOpen, canContinue, continueEditing]);

  const headerTone: DialogTone =
    view.phase === 'settled'
      ? issueCount > 0 || view.stopped || (view.rows.length > 0 && openedCount === 0)
        ? 'warn'
        : 'success'
      : 'tool';
  const HeaderIcon =
    headerTone === 'success'
      ? CheckCircle2
      : headerTone === 'warn'
        ? TriangleAlert
        : FolderOpen;

  const summaryParts = [
    countNoun(view.count, 'photo'),
    `${tabCount.toString()} of ${MAX_SUPPORTED_TABS.toString()} tabs open`,
  ];
  if (view.hidden > 0) {
    summaryParts.push(`${view.hidden.toString()} hidden`);
  }

  const openButtonLabel =
    view.count > 0 ? `Open ${countNoun(view.count, 'Tab')}` : COPY.open;

  const progressRatio =
    view.rows.length > 0 ? Math.min(1, openedCount / view.rows.length) : 0;

  const settledStats = useMemo(() => {
    const stats: { label: string; value: string }[] = [
      { label: 'Opened', value: openedCount.toString() },
    ];
    if (issueCount > 0) {
      stats.push({ label: 'Needs attention', value: issueCount.toString() });
    } else if (remainingCount > 0) {
      stats.push({ label: 'Not opened', value: remainingCount.toString() });
    }
    stats.push({
      label: 'Tabs open',
      value: `${tabCount.toString()} / ${MAX_SUPPORTED_TABS.toString()}`,
    });
    return stats;
  }, [openedCount, issueCount, remainingCount, tabCount]);

  return (
    <div
      className="min-w-0 space-y-4"
      data-snapshot-open-phase={view.phase}
      ref={containerRef}
    >
      <div className="flex items-center gap-3 rounded-floating bg-control-fill p-3">
        <DialogIconTile icon={HeaderIcon} tone={headerTone} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold leading-5 text-primary">
            {view.projectName}
          </p>
          <p className="text-[12px] leading-4 tabular-nums text-secondary">
            {summaryParts.join(' · ')}
          </p>
        </div>
        <span className="inline-flex h-6 shrink-0 items-center rounded-full bg-elevated px-2.5 text-[12px] font-medium tabular-nums text-secondary">
          {view.phase === 'review'
            ? `${remainingTabSlots.toString()} free`
            : `${openedCount.toString()} / ${view.rows.length.toString()} opened`}
        </span>
      </div>

      {view.phase === 'running' && view.rows.length > 0 ? (
        <div className="space-y-2" data-snapshot-open-progress="true">
          <div className="flex items-center justify-between gap-2 text-[12px] text-secondary">
            <span>{view.stopped ? COPY.stopping : COPY.opening}</span>
            <span className="tabular-nums">
              {openedCount.toString()} / {view.rows.length.toString()}
            </span>
          </div>
          <div
            aria-label="Opening progress"
            aria-valuemax={view.rows.length}
            aria-valuemin={0}
            aria-valuenow={openedCount}
            className="h-1.5 w-full overflow-hidden rounded-full bg-control-fill"
            role="progressbar"
          >
            <ProgressFill percent={progressRatio * 100} />
          </div>
        </div>
      ) : null}

      {view.phase === 'settled' && view.rows.length > 0 ? (
        <DialogStatRow label="Open results" stats={settledStats} />
      ) : null}

      {view.rows.length > 0 ? (
        <ol
          aria-label={COPY.title}
          className="max-h-[34vh] divide-y divide-hairline overflow-y-auto rounded-floating bg-control-fill py-1"
        >
          {view.rows.map((row, index) => {
            const ref = docsById.get(row.target.id);
            const status = rowStatusMeta(row.status);
            const sourceText = rowSourceLabel(row);
            const dimText =
              ref && ref.width > 0 && ref.height > 0
                ? `${ref.width.toString()} × ${ref.height.toString()} px`
                : null;
            return (
              <li
                className="flex min-h-12 items-center gap-3 px-3 py-2"
                data-row-status={row.status}
                key={`${index.toString()}:${row.target.id}`}
              >
                <SnapshotRowThumbnail thumbnail={ref?.thumbnail} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium leading-5 text-primary">
                    {row.target.title}
                  </p>
                  <p className="text-[12px] leading-4 tabular-nums text-secondary">
                    {dimText ? `${sourceText} · ${dimText}` : sourceText}
                  </p>
                  {row.reason ? (
                    <p
                      className={
                        'mt-0.5 break-words text-[12px] leading-4 ' +
                        (row.status === 'refused' ? 'text-ai-error-raised' : 'text-warn')
                      }
                    >
                      {row.reason}
                    </p>
                  ) : null}
                </div>
                <span
                  className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium ${status.pillClass}`}
                >
                  {status.icon === 'check' ? (
                    <Check aria-hidden="true" className="h-3 w-3" strokeWidth={2.5} />
                  ) : status.icon === 'warn' ? (
                    <TriangleAlert aria-hidden="true" className="h-3 w-3" strokeWidth={2} />
                  ) : null}
                  {status.label}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <DialogEmptyState
          spot="photoSet"
          message={
            view.count > MAX_SUPPORTED_TABS
              ? 'Select 24 or fewer photos to open at once.'
              : 'Select at least one photo to open.'
          }
        />
      )}

      {view.phase === 'review' && view.rows.length > 0 ? (
        <DialogChoiceCards
          choices={AFTER_OPEN_CHOICES}
          label="After opening"
          onChange={setAfterOpen}
          value={afterOpen}
        />
      ) : null}

      <DialogDetails summary="Tab & memory limits">
        <div className="space-y-2 rounded-floating bg-control-fill p-3 text-[12px] leading-5 text-secondary">
          {view.hidden > 0 ? <p>{COPY.scope(view.count, view.hidden)}</p> : null}
          <p>{COPY.capacity(tabCount)}</p>
          <p>{COPY.memory}</p>
        </div>
      </DialogDetails>

      {view.phase === 'review' || view.phase === 'running' || canContinue ? (
        <div
          className="flex items-center justify-end gap-2 border-t border-hairline pt-3"
          data-snapshot-open-actions="true"
        >
          {view.phase === 'review' ? (
            <button
              className={DIALOG_SUBMIT_BUTTON_CLASS}
              onClick={() => {
                if (view.phase === 'review') start();
              }}
              ref={primaryActionRef}
              type="button"
            >
              {openButtonLabel}
            </button>
          ) : null}

          {view.phase === 'running' ? (
            <button
              className={DIALOG_CANCEL_BUTTON_CLASS}
              {...busyRefusal(view.stopped || seatHeld, () => {
                if (view.phase === 'running') stop();
              })}
              ref={stopActionRef}
              type="button"
            >
              {COPY.stop}
            </button>
          ) : null}

          {canContinue ? (
            <button
              className={DIALOG_SUBMIT_BUTTON_CLASS}
              {...busyRefusal(seatHeld, continueEditing)}
              ref={primaryActionRef}
              type="button"
            >
              {COPY.continue}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
