import { DialogWait } from '@/ui/primitives/Waiting';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { ImageSizePackOwner } from '@/ui/projects/ImageSizePackOwner';
import { Suspense, useState, type ReactNode } from 'react';
import { FolderInput, Ruler, Store } from 'lucide-react';

import { DOCUMENT_SIZE_PRESETS, type DocumentSizePreset } from '@/lib/document/documentPresets';
import { supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { canImportFolderAsProject } from './hubFileMenuCommands';
import {
  emptyCanvasPresetMeta,
  type EmptyCanvasActionMeta,
  type EmptyCanvasSampleTourItem,
} from '@/lib/shell/emptyCanvas';
import { importFolderTooltip } from '@/ui/projects/folderScanCopy';
import { dimensionText } from '@/lib/shell/copyFormat';
import { warmEditorEntry } from '@/lib/shell/hubOpenTransition';

import { Tooltip } from '@/ui/primitives/Tooltip';
import { BUTTON_GHOST } from '@/ui/primitives/buttonStyles';

import type { NewDocumentRequest } from '@/ui/canvas/CanvasActionsContext';
import { START_SECTION_COPY } from './startSectionCopy';
import { HubPhotoEntry } from './HubPhotoEntry';

const MarketplaceBatchDialog = retryableSurface(async () => ({ default: (await import('@/ui/projects/marketplace-batch-lazy/MarketplaceBatchDialog')).MarketplaceBatchDialog }), 'Marketplace Batch', 'inline');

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
      actionLabel: `${START_SECTION_COPY.openFolderInTabs}…`,
      ariaLabel: START_SECTION_COPY.openFolderInTabsAria,
      tooltip: importFolderTooltip(),
    }
    : {
      actionLabel: 'Select Multiple Photos…',
      ariaLabel: 'Select multiple photos',
      tooltip: 'Open a multi-file picker for supported photos',
    };
}

export interface StartSectionProps {
  newMeta: EmptyCanvasActionMeta;
  openMeta: EmptyCanvasActionMeta;
  pasteMeta: EmptyCanvasActionMeta;
  sampleMeta: EmptyCanvasActionMeta;
  sampleTourItems: EmptyCanvasSampleTourItem[];
  quickCanvasRequest: NewDocumentRequest;
  onOpenNewDocumentSetup: () => void;
  onOpenFilePicker: () => void;
  /** Open supported images as tabs, with a multi-file picker fallback. */
  onImportFolder: () => void;
  onImportFolderAsProject: () => void;
  onPasteImage: () => void;
  onCreateSample: () => void;
  onCreateNewDocument: (request: NewDocumentRequest) => void;
  onOpenSampleTour: (item: EmptyCanvasSampleTourItem) => void;
  /** Jump to the Projects section (its empty state carries the create flow). */
  onOpenProjects: () => void;
  /** Show Projects just before the drawn sample project is requested there. */
  onSampleProject?: () => void;
  /** The person's recent files, shown in the sample row's place. */
  recent?: ReactNode;
}

/** Buttons that open the editor start loading its chrome on hover, focus or press, as HubPhotoEntry's do. */
const WARM_EDITOR_ENTRY = { onFocus: warmEditorEntry, onPointerDown: warmEditorEntry, onPointerEnter: warmEditorEntry } as const;

const PRESET_CARD = 'btn btn-quiet focus-ring mo-press rounded border border-transparent bg-button-fill px-3 py-2 text-left transition-colors duration-150 ease-pro hover:bg-button-fill-hover';

/** The photo entry, with the specialist starting tools inside its remembered More disclosure. */
export function StartSection({
  quickCanvasRequest,
  onOpenNewDocumentSetup,
  onOpenFilePicker,
  onImportFolder,
  onImportFolderAsProject,
  onPasteImage,
  onCreateSample,
  onCreateNewDocument,
  onOpenProjects,
  onSampleProject,
  recent,
}: StartSectionProps) {
  const [marketplaceOpen, setMarketplaceOpen] = useState(false);
  const [imageSizePackOpen, setImageSizePackOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(loadStartMoreOptionsOpen);
  const canPickDirectory = supportsDirectoryPicker();
  const canImportFolder = canImportFolderAsProject();
  const folderMeta = folderImportMeta(canPickDirectory);
  const toggleMore = () => {
    saveStartMoreOptionsOpen(!moreOpen);
    setMoreOpen(!moreOpen);
  };

  return (
    // The gutter is kept whether or not the page scrolls, so opening More (which makes it scroll) moves nothing sideways.
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 [scrollbar-gutter:stable]" data-activity-clearance="true" data-start-scroll="true">
      <div className="mx-auto w-full max-w-[960px]">
        <h2 className="sr-only">{START_SECTION_COPY.heading}</h2>

        <HubPhotoEntry onImportFolderAsProject={canImportFolder ? onImportFolderAsProject : undefined} onNewProject={onOpenProjects} onSampleProject={onSampleProject} onOpenFilePicker={onOpenFilePicker} onOpenNewDocumentSetup={onOpenNewDocumentSetup} onPasteImage={onPasteImage}
          onCreateSample={onCreateSample} recent={recent} moreOpen={moreOpen} onMoreOpenChange={toggleMore} moreGroups={{
          blank: (
            /* Opens tabs and makes no project, so it sits with the other ways to start without one. */
            <Tooltip content={folderMeta.tooltip} side="top">
              <button aria-label={folderMeta.ariaLabel} className={BUTTON_GHOST} onClick={onImportFolder} type="button" {...WARM_EDITOR_ENTRY}>
                <FolderInput aria-hidden="true" className="h-3.5 w-3.5" />
                <span>{folderMeta.actionLabel}</span>
              </button>
            </Tooltip>
          ),
          presets: (
          <div className="mt-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                aria-label="Create a quick 1600 by 1000 pixel transparent canvas"
                className={PRESET_CARD}
                onClick={() => onCreateNewDocument(quickCanvasRequest)}
                type="button"
                {...WARM_EDITOR_ENTRY}
              >
                <span className="block text-[12px] font-medium text-primary">{START_SECTION_COPY.quickCanvas}</span>
                <span className="numeric mt-0.5 block text-[11px] text-muted">{START_SECTION_COPY.quickCanvasSummary}</span>
              </button>
              {DOCUMENT_SIZE_PRESETS.map((preset: DocumentSizePreset) => {
                const printPreset = preset.label === 'Print';
                const dpi = printPreset ? 300 : 72;
                const presetMeta = emptyCanvasPresetMeta(preset, dpi);
                const physicalSize = `${dimensionText(8.5, 11, '')} in`;
                // The names a screen reader and the tooltip use stay as they were; only the visible card is shorter.
                const accessibleLabel = printPreset ? 'Letter Print' : presetMeta.label;
                const accessibleSummary = printPreset
                  ? `Create ${accessibleLabel} canvas, Letter · ${physicalSize} · ${dpi} DPI · ${dimensionText(preset.width, preset.height)} · Transparent background`
                  : presetMeta.ariaLabel;
                const label = printPreset ? 'Letter' : presetMeta.label;
                const summary = printPreset ? `${physicalSize} · ${dpi} DPI` : presetMeta.subtitle;

                return (
                  <Tooltip content={printPreset ? accessibleSummary : presetMeta.tooltip} key={preset.label} side="top">
                    <button
                      aria-label={accessibleSummary}
                      className={PRESET_CARD}
                      onClick={() => onCreateNewDocument({ width: preset.width, height: preset.height, dpi, fill: 'transparent' })}
                      type="button"
                      {...WARM_EDITOR_ENTRY}
                    >
                      <span className="block text-[12px] font-medium text-primary">{label}</span>
                      <span className="numeric mt-0.5 block text-[11px] text-muted">{summary}</span>
                    </button>
                  </Tooltip>
                );
              })}
            </div>
          </div>
          ),
          catalogue: <>
            <Tooltip content={START_SECTION_COPY.marketplaceHint} side="bottom">
              <button className={BUTTON_GHOST} onClick={() => setMarketplaceOpen(true)} type="button">
                <Store aria-hidden="true" className="h-3.5 w-3.5" />
                <span>{START_SECTION_COPY.marketplaceAction}</span>
              </button>
            </Tooltip>
            <Tooltip content={START_SECTION_COPY.imageSizesHint} side="bottom">
              <button className={BUTTON_GHOST} onClick={() => setImageSizePackOpen(true)} type="button">
                <Ruler aria-hidden="true" className="h-3.5 w-3.5" />
                <span>{START_SECTION_COPY.imageSizes}</span>
              </button>
            </Tooltip>
          </>,
        }} />
        {imageSizePackOpen ? <ImageSizePackOwner onClose={() => setImageSizePackOpen(false)} /> : null}
        <Suspense fallback={<DialogWait name="Marketplace Batch" shape={{ widthClass: 'w-[min(760px,calc(100vw-24px))]', rows: 6 }} onClose={() => setMarketplaceOpen(false)} />}>
          {marketplaceOpen ? <MarketplaceBatchDialog onClose={() => setMarketplaceOpen(false)} /> : null}
        </Suspense>
      </div>
    </div>
  );
}
