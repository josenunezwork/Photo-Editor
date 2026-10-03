import { useRef, useState, type DragEvent } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, FolderKanban, MoreHorizontal } from 'lucide-react';

import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import type { LibraryProject, ProjectColorTag } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';

import { pickCoverThumbnail } from './browserModel';
import { PROJECT_CARD_COPY, projectCardProgressCopy, projectCardStopLabel, projectColorOptionLabel } from './projectCardCopy';
import { PROJECT_COLOR_HEX, PROJECT_COLOR_TAGS } from './projectColor';
import { ProjectCardSyncBadge } from './SyncControls';

// Re-exported so pre-existing importers (`ProjectDetail`, hub `ProjectsSection`)
// keep resolving the swatch map from here; the canonical copy lives in
// `./projectColor`.
export { PROJECT_COLOR_HEX };

/** Live ingest progress for a card mid-drop (`data-ingest-progress`). */
export interface CardIngestProgress {
  done: number;
  total: number;
}

export type CardIngestPhase = 'preparing' | 'adding' | 'stopping';

/** Sentence case, no terminal period — the export-batch Stop idiom (`exportBatchCopy.ts`). */
export const INGEST_STOP_LABEL = 'Stop';
export const INGEST_STOP_TOOLTIP = 'Stop after the file being added now';

interface ProjectCardProps {
  project: LibraryProject;
  /** Selects this project's detail view (`selectHubProject`). */
  onOpen: (id: string) => void;
  /** An accepted parent visit owns focus after the overflow menu closes. */
  onDuplicate: (id: string, name: string, opener: HTMLButtonElement | null) => boolean;
  duplicateBusy?: boolean;
  /**
   * IMP9 drag-drop ingest — the drop logic (handle/directory resolution +
   * `bulkIngest`) is owned by `ProjectsSection`; the card stays presentational and
   * merely wires the passed drag handlers onto its root and renders the affordance.
   * `dropActive` shows the dashed-accent drop ring; `ingestPhase` shows the
   * preparation status before `ingestProgress` can render numeric progress.
   * Both are optional so non-drop callers pass nothing.
   */
  dropActive?: boolean;
  ingestProgress?: CardIngestProgress | null;
  ingestPhase?: CardIngestPhase | null;
  /** Ends the in-flight ingest for this card. The Stop control renders only when supplied. */
  onStopIngest?: () => void;
  onCardDragEnter?: (event: DragEvent<HTMLDivElement>) => void;
  onCardDragOver?: (event: DragEvent<HTMLDivElement>) => void;
  onCardDragLeave?: (event: DragEvent<HTMLDivElement>) => void;
  onCardDrop?: (event: DragEvent<HTMLDivElement>) => void;
}

/**
 * A single project tile in the Projects-browser grid. The card body is a `button`
 * that opens the detail view; the corner overflow menu ("…") is a *sibling* of that
 * button (never nested — a button cannot contain a button), absolutely positioned
 * over the cover so it stays clickable without triggering card-open. The menu is a
 * Radix DropdownMenu for duplication and the mutually exclusive color labels.
 * Color mutations use `useLibraryStore`; the parent owns duplication and detail navigation.
 */
export function ProjectCard({
  project,
  onOpen,
  onDuplicate,
  duplicateBusy = false,
  dropActive = false,
  ingestProgress = null,
  ingestPhase = null,
  onStopIngest,
  onCardDragEnter,
  onCardDragOver,
  onCardDragLeave,
  onCardDrop,
}: ProjectCardProps) {
  const setProjectColor = useLibraryStore((state) => state.setProjectColor);
  const actions = useCanvasActions();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const duplicateHandoff = useRef(false);

  const cover = pickCoverThumbnail(project);
  const documentLabel = countNoun(project.documents.length, 'document');

  const handleDuplicate = () => {
    if (!duplicateBusy) duplicateHandoff.current = onDuplicate(project.id, project.name, menuTrigger.current);
  };

  const handleColor = (colorTag: ProjectColorTag | null) => {
    void setProjectColor(project.id, colorTag).then(() => {
      const label = colorTag ? `${colorTag} color tag` : 'no color tag';
      actions?.showToast(`Updated “${project.name}” to ${label}.`, 'success');
    }).catch((error: unknown) => {
      const detail = error instanceof Error && error.message ? `: ${error.message}` : '';
      actions?.showToast(`Could not update the color for “${project.name}”${detail}`, 'error');
    });
  };

  const progressPercent = ingestProgress
    ? ingestProgress.total > 0
      ? Math.round((ingestProgress.done / ingestProgress.total) * 100)
      : 0
    : 0;
  const progressCopy = ingestProgress
    ? projectCardProgressCopy(project.name, ingestProgress.done, ingestProgress.total)
    : null;
  const shownIngestPhase = ingestPhase ?? (ingestProgress ? 'adding' : null);

  return (
    <div
      className="group relative overflow-visible rounded"
      data-project-card-drop={dropActive ? 'true' : undefined}
      data-ingest-progress={ingestProgress ? `${ingestProgress.done}/${ingestProgress.total}` : undefined}
      data-ingest-phase={shownIngestPhase ?? undefined}
      data-project-card-wrap={project.id}
      onDragEnter={onCardDragEnter}
      onDragLeave={onCardDragLeave}
      onDragOver={onCardDragOver}
      onDrop={onCardDrop}
    >
      <button
        className="focus-ring flex w-full flex-col overflow-hidden rounded border border-border bg-panel-raised text-left transition-colors duration-150 ease-pro hover:border-accent-muted hover:bg-hover"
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
                aria-label={`Color tag ${project.colorTag}`}
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                data-project-card-color={project.colorTag}
                role="img"
                style={{ backgroundColor: PROJECT_COLOR_HEX[project.colorTag] }}
              />
            ) : null}
            <span
              className="truncate text-[13px] font-medium text-primary"
              data-project-card-name={project.id}
              title={project.name}
            >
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

      <DropdownMenu.Root onOpenChange={setMenuOpen} open={menuOpen}>
        <DropdownMenu.Trigger asChild>
          <button
            aria-label={`Project actions for ${project.name}`}
            className={
              'focus-ring absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded border border-border bg-panel-raised text-secondary shadow-sm shadow-black/20 transition-opacity duration-150 ease-pro hover:bg-hover hover:text-primary focus-visible:opacity-100 data-[state=open]:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10 [@media(pointer:coarse)]:opacity-100 ' +
              (menuOpen ? 'opacity-100' : 'opacity-0')
            }
            data-project-card-menu={project.id}
            onClick={(event) => event.stopPropagation()}
            ref={menuTrigger}
            type="button"
          >
            <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            className="z-50 min-w-[160px] origin-[var(--radix-dropdown-menu-content-transform-origin)] overflow-hidden rounded border border-border bg-panel-raised p-1 text-[12px] text-primary shadow-xl shadow-black/30 data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out"
            sideOffset={4}
            onCloseAutoFocus={event => {
              if (duplicateHandoff.current) { event.preventDefault(); duplicateHandoff.current = false; }
            }}
          >
            <DropdownMenu.Item
              className="focus-ring flex min-h-7 cursor-default select-none items-center rounded px-2 py-1 text-secondary outline-none transition-colors duration-150 ease-pro data-[highlighted]:bg-hover data-[highlighted]:text-primary"
              data-project-duplicate={project.id}
              disabled={duplicateBusy}
              onSelect={handleDuplicate}
            >
              {PROJECT_CARD_COPY.duplicateAction}
            </DropdownMenu.Item>
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger className="focus-ring flex min-h-7 cursor-default select-none items-center rounded px-2 py-1 text-secondary outline-none transition-colors duration-150 ease-pro data-[highlighted]:bg-hover data-[highlighted]:text-primary">
                {PROJECT_CARD_COPY.colorLabel}
              </DropdownMenu.SubTrigger>
              <DropdownMenu.Portal>
                <DropdownMenu.SubContent className="z-50 min-w-[152px] overflow-hidden rounded border border-border bg-panel-raised p-1 text-[12px] text-primary shadow-xl shadow-black/30">
                  <DropdownMenu.RadioGroup
                    onValueChange={(value) => handleColor(PROJECT_COLOR_TAGS.find((tag) => tag === value) ?? null)}
                    value={project.colorTag ?? 'none'}
                  >
                    {PROJECT_COLOR_TAGS.map((tag) => (
                      <DropdownMenu.RadioItem
                        className="focus-ring flex min-h-7 cursor-default items-center gap-2 rounded px-2 py-1 text-secondary outline-none transition-colors duration-150 ease-pro data-[highlighted]:bg-hover data-[highlighted]:text-primary"
                        data-project-set-color={`${project.id}:${tag}`}
                        key={tag}
                        value={tag}
                      >
                        <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: PROJECT_COLOR_HEX[tag] }} />
                        {projectColorOptionLabel(tag)}
                        <DropdownMenu.ItemIndicator className="ml-auto inline-flex items-center text-primary">
                          <Check aria-hidden="true" className="h-3.5 w-3.5" />
                        </DropdownMenu.ItemIndicator>
                      </DropdownMenu.RadioItem>
                    ))}
                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                    <DropdownMenu.RadioItem
                      className="focus-ring flex min-h-7 cursor-default select-none items-center rounded px-2 py-1 text-secondary outline-none transition-colors duration-150 ease-pro data-[highlighted]:bg-hover data-[highlighted]:text-primary"
                      data-project-clear-color={project.id}
                      value="none"
                    >
                      {PROJECT_CARD_COPY.noColorLabel}
                      <DropdownMenu.ItemIndicator className="ml-auto inline-flex items-center text-primary">
                        <Check aria-hidden="true" className="h-3.5 w-3.5" />
                      </DropdownMenu.ItemIndicator>
                    </DropdownMenu.RadioItem>
                  </DropdownMenu.RadioGroup>
                </DropdownMenu.SubContent>
              </DropdownMenu.Portal>
            </DropdownMenu.Sub>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {/* Dashed-accent drop affordance while a file drag hovers the card. */}
      {dropActive ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 rounded border-2 border-dashed border-accent bg-accent-veil"
        />
      ) : null}

      {/* Before the total is known, preparation is a status. Once adding starts,
          the progressbar owns its numeric attributes while Stop stays a sibling. */}
      {shownIngestPhase ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-end gap-2 rounded-b bg-panel-raised p-2">
          {ingestProgress ? (
            <div className="min-w-0 flex-1">
              <div
                aria-busy="true"
                aria-label={progressCopy?.label}
                aria-valuemax={ingestProgress.total}
                aria-valuemin={0}
                aria-valuenow={ingestProgress.done}
                aria-valuetext={progressCopy?.text}
                role="progressbar"
              >
                <div className="h-1 w-full overflow-hidden rounded-full bg-input">
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-150 ease-pro"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
              </div>
              <p className="numeric mt-1 text-[10px] text-secondary" role={shownIngestPhase === 'stopping' ? 'status' : undefined}>
                {shownIngestPhase === 'stopping' ? PROJECT_CARD_COPY.importStopping : `${progressCopy?.text}…`}
              </p>
            </div>
          ) : (
            <p className="min-w-0 flex-1 text-[10px] text-secondary" role="status">
              {shownIngestPhase === 'stopping' ? PROJECT_CARD_COPY.importStopping : PROJECT_CARD_COPY.importPreparing}
            </p>
          )}
          {onStopIngest ? (
            <button
              aria-label={projectCardStopLabel(project.name, shownIngestPhase)}
              className={`focus-ring pointer-events-auto inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 items-center rounded border border-border bg-input px-2.5 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-wait disabled:opacity-50`}
              data-ingest-stop="true"
              disabled={shownIngestPhase === 'stopping'}
              onClick={onStopIngest}
              title={shownIngestPhase === 'preparing' ? PROJECT_CARD_COPY.stopPreparingTooltip : INGEST_STOP_TOOLTIP}
              type="button"
            >
              {INGEST_STOP_LABEL}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
