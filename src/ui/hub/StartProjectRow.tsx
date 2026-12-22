import { useId, useMemo } from 'react';
import { FolderOpen } from 'lucide-react';

import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { openProjectHub } from '@/lib/shell/projectHub';
import { useLibraryStore } from '@/state/libraryStore';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { pickCoverThumbnails, projectOpenedAt } from '@/ui/projects/browserModel';
import { projectContainsOnlyPhotos } from '@/ui/projects/detailModel';
import { TEXT_LINK } from '@/ui/projects/projectButtonStyles';
import { projectItemCount } from '@/ui/projects/projectDetailCopy';
import { useLibraryThumbnailSource } from '@/ui/projects/useLibraryThumbnailSource';
import { existingSampleProject } from './hubSampleExisting';
import { RECENTS_SECTION_COPY } from './recentsSectionCopy';

const START_PROJECT_COUNT = 3;

/** When this project was last worked in: opened or changed, whichever is later. */
const lastTouched = (project: LibraryProject) => Math.max(project.updatedAt, projectOpenedAt(project) ?? 0);

/** The person's own live projects, newest first. The sample project is not theirs: with nothing else here, Start keeps offering the samples. */
export function startRecentProjects(projects: readonly LibraryProject[]): LibraryProject[] {
  const sample = existingSampleProject(projects);
  return projects
    .filter(project => project !== sample && project.archivedAt === undefined && project.deletedAt === undefined)
    .sort((a, b) => lastTouched(b) - lastTouched(a));
}

function CoverPhoto({ photo, className = '' }: { photo: LibraryDocumentRef; className?: string }) {
  const source = useLibraryThumbnailSource(photo.thumbnail);
  return <span className={`block min-h-0 min-w-0 overflow-hidden bg-inset ${className}`}>
    {source ? <img alt="" className="block h-full w-full object-cover" decoding="async" draggable={false} src={source} /> : null}
  </span>;
}

function StartProjectCard({ project }: { project: LibraryProject }) {
  const metaId = useId();
  const covers = useMemo(() => pickCoverThumbnails(project.documents), [project.documents]);
  // One photo, or a large one with two beside it: a pair or a four-up reads as noise at this size.
  const shown = covers.length >= 3 ? covers.slice(0, 3) : covers.slice(0, 1);
  // The time stands alone: with "Edited" or "Opened" before it, a third of Start's column cuts it short.
  const meta = `${projectItemCount(project.documents.length, projectContainsOnlyPhotos(project.documents))} · ${formatRecentRelativeTime(lastTouched(project))}`;
  return (
    <div className="group min-w-0" role="listitem">
      <Tooltip content={project.name} side="top">
        <button aria-describedby={metaId} aria-label={RECENTS_SECTION_COPY.openProjectLabel(project.name)}
          className="focus-ring focus-visible:!outline-offset-2 flex w-full flex-col rounded-floating text-left"
          data-start-project={project.id} onClick={() => openProjectHub({ section: 'projects', projectId: project.id })} type="button">
          <span className={`grid aspect-[4/3] w-full gap-0.5 overflow-hidden rounded-floating transition-[filter] duration-150 ease-pro group-hover:brightness-[1.04] ${shown.length === 3 ? 'grid-cols-[2fr_1fr] grid-rows-2 bg-app' : 'bg-inset'}`}>
            {shown.length === 0 ? <span className="grid place-items-center text-muted"><FolderOpen aria-hidden="true" className="h-8 w-8" /></span>
              : shown.map((photo, index) => <CoverPhoto className={shown.length === 3 && index === 0 ? 'row-span-2' : ''} key={photo.id} photo={photo} />)}
          </span>
          <span className="flex w-full min-w-0 flex-col gap-1 px-1 pb-2 pt-2">
            <span className="min-w-0 truncate text-[13px] font-medium text-primary">{project.name}</span>
            <span className="numeric min-w-0 truncate text-[11px] text-secondary" id={metaId}>
              {meta}
            </span>
          </span>
        </button>
      </Tooltip>
    </div>
  );
}

/** Start's row for someone with projects and no recent files: the projects they last worked in, in the samples' place. */
export function StartProjectRow({ projects, onShowAll }: { projects: readonly LibraryProject[]; onShowAll: () => void }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} data-start-project-row="true">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className={DIALOG_SECTION_LABEL_CLASS} id={headingId}>{RECENTS_SECTION_COPY.startProjectsHeading}</h3>
        {projects.length > START_PROJECT_COUNT ? (
          <button aria-label={RECENTS_SECTION_COPY.showAllProjectsLabel} className={TEXT_LINK} data-start-project-all="true" onClick={onShowAll} type="button">
            {RECENTS_SECTION_COPY.showAll}
          </button>
        ) : null}
      </div>
      <div aria-labelledby={headingId} className="grid grid-cols-3 gap-4" role="list">
        {projects.slice(0, START_PROJECT_COUNT).map(project => <StartProjectCard key={project.id} project={project} />)}
      </div>
    </section>
  );
}

export function useStartRecentProjects(): LibraryProject[] {
  const projects = useLibraryStore(state => state.projects);
  return useMemo(() => startRecentProjects(projects), [projects]);
}
