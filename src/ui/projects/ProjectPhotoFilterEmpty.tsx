import { useMemo } from 'react';
import { EMPTY_PROJECT_PHOTO_QUERY, type ProjectPhotoQuery } from './projectPhotoQueryModel';
import { PROJECT_PHOTO_QUERY_COPY as COPY, projectPhotoHiddenMatches } from './projectPhotoQueryCopy';
import { projectPhotoHidingFilter, projectPhotoQueryEmptyMessage } from './projectPhotoActiveFilters';
import { GHOST, SECONDARY } from './projectButtonStyles';
import { Spot } from '@/ui/primitives/Spot';

/** The grid's place when the filters show nothing: which filters, which one to blame, and the way back. */
export function ProjectPhotoFilterEmpty({ query, photosOnly, message, count, onChange, onShowHidden, onClear }: Readonly<{
  query: ProjectPhotoQuery;
  photosOnly: boolean;
  /** Said instead of the filters' own sentence when something other than a filter emptied the grid. */
  message?: string;
  count: (query: ProjectPhotoQuery) => number;
  onChange: (patch: Partial<ProjectPhotoQuery>) => void;
  /** Keeps the name search and drops every other filter. */
  onShowHidden: () => void;
  onClear: () => void;
}>) {
  const hiding = useMemo(() => message === undefined ? projectPhotoHidingFilter(query, count) : null, [count, message, query]);
  const named = useMemo(() => message === undefined && query.title.trim() !== ''
    ? count({ ...EMPTY_PROJECT_PHOTO_QUERY, title: query.title }) : 0, [count, message, query.title]);
  // Not said when clearing the one filter above already brings back every photo the name finds.
  const hidden = hiding && hiding.filter.key !== 'title' && hiding.photos >= named ? 0 : named;
  return <div className="mt-2 flex flex-col items-center px-6 py-16 text-center text-[13px] text-secondary" data-doc-filter-empty="true">
    <Spot className="mb-4 text-secondary" name="searchMiss" size={120} />
    <p className="max-w-md break-words">{message ?? projectPhotoQueryEmptyMessage(query, photosOnly)}</p>
    {hiding ? <p className="numeric mt-1 max-w-md break-words" data-project-photo-hiding="true">
      {COPY.hiding(hiding.filter.label, hiding.photos, photosOnly)}
    </p> : null}
    {hidden > 0 ? <p className="numeric mt-1 max-w-md break-words">{projectPhotoHiddenMatches(hidden, query.title, photosOnly)}</p> : null}
    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
      {hiding ? <button className={`${SECONDARY} max-w-xs`} data-project-photo-clear-hiding="true" onClick={() => onChange(hiding.filter.clear)} type="button">
        <span className="truncate">{COPY.clearOne(hiding.filter.label)}</span>
      </button> : null}
      {hidden > 0 ? <button className={SECONDARY} data-project-photo-show-hidden="true" onClick={onShowHidden} type="button">{COPY.showHiddenMatches(hidden)}</button> : null}
      <button className={hiding || hidden > 0 ? GHOST : SECONDARY} onClick={onClear} type="button">{COPY.clear}</button>
    </div>
  </div>;
}
