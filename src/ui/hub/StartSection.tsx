import { ImageSizePackOwner } from '@/ui/projects/ImageSizePackOwner';
import { lazy, Suspense, useState } from 'react';
import { ClipboardPaste, Code2, FilePlus2, FolderInput, FolderOpen, Layers3, Sparkles, Type } from 'lucide-react';

import { DOCUMENT_SIZE_PRESETS, type DocumentSizePreset } from '@/lib/document/documentPresets';
import { supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import {
  emptyCanvasPresetMeta,
  SAMPLE_QUICK_OPEN_LABEL,
  type EmptyCanvasActionMeta,
  type EmptyCanvasSampleTourId,
  type EmptyCanvasSampleTourItem,
} from '@/lib/shell/emptyCanvas';
import { importFolderTooltip } from '@/ui/projects/folderScanCopy';
import { dimensionText } from '@/lib/shell/copyFormat';

import type { ExperienceMode } from '@/lib/shell/experienceMode';
import { Tooltip } from '@/ui/primitives';

import type { NewDocumentRequest } from '@/ui/canvas/CanvasActionsContext';
import { showStartProjectsCta } from './hubModel';
import { START_SECTION_COPY } from './startSectionCopy';

const MarketplaceBatchDialog = lazy(() => import('@/ui/projects/marketplace-batch-lazy/MarketplaceBatchDialog')
  .then(m => ({ default: m.MarketplaceBatchDialog })));

const sampleTourIcons: Record<EmptyCanvasSampleTourId, typeof Type> = {
  'editable-type': Type,
  'live-stack': Layers3,
  handoff: Code2,
};

export interface FolderImportMeta {
  actionLabel: string;
  ariaLabel: string;
  subtitle: string;
  tooltip: string;
}

/**
 * Keep the Start tile honest: only Chromium can traverse a picked folder.
 * Other browsers use the existing multi-file-picker fallback instead.
 */
export function folderImportMeta(canPickDirectory: boolean): FolderImportMeta {
  return canPickDirectory
    ? {
      actionLabel: 'Import Folder',
      ariaLabel: 'Import a folder of images',
      subtitle: 'Open supported images in a folder',
      // The scan stops at the shared cap, so the tile states the same bound the
      // hub's own Import folder control states. Round 4, E-lane D's third site.
      tooltip: importFolderTooltip(),
    }
    : {
      actionLabel: 'Select Multiple Images',
      ariaLabel: 'Select multiple images',
      subtitle: 'Open supported images with a multi-file picker',
      tooltip: 'Open a multi-file picker for supported images',
    };
}

export interface StartSectionProps {
  experienceMode: ExperienceMode;
  newMeta: EmptyCanvasActionMeta;
  openMeta: EmptyCanvasActionMeta;
  pasteMeta: EmptyCanvasActionMeta;
  sampleMeta: EmptyCanvasActionMeta;
  sampleTourItems: EmptyCanvasSampleTourItem[];
  showMoreStartOptions: boolean;
  quickCanvasRequest: NewDocumentRequest;
  /** Durable project count — drives the empty-library Projects CTA (S4). */
  projectCount: number;
  onToggleMoreStartOptions: () => void;
  onOpenNewDocumentSetup: () => void;
  onOpenFilePicker: () => void;
  /** Import every supported image in a folder (multi-file picker fallback). */
  onImportFolder: () => void;
  onPasteImage: () => void;
  onCreateSample: () => void;
  onCreateNewDocument: (request: NewDocumentRequest) => void;
  onOpenSampleTour: (item: EmptyCanvasSampleTourItem) => void;
  /** Jump to the Projects section (its empty state carries the create flow). */
  onOpenProjects: () => void;
}

/**
 * Start pane of the Project Hub: the "how do I begin a document" surface ported
 * from the old HomeDashboard — New/Open/Import tiles, the Pro Paste/Sample tiles,
 * the Essentials quick row, the "More starting options" disclosure (sample tours
 * + canvas presets), and the drop hint. Every accessible name is preserved
 * verbatim (esp. `newMeta`/`openMeta`/`pasteMeta`/`sampleMeta` aria-labels,
 * "Create a quick 1600 by 1000 pixel transparent canvas", "Open the layered
 * sample document") so the Start-landing e2e contract survives. The old
 * "Browse your projects" tile is intentionally dropped — the Projects hub section
 * replaces it.
 */
export function StartSection({
  experienceMode,
  newMeta,
  openMeta,
  pasteMeta,
  sampleMeta,
  sampleTourItems,
  showMoreStartOptions,
  quickCanvasRequest,
  projectCount,
  onToggleMoreStartOptions,
  onOpenNewDocumentSetup,
  onOpenFilePicker,
  onImportFolder,
  onPasteImage,
  onCreateSample,
  onCreateNewDocument,
  onOpenSampleTour,
  onOpenProjects,
}: StartSectionProps) {
  const [marketplaceOpen, setMarketplaceOpen] = useState(false);
  const [imageSizePackOpen, setImageSizePackOpen] = useState(false);
  const folderMeta = folderImportMeta(supportsDirectoryPicker());

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      <div className="mx-auto w-full max-w-[720px]">
        <header className="mb-4">
          <h2 className="text-[18px] font-semibold tracking-tight text-primary">{START_SECTION_COPY.heading}</h2>
          <p className="mt-1 text-[12px] text-secondary">{START_SECTION_COPY.body}</p>
        </header>

        {/* Photo first: the largest thing on the screen is where a photo goes. Dropping works anywhere in the window. */}
        <div
          className="mb-1 flex min-h-0 flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-border bg-canvas px-4 py-2 text-center text-[12px] text-secondary sm:mb-3 sm:min-h-32 sm:py-6 [@media(max-height:640px)]:min-h-0 [@media(max-height:640px)]:py-2"
          data-hub-drop-hint="true"
        >
          <span className="text-[15px] font-medium text-primary">{START_SECTION_COPY.dropHeadline}</span>
          <span>Drop an image, .gimpshop, .ora, or .psd document anywhere on the canvas</span>
          <span className="hidden text-[11px] text-muted sm:inline [@media(max-height:640px)]:hidden">
            Drop files or a folder onto a project to add them, or a .gimpshoproj archive to import a whole project
          </span>
          <span className="hidden flex-wrap items-center justify-center gap-1.5 text-[11px] text-muted sm:flex [@media(max-height:640px)]:hidden">
            <kbd className="numeric rounded border border-border bg-input px-1.5 py-0.5 text-[10px] leading-none text-secondary">⌘K</kbd>
            <span>command palette</span>
            <span aria-hidden="true">·</span>
            <kbd className="rounded border border-border bg-input px-1.5 py-0.5 text-[10px] leading-none text-secondary">?</kbd>
            <span>keyboard shortcuts</span>
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3">
          <Tooltip content={openMeta.tooltip} side="top">
            <button
              aria-label={openMeta.ariaLabel}
              className="group focus-ring grid grid-cols-[20px_minmax(0,1fr)] gap-x-3 rounded border border-action-border bg-action px-3 py-3 text-left shadow-sm shadow-black/20 transition-[background,border,color,box-shadow] duration-150 ease-pro hover:border-accent-hover hover:bg-action-hover hover:shadow-md hover:shadow-black/30 sm:block"
              onClick={onOpenFilePicker}
              type="button"
            >
              <FolderOpen aria-hidden="true" className="row-span-2 h-5 w-5 self-center text-white transition-transform duration-150 ease-pro group-hover:scale-110 sm:mb-2" />
              <span className="block text-[13px] font-semibold text-white">{openMeta.label}</span>
              <span className="mt-1 block text-[11px] text-white/80">{openMeta.subtitle}</span>
            </button>
          </Tooltip>
          <Tooltip content={newMeta.tooltip} side="top">
            <button
              aria-label={newMeta.ariaLabel}
              className="group focus-ring grid grid-cols-[20px_minmax(0,1fr)] gap-x-3 rounded border border-border bg-input px-3 py-2.5 text-left transition-[background,border,color,transform,box-shadow] duration-150 ease-pro hover:-translate-y-0.5 hover:border-accent-muted hover:bg-hover hover:shadow-lg hover:shadow-black/20 sm:block"
              onClick={onOpenNewDocumentSetup}
              type="button"
            >
              <FilePlus2 aria-hidden="true" className="row-span-2 h-5 w-5 self-center text-accent transition-transform duration-150 ease-pro group-hover:scale-110 sm:mb-3" />
              <span className="block text-[13px] font-medium text-primary">{newMeta.label}</span>
              <span className="numeric mt-1 block text-[11px] text-muted">{newMeta.subtitle}</span>
            </button>
          </Tooltip>
          <Tooltip content={folderMeta.tooltip} side="top">
            <button
              aria-label={folderMeta.ariaLabel}
              className="group focus-ring grid grid-cols-[20px_minmax(0,1fr)] gap-x-3 rounded border border-border bg-input px-3 py-2.5 text-left transition-[background,border,color,transform,box-shadow] duration-150 ease-pro hover:-translate-y-0.5 hover:border-accent-muted hover:bg-hover hover:shadow-lg hover:shadow-black/20 sm:block"
              onClick={onImportFolder}
              type="button"
            >
              <FolderInput aria-hidden="true" className="row-span-2 h-5 w-5 self-center text-accent transition-transform duration-150 ease-pro group-hover:scale-110 sm:mb-3" />
              <span className="block text-[13px] font-medium text-primary">{folderMeta.actionLabel}</span>
              <span className="mt-1 block text-[11px] text-muted">{folderMeta.subtitle}</span>
            </button>
          </Tooltip>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2 min-[420px]:grid-cols-3">
            <button
              aria-label={pasteMeta.ariaLabel}
              className="focus-ring flex min-h-10 min-w-0 items-center gap-2 rounded border border-border bg-input px-2.5 py-2 text-left text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={onPasteImage}
              type="button"
            >
              <ClipboardPaste aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
              <span className="leading-tight">{pasteMeta.label}</span>
            </button>
            <button
              aria-label={sampleMeta.ariaLabel}
              className="focus-ring flex min-h-10 min-w-0 items-center gap-2 rounded border border-border bg-input px-2.5 py-2 text-left text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={onCreateSample}
              type="button"
            >
              <Sparkles aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
              <span className="leading-tight">{SAMPLE_QUICK_OPEN_LABEL}</span>
            </button>
            <button
              aria-label="Create a quick 1600 by 1000 pixel transparent canvas"
              className="focus-ring flex min-h-10 min-w-0 items-center gap-2 rounded border border-border bg-input px-2.5 py-2 text-left text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={() => onCreateNewDocument(quickCanvasRequest)}
              type="button"
            >
              <FilePlus2 aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
              <span>
                <span className="block">{START_SECTION_COPY.quickCanvas}</span>
                <span className="numeric block text-[9px] text-muted">{START_SECTION_COPY.quickCanvasSummary}</span>
              </span>
            </button>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
          <button
            className="focus-ring min-h-11 w-full rounded border border-border bg-panel-raised px-3 py-3 text-left text-[12px] font-medium text-primary hover:bg-hover"
            onClick={() => setMarketplaceOpen(true)}
            type="button"
          >
            <span>{START_SECTION_COPY.marketplace}</span>
          </button>
          <button type="button" className="focus-ring min-h-11 w-full rounded border border-border bg-panel-raised px-3 py-3 text-left text-[12px] font-medium text-primary hover:bg-hover"
            onClick={() => setImageSizePackOpen(true)}>{START_SECTION_COPY.imageSizes}</button>
        </div>
        {imageSizePackOpen ? <ImageSizePackOwner onClose={() => setImageSizePackOpen(false)} /> : null}
        <Suspense fallback={null}>
          {marketplaceOpen ? <MarketplaceBatchDialog onClose={() => setMarketplaceOpen(false)} /> : null}
        </Suspense>

        {experienceMode === 'essentials' ? (
          <button
            aria-controls="empty-start-more-options"
            aria-expanded={showMoreStartOptions}
            className="focus-ring mt-3 flex w-full items-center justify-between rounded border border-border bg-panel-raised px-4 py-2.5 text-left text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={onToggleMoreStartOptions}
            type="button"
          >
            <span>{START_SECTION_COPY.moreStartingOptions}</span>
            <span className="text-[10px] text-secondary">{showMoreStartOptions ? START_SECTION_COPY.hide : START_SECTION_COPY.presetsAndSampleTours}</span>
          </button>
        ) : null}
        <div
          className={experienceMode === 'essentials' && !showMoreStartOptions ? 'hidden' : 'mt-3'}
          id="empty-start-more-options"
        >
          <div className="rounded border border-border bg-panel-raised px-4 py-2.5">
            <div className="mb-2 flex items-center justify-between">
              <div className="text-[11px] font-medium uppercase tracking-normal text-secondary">Sample tour</div>
              <div className="text-[10px] text-secondary">Opens editable</div>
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
                      <span className="mt-1 block text-[11px] leading-4 text-secondary">{item.body}</span>
                    </button>
                  </Tooltip>
                </div>
              ))}
            </div>
          </div>
          <div className="mt-3 rounded border border-border bg-panel-raised px-4 py-2.5">
            <div className="mb-2 flex items-center justify-between">
              <div className="text-[11px] font-medium uppercase tracking-normal text-secondary">Canvas presets</div>
              <div className="text-[10px] text-secondary">Transparent background</div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {DOCUMENT_SIZE_PRESETS.map((preset: DocumentSizePreset) => {
                const printPreset = preset.label === 'Print';
                const dpi = printPreset ? 300 : 72;
                const presetMeta = emptyCanvasPresetMeta(preset, dpi);
                const physicalSize = `${dimensionText(8.5, 11, '')} in`;
                const label = printPreset ? 'Letter Print' : presetMeta.label;
                const summary = printPreset
                  ? `Letter · ${physicalSize} · ${dpi} DPI · ${dimensionText(preset.width, preset.height)}`
                  : presetMeta.subtitle;
                const accessibleSummary = printPreset
                  ? `Create ${label} canvas, ${summary} · Transparent background`
                  : presetMeta.ariaLabel;

                return (
                  <Tooltip content={printPreset ? accessibleSummary : presetMeta.tooltip} key={preset.label} side="top">
                    <button
                      aria-label={accessibleSummary}
                      className="focus-ring rounded border border-border bg-input px-2 py-2 text-left transition-colors duration-150 ease-pro hover:bg-hover"
                      onClick={() => onCreateNewDocument({ width: preset.width, height: preset.height, dpi, fill: 'transparent' })}
                      type="button"
                    >
                      <span className="block text-[12px] font-medium text-primary">{label}</span>
                      <span className="numeric mt-0.5 block text-[10px] text-muted">{summary}</span>
                    </button>
                  </Tooltip>
                );
              })}
            </div>
          </div>
        </div>

        {showStartProjectsCta(projectCount) ? (
          <div
            className="mt-4 flex flex-col items-center gap-2 rounded border border-border bg-panel-raised px-4 py-3 text-center text-[12px] text-secondary sm:flex-row sm:justify-between sm:text-left"
            data-start-projects-cta="true"
          >
            <span>Projects keep your work organized on this device.</span>
            <button
              className="focus-ring inline-flex h-7 shrink-0 items-center rounded border border-accent-muted bg-accent-muted px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white"
              onClick={onOpenProjects}
              type="button"
            >
              Create a project
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
