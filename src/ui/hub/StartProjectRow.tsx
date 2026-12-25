import { useId, useMemo, useState } from 'react';
import { FolderOpen } from 'lucide-react';

import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { openProjectHub } from '@/lib/shell/projectHub';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { pickCoverThumbnails } from '@/ui/projects/browserModel';
import { projectContainsOnlyPhotos } from '@/ui/projects/detailModel';
import { TEXT_LINK } from '@/ui/projects/projectButtonStyles';
import { projectItemCount } from '@/ui/projects/projectDetailCopy';
import { useLibraryThumbnailSource } from '@/ui/projects/useLibraryThumbnailSource';
import { RECENT_WORK_COPY } from '@/ui/dialogs/recent/recentWorkCopy';
import { HUB_CARD_COVER, HUB_CARDS_ARRIVE, START_CARD_GRID } from './RecentsSection';
import { lastTouched } from './startRecentProjects';

const START_PROJECT_COUNT = 4;

function CoverPhoto({ photo, className = '' }: { photo: LibraryDocumentRef; className?: string }) {
  const source = useLibraryThumbnailSource(photo.thumbnail);
  return <span className={`block min-h-0 min-w-0 overflow-hidden bg-inset ${className}`}>
    {source ? <img alt="" className="block h-full w-full object-cover" decoding="async" draggable={false} src={source} /> : null}
  </span>;
}

function StartProjectCard({ project, onFocus, tabIndex }: { project: LibraryProject; onFocus: () => void; tabIndex: number }) {
  const metaId = useId();
  const covers = useMemo(() => pickCoverThumbnails(project.documents), [project.documents]);
  // One photo, or a large one with two beside it: a pair or a four-up reads as noise at this size.
  const shown = covers.length >= 3 ? covers.slice(0, 3) : covers.slice(0, 1);
  // The time stands alone: with "Edited" or "Opened" before it, a third of Start's column cuts it short.
  const meta = `${projectItemCount(project.documents.length, projectContainsOnlyPhotos(project.documents))} · ${formatRecentRelativeTime(lastTouched(project))}`;
  // Three rows of the grid (cover, name, dates), as a card on Projects: a name of two lines keeps the dates beside it level.
  return (
    <div className="group row-span-3 grid min-w-0 grid-cols-1 grid-rows-subgrid gap-y-0" role="listitem">
      <Tooltip content={project.name} side="top">
        <button aria-describedby={metaId} aria-label={RECENT_WORK_COPY.openProjectLabel(project.name)}
          className="focus-ring focus-visible:!outline-offset-2 row-span-3 grid w-full grid-cols-1 grid-rows-subgrid rounded-floating text-left"
          data-hub-card="" data-start-project={project.id} onFocus={onFocus} tabIndex={tabIndex} onClick={() => openProjectHub({ section: 'projects', projectId: project.id })} type="button">
          <span className={`${HUB_CARD_COVER} grid aspect-[4/3] gap-0.5 ${shown.length === 3 ? 'grid-cols-[2fr_1fr] grid-rows-2' : ''}`}>
            {shown.length === 0 ? <span className="grid place-items-center text-muted"><FolderOpen aria-hidden="true" className="h-8 w-8" /></span>
              : shown.map((photo, index) => <CoverPhoto className={shown.length === 3 && index === 0 ? 'row-span-2' : ''} key={photo.id} photo={photo} />)}
          </span>
          <span className="px-1 pt-2.5">
            <span className="line-clamp-2 break-words text-[13px] font-medium leading-[18px] text-primary">{project.name}</span>
          </span>
          <span className="numeric min-w-0 truncate px-1 pb-1 pt-0.5 text-[11px] text-secondary" id={metaId}>
            {meta}
          </span>
        </button>
      </Tooltip>
    </div>
  );
}

/** Start's row of the projects a person last worked in, under their recent files. */
export function StartProjectRow({ projects, onShowAll }: { projects: readonly LibraryProject[]; onShowAll: () => void }) {
  const headingId = useId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const shown = projects.slice(0, START_PROJECT_COUNT);
  const stopId = shown.some(project => project.id === activeId) ? activeId : shown[0]?.id;
  return (
    <section aria-labelledby={headingId} data-start-project-row="true">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className={DIALOG_SECTION_LABEL_CLASS} id={headingId}>{RECENT_WORK_COPY.startProjectsHeading}</h3>
        {projects.length > START_PROJECT_COUNT ? (
          <button aria-label={RECENT_WORK_COPY.showAllProjectsLabel} className={TEXT_LINK} data-start-project-all="true" onClick={onShowAll} type="button">
            {RECENT_WORK_COPY.showAll}
          </button>
        ) : null}
      </div>
      <div aria-labelledby={headingId} className={`${START_CARD_GRID} ${HUB_CARDS_ARRIVE}`} role="list">
        {shown.map(project => <StartProjectCard key={project.id} onFocus={() => setActiveId(project.id)} project={project} tabIndex={project.id === stopId ? 0 : -1} />)}
      </div>
    </section>
  );
}
