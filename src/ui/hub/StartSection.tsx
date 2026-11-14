import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { ImageSizePackOwner } from '@/ui/projects/ImageSizePackOwner';
import { Suspense, useState } from 'react';
import { ChevronDown, ClipboardPaste, Code2, FilePlus2, FolderInput, FolderOpen, Layers3, Sparkles, Type } from 'lucide-react';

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

import { Tooltip } from '@/ui/primitives';

import type { NewDocumentRequest } from '@/ui/canvas/CanvasActionsContext';
import { showStartProjectsCta } from './hubModel';
import { START_SECTION_COPY } from './startSectionCopy';

const MarketplaceBatchDialog = retryableSurface(async () => ({ default: (await import('@/ui/projects/marketplace-batch-lazy/MarketplaceBatchDialog')).MarketplaceBatchDialog }), 'Marketplace Batch', 'inline');

const sampleTourIcons: Record<EmptyCanvasSampleTourId, typeof Type> = {
  'editable-type': Type,
  'live-stack': Layers3,
  handoff: Code2,
};

/**
 * The "More starting options" open state, remembered per device. Like the Color panel's More
 * disclosure it never enters a document, project or history; storage that is missing, malformed
 * or throws reads as closed, and a refused write keeps the state the person chose.
 */
export const START_MORE_OPTIONS_STORAGE_KEY = 'gimpshop:startMoreOptionsOpen';

export function loadStartMoreOptionsOpen(): boolean {
  try {
    return localStorage.getItem(START_MORE_OPTIONS_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function saveStartMoreOptionsOpen(open: boolean): void {
  try {
    localStorage.setItem(START_MORE_OPTIONS_STORAGE_KEY, open ? 'true' : 'false');
  } catch {
    // Best effort: the disclosure still follows the click for this visit.
  }
}

export interface FolderImportMeta {
  actionLabel: string;
  ariaLabel: string;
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
      // The scan stops at the shared cap, so the tile states the same bound the
      // hub's own Import folder control states. Round 4, E-lane D's third site.
      tooltip: importFolderTooltip(),
    }
    : {
      actionLabel: 'Select Multiple Images',
      ariaLabel: 'Select multiple images',
      tooltip: 'Open a multi-file picker for supported images',
    };
}

export interface StartSectionProps {
  newMeta: EmptyCanvasActionMeta;
  openMeta: EmptyCanvasActionMeta;
  pasteMeta: EmptyCanvasActionMeta;
  sampleMeta: EmptyCanvasActionMeta;
  sampleTourItems: EmptyCanvasSampleTourItem[];
  quickCanvasRequest: NewDocumentRequest;
  /** Durable project count — drives the empty-library Projects CTA (S4). */
  projectCount: number;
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

const ROW_BUTTON = 'focus-ring flex min-h-10 min-w-0 items-center gap-2 rounded border border-border bg-input px-2.5 py-2 text-left text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover';
const ROW_ICON = 'h-4 w-4 shrink-0 text-accent';

/**
 * Start pane of the Project Hub. The drop area comes first and carries Open File; one row
 * offers New Canvas, Paste Image and Open Sample Document; everything else (folder import,
 * Quick Canvas, the marketplace and image-size flows, sample tours and canvas presets) lives in
 * one remembered "More starting options" disclosure. Every accessible name is the one the
 * Start-landing e2e contract clicks.
 */
export function StartSection({
  newMeta,
  openMeta,
  pasteMeta,
  sampleMeta,
  sampleTourItems,
  quickCanvasRequest,
  projectCount,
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
  const [moreOpen, setMoreOpen] = useState(loadStartMoreOptionsOpen);
  const folderMeta = folderImportMeta(supportsDirectoryPicker());
  const toggleMore = () => {
    saveStartMoreOptionsOpen(!moreOpen);
    setMoreOpen(!moreOpen);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      <div className="mx-auto w-full max-w-[720px]">
        <h2 className="sr-only">{START_SECTION_COPY.heading}</h2>

        {/* Photo first: the largest thing on the screen is where a photo goes. Dropping works anywhere in the window. */}
        <div
          className="flex flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-border bg-canvas px-4 py-4 text-center text-[12px] text-secondary sm:min-h-40 sm:py-6 [@media(max-height:640px)]:min-h-0 [@media(max-height:640px)]:py-3"
          data-hub-drop-hint="true"
        >
          <span className="text-[15px] font-medium text-primary">{START_SECTION_COPY.dropHeadline}</span>
          <span>{START_SECTION_COPY.dropFormats}</span>
          <Tooltip content={openMeta.tooltip} side="bottom">
            {/* Named by its visible label, as every hub Open File button is; the tooltip carries the detail. */}
            <button
              className="focus-ring mt-2 inline-flex min-h-9 items-center gap-2 rounded border border-action-border bg-action px-4 text-[13px] font-semibold text-white shadow-sm shadow-black/20 transition-[background,border,box-shadow] duration-150 ease-pro hover:border-accent-hover hover:bg-action-hover [@media(pointer:coarse)]:min-h-11"
              onClick={onOpenFilePicker}
              type="button"
            >
              <FolderOpen aria-hidden="true" className="h-4 w-4" />
              <span>{openMeta.label}</span>
            </button>
          </Tooltip>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2 min-[420px]:grid-cols-3">
          <Tooltip content={newMeta.tooltip} side="top">
            <button aria-label={newMeta.ariaLabel} className={ROW_BUTTON} onClick={onOpenNewDocumentSetup} type="button">
              <FilePlus2 aria-hidden="true" className={ROW_ICON} />
              <span className="leading-tight">{newMeta.label}</span>
            </button>
          </Tooltip>
          <button aria-label={pasteMeta.ariaLabel} className={ROW_BUTTON} onClick={onPasteImage} type="button">
            <ClipboardPaste aria-hidden="true" className={ROW_ICON} />
            <span className="leading-tight">{pasteMeta.label}</span>
          </button>
          <button aria-label={sampleMeta.ariaLabel} className={ROW_BUTTON} onClick={onCreateSample} type="button">
            <Sparkles aria-hidden="true" className={ROW_ICON} />
            <span className="leading-tight">{SAMPLE_QUICK_OPEN_LABEL}</span>
          </button>
        </div>

        <button
          aria-controls="empty-start-more-options"
          aria-expanded={moreOpen}
          className="focus-ring mt-3 flex w-full items-center justify-between rounded px-1 py-1.5 text-left text-[12px] text-secondary transition-colors duration-150 ease-pro hover:text-primary"
          onClick={toggleMore}
          type="button"
        >
          <span>{START_SECTION_COPY.moreStartingOptions}</span>
          <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform duration-150 ease-pro ${moreOpen ? 'rotate-180' : ''}`} />
        </button>
        <div className={moreOpen ? 'mt-1' : 'hidden'} id="empty-start-more-options">
          <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
            <Tooltip content={folderMeta.tooltip} side="top">
              <button aria-label={folderMeta.ariaLabel} className={ROW_BUTTON} onClick={onImportFolder} type="button">
                <FolderInput aria-hidden="true" className={ROW_ICON} />
                <span className="leading-tight">{folderMeta.actionLabel}</span>
              </button>
            </Tooltip>
            <button
              aria-label="Create a quick 1600 by 1000 pixel transparent canvas"
              className={ROW_BUTTON}
              onClick={() => onCreateNewDocument(quickCanvasRequest)}
              type="button"
            >
              <FilePlus2 aria-hidden="true" className={ROW_ICON} />
              <span className="leading-tight">{START_SECTION_COPY.quickCanvas}</span>
              <span className="numeric ml-auto text-[10px] text-muted">{START_SECTION_COPY.quickCanvasSummary}</span>
            </button>
            <button className={ROW_BUTTON} onClick={() => setMarketplaceOpen(true)} type="button">
              <span>{START_SECTION_COPY.marketplace}</span>
            </button>
            <button className={ROW_BUTTON} onClick={() => setImageSizePackOpen(true)} type="button">
              <span>{START_SECTION_COPY.imageSizes}</span>
            </button>
          </div>
          <div className="mt-3 rounded border border-border bg-panel-raised px-4 py-2.5">
            <div className="mb-2 flex items-center justify-between">
              <div className="text-[11px] font-medium uppercase tracking-normal text-secondary">Sample tour</div>
              <div className="text-[10px] text-secondary">Opens editable</div>
            </div>
            <div aria-label="Sample tour" className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="list">
              {sampleTourItems.map((item) => {
                const SampleTourIcon = sampleTourIcons[item.id];

                return (
                  <div key={item.id} role="listitem">
                    <Tooltip content={item.tooltip} side="top">
                      <button
                        aria-label={item.actionLabel}
                        className="focus-ring h-full min-h-[76px] w-full rounded border border-border bg-input px-2 py-2 text-left transition-colors duration-150 ease-pro hover:bg-hover"
                        onClick={() => onOpenSampleTour(item)}
                        type="button"
                      >
                        <span className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="grid h-5 w-5 shrink-0 place-items-center rounded border border-border bg-panel-raised text-accent">
                            <SampleTourIcon aria-hidden="true" className="h-3 w-3" />
                          </span>
                          <span className="truncate text-[10px] text-muted">
                            {item.targetPanel === 'layers' ? 'Layers' : 'Inspector'}
                          </span>
                        </span>
                        <span aria-hidden="true" className="block truncate text-[11px] font-medium text-primary">{item.label}</span>
                        <span className="mt-1 block text-[11px] leading-4 text-secondary">{item.body}</span>
                      </button>
                    </Tooltip>
                  </div>
                );
              })}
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
        {imageSizePackOpen ? <ImageSizePackOwner onClose={() => setImageSizePackOpen(false)} /> : null}
        <Suspense fallback={null}>
          {marketplaceOpen ? <MarketplaceBatchDialog onClose={() => setMarketplaceOpen(false)} /> : null}
        </Suspense>

        {showStartProjectsCta(projectCount) ? (
          <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-secondary" data-start-projects-cta="true">
            <span>Projects keep your work organized on this device.</span>
            <button
              className="focus-ring rounded px-1 text-[12px] font-medium text-accent-hover underline-offset-2 hover:underline"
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
