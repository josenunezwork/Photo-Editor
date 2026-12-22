import { useMemo } from 'react';
import type { ProjectPhotoQuery } from './projectPhotoQueryModel';
import { PROJECT_PHOTO_QUERY_COPY as COPY } from './projectPhotoQueryCopy';
import { PROJECT_PHOTO_QUICK_FILTERS, projectPhotoQuickFilterPressed } from './projectPhotoActiveFilters';

/** The one-click filters. Mount it only while the drawer is open: each chip's number reads the whole project. */
export function ProjectPhotoQuickFilters({ query, count, onChange }: Readonly<{
  query: ProjectPhotoQuery;
  /** How many photos a query would show. Each chip's number is what the grid shows with that chip on. */
  count: (query: ProjectPhotoQuery) => number;
  onChange: (patch: Partial<ProjectPhotoQuery>) => void;
}>) {
  const counts = useMemo(() => PROJECT_PHOTO_QUICK_FILTERS.map(filter => count({ ...query, ...filter.on })), [count, query]);
  return <div aria-label={COPY.quickFilters} className="flex flex-wrap items-center gap-1.5" role="group">
    {PROJECT_PHOTO_QUICK_FILTERS.map((filter, index) => {
      const pressed = projectPhotoQuickFilterPressed(query, filter);
      return <button aria-pressed={pressed}
        className="focus-ring inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full border border-transparent bg-transparent px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-pressed:bg-accent-surface aria-pressed:text-primary [@media(pointer:coarse)]:min-h-11"
        key={filter.label} onClick={() => onChange(pressed ? filter.off : filter.on)} type="button">
        {filter.label}{' '}<span className="numeric text-[11px] text-muted" data-project-photo-chip-count="true">{counts[index]}</span>
      </button>;
    })}
  </div>;
}
