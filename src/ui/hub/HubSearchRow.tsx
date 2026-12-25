import { lazy, Suspense, type MouseEvent, type ReactNode } from 'react';

import { clsx } from 'clsx';
import { FolderOpen } from 'lucide-react';

import type { MatchRange } from '@/lib/command/commandPaletteCore';
import type { HubSearchResult } from '@/lib/library/hubSearch';
import { isSavedUnder, type RecentUnder } from '@/ui/dialogs/recent/recentWork';
import { RECENT_WORK_COPY } from '@/ui/dialogs/recent/recentWorkCopy';
import type { RecentWorkFace } from '@/ui/dialogs/recent/recentWorkFace';
import { RECENT_FILE_KIND_ICON } from '@/ui/dialogs/recent/recentFileKindIcon';
import { PROJECT_LIFECYCLE_COPY } from '@/ui/projects/projectLifecycleCopy';

import { PROJECT_HUB_SEARCH_COPY } from './projectHubSearchCopy';
import type { StoredPicture as LoadedPicture } from './StoredPicture';

// Without its picture a row still opens, so a failed load leaves the frame empty.
const StoredPicture = lazy<typeof LoadedPicture>(() => import('./StoredPicture')
  .then(module => ({ default: module.StoredPicture }), () => ({ default: () => null })));
const PICTURE = 'block h-full w-full object-cover';

/**
 * Render `text` with the fuzzy-match `ranges` wrapped in accent `<mark>`s.
 * As `highlightTitle` in `CommandPalette.tsx`.
 */
function highlightRanges(text: string, ranges: readonly MatchRange[]): ReactNode {
  if (ranges.length === 0) return text;
  const segments: ReactNode[] = [];
  let cursor = 0;

  for (const [start, end] of ranges) {
    if (start > cursor) {
      segments.push(text.slice(cursor, start));
    }
    segments.push(
      <mark
        className="bg-transparent font-semibold text-accent-hover"
        key={start}
      >
        {text.slice(start, end)}
      </mark>,
    );
    cursor = end;
  }

  if (cursor < text.length) {
    segments.push(text.slice(cursor));
  }
  return segments;
}

/**
 * One row of the hub's search: a picture, a name and where it is. A photo made from an earlier state has that state as a
 * second choice at the row's end, an option of its own that Right reaches.
 */
export function HubSearchRow({ result, id, active, secondActive, face, cover, isRecent, under, photoCount, onActivate, onPoint }: {
  result: HubSearchResult;
  id: string;
  active: boolean;
  secondActive: boolean;
  /** The words and picture of the work the row opens; null for a row that leads to a project page. */
  face: RecentWorkFace | null;
  /** The stored thumbnail of a photo or project with no recent work. */
  cover?: string | null;
  isRecent: boolean;
  under?: RecentUnder;
  photoCount: number;
  onActivate: (second: boolean) => void;
  onPoint: () => void;
}) {
  const live = face?.live;
  const picture = live ?? face?.thumbnail ?? cover;
  const Icon = result.kind === 'project' ? FolderOpen : face?.icon ?? RECENT_FILE_KIND_ICON.image;
  const none = <span className="grid h-full w-full place-items-center text-muted"><Icon aria-hidden="true" className="h-4 w-4" /></span>;
  // `onMouseDown` with `preventDefault`, not `onClick`: the field's blur would take the list down before a click resolved.
  const press = (second: boolean) => (event: MouseEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    onActivate(second);
  };
  const underLabel = under && (isSavedUnder(under) ? RECENT_WORK_COPY.openSaved : RECENT_WORK_COPY.openOriginal);
  const context = result.kind === 'project'
    ? PROJECT_LIFECYCLE_COPY.photos(photoCount) + (result.archived ? ` · ${PROJECT_LIFECYCLE_COPY.archived}` : '')
    : result.kind === 'document' && !isRecent ? `in ${result.projectName}` : face?.meta ?? '';

  return (
    <div className={clsx('flex cursor-pointer items-center gap-2.5 px-3 py-1.5 transition-colors duration-150 ease-pro',
      active ? 'bg-active text-primary' : 'text-secondary hover:bg-hover hover:text-primary')} onMouseDown={press(false)} onMouseEnter={onPoint} role="presentation">
      <div aria-selected={active && !secondActive} className="flex min-w-0 flex-1 items-center gap-2.5" data-active={active ? 'true' : undefined}
        data-hub-search-result id={id} role="option">
        <span aria-hidden="true" className="h-8 w-10 shrink-0 overflow-hidden rounded bg-panel">
          {!picture ? none : live || picture.startsWith('data:') ? <img alt="" className={PICTURE} draggable={false} src={picture} />
            : <Suspense fallback={null}><StoredPicture className={PICTURE} none={none} reference={picture} /></Suspense>}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px]">{highlightRanges(result.title, result.titleRanges)}</span>
          <span className="numeric block truncate text-[11px] text-muted" data-hub-search-project-context={result.kind === 'project' ? '' : undefined}>{context}</span>
          {result.snippet ? <span className="block truncate text-[11px] text-muted">{highlightRanges(result.snippet, result.snippetRanges ?? [])}</span> : null}
        </span>
      </div>
      {under && underLabel ? (
        <div aria-label={`${underLabel}: ${result.title}`} aria-selected={secondActive}
          className={clsx('shrink-0 rounded px-2 py-1 text-[11px] font-medium transition-colors duration-150 ease-pro',
            secondActive ? 'bg-action text-on-action' : 'bg-button-fill hover:bg-button-fill-hover hover:text-primary', !active && 'invisible')}
          data-hub-search-second id={`${id}-second`} onMouseDown={press(true)} role="option" title={underLabel}>
          {isSavedUnder(under) ? PROJECT_HUB_SEARCH_COPY.savedVersion : PROJECT_HUB_SEARCH_COPY.original}
        </div>
      ) : null}
    </div>
  );
}
