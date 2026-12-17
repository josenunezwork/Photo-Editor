import { useId, useMemo, type ReactNode } from 'react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { AskMark } from '@/ui/primitives/AskMark';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { ASK, GHOST, SECONDARY_LIFTED } from '@/ui/projects/projectButtonStyles';
import { ProjectHoldGlyph } from '@/ui/projects/projectHoldGlyphs';
import { refusedProjectControlName } from '@/ui/projects/refusedProjectControlCopy';
import { NEED_YOU_COPY as COPY, type NeedYouReasonKind } from './needYouCopy';
import { groupNeedYouPhotos, type NeedYouHeldPhoto, type NeedYouPhotoRef } from './needYouGroups';

export interface NeedYouRowProps<T extends NeedYouPhotoRef = LibraryDocumentRef> {
  /** Held photos to group by reason; groups appear as photos become held during or after a run. */
  readonly held: readonly NeedYouHeldPhoto<T>[];
  /** Opens the first photo of a group in the editor with the group's reason as Ask's opening line. */
  readonly onFixWithAsk: (firstPhoto: T, reason: NeedYouReasonKind) => void;
  /** Applies "Use Originals" to every photo in the group. */
  readonly onUseOriginals: (refs: readonly T[]) => void;
  /** Applies "Leave Out" to every photo in the group. */
  readonly onLeaveOut: (refs: readonly T[]) => void;
  /** Renders one photo tile inside its group's wrapping row; keeps this view decoupled from the grid tile. */
  readonly renderTile: (ref: T) => ReactNode;
  /** True while a group decision is being applied; buttons stay focusable with `aria-disabled`. */
  readonly applying?: boolean;
  /** Optional class for the wrapping tile row so callers can align with their grid's card sizing. */
  readonly tileRowClassName?: string;
}

/**
 * Pinned "need you" section above the project grid: held photos grouped by reason (largest group first, run order
 * inside), each group headed by a short reason label, its hold glyph, and three group actions, followed by its tiles
 * in one wrapping row. Presentation and grouping only; all decisions are callbacks.
 */
export function NeedYouRow<T extends NeedYouPhotoRef = LibraryDocumentRef>({
  held,
  onFixWithAsk,
  onUseOriginals,
  onLeaveOut,
  renderTile,
  applying = false,
  tileRowClassName,
}: NeedYouRowProps<T>) {
  const baseId = useId();
  const groups = useMemo(() => groupNeedYouPhotos(held), [held]);

  if (groups.length === 0) return null;

  const headingId = `${baseId}-heading`;
  const busyReason = applying ? COPY.busyRefusal : null;

  return (
    <section
      aria-labelledby={headingId}
      className="mt-3 space-y-3 rounded-panel bg-panel p-3"
      data-need-you-row="true"
    >
      <h2
        id={headingId}
        className="numeric text-[13px] font-semibold text-primary"
        data-need-you-heading="true"
      >
        {COPY.heading(held.length)}
      </h2>

      <div className="space-y-3">
        {groups.map(group => {
          const groupHeadingId = `${baseId}-group-${group.reason}`;
          const firstPhoto = group.refs[0]!;
          const count = group.refs.length;
          const originalsLabel = COPY.originals(count);
          const leaveOutLabel = COPY.leaveOut(count);

          return (
            <div
              key={group.reason}
              role="group"
              aria-labelledby={groupHeadingId}
              className="space-y-2 border-t border-hairline pt-2.5 first:border-t-0 first:pt-0"
              data-need-you-group={group.reason}
            >
              <div
                className="flex min-w-0 flex-wrap items-center gap-2"
                data-need-you-group-header={group.reason}
              >
                <h3
                  id={groupHeadingId}
                  className="inline-flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-primary"
                >
                  <ProjectHoldGlyph family={group.glyph} className="text-warn" />
                  <span className="truncate">{group.label}</span>
                </h3>

                <div
                  role="group"
                  aria-label={COPY.groupActionsLabel(group.label)}
                  className="ml-auto flex flex-wrap items-center gap-1.5"
                >
                  <button
                    type="button"
                    className={ASK}
                    data-need-you-action="fix-with-ask"
                    aria-label={busyReason === null ? undefined : refusedProjectControlName(COPY.fixWithAsk, busyReason)}
                    {...busyRefusal(applying, () => onFixWithAsk(firstPhoto, group.reason), busyReason ?? undefined)}
                  >
                    <AskMark size={14} tone="current" className="text-ask" />
                    {COPY.fixWithAsk}
                  </button>
                  <button
                    type="button"
                    className={SECONDARY_LIFTED}
                    data-need-you-action="use-originals"
                    aria-label={busyReason === null ? undefined : refusedProjectControlName(originalsLabel, busyReason)}
                    {...busyRefusal(applying, () => onUseOriginals(group.refs), busyReason ?? undefined)}
                  >
                    {originalsLabel}
                  </button>
                  <button
                    type="button"
                    className={GHOST}
                    data-need-you-action="leave-out"
                    aria-label={busyReason === null ? undefined : refusedProjectControlName(leaveOutLabel, busyReason)}
                    {...busyRefusal(applying, () => onLeaveOut(group.refs), busyReason ?? undefined)}
                  >
                    {leaveOutLabel}
                  </button>
                </div>
              </div>

              <div
                className={tileRowClassName ?? 'flex flex-wrap items-start gap-3'}
                data-need-you-tiles={group.reason}
              >
                {group.refs.map(ref => (
                  <div key={ref.id} className="min-w-0" data-need-you-tile={ref.id}>
                    {renderTile(ref)}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
