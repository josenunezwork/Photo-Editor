import { DialogWait } from '@/ui/primitives/Waiting';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { ConvertPhotosOwner } from '@/ui/dialogs/ConvertPhotosOwner';
import { CONVERT_PHOTOS_ENTRY } from '@/ui/dialogs/convertPhotosEntryCopy';
import { ImageSizePackOwner } from '@/ui/projects/ImageSizePackOwner';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { ArrowRightLeft, Images, X } from 'lucide-react';

import { DOCUMENT_SIZE_PRESETS, presetSizeLabel } from '@/lib/document/documentPresets';
import { formatBytes } from '@/lib/document/documentStats';
import { supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { canImportFolderAsProject } from './hubFileMenuCommands';
import { registerStartDropChoiceHandler, requestDropProject, type StartDropChoice } from './hubDropProject';
import { useLibraryStore } from '@/state/libraryStore';
import type { EmptyCanvasActionMeta, EmptyCanvasSampleTourItem } from '@/lib/shell/emptyCanvas';
import { importFolderTooltip } from '@/ui/projects/folderScanCopy';
import { ImageSizes, ImportFolder, NewCanvas, StorePhotos } from '@/ui/icons/glyphs/file';
import type { NewDocumentRequest } from '@/ui/canvas/CanvasActionsContext';
import { BUTTON_ICON_SMALL, BUTTON_PRIMARY_LARGE, BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { START_SECTION_COPY } from './startSectionCopy';
import { moveHubCardFocus } from './hubCardKeys';
import { HubPhotoEntry } from './HubPhotoEntry';

const MarketplaceBatchDialog = retryableSurface(async () => ({ default: (await import('@/ui/projects/marketplace-batch-lazy/MarketplaceBatchDialog')).MarketplaceBatchDialog }), 'Marketplace Batch', 'inline');

interface PendingStartDrop {
  readonly choice: StartDropChoice;
  readonly totalBytes: number;
}

function summarizeDropNames(files: readonly File[]): string {
  const head = files.slice(0, 3).map((file) => file.name);
  return files.length > 3 ? `${head.join(', ')} +${files.length - 3} more` : head.join(', ');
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
  const [convertState, setConvertState] = useState<{ readonly open: boolean; readonly files?: readonly File[] }>({ open: false });
  const [pendingDrop, setPendingDrop] = useState<PendingStartDrop | null>(null);
  const canPickDirectory = supportsDirectoryPicker();
  const canImportFolder = canImportFolderAsProject();
  const folderMeta = folderImportMeta(canPickDirectory);
  const modalOpen = convertState.open || marketplaceOpen || imageSizePackOpen;

  // Receive multi-photo Start drops from `useDocumentIO` so unsupported files, folders, and project matching stay unified.
  useEffect(() => {
    if (modalOpen) return undefined;
    return registerStartDropChoiceHandler((choice) => {
      const totalBytes = choice.convertFiles.reduce((sum, file) => sum + file.size, 0);
      setPendingDrop({ choice, totalBytes });
    });
  }, [modalOpen]);

  useEffect(() => {
    if (!pendingDrop) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setPendingDrop(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingDrop]);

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

  const openDroppedPhotos = () => {
    const drop = pendingDrop;
    if (!drop) return;
    setPendingDrop(null);
    const library = useLibraryStore.getState();
    library.selectHubProject(null);
    library.setHubSection('projects');
    requestDropProject(drop.choice.projectRequest);
  };

  const convertDroppedPhotos = () => {
    const drop = pendingDrop;
    if (!drop) return;
    setPendingDrop(null);
    setConvertState({ open: true, files: drop.choice.convertFiles });
  };

  return (
    // The gutter is kept whether or not the page scrolls, so a page that grows moves nothing sideways.
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 [scrollbar-gutter:stable]" data-activity-clearance="true" data-start-scroll="true" onKeyDown={moveHubCardFocus}>
      <div className="w-full max-w-[1400px]">
        <h2 className="sr-only">{START_SECTION_COPY.heading}</h2>

        {pendingDrop ? (
          <div
            role="region"
            aria-label="Dropped photos"
            data-start-drop-choice="true"
            className={`mx-auto mt-4 flex flex-wrap items-center gap-4 rounded-panel border border-hairline bg-elevated px-4 py-3 shadow-floating ${recent ? 'max-w-none' : 'max-w-[37.5rem]'}`}
          >
            <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-floating bg-accent-surface text-accent">
              <Images className="h-4 w-4" />
            </span>
            <div className="min-w-[180px] flex-1">
              <p className="text-[14px] font-semibold tabular-nums text-primary">
                {countNoun(pendingDrop.choice.convertFiles.length, 'photo')} · {formatBytes(pendingDrop.totalBytes)}
              </p>
              <p className="truncate text-[12px] text-secondary" title={summarizeDropNames(pendingDrop.choice.convertFiles)}>
                {summarizeDropNames(pendingDrop.choice.convertFiles)}
              </p>
              <p className="mt-0.5 text-[11px] text-muted">{CONVERT_PHOTOS_ENTRY.startDropHint}</p>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" data-start-drop-open="true" className={BUTTON_SECONDARY_LARGE} onClick={openDroppedPhotos}>
                {CONVERT_PHOTOS_ENTRY.startDropOpen}
              </button>
              <button type="button" data-start-drop-convert="true" className={BUTTON_PRIMARY_LARGE} onClick={convertDroppedPhotos}>
                <ArrowRightLeft aria-hidden="true" className="h-4 w-4" />
                {CONVERT_PHOTOS_ENTRY.startDropConvert}
              </button>
              <button type="button" aria-label={CONVERT_PHOTOS_ENTRY.startDropDismiss} className={BUTTON_ICON_SMALL} onClick={() => setPendingDrop(null)}>
                <X aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : null}

        <HubPhotoEntry prominent={!pendingDrop} onImportFolderAsProject={canImportFolder ? onImportFolderAsProject : undefined} onNewProject={onOpenProjects} onSampleProject={onSampleProject} onOpenFilePicker={onOpenFilePicker} onOpenNewDocumentSetup={onOpenNewDocumentSetup} onPasteImage={onPasteImage}
          onCreateSample={onCreateSample} recent={recent} moreItems={{
            blank: [
              { icon: <ImportFolder className="h-4 w-4" />, label: folderMeta.actionLabel, opensDialog: true, onSelect: onImportFolder },
              { icon: <NewCanvas className="h-4 w-4" />, label: START_SECTION_COPY.blankCanvas, children: canvasSizes },
            ],
            catalogue: [
              { icon: <ArrowRightLeft className="h-4 w-4" />, label: CONVERT_PHOTOS_ENTRY.menu, opensDialog: true, onSelect: () => setConvertState({ open: true }) },
              { icon: <StorePhotos className="h-4 w-4" />, label: START_SECTION_COPY.marketplaceAction, opensDialog: true, onSelect: () => setMarketplaceOpen(true) },
              { icon: <ImageSizes className="h-4 w-4" />, label: START_SECTION_COPY.imageSizes, opensDialog: true, onSelect: () => setImageSizePackOpen(true) },
            ],
          }} />
        {convertState.open ? (
          <ConvertPhotosOwner
            initialFiles={convertState.files}
            onClose={() => setConvertState({ open: false })}
          />
        ) : null}
        {imageSizePackOpen ? <ImageSizePackOwner onClose={() => setImageSizePackOpen(false)} /> : null}
        <Suspense fallback={<DialogWait name="Marketplace Batch" shape={{ widthClass: 'w-[min(760px,calc(100vw-24px))]', rows: 6 }} onClose={() => setMarketplaceOpen(false)} />}>
          {marketplaceOpen ? <MarketplaceBatchDialog onClose={() => setMarketplaceOpen(false)} /> : null}
        </Suspense>
      </div>
    </div>
  );
}
