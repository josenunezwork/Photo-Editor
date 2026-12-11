import { ClipboardPaste, FilePlus2, FolderInput, FolderOpen, FolderPlus, Images } from 'lucide-react';

import { canImportFromPhotos, importFromPhotos, type PersonEvent } from '@/lib/platform/photosLibraryImport';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { warmEditorEntry } from '@/lib/shell/hubOpenTransition';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Tooltip } from '@/ui/primitives';
import { FIRST_RUN_COPY } from './firstRunCopy';
import { HubSampleProject } from './HubSampleProject';
import { PHOTOS_IMPORT_COPY, photosImportNotice, START_SECTION_COPY } from './startSectionCopy';

export interface HubPhotoEntryProps {
  onOpenFilePicker: () => void;
  prominent?: boolean;
  onPasteImage: () => void;
  onOpenNewDocumentSetup: () => void;
  onNewProject?: () => void;
  /** When given, the welcome block leads with this folder import and Open File joins the quiet row. */
  onImportFolderAsProject?: () => void;
  /** When given, "Try with Sample Photos" sits beside the folder import; it runs before the sample project is requested. */
  onSampleProject?: () => void;
}

/** The same photo entry on an empty device and above the saved-project grid. */
export function HubPhotoEntry({ onOpenFilePicker, onPasteImage, onOpenNewDocumentSetup, onNewProject, onImportFolderAsProject, onSampleProject, prominent = true }: HubPhotoEntryProps) {
  const open = emptyCanvasActionMeta('open');
  const paste = emptyCanvasActionMeta('paste');
  const blank = emptyCanvasActionMeta('new');
  const folderFirst = Boolean(onImportFolderAsProject);
  const actions = useOptionalCanvasActions();
  // Desktop app only: the picks open in the editor the way a drop does; `trigger` is the person's click.
  const importPhotos = (trigger: PersonEvent) => {
    void importFromPhotos(trigger).then((result) => {
      const notice = photosImportNotice(result.status);
      if (notice) actions?.showToast(notice, result.status === 'not-taken' ? 'info' : 'error');
    });
  };
  return (
    <div className="py-8 [@media(max-height:760px)]:py-5"
      data-hub-drop-hint="true" data-hub-photo-entry="welcome">
      <h2 className="text-[28px] font-semibold leading-tight tracking-tight text-primary">{folderFirst ? START_SECTION_COPY.folderHeadline : START_SECTION_COPY.dropHeadline}</h2>
      <p className="mt-2 text-[13px] leading-5 text-secondary">{folderFirst ? FIRST_RUN_COPY.summary : __AGENT_RUNS__ ? START_SECTION_COPY.description : START_SECTION_COPY.manualDescription}</p>
      {folderFirst ? (
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button className="focus-ring inline-flex h-7 items-center gap-2 rounded bg-action px-4 text-[13px] font-semibold text-white transition-colors hover:bg-action-hover [@media(pointer:coarse)]:h-11" data-start-primary="folder" onClick={onImportFolderAsProject} type="button">
            <FolderInput aria-hidden="true" className="h-4 w-4" /><span>{START_SECTION_COPY.importFolderAsProject}</span>
          </button>
          {onSampleProject ? <HubSampleProject beforeRequest={onSampleProject} /> : null}
        </div>
      ) : null}
      <div className={`flex flex-wrap items-center gap-2 ${folderFirst ? 'mt-3' : 'mt-5'}`}>
        <Tooltip content={open.tooltip} side="bottom">
          <button className={`focus-ring inline-flex h-7 items-center gap-2 rounded px-4 text-[13px] font-semibold transition-colors [@media(pointer:coarse)]:h-11 ${prominent && !folderFirst ? 'bg-action text-white hover:bg-action-hover' : 'bg-[var(--control-fill)] text-primary hover:bg-[var(--control-hover)]'}`} onClick={onOpenFilePicker} onFocus={warmEditorEntry} onPointerDown={warmEditorEntry} onPointerEnter={warmEditorEntry} type="button">
            <FolderOpen aria-hidden="true" className="h-4 w-4" /><span>{open.label}</span>
          </button>
        </Tooltip>
        {canImportFromPhotos() ? (
          <Tooltip content={PHOTOS_IMPORT_COPY.tooltip} side="bottom">
            <button className="focus-ring inline-flex h-7 items-center gap-2 rounded bg-[var(--control-fill)] px-3 text-[12px] font-medium text-primary transition-colors hover:bg-[var(--control-hover)] [@media(pointer:coarse)]:h-11" data-start-import-photos="true" onClick={(event) => importPhotos(event.nativeEvent)} onFocus={warmEditorEntry} onPointerDown={warmEditorEntry} onPointerEnter={warmEditorEntry} type="button">
              <Images aria-hidden="true" className="h-3.5 w-3.5 text-secondary" /><span>{PHOTOS_IMPORT_COPY.label}</span>
            </button>
          </Tooltip>
        ) : null}
        {onNewProject ? (
          <Tooltip content={START_SECTION_COPY.projectsDescription} side="bottom">
            <button className="focus-ring inline-flex h-7 items-center gap-2 rounded bg-[var(--control-fill)] px-3 text-[12px] font-medium text-primary transition-colors hover:bg-[var(--control-hover)] [@media(pointer:coarse)]:h-11" data-start-new-project="true" onClick={onNewProject} type="button">
              <FolderPlus aria-hidden="true" className="h-3.5 w-3.5 text-secondary" /><span>{START_SECTION_COPY.newProject}</span>
            </button>
          </Tooltip>
        ) : null}
        {!folderFirst && onSampleProject ? <HubSampleProject beforeRequest={onSampleProject} /> : null}
        <button aria-label={paste.ariaLabel} className="focus-ring inline-flex h-7 items-center gap-2 rounded px-3 text-[12px] text-secondary hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11" onClick={onPasteImage} onFocus={warmEditorEntry} onPointerDown={warmEditorEntry} onPointerEnter={warmEditorEntry} type="button">
          <ClipboardPaste aria-hidden="true" className="h-3.5 w-3.5" /><span>{paste.label}</span>
        </button>
        <Tooltip content={blank.tooltip} side="bottom">
          <button aria-label={blank.ariaLabel} className="focus-ring inline-flex h-7 items-center gap-2 rounded px-3 text-[12px] text-secondary hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11" onClick={onOpenNewDocumentSetup} onFocus={warmEditorEntry} onPointerDown={warmEditorEntry} onPointerEnter={warmEditorEntry} type="button">
            <FilePlus2 aria-hidden="true" className="h-3.5 w-3.5" /><span>{blank.label}</span>
          </button>
        </Tooltip>
      </div>
      <p className="mt-3 text-[12px] text-muted">{START_SECTION_COPY.dropFormats}</p>
    </div>
  );
}
