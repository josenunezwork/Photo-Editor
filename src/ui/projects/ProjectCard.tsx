import { FolderKanban } from 'lucide-react';

import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import type { LibraryProject, ProjectColorTag } from '@/lib/library/types';

import { pickCoverThumbnail } from './browserModel';
import { ProjectCardSyncBadge } from './SyncControls';

/**
 * The eight fixed color-tag swatch hexes (tailwind-500 family). Kept alongside the
 * card that renders the dot; the IMP7-09 detail view owns the full swatch picker.
 */
export const PROJECT_COLOR_HEX: Record<ProjectColorTag, string> = {
  red: '#ef4444',
  orange: '#f97316',
  yellow: '#eab308',
  green: '#22c55e',
  blue: '#3b82f6',
  purple: '#a855f7',
  pink: '#ec4899',
  gray: '#6b7280',
};

interface ProjectCardProps {
  project: LibraryProject;
  /** Selects this project's detail view (`selectBrowserProject`). */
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
