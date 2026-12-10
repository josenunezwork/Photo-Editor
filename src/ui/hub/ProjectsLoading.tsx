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
          <p className="sr-only">{PROJECTS_SECTION_COPY.loading}</p>
          <div
            className="grid gap-3"
            style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(210px, 100%), 1fr))' }}
          >
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <div aria-hidden="true" className="aspect-[4/3] animate-pulse rounded bg-panel-raised motion-reduce:animate-none" key={index} />
            ))}
          </div>
        </div>
  );
}
