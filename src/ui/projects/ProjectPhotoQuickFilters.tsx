import { BUTTON_CHIP_TOGGLE } from '@/ui/primitives/buttonStyles';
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
        className={BUTTON_CHIP_TOGGLE}
        key={filter.label} onClick={() => onChange(pressed ? filter.off : filter.on)} type="button">
        {/* Bright words where there are photos to show; a filter that would show none stays pressable, and stands back. */}
        <span className={(counts[index] ?? 0) > 0 ? 'text-primary' : undefined}>{filter.label}</span>{' '}<span className="numeric text-[11px] text-muted" data-project-photo-chip-count="true">{counts[index]}</span>
      </button>;
    })}
  </div>;
}
