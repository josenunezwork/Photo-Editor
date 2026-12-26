import { DialogWait } from '@/ui/primitives/Waiting';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { ImageSizePackOwner } from '@/ui/projects/ImageSizePackOwner';
import { Suspense, useState, type ReactNode } from 'react';

import { DOCUMENT_SIZE_PRESETS, presetSizeLabel } from '@/lib/document/documentPresets';
import { supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { canImportFolderAsProject } from './hubFileMenuCommands';
import type { EmptyCanvasActionMeta, EmptyCanvasSampleTourItem } from '@/lib/shell/emptyCanvas';
import { importFolderTooltip } from '@/ui/projects/folderScanCopy';
import { dimensionText } from '@/lib/shell/copyFormat';
import { CONVERT_PHOTOS_COMMAND, openConvertPhotos } from '@/ui/dialogs/convertPhotosState';
import { ConvertPhotos, ImageSizes, ImportFolder, NewCanvas, StorePhotos } from '@/ui/icons/glyphs/file';

import type { NewDocumentRequest } from '@/ui/canvas/CanvasActionsContext';
import { START_SECTION_COPY } from './startSectionCopy';
import { moveHubCardFocus } from './hubCardKeys';
import { HubPhotoEntry } from './HubPhotoEntry';

const MarketplaceBatchDialog = retryableSurface(async () => ({ default: (await import('@/ui/projects/marketplace-batch-lazy/MarketplaceBatchDialog')).MarketplaceBatchDialog }), 'Marketplace Batch', 'inline');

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
  /** Show Projects just before the sample project is requested there. */
  onSampleProject?: () => void;
  /** The person's recent files and projects, shown in the sample row's place. */
  recent?: ReactNode;
}

/** The photo entry, with the specialist starting tools in its More menu. */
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
  const canPickDirectory = supportsDirectoryPicker();
  const canImportFolder = canImportFolderAsProject();
  const folderMeta = folderImportMeta(canPickDirectory);
  // Letter is a paper size, so its row says inches; every other size is in pixels.
  const canvasSizes = [
    { label: START_SECTION_COPY.canvasSize(START_SECTION_COPY.quickCanvas, START_SECTION_COPY.quickCanvasSummary), onSelect: () => onCreateNewDocument(quickCanvasRequest) },
    ...DOCUMENT_SIZE_PRESETS.map((preset) => {
      const letter = preset.label === 'Letter';
      const dpi = letter ? 300 : 72;
      return {
        label: START_SECTION_COPY.canvasSize(preset.label, letter ? `${dimensionText(8.5, 11, '')} in` : presetSizeLabel(preset)),
        onSelect: () => onCreateNewDocument({ width: preset.width, height: preset.height, dpi, fill: 'transparent' }),
      };
    }),
  ];

  return (
    // The gutter is kept whether or not the page scrolls, so a page that grows moves nothing sideways.
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 [scrollbar-gutter:stable]" data-activity-clearance="true" data-start-scroll="true" onKeyDown={moveHubCardFocus}>
      <div className="w-full max-w-[1400px]">
        <h2 className="sr-only">{START_SECTION_COPY.heading}</h2>

        <HubPhotoEntry onImportFolderAsProject={canImportFolder ? onImportFolderAsProject : undefined} onNewProject={onOpenProjects} onSampleProject={onSampleProject} onOpenFilePicker={onOpenFilePicker} onOpenNewDocumentSetup={onOpenNewDocumentSetup} onPasteImage={onPasteImage}
          onCreateSample={onCreateSample} recent={recent} moreItems={{
            blank: [
              { icon: <ImportFolder className="h-4 w-4" />, label: folderMeta.actionLabel, opensDialog: true, onSelect: onImportFolder },
              { icon: <NewCanvas className="h-4 w-4" />, label: START_SECTION_COPY.blankCanvas, children: canvasSizes },
            ],
            catalogue: [
              { icon: <ConvertPhotos className="h-4 w-4" />, label: CONVERT_PHOTOS_COMMAND, opensDialog: true, onSelect: () => openConvertPhotos() },
              { icon: <StorePhotos className="h-4 w-4" />, label: START_SECTION_COPY.marketplaceAction, opensDialog: true, onSelect: () => setMarketplaceOpen(true) },
              { icon: <ImageSizes className="h-4 w-4" />, label: START_SECTION_COPY.imageSizes, opensDialog: true, onSelect: () => setImageSizePackOpen(true) },
            ],
          }} />
        {imageSizePackOpen ? <ImageSizePackOwner onClose={() => setImageSizePackOpen(false)} /> : null}
        <Suspense fallback={<DialogWait name="Marketplace Batch" shape={{ widthClass: 'w-[min(760px,calc(100vw-24px))]', rows: 6 }} onClose={() => setMarketplaceOpen(false)} />}>
          {marketplaceOpen ? <MarketplaceBatchDialog onClose={() => setMarketplaceOpen(false)} /> : null}
        </Suspense>
      </div>
    </div>
  );
}
