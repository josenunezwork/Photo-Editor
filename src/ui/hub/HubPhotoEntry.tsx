import { useEffect, useRef, useState, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { ChevronDown, ClipboardPaste, FilePlus2, FolderInput, FolderPlus, Images, Layers } from 'lucide-react';

import { canImportFromPhotos, importFromPhotos, type PersonEvent } from '@/lib/platform/photosLibraryImport';
import { emptyCanvasActionMeta, SAMPLE_QUICK_OPEN_LABEL } from '@/lib/shell/emptyCanvas';
import { clearHubOpenTransitionFrame, setHubOpenTransitionFrame, warmEditorEntry } from '@/lib/shell/hubOpenTransition';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { BUTTON_GHOST, BUTTON_GHOST_LARGE, BUTTON_PRIMARY_LARGE, BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { FIRST_RUN_COPY } from './firstRunCopy';
import { HubSampleProject, HubSampleTile } from './HubSampleProject';
import { readSamplePhotoFile, SAMPLE_PHOTO } from './samplePhoto';
import { PHOTOS_IMPORT_COPY, photosImportNotice, START_SECTION_COPY } from './startSectionCopy';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { useLibraryStore } from '@/state/libraryStore';
import { Spot } from '@/ui/primitives/Spot';

/** Extra content for the More groups: loose buttons join a group's row; `presets` and `samples` sit under their group's row. */
export interface HubMoreGroups {
  projects?: ReactNode;
  blank?: ReactNode;
  presets?: ReactNode;
  catalogue?: ReactNode;
  samples?: ReactNode;
}

export interface HubPhotoEntryProps {
  onOpenFilePicker: () => void;
  prominent?: boolean;
  onPasteImage: () => void;
  onOpenNewDocumentSetup: () => void;
  onNewProject?: () => void;
  /** When given, a quiet folder import sits beside New Canvas… in the drop target. */
  onImportFolderAsProject?: () => void;
  /** When given, the sample row has a project tile; it runs before the sample project is requested. */
  onSampleProject?: () => void;
  /** The person's own recent files and projects. They take the sample row's place, and the samples move into More. */
  recent?: ReactNode;
  /** When given, More holds "Open Sample Document". */
  onCreateSample?: () => void;
  /** More's open state, when the owner remembers it; left out, the entry keeps it for this visit. */
  moreOpen?: boolean;
  onMoreOpenChange?: (open: boolean) => void;
  /** The owner's further starting options, each placed in the More group it belongs to beside this entry's own quiet actions. */
  moreGroups?: HubMoreGroups;
}

/** The More panel's id; the owner's further options render inside it. */
const HUB_ENTRY_MORE_ID = 'empty-start-more-options';
const WARM = { onFocus: warmEditorEntry, onPointerDown: warmEditorEntry, onPointerEnter: warmEditorEntry } as const;

/** One titled group in the More drawer: the heading style Start already uses, a wrapping row, then anything that sits under the row. */
function MoreGroup({ title, children, after }: { title: string; children: ReactNode; after?: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className={`mb-2 ${DIALOG_SECTION_LABEL_CLASS}`}>{title}</h3>
      {/* Pulled left by the ghost padding, so icons sit under the heading and level with the size cards. */}
      <div className="-ml-3 flex flex-wrap items-center gap-1">{children}</div>
      {after}
    </section>
  );
}

/**
 * Start's one door: a drop target with Choose…, New Canvas… and Import Folder…, one row to try a sample (one photo, one project),
 * and everything else under More. Someone with recent files or projects sees those in the sample row's place.
 */
export function HubPhotoEntry({ onOpenFilePicker, onPasteImage, onOpenNewDocumentSetup, onNewProject, onImportFolderAsProject, onSampleProject, onCreateSample, recent, moreOpen, onMoreOpenChange, moreGroups, prominent = true }: HubPhotoEntryProps) {
  const paste = emptyCanvasActionMeta('paste');
  const blank = emptyCanvasActionMeta('new');
  const sampleDocument = emptyCanvasActionMeta('sample');
  const actions = useOptionalCanvasActions();
  const [ownMoreOpen, setOwnMoreOpen] = useState(false);
  const more = moreOpen ?? ownMoreOpen;
  const firstVisit = useLibraryStore(state => state.projects.length === 0) && !recent;
  const column = recent ? 'max-w-none' : 'max-w-[600px]';
  const hasProjectsGroup = onNewProject !== undefined || moreGroups?.projects !== undefined || canImportFromPhotos();
  // Set only by a click that opens the drawer, so a remembered-open first render never scrolls the page.
  const revealOnOpen = useRef(false);
  const drawerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!more || !revealOnOpen.current) return;
    revealOnOpen.current = false;
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    drawerRef.current?.scrollIntoView?.({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  }, [more]);
  const toggleMore = () => {
    revealOnOpen.current = !more;
    setOwnMoreOpen(!more);
    onMoreOpenChange?.(!more);
  };
  // Which sample tile was pressed; it stays so until the editor or Projects takes over, or the open fails.
  const [busyTile, setBusyTile] = useState<'photo' | 'project' | null>(null);
  const opening = useRef(false);
  const openedSample = useRef(false);
  const unmounted = useRef(false);
  const prepared = useRef<Promise<File> | null>(null);
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      const pending = prepared.current;
      prepared.current = null;
      if (!pending || openedSample.current) return;
      void pending.then(async (file) => {
        const { releaseWarmedImageOpen } = await import('@/lib/image/open');
        releaseWarmedImageOpen(file);
      }).catch(() => undefined);
    };
  }, []);
  // The sample photo is fetched on pointer intent and opened only after a click.
  const prepareSamplePhoto = (): Promise<File> => {
    warmEditorEntry();
    if (prepared.current) return prepared.current;
    const pending = (async () => {
      const file = await readSamplePhotoFile();
      if (!unmounted.current) {
        const { warmImageOpen } = await import('@/lib/image/open');
        if (!unmounted.current) warmImageOpen(file);
      }
      return file;
    })();
    prepared.current = pending;
    void pending.catch(() => {
      if (prepared.current === pending) prepared.current = null;
    });
    return pending;
  };
  const openSamplePhoto = async (button: HTMLButtonElement) => {
    if (!actions || opening.current || busyTile) return;
    opening.current = true;
    setBusyTile('photo');
    try {
      const file = await prepareSamplePhoto();
      openedSample.current = true;
      setHubOpenTransitionFrame({ src: SAMPLE_PHOTO.url, width: SAMPLE_PHOTO.width, height: SAMPLE_PHOTO.height });
      const result = await actions.openFileByMode(file, 'open');
      if (result && !result.opened) {
        openedSample.current = false;
        clearHubOpenTransitionFrame();
      }
    } catch {
      openedSample.current = false;
      clearHubOpenTransitionFrame();
      actions.showToast(START_SECTION_COPY.sampleFailure, 'error');
    } finally {
      opening.current = false;
      setBusyTile(null);
      // A failed open leaves the person on the Hub: keep the keyboard on the sample they chose.
      const focused = document.activeElement;
      if (button.isConnected && (focused === null || focused === document.body)) button.focus();
    }
  };
  // Desktop app only: the picks open in the editor the way a drop does; `trigger` is the person's click.
  const importPhotos = (trigger: PersonEvent) => {
    void importFromPhotos(trigger).then((result) => {
      const notice = photosImportNotice(result.status);
      if (notice) actions?.showToast(notice, result.status === 'not-taken' ? 'info' : 'error');
    });
  };
  const sampleTiles = (
    <div className="grid grid-cols-2 gap-5">
      <HubSampleTile blocked={!actions || busyTile === 'project'} busy={busyTile === 'photo'} busyLabel={FIRST_RUN_COPY.samplePhotoOpening}
        hint={FIRST_RUN_COPY.samplePhotoHint} kind="photo" label={FIRST_RUN_COPY.samplePhoto}
        button={{
          onClick: (event) => void openSamplePhoto(event.currentTarget),
          onFocus: () => void prepareSamplePhoto(), onPointerDown: () => void prepareSamplePhoto(), onPointerEnter: () => void prepareSamplePhoto(),
        }}
        picture={<img alt="" className="h-full w-full object-cover" draggable={false} height={SAMPLE_PHOTO.height} src={SAMPLE_PHOTO.url} width={SAMPLE_PHOTO.width} />} />
      {onSampleProject ? (
        <HubSampleProject beforeRequest={onSampleProject} blocked={busyTile === 'photo'} variant="tile"
          onBusyChange={(busy) => setBusyTile(busy ? 'project' : null)} />
      ) : null}
    </div>
  );
  return (
    <div className={recent ? 'pb-8 pt-4' : 'py-8 [@media(max-height:760px)]:py-5 [@media(min-height:840px)]:pt-12'} data-hub-photo-entry="welcome">
      {/* Someone new gets one centred column: the promise, a tall door and two samples. Someone with work of their own
          gets the page's full width: the door as one line, then their pictures. More follows the column in use. */}
      {firstVisit ? <p className="mb-5 text-center text-[15px] font-medium text-primary [@media(max-height:760px)]:mb-3" data-start-promise="true">{FIRST_RUN_COPY.promise}</p> : null}
      <div className={clsx('mx-auto flex items-center rounded-panel border border-dashed border-control', column, recent
        ? 'flex-wrap gap-x-4 gap-y-3 py-3 pl-4 pr-5'
        : 'flex-col px-6 py-9 text-center [@media(max-height:760px)]:py-5')} data-hub-drop-hint="true">
        <Spot name="photoDrop" size={recent ? 64 : 120} />
        <div className={recent ? 'min-w-[200px] flex-1' : 'mt-3'}>
          <h2 className={clsx('font-semibold leading-tight text-primary', recent ? 'text-[15px]' : 'text-[20px]')}>{FIRST_RUN_COPY.dropHere}</h2>
          <p className={clsx('text-secondary [text-wrap:balance]', recent ? 'mt-0.5 text-[12px]' : 'mt-1.5 text-[13px]')}>{FIRST_RUN_COPY.dropDetail}</p>
        </div>
        <div className={clsx('flex flex-wrap items-center gap-2', !recent && 'mt-5 justify-center')}>
          <Tooltip content={FIRST_RUN_COPY.chooseHint} side="bottom">
            <button className={prominent ? BUTTON_PRIMARY_LARGE : BUTTON_SECONDARY_LARGE} data-hub-card="door" data-start-primary="choose" onClick={onOpenFilePicker} type="button" {...WARM}>
              {FIRST_RUN_COPY.choose}
            </button>
          </Tooltip>
          <Tooltip content={blank.tooltip} side="bottom">
            <button aria-label={blank.ariaLabel} className={BUTTON_SECONDARY_LARGE} data-start-new-canvas="true" onClick={onOpenNewDocumentSetup} type="button" {...WARM}>
              <FilePlus2 aria-hidden="true" className="h-3.5 w-3.5" /><span>{blank.label}</span>
            </button>
          </Tooltip>
          {onImportFolderAsProject ? (
            <Tooltip content={START_SECTION_COPY.importFolderHint} side="bottom">
              <button className={BUTTON_GHOST_LARGE} data-start-import-folder="true" onClick={onImportFolderAsProject} type="button">
                <FolderInput aria-hidden="true" className="h-3.5 w-3.5" /><span>{START_SECTION_COPY.importFolderAsProject}</span>
              </button>
            </Tooltip>
          ) : null}
        </div>
      </div>

      {recent ? <div className="mt-6 space-y-7">{recent}</div> : (
        <section aria-label={FIRST_RUN_COPY.sampleRow} className={`mx-auto mt-7 ${column}`} data-start-sample-row="true">
          <h3 className={`mb-3 ${DIALOG_SECTION_LABEL_CLASS}`}>{FIRST_RUN_COPY.sampleRow}</h3>
          {sampleTiles}
        </section>
      )}
      <p aria-label={FIRST_RUN_COPY.sampleRow} aria-live="polite" className="sr-only" role="status">{busyTile === 'photo' ? START_SECTION_COPY.sampleLoading : busyTile === 'project' ? FIRST_RUN_COPY.trySamplesBusy : ''}</p>

      <div className={`mx-auto ${column}`} data-start-more-seat="true"><button aria-controls={HUB_ENTRY_MORE_ID} aria-expanded={more}
        className="btn btn-ghost focus-ring mo-press -ml-1 mt-5 inline-flex min-h-7 items-center gap-1.5 rounded px-1 py-1.5 text-[12px] text-secondary [@media(pointer:coarse)]:min-h-11 font-medium transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
        data-start-more="true" onClick={toggleMore} type="button">
        <span>{FIRST_RUN_COPY.more}</span>
        <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform duration-150 ease-pro motion-reduce:transition-none ${more ? 'rotate-180' : ''}`} />
      </button></div>
      <div className={more ? `mx-auto mt-3 ${column} motion-safe:animate-fade-in` : 'hidden'} id={HUB_ENTRY_MORE_ID} ref={drawerRef}>
        <div className="mb-3 space-y-5" data-start-more-actions="true">
          {hasProjectsGroup ? (
            <MoreGroup title={FIRST_RUN_COPY.groupProjects}>
              {more ? <>
                {onNewProject ? (
                  <Tooltip content={START_SECTION_COPY.projectsDescription} side="bottom">
                    <button className={BUTTON_GHOST} data-start-new-project="true" onClick={onNewProject} type="button">
                      <FolderPlus aria-hidden="true" className="h-3.5 w-3.5" /><span>{START_SECTION_COPY.newProject}</span>
                    </button>
                  </Tooltip>
                ) : null}
                {canImportFromPhotos() ? (
                  <Tooltip content={PHOTOS_IMPORT_COPY.tooltip} side="bottom">
                    <button className={BUTTON_GHOST} data-start-import-photos="true" onClick={(event) => importPhotos(event.nativeEvent)} type="button" {...WARM}>
                      <Images aria-hidden="true" className="h-3.5 w-3.5" /><span>{PHOTOS_IMPORT_COPY.label}</span>
                    </button>
                  </Tooltip>
                ) : null}
              </> : null}
              {moreGroups?.projects}
            </MoreGroup>
          ) : null}
          <MoreGroup title={FIRST_RUN_COPY.groupBlankCanvas} after={moreGroups?.presets}>
            {more ? (
              <Tooltip content={paste.tooltip} side="bottom">
                <button aria-label={paste.ariaLabel} className={BUTTON_GHOST} onClick={onPasteImage} type="button" {...WARM}>
                  <ClipboardPaste aria-hidden="true" className="h-3.5 w-3.5" /><span>{paste.label}</span>
                </button>
              </Tooltip>
            ) : null}
            {moreGroups?.blank}
          </MoreGroup>
          {moreGroups?.catalogue ? <MoreGroup title={FIRST_RUN_COPY.groupCatalogueTools}>{moreGroups.catalogue}</MoreGroup> : null}
          {onCreateSample || moreGroups?.samples || recent ? (
            <MoreGroup title={FIRST_RUN_COPY.groupSamples} after={<>{more && recent ? <div className="mt-2 max-w-[480px]">{sampleTiles}</div> : null}{moreGroups?.samples}</>}>
              {more && onCreateSample ? (
                <Tooltip content={sampleDocument.tooltip} side="bottom">
                  <button aria-label={sampleDocument.ariaLabel} className={BUTTON_GHOST} onClick={onCreateSample} type="button" {...WARM}>
                    <Layers aria-hidden="true" className="h-3.5 w-3.5" /><span>{SAMPLE_QUICK_OPEN_LABEL}</span>
                  </button>
                </Tooltip>
              ) : null}
            </MoreGroup>
          ) : null}
        </div>
      </div>
    </div>
  );
}
