import { FolderKanban } from 'lucide-react';

import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import type { LibraryProject } from '@/lib/library/types';

import { pickCoverThumbnail } from './browserModel';
import { PROJECT_COLOR_HEX } from './projectColor';
import { ProjectCardSyncBadge } from './SyncControls';

// Re-exported so pre-existing importers (`ProjectDetail`, hub `ProjectsSection`)
// keep resolving the swatch map from here; the canonical copy lives in
// `./projectColor`.
export { PROJECT_COLOR_HEX };

interface ProjectCardProps {
  project: LibraryProject;
  /** Selects this project's detail view (`selectHubProject`). */
  onOpen: (id: string) => void;
}

/**
 * A single project tile in the Projects-browser grid. Presentational and pure —
 * all state lives in `useLibraryStore`, the parent passes `onOpen`. The
 * `data-sync-state` badge slot is intentionally left empty here; IMP7-10 fills it
 * once the sync backend is wired.
 */
export function ProjectCard({ project, onOpen }: ProjectCardProps) {
  const cover = pickCoverThumbnail(project);
  const documentLabel = project.documents.length === 1
    ? '1 document'
    : project.documents.length.toString() + ' documents';

  return (
    <button
      className="focus-ring group flex flex-col overflow-hidden rounded border border-border bg-panel-raised text-left transition-colors duration-150 ease-pro hover:border-accent-muted hover:bg-hover"
      data-project-card={project.id}
      onClick={() => onOpen(project.id)}
      type="button"
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-input">
        {cover ? (
          <img alt="" className="h-full w-full object-cover" data-project-card-cover={project.id} src={cover} />
        ) : (
          <div className="grid h-full w-full place-items-center text-muted">
            <FolderKanban aria-hidden="true" className="h-8 w-8" />
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-1 p-2.5">
        <div className="flex items-center gap-1.5">
          {project.colorTag ? (
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              data-project-card-color={project.colorTag}
              style={{ backgroundColor: PROJECT_COLOR_HEX[project.colorTag] }}
            />
          ) : null}
          <span className="truncate text-[13px] font-medium text-primary" data-project-card-name={project.id}>
            {project.name}
          </span>
          {/* Sync-badge slot: hosted + backup-enabled projects only; plain cards stay clean. */}
          <ProjectCardSyncBadge project={project} />
        </div>
        <div className="numeric flex items-center justify-between gap-2 text-[11px] text-muted">
          <span>{documentLabel}</span>
          <span>Updated {formatRecentRelativeTime(project.updatedAt)}</span>
        </div>
      </div>
    </button>
  );
}
