import { CLIPBOARD_IMAGE_DOWNSCALES, clipboardImageScalePercent } from '@/lib/clipboard/clipboardImage';
import { documentTabLimitMessage } from '@/lib/document/documentTabLimit';
import type { LayeredExportMode } from '@/lib/project/layeredExportWorkflow';
import type { EmptyCanvasSampleTourItem } from '@/lib/shell/emptyCanvas';
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { saveAllOpenPhotos } from '@/lib/shell/saveAllPort';
import type { Layer } from '@/model/Layer';
import type { EditorState } from '@/state/editorStore';
import { peekPublishedCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { REVERT_COPY } from '@/ui/canvas/hooks/savedRevertSource';
import { RECOVERY_NONE_WAITING } from '@/ui/canvas/recoverySessionCopy';
import { CONVERT_PHOTOS_COMMAND, openConvertPhotos } from '@/ui/dialogs/convertPhotosState';
import { START_SECTION_COPY } from '@/ui/hub/startSectionCopy';
import { fileValueCommand } from '@/ui/layout/menuBar/fileValueCommand';
import { openFilmWindow } from '@/ui/layout/menuBar/filmWindows';
import { MENU_ROW_NAMES } from '@/ui/layout/menuBar/photoFrameCopy';
import type { WorkspaceMenu } from '@/ui/layout/menuBar/workspaceMenu';
import { closeAllPhotos } from '@/ui/layout/stepPhoto';
import { hasPrintableProjectPhotos } from '@/ui/layout/menuBar/usePrintDialog';
import type { DropdownItem } from '@/ui/primitives/Dropdown';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { IMAGE_SIZE_PACK_ENTRY } from '@/ui/projects/imageSizePackCopy';

export interface FileMenuContext extends Pick<EditorState,
  'hubOpen'
> {
  /** Passed in, not imported: the layout folder may not take on a second import from the project screens. */
  PROJECT_LINKED_COPY: Readonly<Record<'saveCopy' | 'saveMenu' | 'saveOpenedProjectFile' | 'saveProjectAs' | 'saveProjectFile' | 'saveToProjects', string>>;
  actions: CanvasActions | null;
  activeLayer: Layer | null;
  detachedProjectName: string | null | undefined;
  hasDocument: boolean;
  hasOpenedProjectFile: boolean;
  hubFileCommands: { readonly importFolder: (() => void) | null; readonly newProject: () => void } | null;
  openExportDialog: () => void;
  openLayeredExport: (mode: LayeredExportMode) => void;
  openMovingPictureDialog: () => void;
  openNewDialog: () => void;
  openNewFromDesign: () => void;
  openNewFromPhotos: () => void;
  openNewCalendar: () => void;
  openPanorama: () => void;
  openPassportPhotoDialog: () => void;
  openPhotoMosaic: () => void;
  openPrintDialog: () => void;
  openSampleTourCommand: (item: EmptyCanvasSampleTourItem) => Promise<void>;
  openSaveAsDialog: () => void;
  paletteDisabledReason: (menuLabel: string, title: string) => string;
  projectLinked: boolean;
  quickExportLast: () => Promise<void>;
  recoveryCheckpointsWaiting: boolean;
  revertRefusal: string | null;
  sampleTourItems: readonly EmptyCanvasSampleTourItem[];
  setBrandKitsMounted: (open: boolean) => void;
  setBrandKitsOpen: (open: boolean) => void;
  setDocumentInfoOpen: (open: boolean) => void;
  setImageSizePackOpen: (open: boolean) => void;
  setMarketplaceBatchOpen: (open: boolean) => void;
  setRecentDialogOpen: (open: boolean) => void;
}

/**
 * The File menu's rows.
 * Called inside the menu bar's memo; pass the context as shorthand names only, so lint checks the memo's list.
 */
export function fileMenu(context: FileMenuContext): WorkspaceMenu {
  const {
    actions, activeLayer, detachedProjectName, hasDocument, hasOpenedProjectFile, hubFileCommands, hubOpen,
    openExportDialog, openLayeredExport, openMovingPictureDialog, openNewCalendar, openNewDialog, openNewFromDesign, openNewFromPhotos, openPanorama, openPassportPhotoDialog, openPhotoMosaic, openPrintDialog, openSampleTourCommand, openSaveAsDialog, paletteDisabledReason,
    PROJECT_LINKED_COPY, projectLinked, quickExportLast, recoveryCheckpointsWaiting, revertRefusal, sampleTourItems,
    setBrandKitsMounted, setBrandKitsOpen, setDocumentInfoOpen, setImageSizePackOpen, setMarketplaceBatchOpen,
    setRecentDialogOpen,
  } = context;
  const noDocumentReason = menuCommandsCopy.openOrCreateDocument;

  return {
    label: 'File',
    items: [
      // The Hub's own two actions, built only while it is open; they run the handlers Start's buttons run.
      ...(hubOpen && hubFileCommands ? [
        { label: START_SECTION_COPY.newProject, humanOnly: true, sideEffect: 'external', opensDialog: true, onSelect: () => { rememberDialogOpener(null); hubFileCommands.newProject(); } },
        ...(hubFileCommands.importFolder ? [{ label: START_SECTION_COPY.importFolderAsProject, humanOnly: true, sideEffect: 'external', opensDialog: true, onSelect: () => { rememberDialogOpener(null); hubFileCommands.importFolder?.(); } } satisfies DropdownItem] : []),
      ] satisfies DropdownItem[] : []),
      { label: 'New…', sideEffect: 'external', opensDialog: true, shortcut: SHORTCUTS.newDocument, onSelect: openNewDialog },
      // Native file pickers never mount a React Dialog using useDialogFocusRestore,
      // so clear the opener captured by withRememberedDialogOpener to avoid hijacking
      // focus return of the next unrelated dialog.
      { label: 'Open…', sideEffect: 'external', opensDialog: true, shortcut: SHORTCUTS.open, onSelect: () => { rememberDialogOpener(null); actions?.openFilePicker(); } },
      { label: 'Open Recent…', sideEffect: 'external', opensDialog: true, onSelect: () => setRecentDialogOpen(true) },
      { label: START_SECTION_COPY.openFolderInTabs + '…', sideEffect: 'external', opensDialog: true, commandId: 'editor.file.open-folder', onSelect: () => { rememberDialogOpener(null); actions?.openFolderPicker(); } },
      {
        label: 'Make from Photos',
        children: [
          { label: 'New from a Design…', commandId: 'editor.file.new-from-design', humanOnly: true, sideEffect: 'external', opensDialog: true, onSelect: openNewFromDesign },
          { label: MENU_ROW_NAMES.newFromPhotos + '…', commandId: 'editor.file.new-from-photos', humanOnly: true, sideEffect: 'external', opensDialog: true, onSelect: openNewFromPhotos },
          { label: 'New Photo Mosaic…', commandId: 'editor.file.new-photo-mosaic', humanOnly: true, sideEffect: 'external', opensDialog: true, onSelect: openPhotoMosaic },
          { label: 'New Calendar…', commandId: 'editor.file.new-calendar', humanOnly: true, sideEffect: 'external', opensDialog: true, onSelect: openNewCalendar },
          { label: 'Join into a Panorama…', commandId: 'editor.file.join-panorama', sideEffect: 'external', opensDialog: true, onSelect: openPanorama },
          {
            commandId: 'editor.file.export-moving-picture',
            humanOnly: true,
            label: 'Export Moving Picture…',
            sideEffect: 'external',
            opensDialog: true,
            disabled: !hasDocument,
            onSelect: openMovingPictureDialog,
          },
          { label: 'Make a Film…', commandId: 'editor.file.make-a-film', humanOnly: true, sideEffect: 'external', opensDialog: true, onSelect: () => openFilmWindow({}) },
          {
            commandId: 'editor.file.passport-photo',
            label: 'Passport or ID Photo…',
            sideEffect: 'external',
            opensDialog: true,
            disabled: !hasDocument,
            onSelect: openPassportPhotoDialog,
          },
          { label: '-' },
          { label: CONVERT_PHOTOS_COMMAND, commandId: 'editor.file.convert-photos', sideEffect: 'external', opensDialog: true, managesFocusOnClose: true, onSelect: () => openConvertPhotos() },
          { label: IMAGE_SIZE_PACK_ENTRY.menu, commandId: 'editor.file.prepare-image-sizes', sideEffect: 'external', opensDialog: true, managesFocusOnClose: true, onSelect: () => setImageSizePackOpen(true) },
          { label: START_SECTION_COPY.marketplace + '…', commandId: 'editor.file.make-marketplace-ready-images', sideEffect: 'external', opensDialog: true, onSelect: () => setMarketplaceBatchOpen(true) },
        ],
      },
      {
        label: 'Samples',
        children: [
          { label: 'Try Sample', sideEffect: 'external', onSelect: () => actions?.createSample() },
          // Each sample tour item replaces the open document with a fetched
          // sample, so they carry File's external class explicitly rather than
          // inheriting it from a group-name regex.
          ...sampleTourItems.map((item) => ({
            label: item.commandTitle,
            sideEffect: 'external' as const,
            onSelect: () => openSampleTourCommand(item),
          })),
        ],
      },
      { label: '-' },
      { label: 'Place as Layer…', sideEffect: 'external', opensDialog: true, disabled: !hasDocument, onSelect: () => { rememberDialogOpener(null); actions?.placeFilePicker(); } },
      {
        label: 'Replace Contents…',
        sideEffect: 'external',
        opensDialog: true,
        disabled: !hasDocument || activeLayer?.type !== 'raster' || Boolean(activeLayer?.locked) || Boolean(activeLayer?.text) || Boolean(activeLayer?.vector),
        disabledReason: paletteDisabledReason('File', 'Replace Contents'),
        onSelect: () => { rememberDialogOpener(null); actions?.replaceContentsFilePicker(); },
      },
      { label: '-' },
      { label: projectLinked || detachedProjectName ? PROJECT_LINKED_COPY.saveMenu
          : hasOpenedProjectFile ? PROJECT_LINKED_COPY.saveOpenedProjectFile : PROJECT_LINKED_COPY.saveToProjects,
        commandId: 'editor.file.save-project', commandAliasTitle: PROJECT_LINKED_COPY.saveOpenedProjectFile, sideEffect: 'external',
        shortcut: SHORTCUTS.save, disabled: !hasDocument, onSelect: () => (actions?.saveCurrentDocument ?? actions?.saveProject)?.() },
      { label: projectLinked || detachedProjectName ? PROJECT_LINKED_COPY.saveCopy : PROJECT_LINKED_COPY.saveProjectAs, commandId: 'editor.file.save-project-as',
        commandAliasTitle: 'Save Project As', sideEffect: 'external', opensDialog: true, disabled: !hasDocument, onSelect: openSaveAsDialog },
      {
        label: 'More Saving',
        children: [
          { commandId: 'editor.file.save-all', humanOnly: true, label: 'Save All', sideEffect: 'external', disabled: !hasDocument, onSelect: () => { void saveAllOpenPhotos(); } },
          ...(!hasOpenedProjectFile ? [{ label: PROJECT_LINKED_COPY.saveProjectFile, humanOnly: true,
            commandAliasTitle: 'Save Project', sideEffect: 'external' as const, disabled: !hasDocument, onSelect: () => actions?.saveProject() }] : []),
          { label: '-' },
          // One undoable History step, so it asks nothing first. Human-only: an agent has no reason to drop the person's edits.
          { label: REVERT_COPY.menu, commandId: 'editor.file.revert-to-saved', humanOnly: true, sideEffect: 'reversible-edit',
            disabled: revertRefusal !== null, disabledReason: revertRefusal ?? undefined, onSelect: () => { void actions?.revertToSaved?.(); } },
          { commandId: 'editor.file.review-recovery-checkpoints', humanOnly: true, label: 'Review Recovery Copies…', opensDialog: true, sideEffect: 'view', disabled: !recoveryCheckpointsWaiting, disabledReason: RECOVERY_NONE_WAITING, onSelect: () => actions?.reviewRecoveryCheckpoints?.() },
        ],
      },
      { label: '-' },
      {
        commandAliasTitle: 'Export As',
        commandId: 'editor.file.export-as',
        label: EXPORT_IMAGE_COPY.menu,
        sideEffect: 'external',
        opensDialog: true,
        shortcut: SHORTCUTS.export,
        disabled: !hasDocument,
        onSelect: fileValueCommand('export', actions, openExportDialog),
      },
      { commandId: 'editor.file.quick-export', label: 'Quick Export', sideEffect: 'external', shortcut: SHORTCUTS.quickExport, disabled: !hasDocument, onSelect: () => { void quickExportLast(); } },
      { label: 'Quick Export PNG', sideEffect: 'external', disabled: !hasDocument, onSelect: () => { if (actions?.finishInlineText?.() !== false) void actions?.quickExportPng(); } },
      {
        label: 'Export Layered File',
        children: [
          { label: 'Export OpenRaster (.ora)…', sideEffect: 'external', opensDialog: true, disabled: !hasDocument, onSelect: () => openLayeredExport('openraster') },
          { label: 'Export OpenRaster — Flattened (.ora)…', sideEffect: 'external', opensDialog: true, disabled: !hasDocument, onSelect: () => openLayeredExport('flattened-openraster') },
          { label: 'Export Photoshop (.psd)…', sideEffect: 'external', opensDialog: true, disabled: !hasDocument, onSelect: () => openLayeredExport('photoshop') },
          { commandId: 'editor.file.export-svg', humanOnly: true, label: 'Export SVG (.svg)…', sideEffect: 'external', opensDialog: true, disabled: !hasDocument, onSelect: () => openLayeredExport('svg') },
        ],
      },
      {
        commandId: 'editor.file.export-before-and-after',
        humanOnly: true,
        label: 'Export Before and After…',
        sideEffect: 'external',
        opensDialog: true,
        disabled: !hasDocument,
        onSelect: () => openFilmWindow('before-after'),
      },
      {
        commandId: 'editor.file.print',
        label: 'Print…',
        sideEffect: 'external',
        opensDialog: true,
        shortcut: SHORTCUTS.print,
        disabled: !hasDocument && !(hubOpen && hasPrintableProjectPhotos()),
        onSelect: openPrintDialog,
      },
      { label: '-' },
      {
        label: 'Photo & Brand',
        children: [
          { commandId: 'editor.file.document-info', humanOnly: true, label: 'Document Info…', opensDialog: true, sideEffect: 'view', disabled: !hasDocument, onSelect: () => setDocumentInfoOpen(true) },
          { commandId: 'editor.file.duplicate-document', humanOnly: true, label: 'Duplicate Document', sideEffect: 'external',
            disabled: !hasDocument || actions?.canAddDocumentTab === false,
            disabledReason: hasDocument && actions?.canAddDocumentTab === false ? documentTabLimitMessage() : undefined,
            onSelect: () => { void actions?.duplicateDocumentTab?.(actions.activeDocumentTabId); } },
          { commandId: 'editor.file.brand-kits', humanOnly: true, label: 'Brand Kits…', opensDialog: true, sideEffect: 'view', onSelect: () => { setBrandKitsMounted(true); setBrandKitsOpen(true); } },
        ],
      },
      // Discards the open document with its layers and undo history. It was
      // gated only as a side effect of living in the File menu, whose group
      // rule classifies everything as external; the loss is the point here.
      {
        label: 'Close Photo',
        sideEffect: 'destructive',
        commandId: 'editor.file.close-document',
        disabled: !hasDocument,
        // No literal here: the dispatcher below answers with
        // paletteDisabledReason('File', 'Close Photo'), which is the
        // settled, period-free spelling. The literal was a fourth spelling
        // of the same sentence AND rode on the row even when it was enabled.
        onSelect: () => actions?.closeDocumentTab(actions.activeDocumentTabId),
      },
      // Not "Close All": the Mac app keeps those words for the system's own rows and would refuse the whole menu.
      { commandId: 'editor.file.close-all', humanOnly: true, label: 'Close All Photos', sideEffect: 'destructive', disabled: !hasDocument, onSelect: () => { void closeAllPhotos(peekPublishedCanvasActions); } },
    ],
    // Copy Merged (Edit) is the same action under another name.
    paletteOnly: [
      { label: '-' },
      {
        commandId: 'editor.file.copy-to-clipboard',
        label: 'Copy to Clipboard',
        sideEffect: 'external',
        disabled: !hasDocument,
        onSelect: () => actions?.copyCompositeToClipboard(),
      },
      {
        label: 'Copy to Clipboard at Scale',
        disabled: !hasDocument,
        disabledReason: noDocumentReason,
        children: CLIPBOARD_IMAGE_DOWNSCALES.map((scale) => {
          const percent = clipboardImageScalePercent(scale);
          return {
            commandId: 'editor.file.copy-to-clipboard-at-' + percent.toString() + '-percent',
            label: 'Copy to Clipboard at ' + percent.toString() + '%',
            sideEffect: 'external' as const,
            disabled: !hasDocument,
            onSelect: () => actions?.copyCompositeToClipboard(scale),
          };
        }),
      },
    ],
  };
}
