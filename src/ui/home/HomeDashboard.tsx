import { ClipboardPaste, Code2, FilePlus2, FolderInput, FolderKanban, FolderOpen, Image as ImageIcon, Layers3, Maximize2, Sparkles, Type } from 'lucide-react';

import { DOCUMENT_SIZE_PRESETS, type DocumentSizePreset } from '@/lib/documentPresets';
import {
  emptyCanvasPresetMeta,
  type EmptyCanvasActionMeta,
  type EmptyCanvasSampleTourId,
  type EmptyCanvasSampleTourItem,
} from '@/lib/emptyCanvas';
import type { ExperienceMode } from '@/lib/experienceMode';
import {
  formatRecentRelativeTime,
  recentAssetHasHandle,
  recentAssetThumbnail,
} from '@/lib/library/recentAssetView';
import type { RecentAsset } from '@/lib/library/types';
import type { RecentFileEntry } from '@/lib/recent';
import { useLibraryStore } from '@/state/libraryStore';
import { Tooltip } from '@/ui/primitives';

import type { NewDocumentRequest } from '../canvas/CanvasActionsContext';

const sampleTourIcons: Record<EmptyCanvasSampleTourId, typeof Type> = {
  'editable-type': Type,
  'live-stack': Layers3,
  handoff: Code2,
};

function recentKindLabel(kind: RecentFileEntry['kind']): string {
  if (kind === 'project') {
    return 'Project';
  }

  if (kind === 'export') {
    return 'Export';
  }

  return 'Image';
}

export interface HomeDashboardProps {
  experienceMode: ExperienceMode;
  newMeta: EmptyCanvasActionMeta;
  openMeta: EmptyCanvasActionMeta;
  pasteMeta: EmptyCanvasActionMeta;
  sampleMeta: EmptyCanvasActionMeta;
  sampleTourItems: EmptyCanvasSampleTourItem[];
  recentPreview: RecentFileEntry[];
  /** Library side-table (thumbnails + re-grantable handles), keyed by entry id. */
  recentAssets: Record<string, RecentAsset>;
  showMoreStartOptions: boolean;
  quickCanvasRequest: NewDocumentRequest;
  onToggleMoreStartOptions: () => void;
  onOpenNewDocumentSetup: () => void;
  onOpenFilePicker: () => void;
  /** Reopen a recent entry — losslessly from its handle when captured, else the picker. */
  onOpenRecent: (entry: RecentFileEntry) => void;
  /** Import every supported image in a folder (multi-file picker fallback). */
  onImportFolder: () => void;
  onPasteImage: () => void;
  onCreateSample: () => void;
  onCreateNewDocument: (request: NewDocumentRequest) => void;
  onOpenSampleTour: (item: EmptyCanvasSampleTourItem) => void;
}

/**
 * Home surface for the always-mounted `#canvas-workspace` section: renders whenever zero
 * documents are open (boot, or after closing the last tab). This is the `!document` branch of
 * CanvasView extracted verbatim — accessible names, ids, and layout are preserved exactly so the
 * Playwright canaries keep passing. New semantic hooks: `id="home-dashboard"` on the card and
 * `data-home-section` on the start/recent/import regions (no `data-testid`, per repo convention).
 */
export function HomeDashboard({
  experienceMode,
  newMeta,
  openMeta,
  pasteMeta,
  sampleMeta,
  sampleTourItems,
  recentPreview,
  recentAssets,
  showMoreStartOptions,
  quickCanvasRequest,
  onToggleMoreStartOptions,
  onOpenNewDocumentSetup,
  onOpenFilePicker,
  onOpenRecent,
  onImportFolder,
  onPasteImage,
  onCreateSample,
  onCreateNewDocument,
  onOpenSampleTour,
}: HomeDashboardProps) {
  // Durable projects count for the "Projects" start tile. The library cache is hydrated once on
  // mount by CanvasView (this surface's parent), so no local hydrate effect is needed here.
  const projectCount = useLibraryStore((state) => state.projects.length);
  const openProjectsBrowser = useLibraryStore((state) => state.openProjectsBrowser);

  return (
    <div className="relative z-20 flex h-full items-center justify-start p-4 sm:justify-center sm:p-8">
      <div
        className="max-h-full w-full max-w-[500px] animate-slide-up-fade overflow-y-auto rounded border border-border bg-panel/95 shadow-2xl shadow-black/35"
        id="home-dashboard"
        style={{ maxWidth: 'min(500px, calc(100vw - var(--toolbar-w) - 44px))' }}
      >
        <div className="flex items-center justify-between border-b border-border bg-panel-raised px-4 py-2.5">
          <div>
            <h1 className="text-[15px] font-semibold text-primary">Open an image to start</h1>
            <p className="mt-1 text-[12px] text-muted">Create a blank document, open an image, or restore a layered .gimpshop / .ora / .psd document.</p>
          </div>
          <Maximize2 aria-hidden="true" className="h-4 w-4 text-muted" />
        </div>
        <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2" data-home-section="start">
          <Tooltip content={newMeta.tooltip} side="top">
            <button
              aria-label={newMeta.ariaLabel}
              className="group focus-ring rounded border border-border bg-input px-3 py-2.5 text-left transition-[background,border,color,transform,box-shadow] duration-150 ease-pro hover:-translate-y-0.5 hover:border-accent-muted hover:bg-hover hover:shadow-lg hover:shadow-black/20"
              onClick={onOpenNewDocumentSetup}
              type="button"
            >
              <FilePlus2 aria-hidden="true" className="mb-3 h-5 w-5 text-accent transition-transform duration-150 ease-pro group-hover:scale-110" />
              <span className="block text-[13px] font-medium text-primary">{newMeta.label}</span>
              <span className="numeric mt-1 block text-[11px] text-muted">{newMeta.subtitle}</span>
            </button>
          </Tooltip>
          <Tooltip content={openMeta.tooltip} side="top">
            <button
              aria-label={openMeta.ariaLabel}
              className="group focus-ring rounded border border-border bg-input px-3 py-2.5 text-left transition-[background,border,color,transform,box-shadow] duration-150 ease-pro hover:-translate-y-0.5 hover:border-accent-muted hover:bg-hover hover:shadow-lg hover:shadow-black/20"
              onClick={onOpenFilePicker}
              type="button"
            >
              <FolderOpen aria-hidden="true" className="mb-3 h-5 w-5 text-accent transition-transform duration-150 ease-pro group-hover:scale-110" />
              <span className="block text-[13px] font-medium text-primary">{openMeta.label}</span>
              <span className="mt-1 block text-[11px] text-muted">{openMeta.subtitle}</span>
            </button>
          </Tooltip>
          <Tooltip content="Open every supported image in a folder as its own tab" side="top">
            <button
              aria-label="Import a folder of images"
              className="group focus-ring rounded border border-border bg-input px-3 py-2.5 text-left transition-[background,border,color,transform,box-shadow] duration-150 ease-pro hover:-translate-y-0.5 hover:border-accent-muted hover:bg-hover hover:shadow-lg hover:shadow-black/20"
              onClick={onImportFolder}
              type="button"
            >
              <FolderInput aria-hidden="true" className="mb-3 h-5 w-5 text-accent transition-transform duration-150 ease-pro group-hover:scale-110" />
              <span className="block text-[13px] font-medium text-primary">Import folder</span>
              <span className="mt-1 block text-[11px] text-muted">Open every image in a folder</span>
            </button>
          </Tooltip>
          <Tooltip content="Browse every project and the files inside them" side="top">
            <button
              aria-label="Browse your projects"
              className="group focus-ring rounded border border-border bg-input px-3 py-2.5 text-left transition-[background,border,color,transform,box-shadow] duration-150 ease-pro hover:-translate-y-0.5 hover:border-accent-muted hover:bg-hover hover:shadow-lg hover:shadow-black/20"
              onClick={() => openProjectsBrowser()}
              type="button"
            >
              <FolderKanban aria-hidden="true" className="mb-3 h-5 w-5 text-accent transition-transform duration-150 ease-pro group-hover:scale-110" />
              <span className="block text-[13px] font-medium text-primary">Projects</span>
              <span className="numeric mt-1 block text-[11px] text-muted">{projectCount} saved {projectCount === 1 ? 'project' : 'projects'}</span>
            </button>
          </Tooltip>
          {experienceMode === 'pro' ? (
            <>
              <Tooltip content={pasteMeta.tooltip} side="top">
                <button
                  aria-label={pasteMeta.ariaLabel}
                  className="group focus-ring rounded border border-border bg-input px-3 py-2.5 text-left transition-[background,border,color,transform,box-shadow] duration-150 ease-pro hover:-translate-y-0.5 hover:border-accent-muted hover:bg-hover hover:shadow-lg hover:shadow-black/20"
                  onClick={onPasteImage}
                  type="button"
                >
                  <ClipboardPaste aria-hidden="true" className="mb-3 h-5 w-5 text-accent transition-transform duration-150 ease-pro group-hover:scale-110" />
                  <span className="block text-[13px] font-medium text-primary">{pasteMeta.label}</span>
                  <span className="mt-1 block text-[11px] text-muted">{pasteMeta.subtitle}</span>
                </button>
              </Tooltip>
              <Tooltip content={sampleMeta.tooltip} side="top">
                <button
                  aria-label={sampleMeta.ariaLabel}
                  className="group focus-ring rounded border border-border bg-input px-3 py-2.5 text-left transition-[background,border,color,transform,box-shadow] duration-150 ease-pro hover:-translate-y-0.5 hover:border-accent-muted hover:bg-hover hover:shadow-lg hover:shadow-black/20"
                  onClick={onCreateSample}
                  type="button"
                >
                  <Sparkles aria-hidden="true" className="mb-3 h-5 w-5 text-accent transition-transform duration-150 ease-pro group-hover:scale-110" />
                  <span className="block text-[13px] font-medium text-primary">{sampleMeta.label}</span>
                  <span className="mt-1 block text-[11px] text-muted">{sampleMeta.subtitle}</span>
                </button>
              </Tooltip>
            </>
          ) : null}
        </div>
        {experienceMode === 'essentials' ? (
          <div className="grid grid-cols-1 gap-2 border-t border-border px-4 py-2.5 min-[420px]:grid-cols-3">
            <button
              aria-label={pasteMeta.ariaLabel}
              className="focus-ring flex min-w-0 items-center gap-2 rounded border border-border bg-input px-2.5 py-2 text-left text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={onPasteImage}
              type="button"
            >
              <ClipboardPaste aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
              <span className="truncate">Paste from clipboard</span>
            </button>
            <button
              aria-label={sampleMeta.ariaLabel}
              className="focus-ring flex min-w-0 items-center gap-2 rounded border border-border bg-input px-2.5 py-2 text-left text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={onCreateSample}
              type="button"
            >
              <Sparkles aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
              <span className="truncate">Explore the guided sample</span>
            </button>
            <button
              aria-label="Create a quick 1600 by 1000 pixel transparent canvas"
              className="focus-ring flex min-w-0 items-center gap-2 rounded border border-border bg-input px-2.5 py-2 text-left text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={() => onCreateNewDocument(quickCanvasRequest)}
              type="button"
            >
              <FilePlus2 aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
              <span className="min-w-0">
                <span className="block truncate">Quick canvas</span>
                <span className="numeric block truncate text-[9px] text-muted">1600 x 1000 transparent</span>
              </span>
            </button>
          </div>
        ) : (
          <div className="border-t border-border px-4 py-2.5">
            <button
              aria-label="Create a quick 1600 by 1000 pixel transparent canvas"
              className="focus-ring flex w-full min-w-0 items-center justify-between gap-3 rounded border border-border bg-input px-3 py-2 text-left text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={() => onCreateNewDocument(quickCanvasRequest)}
              type="button"
            >
              <span className="flex min-w-0 items-center gap-2">
                <FilePlus2 aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
                <span className="font-medium text-primary">Quick canvas</span>
              </span>
              <span className="numeric truncate text-[10px] text-muted">1600 x 1000 · 72 DPI · transparent</span>
            </button>
          </div>
        )}
        {experienceMode === 'essentials' ? (
          <button
            aria-controls="empty-start-more-options"
            aria-expanded={showMoreStartOptions}
            className="focus-ring flex w-full items-center justify-between border-t border-border px-4 py-2.5 text-left text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={onToggleMoreStartOptions}
            type="button"
          >
            <span>More starting options</span>
            <span className="text-[10px] text-muted">{showMoreStartOptions ? 'Hide' : 'Presets and sample tours'}</span>
          </button>
        ) : null}
        <div
          className={experienceMode === 'essentials' && !showMoreStartOptions ? 'hidden' : undefined}
          id="empty-start-more-options"
        >
          <div className="border-t border-border px-4 py-2.5">
            <div className="mb-2 flex items-center justify-between">
              <div className="text-[11px] font-medium uppercase tracking-normal text-muted">Sample tour</div>
              <div className="text-[10px] text-muted">Opens editable</div>
            </div>
            <div aria-label="Sample tour" className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="list">
              {sampleTourItems.map((item) => (
                <div key={item.id} role="listitem">
                  <Tooltip content={item.tooltip} side="top">
                    <button
                      aria-label={item.actionLabel}
                      className="focus-ring h-full min-h-[76px] w-full rounded border border-border bg-input px-2 py-2 text-left transition-colors duration-150 ease-pro hover:bg-hover"
                      onClick={() => onOpenSampleTour(item)}
                      type="button"
                    >
                      <span className="mb-1.5 flex items-center justify-between gap-2">
                        {(() => {
                          const SampleTourIcon = sampleTourIcons[item.id];

                          return (
                            <span className="grid h-5 w-5 shrink-0 place-items-center rounded border border-border bg-panel-raised text-accent">
                              <SampleTourIcon aria-hidden="true" className="h-3 w-3" />
                            </span>
                          );
                        })()}
                        <span className="truncate text-[10px] text-muted">
                          {item.targetPanel === 'layers' ? 'Layers' : 'Inspector'}
                        </span>
                      </span>
                      <span aria-hidden="true" className="block truncate text-[11px] font-medium text-primary">{item.label}</span>
                      <span className="mt-1 line-clamp-2 block text-[10px] leading-3 text-muted">{item.body}</span>
                    </button>
                  </Tooltip>
                </div>
              ))}
            </div>
          </div>
          <div className="border-t border-border px-4 py-2.5">
            <div className="mb-2 flex items-center justify-between">
              <div className="text-[11px] font-medium uppercase tracking-normal text-muted">Canvas presets</div>
              <div className="text-[10px] text-muted">Transparent, 72 DPI</div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {DOCUMENT_SIZE_PRESETS.map((preset: DocumentSizePreset) => {
                const presetMeta = emptyCanvasPresetMeta(preset);

                return (
                  <Tooltip content={presetMeta.tooltip} key={preset.label} side="top">
                    <button
                      aria-label={presetMeta.ariaLabel}
                      className="focus-ring rounded border border-border bg-input px-2 py-2 text-left transition-colors duration-150 ease-pro hover:bg-hover"
                      onClick={() => onCreateNewDocument({ width: preset.width, height: preset.height, dpi: 72, fill: 'transparent' })}
                      type="button"
                    >
                      <span className="block text-[12px] font-medium text-primary">{presetMeta.label}</span>
                      <span className="numeric mt-0.5 block text-[10px] text-muted">{presetMeta.subtitle}</span>
                    </button>
                  </Tooltip>
                );
              })}
            </div>
          </div>
        </div>
        {recentPreview.length > 0 ? (
          <div className="border-t border-border px-4 py-3" data-home-section="recent">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-normal text-muted">Recent activity</div>
                <div className="mt-0.5 text-[11px] text-secondary">Reopen a recent file, or pick a new one.</div>
              </div>
              <button
                className="focus-ring h-7 shrink-0 rounded border border-border bg-input px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                onClick={onOpenFilePicker}
                type="button"
              >
                Pick file...
              </button>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 min-[420px]:grid-cols-3">
              {recentPreview.map((entry) => {
                const thumbnail = recentAssetThumbnail(recentAssets, entry);
                const hasHandle = recentAssetHasHandle(recentAssets, entry);

                return (
                  <Tooltip content={hasHandle ? `Reopen ${entry.name}` : `Pick ${entry.name} again`} key={entry.id} side="top">
                    <button
                      aria-label={hasHandle ? `Reopen ${entry.name}` : `Pick ${entry.name} again`}
                      className="group focus-ring overflow-hidden rounded border border-border bg-input text-left transition-colors duration-150 ease-pro hover:border-accent-muted hover:bg-hover"
                      onClick={() => onOpenRecent(entry)}
                      type="button"
                    >
                      <span className="block aspect-[4/3] w-full overflow-hidden border-b border-border bg-canvas">
                        {thumbnail ? (
                          <img alt="" className="h-full w-full object-cover" draggable={false} src={thumbnail} />
                        ) : (
                          <span className="grid h-full w-full place-items-center text-muted">
                            <ImageIcon aria-hidden="true" className="h-6 w-6" />
                          </span>
                        )}
                      </span>
                      <span className="block px-2 py-1.5">
                        <span className="block truncate text-[11px] font-medium text-primary">{entry.name}</span>
                        <span className="mt-0.5 flex items-center justify-between gap-2 text-[9px] uppercase tracking-normal text-muted">
                          <span>{recentKindLabel(entry.kind)}</span>
                          <span className="numeric normal-case">{formatRecentRelativeTime(entry.timestamp)}</span>
                        </span>
                      </span>
                    </button>
                  </Tooltip>
                );
              })}
            </div>
          </div>
        ) : null}
        <div className="flex flex-col items-center gap-1.5 border-t border-border bg-canvas/70 px-4 py-2.5 text-center text-[12px] text-secondary" data-home-section="import">
          <span>Drop an image, .gimpshop, .ora, or .psd document anywhere on the canvas</span>
          <span className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] text-muted">
            <kbd className="numeric rounded border border-border bg-input px-1.5 py-0.5 text-[10px] leading-none text-secondary">⌘K</kbd>
            <span>command palette</span>
            <span aria-hidden="true">·</span>
            <kbd className="rounded border border-border bg-input px-1.5 py-0.5 text-[10px] leading-none text-secondary">?</kbd>
            <span>keyboard shortcuts</span>
          </span>
        </div>
      </div>
    </div>
  );
}
