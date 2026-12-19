import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import type { SpotCheckCountsState } from './useSpotCheckCounts';
import { SPOT_CHECK_COPY as COPY } from './spotCheckCopy';

/** Details' "Your spot checks" body: counts the person made, never added together, never graded. Mounted lazily by the page. */
export function SpotCheckCounts({ counts }: Readonly<{ counts: SpotCheckCountsState }>) {
  if (counts.unreadable) return <div className="space-y-1" data-spot-check-counts="unavailable"><p className="text-secondary">{COPY.unavailable}</p></div>;
  const view = counts.view;
  // One line's worth of placeholder while the record is read, so the section does not open empty and then grow.
  if (view === null) return <div className="space-y-1" data-spot-check-counts="loading">
    <span className="relative block h-4 w-48 max-w-full overflow-hidden rounded bg-control-fill"><SkeletonSheen /></span>
  </div>;
  return <div className="space-y-1" data-spot-check-counts="ready">
    <p className="tabular-nums" data-spot-check-line="spot">{view.spot.opened === 0 ? COPY.none : COPY.spot(view.spot.opened, view.spot.changed)}</p>
    {view.others.opened > 0 ? <p className="tabular-nums" data-spot-check-line="others">{COPY.others(view.others.opened, view.others.changed)}</p> : null}
    {view.mayBound ? <p data-spot-check-line="bound">{COPY.bound(view.spot.opened)}</p> : null}
    {view.foundLater > 0 ? <p className="tabular-nums" data-spot-check-line="found-later">{COPY.foundLater(view.foundLater)}</p> : null}
    <p className="text-secondary">{COPY.startsAgain}</p>
  </div>;
}
