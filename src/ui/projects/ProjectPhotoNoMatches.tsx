import { Search } from 'lucide-react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { GHOST, SECONDARY } from './projectButtonStyles';
import { PROJECT_PHOTO_QUERY_COPY as COPY, projectPhotoHiddenMatches, projectPhotoQueryEmptyMessage } from './projectPhotoQueryCopy';
import { EMPTY_PROJECT_PHOTO_QUERY, projectPhotoQueryActive, searchProjectPhotos, type ProjectPhotoQuery } from './projectPhotoQueryModel';

/** The project grid with nothing to show: what found nothing, and the way back to photos. */
export function ProjectPhotoNoMatches({ query, documents, photosOnly, message, onShowHidden, onClear }: Readonly<{
  query: ProjectPhotoQuery;
  documents: readonly LibraryDocumentRef[];
  photosOnly: boolean;
  /** Replaces the query's own sentence, for a result that is not a photo search. */
  message?: string;
  /** Keeps the name search and drops every other filter. */
  onShowHidden: () => void;
  onClear: () => void;
}>) {
  const filtered = message === undefined && query.title.trim() !== '' && projectPhotoQueryActive({ ...query, title: '' });
  const hidden = filtered ? searchProjectPhotos(documents, { ...EMPTY_PROJECT_PHOTO_QUERY, title: query.title }).length : 0;
  return <div className="mt-2 flex flex-col items-center px-6 py-16 text-center text-[13px] text-secondary" data-doc-filter-empty="true">
    <Search aria-hidden="true" className="mb-3 size-6 text-muted" />
    <p className="max-w-md break-words">{message ?? projectPhotoQueryEmptyMessage(query, photosOnly)}</p>
    {hidden > 0 ? <p className="numeric mt-1 max-w-md break-words">{projectPhotoHiddenMatches(hidden, query.title, photosOnly)}</p> : null}
    <div className="mt-4 flex flex-wrap justify-center gap-2">
      {hidden > 0 ? <button className={SECONDARY} data-project-photo-show-hidden="true" onClick={onShowHidden} type="button">{COPY.showHiddenMatches(hidden)}</button> : null}
      <button className={hidden > 0 ? GHOST : SECONDARY} onClick={onClear} type="button">{COPY.clear}</button>
    </div>
  </div>;
}
