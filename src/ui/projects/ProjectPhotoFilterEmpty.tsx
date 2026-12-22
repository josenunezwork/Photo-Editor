import { useMemo } from 'react';
import type { ProjectPhotoQuery } from './projectPhotoQueryModel';
import { PROJECT_PHOTO_QUERY_COPY as COPY } from './projectPhotoQueryCopy';
import { projectPhotoHidingFilter, projectPhotoQueryEmptyMessage } from './projectPhotoActiveFilters';
import { SECONDARY } from './projectButtonStyles';
import { Spot } from '@/ui/primitives/Spot';

/** The grid's place when the filters show nothing: which filters, which one to blame, and the way back. */
export function ProjectPhotoFilterEmpty({ query, photosOnly, message, count, onChange, onClear }: Readonly<{
  query: ProjectPhotoQuery;
  photosOnly: boolean;
  /** Said instead of the filters' own sentence when something other than a filter emptied the grid. */
  message?: string;
  count: (query: ProjectPhotoQuery) => number;
  onChange: (patch: Partial<ProjectPhotoQuery>) => void;
  onClear: () => void;
}>) {
  const hiding = useMemo(() => message === undefined ? projectPhotoHidingFilter(query, count) : null, [count, message, query]);
  return <div className="mt-2 flex flex-col items-center px-6 py-16 text-center text-[13px] text-secondary" data-doc-filter-empty="true">
    <Spot className="mb-4 text-secondary" name="searchMiss" size={120} />
    <p className="max-w-md break-words">{message ?? projectPhotoQueryEmptyMessage(query, photosOnly)}</p>
    {hiding ? <p className="numeric mt-1 max-w-md break-words" data-project-photo-hiding="true">
      {COPY.hiding(hiding.filter.label, hiding.photos, photosOnly)}
    </p> : null}
    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
      {hiding ? <button className={`${SECONDARY} max-w-xs`} data-project-photo-clear-hiding="true" onClick={() => onChange(hiding.filter.clear)} type="button">
        <span className="truncate">{COPY.clearOne(hiding.filter.label)}</span>
      </button> : null}
      <button className={SECONDARY} onClick={onClear} type="button">{COPY.clear}</button>
    </div>
  </div>;
}
