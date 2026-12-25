import { WaitLine } from '@/ui/primitives/Waiting';
import { SkeletonLabelBar, SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { PROJECTS_SECTION_COPY } from './projectsSectionCopy';

export function ProjectsLoading() {
  return (
        <div
          aria-busy="true"
          aria-live="polite"
          className="min-h-0 min-w-0 flex-1 overflow-hidden px-4 py-2"
          data-projects-loading="true"
        >
          {/* The sentence still carries the announcement; the tiles carry the
              wait. A centred line on an empty pane drew the eye to the middle
              and back for the ~200 ms before hydration, then snapped to this
              grid — so the wait now has the shape of what it becomes. The grid
              takes the list's inset and its column count from its own width,
              so no tile reaches past the content's right edge. */}
          <WaitLine className="mb-2" long={PROJECTS_SECTION_COPY.loadingLong} status={PROJECTS_SECTION_COPY.loading} />
          <div
            className="wait-quiet grid gap-x-5 gap-y-6"
            style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(184px, 100%), 1fr))' }}
          >
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <div aria-hidden="true" data-projects-loading-tile="true" key={index}>
                <div className="relative aspect-[4/3] overflow-hidden rounded-floating bg-control-track">
                  <SkeletonSheen index={index} />
                </div>
                <SkeletonLabelBar index={index} />
              </div>
            ))}
          </div>
        </div>
  );
}
