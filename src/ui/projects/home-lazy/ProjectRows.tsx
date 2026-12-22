import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, FolderKanban } from 'lucide-react';
import { formatBytes } from '@/lib/document/documentStats';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import type { LibraryProject } from '@/lib/library/types';
import { exactTimeTitle } from '@/lib/shell/timeFormat';
import { pickCoverThumbnails, projectLocalStorageBytes, type ProjectSortOrder } from '@/ui/projects/browserModel';
import { useLibraryThumbnailSource } from '@/ui/projects/useLibraryThumbnailSource';
import { HOME_COPY as COPY } from './homeCopy';

/** The numbers beside the name, in the row's button. Status and the ⋯ button follow it, so the header repeats their widths. */
const COLUMNS = 'grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_72px_120px_88px] items-center gap-x-4';
const HEAD_BUTTON = 'btn btn-ghost focus-ring flex h-7 items-center gap-1 rounded text-left text-[11px] font-medium text-secondary hover:text-primary aria-pressed:text-primary';

export function ProjectListHeader({ sort, onSort }: { readonly sort: ProjectSortOrder; readonly onSort: (order: ProjectSortOrder) => void }) {
  const head = (order: ProjectSortOrder, label: string, end = false) => <button aria-pressed={sort === order} className={`${HEAD_BUTTON} ${end ? 'justify-end' : ''}`}
    data-project-list-sort={order} onClick={() => onSort(order)} title={COPY.sortBy(label)} type="button">
    <span>{label}</span>{sort === order ? <ArrowDown aria-hidden="true" className={`h-3 w-3 ${order === 'name' ? 'rotate-180' : ''}`} /> : null}</button>;
  return <div className="sticky top-0 z-10 flex items-center gap-x-4 border-b border-border bg-app px-2" data-project-list-header="true">
    <div className={COLUMNS}>
      {head('name', COPY.columns.name)}{head('count', COPY.columns.photos, true)}{head('updated', COPY.columns.edited)}{head('size', COPY.columns.size, true)}
    </div>
    <div className="w-[200px] shrink-0">{head('needs-you', COPY.columns.status)}</div>
    <span aria-hidden="true" className="w-7 shrink-0" />
  </div>;
}

/** Sizes are measured one per idle turn: 60 projects of 600 photos measured in one go would hold up the first scroll. */
const sizes = new WeakMap<LibraryProject, number | null>();
const waiting: (() => void)[] = [];
let measuring = false;
function measureNext() {
  const next = waiting.shift();
  if (!next) { measuring = false; return; }
  measuring = true;
  next();
  setTimeout(measureNext, 0);
}
function useStoredSize(project: LibraryProject): number | null | undefined {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (sizes.has(project)) return;
    let live = true;
    waiting.push(() => {
      if (!live) return;
      sizes.set(project, projectLocalStorageBytes(project));
      redraw(turn => turn + 1);
    });
    if (!measuring) { measuring = true; setTimeout(measureNext, 0); }
    return () => { live = false; };
  }, [project]);
  return sizes.get(project);
}

function RowThumbnail({ project }: { readonly project: LibraryProject }) {
  const source = useLibraryThumbnailSource(useMemo(() => pickCoverThumbnails(project.documents)[0], [project.documents])?.thumbnail);
  return <span aria-hidden="true" className="grid h-9 w-12 shrink-0 place-items-center overflow-hidden rounded bg-inset text-muted">
    {source ? <img alt="" className="h-full w-full object-cover" decoding="async" src={source} /> : <FolderKanban className="h-4 w-4" />}
  </span>;
}

/** What a project's card button holds in the list view. `marks` are the card's own color dot and pin. */
export function ProjectRowBody({ project, marks }: { readonly project: LibraryProject; readonly marks: ReactNode }) {
  const size = useStoredSize(project);
  return <span className={COLUMNS}>
    <span className="flex min-w-0 items-center gap-3">
      <RowThumbnail project={project} />
      <span className="flex min-w-0 items-center gap-1.5">
        {marks}
        <span className="min-w-0 truncate text-[13px] font-medium text-primary" data-project-card-name={project.id} title={project.name}>{project.name}</span>
      </span>
    </span>
    <span className="numeric text-right text-[12px] text-secondary">{project.documents.length.toLocaleString()}</span>
    <span className="numeric truncate text-[12px] text-secondary" title={exactTimeTitle(project.updatedAt)}>{formatRecentRelativeTime(project.updatedAt)}</span>
    <span className="numeric text-right text-[12px] text-secondary">{size === undefined || size === null ? '–' : formatBytes(size)}</span>
  </span>;
}
