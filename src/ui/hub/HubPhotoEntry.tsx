import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { clsx } from 'clsx';
import { Ellipsis } from 'lucide-react';

import { canImportFromPhotos, importFromPhotos, type PersonEvent } from '@/lib/platform/photosLibraryImport';
import { emptyCanvasActionMeta, SAMPLE_QUICK_OPEN_LABEL } from '@/lib/shell/emptyCanvas';
import { shortcutDisplayLabel } from '@/lib/shell/shortcutLabels';
import { clearHubOpenTransitionFrame, setHubOpenTransitionFrame, warmEditorEntry } from '@/lib/shell/hubOpenTransition';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { ImportFolder, NewCanvas, OpenPhoto, Paste } from '@/ui/icons/glyphs/file';
import { AllLayers, NewGroup } from '@/ui/icons/glyphs/layer';
import { Dropdown, type DropdownItem } from '@/ui/primitives/Dropdown';
import { BUTTON_GHOST_LARGE, BUTTON_PRIMARY_LARGE, BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { FIRST_RUN_COPY } from './firstRunCopy';
import { HubSampleProject, HubSampleTile, useSampleProject } from './HubSampleProject';
import { readSamplePhotoFile, SAMPLE_PHOTO } from './samplePhoto';
import { PHOTOS_IMPORT_COPY, photosImportNotice, START_SECTION_COPY } from './startSectionCopy';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { useLibraryStore } from '@/state/libraryStore';
import { StartMoon } from './StartMoon';
import { WhatsNewLine } from '@/ui/whatsNew/WhatsNewLine';

/** The owner's further ways to start, each placed beside this entry's own rows in the More menu. */
export interface HubMoreItems {
  blank?: readonly DropdownItem[];
  catalogue?: readonly DropdownItem[];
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
  moreItems?: HubMoreItems;
}

const WARM = { onFocus: warmEditorEntry, onPointerDown: warmEditorEntry, onPointerEnter: warmEditorEntry } as const;
const GLYPH = 'h-4 w-4';
const SEPARATOR: DropdownItem = { label: '-' };

/**
 * Start's one door: a drop target with Choose…, New Canvas… and Import Folder…, one row to try a sample (one photo, one project),
 * and everything else in one menu at the end of the door's row. Someone with recent files or projects sees those in the sample row's place.
 */
export function HubPhotoEntry({ onOpenFilePicker, onPasteImage, onOpenNewDocumentSetup, onNewProject, onImportFolderAsProject, onSampleProject, onCreateSample, recent, moreItems, prominent = true }: HubPhotoEntryProps) {
  const paste = emptyCanvasActionMeta('paste');
  const blank = emptyCanvasActionMeta('new');
  const actions = useOptionalCanvasActions();
  const firstVisit = useLibraryStore(state => state.projects.length === 0) && !recent;
  const column = recent ? 'max-w-none' : 'max-w-[37.5rem]';
  // Which sample tile was pressed; it stays so until the editor or Projects takes over, or the open fails.
  const [busyTile, setBusyTile] = useState<'photo' | 'project' | null>(null);
  // Which sample tile's files could not be read, until a tile is pressed again.
  const [unreadTile, setUnreadTile] = useState<'photo' | 'project' | null>(null);
  const press = (tile: 'photo' | 'project') => { setUnreadTile(null); setBusyTile(tile); };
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
  const openSamplePhoto = async (button?: HTMLButtonElement) => {
    if (!actions || opening.current || busyTile) return;
    opening.current = true;
    press('photo');
    let read = false;
    try {
      const file = await prepareSamplePhoto();
      read = true;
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
      // The tile has a line of its own to say it in; a row in More has none.
      if (button && !read) setUnreadTile('photo'); else actions.showToast(START_SECTION_COPY.sampleFailure, 'error');
    } finally {
      opening.current = false;
      setBusyTile(null);
      // A failed open leaves the person on the Hub: keep the keyboard on the sample they chose.
      const focused = document.activeElement;
      if (button?.isConnected && (focused === null || focused === document.body)) button.focus();
    }
  };
  // Radix selects a menu row with an event of its own, and Import from Photos answers only a person's: the trusted
  // click, key or pointer release behind the choice is kept until its task ends. The menu's portal bubbles to the wrapper.
  const personEvent = useRef<Event | null>(null);
  const notePersonEvent = ({ nativeEvent }: SyntheticEvent) => {
    if (!nativeEvent.isTrusted) return;
    personEvent.current = nativeEvent;
    setTimeout(() => { if (personEvent.current === nativeEvent) personEvent.current = null; }, 0);
  };
  const sampleProject = useSampleProject({ beforeRequest: () => onSampleProject?.(), blocked: busyTile === 'photo', onBusyChange: busy => setBusyTile(busy ? 'project' : null) });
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
        hint={FIRST_RUN_COPY.samplePhotoHint} kind="photo" label={FIRST_RUN_COPY.samplePhoto} unread={unreadTile === 'photo'}
        button={{
          onClick: (event) => void openSamplePhoto(event.currentTarget),
          onFocus: () => void prepareSamplePhoto(), onPointerDown: () => void prepareSamplePhoto(), onPointerEnter: () => void prepareSamplePhoto(),
        }}
        picture={<img alt="" className="h-full w-full object-cover" draggable={false} height={SAMPLE_PHOTO.height} src={SAMPLE_PHOTO.url} width={SAMPLE_PHOTO.width} />} />
      {onSampleProject ? (
        <HubSampleProject beforeRequest={onSampleProject} blocked={busyTile === 'photo'} unread={unreadTile === 'project'} variant="tile"
          onBusyChange={(busy) => { if (busy) press('project'); else setBusyTile(null); }} onUnread={() => setUnreadTile('project')} />
      ) : null}
    </div>
  );
  const openSampleDocument: DropdownItem | null = onCreateSample
    ? { icon: <AllLayers className={GLYPH} />, label: SAMPLE_QUICK_OPEN_LABEL, onSelect: onCreateSample } : null;
  const groups: DropdownItem[][] = [
    [
      ...(onNewProject ? [{ icon: <NewGroup className={GLYPH} />, label: START_SECTION_COPY.newProject, opensDialog: true, onSelect: onNewProject }] : []),
      ...(canImportFromPhotos() ? [{ icon: <OpenPhoto className={GLYPH} />, label: PHOTOS_IMPORT_COPY.label, opensDialog: true,
        onSelect: () => { if (personEvent.current) importPhotos(personEvent.current); } }] : []),
    ],
    [
      { icon: <Paste className={GLYPH} />, label: paste.label, shortcut: shortcutDisplayLabel('Cmd+V'), onSelect: onPasteImage },
      ...(moreItems?.blank ?? []),
    ],
    [...(moreItems?.catalogue ?? [])],
    // The two samples are pictures on a first visit; once a person's own work has their place, they are here.
    recent ? [{ icon: <AllLayers className={GLYPH} />, label: FIRST_RUN_COPY.groupSamples, children: [
      { label: FIRST_RUN_COPY.openSamplePhoto, disabled: !actions, onSelect: () => void openSamplePhoto() },
      ...(onSampleProject ? [{ label: FIRST_RUN_COPY.openSampleProject, onSelect: () => void sampleProject.start() }] : []),
      ...(openSampleDocument ? [{ ...openSampleDocument, icon: undefined }] : []),
    ] }] : openSampleDocument ? [openSampleDocument] : [],
  ];
  const moreRows = groups.filter(group => group.length > 0).flatMap((group, index) => index === 0 ? group : [SEPARATOR, ...group]);
  return (
    <div className={recent ? 'pb-8 pt-4' : 'py-8 [@media(max-height:760px)]:py-5 [@media(min-height:840px)]:pt-12'} data-hub-photo-entry="welcome">
      {/* Someone new gets one centred column: the promise, a tall door and two samples. Someone with work of their own
          gets the page's full width: the door as one line, then their pictures. */}
      {firstVisit ? <p className="mb-5 text-center text-[15px] font-medium text-primary [@media(max-height:760px)]:mb-3" data-start-promise="true">{FIRST_RUN_COPY.promise}</p> : null}
      <div className={clsx('mx-auto flex items-center rounded-panel border border-dashed border-control', column, recent
        ? 'flex-wrap gap-x-4 gap-y-3 py-3 pl-4 pr-5'
        : 'flex-col px-6 py-9 text-center [@media(max-height:760px)]:py-5')} data-hub-drop-hint="true">
        <StartMoon size={recent ? 56 : 116} />
        <div className={recent ? 'min-w-[200px] flex-1' : 'mt-3'}>
          <h2 className={clsx('font-semibold leading-tight text-primary', recent ? 'text-[15px]' : 'text-[20px]')}>{FIRST_RUN_COPY.dropHere}</h2>
          <p className={clsx('text-secondary [text-wrap:balance]', recent ? 'mt-0.5 text-[12px]' : 'mt-1.5 text-[13px]')}>{FIRST_RUN_COPY.dropDetail}</p>
          <p className={clsx('text-secondary [text-wrap:balance]', recent ? 'text-[12px]' : 'text-[13px]')}>{FIRST_RUN_COPY.chooseDetail}</p>
        </div>
        <div className={clsx('flex flex-wrap items-center gap-2', !recent && 'mt-5 justify-center')}>
          <Tooltip content={FIRST_RUN_COPY.chooseHint} side="bottom">
            <button className={prominent ? BUTTON_PRIMARY_LARGE : BUTTON_SECONDARY_LARGE} data-hub-card="door" data-start-primary="choose" onClick={onOpenFilePicker} type="button" {...WARM}>
              <OpenPhoto className={GLYPH} />{FIRST_RUN_COPY.choose}
            </button>
          </Tooltip>
          <Tooltip content={blank.tooltip} side="bottom">
            <button aria-label={blank.ariaLabel} className={BUTTON_GHOST_LARGE} data-start-new-canvas="true" onClick={onOpenNewDocumentSetup} type="button" {...WARM}>
              <NewCanvas className={GLYPH} /><span>{blank.label}</span>
            </button>
          </Tooltip>
          {onImportFolderAsProject ? (
            <Tooltip content={START_SECTION_COPY.importFolderHint} side="bottom">
              <button className={BUTTON_GHOST_LARGE} data-start-import-folder="true" onClick={onImportFolderAsProject} type="button">
                <ImportFolder className={GLYPH} /><span>{START_SECTION_COPY.importFolderAsProject}</span>
              </button>
            </Tooltip>
          ) : null}
          <span className="inline-flex" onClickCapture={notePersonEvent} onKeyDownCapture={notePersonEvent} onPointerUpCapture={notePersonEvent}>
            <Dropdown align="end" items={moreRows} trigger={
              <button aria-label={FIRST_RUN_COPY.more} className={`${BUTTON_GHOST_LARGE} w-8 !px-0 [@media(pointer:coarse)]:w-11`} data-start-more="true" type="button" {...WARM}>
                <Ellipsis aria-hidden="true" className={GLYPH} />
              </button>
            } triggerTooltip={FIRST_RUN_COPY.more} />
          </span>
        </div>
      </div>

      <div className={clsx('mx-auto mt-1 flex justify-end', column)}><WhatsNewLine /></div>
      {recent ? <div className="mt-6 space-y-7">{recent}</div> : (
        <section aria-label={FIRST_RUN_COPY.sampleRow} className={`mx-auto mt-7 ${column}`} data-start-sample-row="true">
          <h3 className={`mb-3 ${DIALOG_SECTION_LABEL_CLASS}`}>{FIRST_RUN_COPY.sampleRow}</h3>
          {sampleTiles}
        </section>
      )}
      <p aria-label={FIRST_RUN_COPY.sampleRow} aria-live="polite" className="sr-only" role="status">{busyTile === 'photo' ? START_SECTION_COPY.sampleLoading : busyTile === 'project' ? FIRST_RUN_COPY.trySamplesBusy : unreadTile ? FIRST_RUN_COPY.sampleNeedsConnection : ''}</p>
    </div>
  );
}
