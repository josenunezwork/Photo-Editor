import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { useStore } from 'zustand';

import { openDocumentTabs } from '@/lib/document/documentTabLabels';
import { formatExportBytes } from '@/lib/export/exportByteText';
import { downloadBlob } from '@/lib/export/exportFormats';
import { saveToFolder } from '@/lib/export/convertPhotos/convertDelivery';
import { carriesCameraData, CONVERT_DEFAULTS, convertPlan, pdfBytes, type ConvertSettings } from '@/lib/export/convertPhotos/convertPhotosModel';
import { createConvertSession, type PhotoToConvert } from '@/lib/export/convertPhotos/convertSession';
import { storedZipBlob } from '@/lib/export/storedZip';
import { aiMarkChoice } from '@/lib/layer/aiMark';
import { isFsAccessAbort, supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { countNoun } from '@/lib/shell/copyFormat';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { readDroppedPhotos, type DroppedPhotos } from '@/ui/dialogs/convertPhotosState';
import { INITIAL_EXPORT_BYTE_LIMIT_DRAFT, parseExportByteLimit } from '@/ui/dialogs/exportByteLimitModel';
import { QUIET_LINK_CLASS } from '@/ui/dialogs/exportPreviewStatus';
import { LEAVE_QUESTION_COPY, useLeaveQuestion } from '@/ui/dialogs/useLeaveQuestion';
import { ConvertPhotos } from '@/ui/icons/glyphs/file';
import { BUTTON_PRIMARY_LARGE, BUTTON_SECONDARY, BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { Dialog } from '@/ui/primitives/Dialog';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { PhotoArches } from '@/ui/primitives/PhotoArches';
import { WaitRows } from '@/ui/primitives/Waiting';

import { ConvertCompare } from './ConvertCompare';
import { convertedFiles, convertedNames } from './convertedFiles';
import { CONVERT_PHOTOS_COPY as COPY } from './convertPhotosCopy';
import { ConvertPhotoRow } from './ConvertPhotoRow';
import { ConvertSettingsRail } from './ConvertSettingsRail';
import { PHOTO_FILES, readChosenPhotos, readDroppedPhotoFiles, type ReadPhotos } from './readPhotos';

const sum = (sizes: readonly number[]) => sizes.reduce((total, size) => total + size, 0);

/** A change of the settings is followed once the hand rests. */
const FOLLOW_MS = 400;

/** Last settings chosen in this session, so reopening starts where the person left off. */
let lastConvertSettings: ConvertSettings = CONVERT_DEFAULTS;
let lastConvertLimit = INITIAL_EXPORT_BYTE_LIMIT_DRAFT;

interface Saving { readonly stop: AbortController; readonly saved: number; readonly total: number }
interface OpenReading { readonly stop: AbortController; readonly current: number; readonly total: number }

/**
 * Many photos to another format or size at once. There is no Convert button: the photos are made as the settings stand,
 * and made again when those change, so the list always shows the files that Save would give.
 */
export function ConvertPhotosDialog({ dropped, onClose }: { readonly dropped?: DroppedPhotos; readonly onClose: () => void }) {
  const [session] = useState(() => createConvertSession());
  const photos = useSyncExternalStore(session.subscribe, session.photos);
  const [settings, setSettings] = useState(lastConvertSettings);
  const [limit, setLimit] = useState(lastConvertLimit);
  const [readingDrops, setReadingDrops] = useState(dropped !== undefined ? 1 : 0);
  const [openReading, setOpenReading] = useState<OpenReading | null>(null);
  const reading = readingDrops > 0 || openReading !== null;
  const [note, setNote] = useState('');
  const [addedTabIds, setAddedTabIds] = useState<ReadonlySet<string>>(() => new Set());
  const actions = useCanvasActions();
  const tabs = useDocumentTabsStore((state) => state.tabs);
  const activeTabId = useDocumentTabsStore((state) => state.activeTabId);
  const activeDocument = useEditorStore((state) => state.document);
  const openTabs = useMemo(() => openDocumentTabs(tabs, activeTabId, activeDocument), [tabs, activeTabId, activeDocument]);
  const remainingOpenTabs = useMemo(() => openTabs.filter((tab) => !addedTabIds.has(tab.tabId)), [openTabs, addedTabIds]);
  const openReadRef = useRef<AbortController | null>(null);
  const tabByFileRef = useRef(new WeakMap<File, string>());
  useEffect(() => () => { openReadRef.current?.abort(); openReadRef.current = null; }, []);
  const [dragging, setDragging] = useState(false);
  const [lookedAt, setLookedAt] = useState<number | null>(null);
  const [saving, setSaving] = useState<Saving | null>(null);
  const [allSaved, setAllSaved] = useState(false);
  const [receipt, setReceipt] = useState('');
  const [receiptIsError, setReceiptIsError] = useState(false);
  const clearReceipt = () => { setReceipt(''); setReceiptIsError(false); setAllSaved(false); };
  const aiMark = useStore(aiMarkChoice, (choice) => choice.on);
  const picker = useRef<HTMLInputElement>(null);
  /** Where the keyboard starts: Choose Photos, or the format once there are photos. */
  const start = useRef<HTMLElement | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const locked = saving !== null;

  const { maxBytes, error: limitError } = parseExportByteLimit(limit);
  useEffect(() => {
    lastConvertSettings = settings;
    if (limitError === null) lastConvertLimit = limit;
  }, [limit, limitError, settings]);
  const plan = convertPlan({ ...settings, maxBytes }, photos.length, aiMark);
  const planKey = JSON.stringify(plan);
  useEffect(() => {
    const timer = window.setTimeout(() => session.follow(JSON.parse(planKey) as typeof plan), FOLLOW_MS);
    return () => window.clearTimeout(timer);
  }, [planKey, session]);
  useEffect(() => () => session.close(), [session]);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const add = useCallback((read: ReadPhotos) => {
    session.add(read.photos);
    setNote(read.note);
    setReceipt('');
    setReceiptIsError(false);
    setAllSaved(false);
  }, [session]);

  const take = useCallback((drop: DroppedPhotos) => {
    let live = true;
    setReadingDrops((count) => count + 1);
    void readDroppedPhotoFiles(drop).then((read) => {
      if (!live) return;
      add(read);
      setReadingDrops((count) => Math.max(0, count - 1));
    }, () => {
      if (!live) return;
      setReadingDrops((count) => Math.max(0, count - 1));
    });
    return () => { live = false; };
  }, [add]);
  useEffect(() => dropped && take(dropped), [dropped, take]);

  const addOpenPhotos = useCallback(() => {
    const readPhotos = actions?.photoLayouts?.readPhotos;
    if (!readPhotos || remainingOpenTabs.length === 0 || reading || locked) return;
    openReadRef.current?.abort();
    const controller = new AbortController();
    openReadRef.current = controller;
    const toRead = remainingOpenTabs;
    setNote('');
    setOpenReading({ stop: controller, current: 1, total: toRead.length });
    void (async () => {
      const missedNames: string[] = [];
      let addedCount = 0;
      try {
        // Read open tabs one at a time so each file maps directly to its tab, streams into the list with progress, and can stop cleanly.
        for (const [index, tab] of toRead.entries()) {
          if (controller.signal.aborted) break;
          setOpenReading({ stop: controller, current: index + 1, total: toRead.length });
          try {
            const { files } = await readPhotos([tab.tabId], controller.signal);
            if (controller.signal.aborted) break;
            const raw = files[0];
            if (raw) {
              const normalized = new File([raw], `${tab.title}.png`, {
                type: raw.type || 'image/png',
                lastModified: raw.lastModified,
              });
              tabByFileRef.current.set(normalized, tab.tabId);
              setAddedTabIds((prev) => {
                if (prev.has(tab.tabId)) return prev;
                const next = new Set(prev);
                next.add(tab.tabId);
                return next;
              });
              addedCount += 1;
              add({ photos: [normalized], note: missedNames.length > 0 ? COPY.leftOut(missedNames) : '' });
            } else {
              missedNames.push(tab.title);
              setNote(COPY.leftOut(missedNames));
            }
          } catch {
            if (controller.signal.aborted) break;
            missedNames.push(tab.title);
            setNote(COPY.leftOut(missedNames));
          }
        }
        if (controller.signal.aborted && openReadRef.current === controller) {
          setNote(COPY.stoppedReading(addedCount, toRead.length));
        }
      } finally {
        if (openReadRef.current === controller) {
          openReadRef.current = null;
          setOpenReading(null);
        }
      }
    })();
  }, [actions, add, locked, reading, remainingOpenTabs]);

  // Nothing else can be reached while the window is open, so photos let go anywhere are for it. The page would open them.
  const dropBlocked = locked || openReading !== null;
  useEffect(() => {
    const over = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      if (dropBlocked) event.dataTransfer.dropEffect = 'none';
      else setDragging(true);
    };
    const leave = (event: DragEvent) => { if (event.relatedTarget === null) setDragging(false); };
    const drop = (event: DragEvent) => {
      setDragging(false);
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      if (!dropBlocked) take(readDroppedPhotos(event.dataTransfer));
    };
    window.addEventListener('dragenter', over, true);
    window.addEventListener('dragover', over, true);
    window.addEventListener('dragleave', leave, true);
    window.addEventListener('drop', drop, true);
    return () => {
      window.removeEventListener('dragenter', over, true);
      window.removeEventListener('dragover', over, true);
      window.removeEventListener('dragleave', leave, true);
      window.removeEventListener('drop', drop, true);
    };
  }, [dropBlocked, take]);

  // A photo that cannot be read gets no file, so no name either.
  const readable = photos.filter((photo) => !photo.failure);
  const { format, names: naming, ending, numbered } = settings;
  // Told apart by the names alone, so they are not worked out again for each photo that is done. No file name holds a slash.
  const fileNames = readable.map((photo) => photo.file.name).join('/');
  const names = useMemo(() => convertedNames(fileNames.split('/'), { format, names: naming, ending, numbered }), [fileNames, format, naming, ending, numbered]);
  const onePdf = format === 'pdf' && settings.onePdf;
  const nameOf = new Map(onePdf ? [] : readable.map((photo, index) => [photo.id, names[index]!]));
  const bytesOf = ({ made }: PhotoToConvert) => made && (format === 'pdf' && !onePdf ? pdfBytes(made.file.size, 1) : made.file.size);

  const change = (next: Partial<ConvertSettings>) => { setSettings((now) => ({ ...now, ...next })); clearReceipt(); };
  const look = useCallback((id: number | null) => { session.lookAt(id); setLookedAt(id); }, [session]);
  const rowButton = (id: number | undefined) => list.current?.querySelector<HTMLElement>(`[data-convert-look="${String(id)}"]`);
  const back = () => {
    const from = lookedAt!;
    look(null);
    requestAnimationFrame(() => rowButton(from)?.focus());
  };
  const remove = useCallback((id: number) => {
    const all = session.photos();
    const at = all.findIndex((photo) => photo.id === id);
    const removedTabId = at >= 0 ? tabByFileRef.current.get(all[at]!.file) : undefined;
    const next = all[at + 1] ?? all[at - 1];
    session.remove(id);
    if (removedTabId) {
      setAddedTabIds((prev) => {
        if (!prev.has(removedTabId)) return prev;
        const copy = new Set(prev);
        copy.delete(removedTabId);
        return copy;
      });
    }
    setReceipt('');
    setReceiptIsError(false);
    // The button that was pressed is gone.
    list.current?.querySelector<HTMLElement>(`[data-convert-look="${String(next?.id)}"]`)?.focus();
  }, [session]);

  const done = photos.filter((photo) => photo.settled).length;
  const unread = photos.filter((photo) => photo.failure).length;
  const made = photos.filter((photo) => photo.made);
  const settled = done === photos.length;
  const isOpenTabPhoto = (photo: PhotoToConvert) => tabByFileRef.current.has(photo.file);
  const allFromOpenTabs = photos.length > 0 && photos.every(isOpenTabPhoto);
  const hasDiskPhotos = photos.some((photo) => !isOpenTabPhoto(photo));
  const madeHasOpenTabs = made.some(isOpenTabPhoto);
  const mixedCameraMissing = !allFromOpenTabs && settings.keepCameraData && carriesCameraData(format);
  const before = sum(made.map((photo) => photo.file.size));
  const after = onePdf ? pdfBytes(sum(made.map((photo) => photo.made!.file.size)), made.length) : sum(made.map((photo) => bytesOf(photo)!));

  const save = async (kind: 'folder' | 'file') => {
    if (saving || openReading) return;
    const stop = new AbortController();
    running.current = stop;
    let saved = 0;
    let total = 0;
    let folder: FileSystemDirectoryHandle | null = null;
    setSaving({ stop, saved, total });
    try {
      // Before anything else: a folder can only be asked for within the click itself.
      folder = kind === 'folder' ? await window.showDirectoryPicker!({ mode: 'readwrite' }) : null;
      setReceipt('');
      setReceiptIsError(false);
      session.follow(plan);
      await session.answers(stop.signal);
      const ready = session.photos().flatMap((photo) => photo.made ? [{ file: photo.file, made: photo.made }] : []);
      const files = stop.signal.aborted || ready.length === 0 ? [] : await convertedFiles(ready, settings);
      total = files.length;
      if (folder) {
        setSaving({ stop, saved, total });
        const result = await saveToFolder(folder, files, stop.signal, (count) => { saved = count; setSaving({ stop, saved, total }); });
        if (result.stopped || stop.signal.aborted) {
          setReceipt(COPY.stopped(result.saved, total));
        } else if (result.failed > 0) {
          setReceipt(COPY.folderRefused(folder.name, result.saved, total));
          setReceiptIsError(true);
        } else if (result.saved > 0) {
          setReceipt(COPY.savedTo(result.saved, folder.name));
          if (result.saved === total && session.photos().every((photo) => !photo.failure)) setAllSaved(true);
        } else {
          setReceipt(COPY.nothing);
        }
        return;
      } else if (total > 0) {
        const failed = COPY.failed(0, total);
        const zip = total === 1 ? null : await storedZipBlob(files, () => !stop.signal.aborted, { writeFailed: failed, fileNameTooLong: failed });
        const file = total === 1 ? files[0]! : zip && { name: COPY.zipName, blob: zip };
        if (file && !stop.signal.aborted) {
          downloadBlob(file.blob, file.name);
          setReceipt(COPY.saved(file.name));
          if (session.photos().every((photo) => !photo.failure)) setAllSaved(true);
          return;
        }
      }
      setReceipt(stop.signal.aborted ? COPY.stopped(saved, total) : COPY.nothing);
    } catch (error) {
      if (!isFsAccessAbort(error)) {
        setReceipt(kind === 'folder' ? COPY.folderRefused(folder?.name ?? '', saved, total) : COPY.failed(saved, total));
        setReceiptIsError(true);
      }
    } finally {
      setSaving(null);
    }
  };

  const shownAt = lookedAt === null ? -1 : readable.findIndex((photo) => photo.id === lookedAt);
  const shown = readable[shownAt];
  const step = (to: PhotoToConvert | undefined) => to ? () => look(to.id) : null;
  const choose = () => picker.current?.click();
  const single = onePdf || photos.length === 1 || (settled ? made : readable).length === 1;
  const nothing = settled && made.length === 0;
  const toFolder = supportsDirectoryPicker() && !single;

  const footer = <>
    <div className="mr-auto min-w-0 flex-1">
      {openReading ? <div className="flex items-center gap-3">
        <p className="numeric shrink-0 text-[13px] tabular-nums text-primary" role="status">{COPY.readingOpen(openReading.current, openReading.total)}</p>
        <div className="min-w-0 max-w-80 flex-1"><PhotoArches done={Math.max(0, openReading.current - 1)} failed={0} total={openReading.total} /></div>
      </div> : !settled ? <div className="flex items-center gap-3">
        <p className="numeric shrink-0 text-[13px] tabular-nums text-primary">{COPY.progress(done, photos.length)}</p>
        <div className="min-w-0 max-w-80 flex-1"><PhotoArches done={done} failed={unread} total={photos.length} /></div>
      </div> : <p className="flex min-w-0 items-baseline gap-3" role="status">
        {made.length > 0 && !receiptIsError ? <span className="numeric shrink-0 text-[15px] font-semibold tabular-nums text-primary">{madeHasOpenTabs ? formatExportBytes(after) : COPY.total(before, after)}</span> : null}
        {!saving && !receipt && unread > 0 ? <button className={QUIET_LINK_CLASS} onClick={() => {
          look(null);
          requestAnimationFrame(() => list.current?.querySelector('[data-convert-photo="failed"]')?.scrollIntoView({ block: 'center' }));
        }} type="button">{COPY.unread(unread)}</button>
          : <span className={receiptIsError && !saving ? 'min-w-0 text-[12px] leading-4 text-primary' : 'min-w-0 truncate text-[12px] text-secondary'} title={saving ? undefined : receipt || undefined}>{saving ? toFolder && saving.total > 0 ? COPY.saving(saving.saved, saving.total) : COPY.packing : receipt}</span>}
      </p>}
    </div>
    {openReading ? <button className={BUTTON_SECONDARY_LARGE} onClick={() => openReading.stop.abort()} type="button">{COPY.stop}</button>
      : saving ? <button className={BUTTON_SECONDARY_LARGE} onClick={() => saving.stop.abort()} type="button">{COPY.stop}</button> : <>
      <button className={toFolder ? BUTTON_SECONDARY_LARGE : BUTTON_PRIMARY_LARGE} type="button"
        {...busyRefusal(nothing, () => { void save('file'); }, nothing ? COPY.nothing : undefined)}>{single ? format === 'pdf' ? COPY.savePdf : COPY.savePhoto : COPY.zip}</button>
      {toFolder ? <button className={BUTTON_PRIMARY_LARGE} type="button" {...busyRefusal(nothing, () => { void save('folder'); }, nothing ? COPY.nothing : undefined)}>{COPY.folder}</button> : null}
    </>}
  </>;

  const leave = useLeaveQuestion({
    open: true,
    hasWork: photos.length > 0 && !allSaved && !saving && !openReading,
    title: LEAVE_QUESTION_COPY.saveTitle,
    body: LEAVE_QUESTION_COPY.body([countNoun(photos.length, 'photo')]),
    onLeave: onClose,
  });

  return <><Dialog dismissable={photos.length === 0 && !openReading} escapeDismissable={!shown && !saving && !openReading} footer={photos.length > 0 || openReading !== null ? footer : undefined} icon={ConvertPhotos} initialFocusRef={start as RefObject<HTMLElement>}
    onOpenChange={(open) => { if (!open) { if (saving || openReading) onClose(); else leave.ask(); } }} open subtitle={COPY.subtitle} title={COPY.title}
    surfaceClassName="h-[min(760px,92dvh)] [&>div:nth-child(2)]:flex [&>div:nth-child(2)]:flex-1 [&>div:nth-child(2)]:overflow-hidden" surfaceWidthClass="w-[min(1080px,calc(100vw-24px))]">
    <input accept={PHOTO_FILES} aria-label={COPY.choose} hidden multiple onChange={(event) => {
      const chosen = Array.from(event.target.files ?? []);
      event.target.value = '';
      add(readChosenPhotos(chosen));
    }} ref={picker} tabIndex={-1} type="file" />
    <div className="flex min-h-0 min-w-0 flex-1 gap-6" onKeyDown={(event) => {
      // The window itself lets this key pass while a photo is looked at.
      if (event.key === 'Escape' && shown && !escapeBelongsToActiveDraft(event.target)) { event.stopPropagation(); back(); }
    }}>
      {/* A little wider than what is in it, so that nothing drawn around a control is cut off. */}
      <section aria-label={COPY.settings} className={`-mx-2 box-content w-80 shrink-0 overflow-y-auto px-2 pb-2 ${locked ? 'opacity-dim' : ''}`} ref={(rail) => {
        rail?.toggleAttribute('inert', locked);
        if (dropped) start.current = rail?.querySelector<HTMLElement>('[aria-checked="true"]') ?? null;
      }}>
        <ConvertSettingsRail limit={limit} limitInvalid={limitError !== null} onChange={change} onLimitChange={(next) => { setLimit(next); clearReceipt(); }} openTabsOnly={allFromOpenTabs || (photos.length === 0 && openReading !== null)} settings={settings} />
      </section>
      <div className="relative isolate flex min-h-0 min-w-0 flex-1">
        {dragging ? <div aria-hidden="true" className="absolute -inset-2 -z-10 animate-fade-in rounded-floating border-2 border-accent bg-accent-surface" /> : null}
        {shown ? <ConvertCompare bytes={bytesOf(shown)} fromOpenTab={isOpenTabPhoto(shown)} name={nameOf.get(shown.id) ?? shown.file.name} onBack={back} onStep={{ previous: step(readable[shownAt - 1]), next: step(readable[shownAt + 1]) }}
          photo={shown} position={COPY.progress(shownAt + 1, readable.length)} /> : null}
        {/* Hidden, not taken away, while one photo is looked at: the list is found again where it was left. */}
        <section aria-label={COPY.list} className={`${shown ? 'hidden' : 'flex'} min-h-0 min-w-0 flex-1 flex-col`}>
          {photos.length > 0 ? <>
            <div className="flex shrink-0 items-center gap-2 border-b border-hairline pb-2 pl-2">
              <h3 className="text-[13px] font-medium tabular-nums text-primary">{countNoun(photos.length, 'photo')}</h3>
              <p className="min-w-0 flex-1 truncate text-[12px] text-secondary" role="status" title={note}>{openReading ? COPY.readingOpen(openReading.current, openReading.total) : reading ? COPY.reading : note}</p>
              {remainingOpenTabs.length > 0 && actions?.photoLayouts && !openReading ? (
                <button className={BUTTON_SECONDARY} data-convert-add-open="" {...busyRefusal(locked || reading, addOpenPhotos)} type="button">{COPY.addOpen(remainingOpenTabs.length)}</button>
              ) : null}
              <button className={BUTTON_SECONDARY} {...busyRefusal(locked || openReading !== null, choose)} type="button">{COPY.add}</button>
            </div>
            <ul aria-label={COPY.list} className="min-h-0 flex-1 overflow-y-auto" ref={list}>
              {photos.map((photo) => {
                const fromOpenTab = isOpenTabPhoto(photo);
                return <ConvertPhotoRow alignChangeColumn={hasDiskPhotos} bytes={bytesOf(photo)} cameraDataMissing={fromOpenTab && mixedCameraMissing} flat={plan.format === 'jpeg'} fromOpenTab={fromOpenTab} key={photo.id} locked={locked} longEdge={plan.longEdge} maxBytes={maxBytes} name={nameOf.get(photo.id) ?? photo.file.name} onLook={look} onRemove={remove} photo={photo} />;
              })}
            </ul>
          </> : reading ? <WaitRows name={COPY.title} rowClassName="h-12" rows={6} status={openReading ? COPY.readingOpen(openReading.current, openReading.total) : COPY.reading} />
            : <div className={`grid flex-1 place-items-center rounded-floating border border-dashed ${dragging ? 'border-transparent' : 'border-control'}`}>
              <DialogEmptyState action={(
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button className={BUTTON_SECONDARY_LARGE} onClick={choose} ref={(button) => { if (!dropped && !(remainingOpenTabs.length > 0 && actions?.photoLayouts)) start.current = button; }} type="button">{COPY.choose}</button>
                  {remainingOpenTabs.length > 0 && actions?.photoLayouts ? (
                    <button className={BUTTON_PRIMARY_LARGE} data-convert-use-open="" onClick={addOpenPhotos} ref={(button) => { if (!dropped) start.current = button; }} type="button">{COPY.openPhotos(remainingOpenTabs.length)}</button>
                  ) : null}
                </div>
              )} message={note || COPY.drop} spot="photoDrop" />
            </div>}
        </section>
      </div>
    </div>
  </Dialog>{leave.question}</>;
}
