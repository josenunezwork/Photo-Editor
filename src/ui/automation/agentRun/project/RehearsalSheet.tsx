/**
 * CR9 § 3C / § 4 / § 5 — the Rehearsal Sheet.
 *
 * It shows what a kept look would do to each of the other photos, before
 * anything is queued. It is advice and nothing else: every control here either
 * shows a picture or narrows the count, and none of them starts, stops, or
 * approves work.
 *
 * Three shapes are deliberate:
 *
 * - **No hover-only affordance.** Every "show me the before" is a labelled
 *   pressed toggle, so a keyboard and a phone reach exactly what a mouse does
 *   (AX33). Hover reveals the same thing; it is never the only way.
 * - **Exclusion is a labelled button, not a gesture.** It changes the number on
 *   the grant button and nothing else, and it says which photo it is about.
 * - **Progress is announced at settled batches, not per tile.** The caller owns
 *   the live region — inside Agent Run that is CR1's announcer, inside Cull it
 *   is Cull's own — so this component reports progress upward instead of
 *   opening a sixth persistent region of its own.
 */

import { useEffect, useMemo, useRef, useState } from 'react';

import type {
  ProjectLookRehearsalHostV1,
  ProjectLookRehearsalStateV1,
} from './agentProjectRehearsalHost';
import { countNoun } from '@/lib/shell/copyFormat';

export const REHEARSAL_SHEET_COPY_V1 = Object.freeze({
  heading: 'Rehearsal Sheet',
  footer:
    'Rehearsal is approximate and whole-image only. The run is exact, and every changed photo gets a Library version first.',
  unavailable: 'Rehearsal unavailable. You can still run from the kept canary.',
  previewBefore: 'Preview Before',
  include: 'Include',
  exclude: 'Exclude',
  unavailableTile: 'Preview unavailable for this photo.',
});

/** `Rehearsed <done> of <total> photos.` */
export function rehearsalProgressSentenceV1(done: number, total: number): string {
  return `Rehearsed ${done.toString()} of ${countNoun(total, 'photo')}.`;
}

/** `Waiting to rehearse “<name>”…` */
export function rehearsalPendingSentenceV1(title: string): string {
  return `Waiting to rehearse “${title}”…`;
}

/** `“<name>” will be skipped.` */
export function rehearsalExcludedSentenceV1(title: string): string {
  return `“${title}” will be skipped.`;
}

/** `Preview “<name>” before this look` */
export function rehearsalBeforeControlLabelV1(title: string): string {
  return `Preview “${title}” before this look`;
}

export function rehearsalExcludeLabelV1(title: string): string {
  return `Exclude “${title}”`;
}

export function rehearsalIncludeLabelV1(title: string): string {
  return `Include “${title}”`;
}

export function rehearsalTileFigureLabelV1(title: string): string {
  return `Rehearsal for “${title}”`;
}

/**
 * Announce only at settled batches: the first tile, then every fourth, then
 * completion. A sentence per tile would make a screen reader unusable while
 * twenty-three pictures arrive.
 */
export function rehearsalShouldAnnounceV1(done: number, total: number): boolean {
  if (total === 0) return false;
  return done === 1 || done === total || done % 4 === 0;
}

export interface RehearsalSheetProps {
  readonly host: ProjectLookRehearsalHostV1;
  /** The existing Library thumbnail for each ref: the BEFORE face. */
  readonly beforeThumbnails: Readonly<Record<string, string | null>>;
  /** Called at settled batches only; the caller owns the live region. */
  readonly onAnnounce?: (sentence: string) => void;
  readonly disabled?: boolean;
}

export function RehearsalSheet({ host, beforeThumbnails, onAnnounce, disabled = false }: RehearsalSheetProps): JSX.Element {
  const [state, setState] = useState<ProjectLookRehearsalStateV1>(() => host.getState());
  const [previewingBefore, setPreviewingBefore] = useState<ReadonlySet<string>>(() => new Set());
  const announcedRef = useRef<number>(-1);

  useEffect(() => {
    setState(host.getState());
    return host.subscribe(setState);
  }, [host]);

  useEffect(() => {
    if (!onAnnounce) return;
    if (state.status === 'unavailable') {
      if (announcedRef.current !== -2) {
        announcedRef.current = -2;
        onAnnounce(REHEARSAL_SHEET_COPY_V1.unavailable);
      }
      return;
    }
    if (state.done === announcedRef.current) return;
    if (!rehearsalShouldAnnounceV1(state.done, state.total)) return;
    announcedRef.current = state.done;
    onAnnounce(rehearsalProgressSentenceV1(state.done, state.total));
  }, [onAnnounce, state.done, state.status, state.total]);

  const visibleTiles = useMemo(() => state.tiles, [state.tiles]);

  return (
    <section
      aria-label={REHEARSAL_SHEET_COPY_V1.heading}
      className="mt-2 rounded border border-border bg-panel p-3"
      data-testid="agent-run-rehearsal-sheet"
    >
      <h4 className="text-[13px] font-medium text-primary">{REHEARSAL_SHEET_COPY_V1.heading}</h4>
      {state.status === 'unavailable' ? (
        <p className="mt-2 text-[12px] text-secondary" data-testid="agent-run-rehearsal-unavailable">
          {REHEARSAL_SHEET_COPY_V1.unavailable}
        </p>
      ) : (
        <>
          <p className="mt-1 text-[11px] text-muted" data-testid="agent-run-rehearsal-progress">
            {rehearsalProgressSentenceV1(state.done, state.total)}
          </p>
          <ul className="mt-2 grid grid-cols-2 gap-2" data-testid="agent-run-rehearsal-grid">
            {visibleTiles.map((tile) => {
              const before = tile.beforeUrl ?? beforeThumbnails[tile.documentRefId] ?? null;
              const showingBefore = previewingBefore.has(tile.documentRefId);
              const source = showingBefore ? before : tile.afterUrl ?? before;
              return (
                <li key={tile.documentRefId}>
                  <figure
                    aria-label={rehearsalTileFigureLabelV1(tile.title)}
                    className="rounded border border-border bg-input p-1"
                    data-testid={`agent-run-rehearsal-tile-${tile.documentRefId}`}
                    data-tile-status={tile.status}
                  >
                    <div className="flex aspect-square max-h-40 w-full items-center justify-center overflow-hidden">
                      {source ? (
                        <img alt="" className="max-h-full max-w-full object-contain" src={source} />
                      ) : (
                        <span className="px-1 text-center text-[10px] leading-4 text-muted">
                          {tile.status === 'excluded'
                            ? rehearsalExcludedSentenceV1(tile.title)
                            : tile.status === 'unavailable'
                              ? REHEARSAL_SHEET_COPY_V1.unavailableTile
                              : rehearsalPendingSentenceV1(tile.title)}
                        </span>
                      )}
                    </div>
                    {tile.status === 'unavailable' ? <p className="mt-1 text-[11px] text-secondary">{REHEARSAL_SHEET_COPY_V1.unavailableTile}</p> : null}
                    <figcaption className="mt-1 truncate text-[10px] text-muted">{tile.title}</figcaption>
                  </figure>
                  <div className="mt-1 flex gap-1">
                    <button
                      aria-label={rehearsalBeforeControlLabelV1(tile.title)}
                      aria-pressed={showingBefore}
                      className="focus-ring min-h-11 flex-1 rounded border border-border bg-input px-1 text-[10px] text-primary hover:bg-hover disabled:opacity-45"
                      disabled={!before}
                      onClick={() => {
                        setPreviewingBefore((current) => {
                          const next = new Set(current);
                          if (next.has(tile.documentRefId)) next.delete(tile.documentRefId);
                          else next.add(tile.documentRefId);
                          return next;
                        });
                      }}
                      type="button"
                    >
                      {REHEARSAL_SHEET_COPY_V1.previewBefore}
                    </button>
                    <button
                      aria-label={tile.status === 'excluded'
                        ? rehearsalIncludeLabelV1(tile.title)
                        : rehearsalExcludeLabelV1(tile.title)}
                      aria-pressed={tile.status === 'excluded'}
                      className="focus-ring min-h-11 flex-1 rounded border border-border bg-input px-1 text-[10px] text-primary hover:bg-hover"
                      disabled={disabled}
                      onClick={() => {
                        if (tile.status === 'excluded') host.include(tile.documentRefId);
                        else host.exclude(tile.documentRefId);
                      }}
                      type="button"
                    >
                      {tile.status === 'excluded' ? REHEARSAL_SHEET_COPY_V1.include : REHEARSAL_SHEET_COPY_V1.exclude}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <p className="mt-2 text-[11px] leading-5 text-muted" data-testid="agent-run-rehearsal-footer">
        {REHEARSAL_SHEET_COPY_V1.footer}
      </p>
    </section>
  );
}
