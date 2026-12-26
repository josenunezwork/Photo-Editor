import { useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type MouseEvent, type RefObject } from 'react';
import { ArrowLeft, ImagePlus } from 'lucide-react';

import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { askForPutBehindFinder, usePutBehindFinderAsk, type PutBehindFinderAsk } from '@/lib/shell/putBehindRequest';
import { altKeyName } from '@/lib/shell/shortcutLabels';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { canvasCursor } from '@/ui/canvas/cursors/canvasCursors';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { fileOpenFailure } from '@/ui/canvas/hooks/documentOpenFailure';
import { lookAhead, type PressPoint } from '@/ui/canvas/put-behind-lazy/thingInPicture';
import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_ICON, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { Switch } from '@/ui/primitives/Switch';

import { addThing } from './addThing';
import { chosenShape, drawPick, photoPicture } from './drawPick';
import { openPhotoFile, openPhotoTab, type OtherPhoto } from './otherPhoto';
import { createThingPick, type ThingPick } from './pickThing';

const PHOTO_ACCEPT = 'image/*,.avif,.heic,.heif,.hif,.tif,.tiff';
/** The largest photo that is read whole, on its long side. */
const LONGEST = 8192;

const COPY = {
  title: 'Add from Another Photo',
  openPhotos: 'Open photos',
  drop: 'Drop a photo here',
  choose: 'Choose Photo…',
  opening: 'Opening the photo…',
  unreadable: (name: string) => `“${name}” could not be opened. Choose another photo.`,
  back: 'Back',
  photo: 'The other photo',
  click: 'Click what you want to take.',
  finding: 'Finding it…',
  more: `Click to add more. ${altKeyName()}-click takes away.`,
  nothing: 'Nothing stands out there. Click the middle of it.',
  shadow: 'Shadow on the ground',
  cancel: 'Cancel',
  add: 'Add',
  adding: 'Adding…',
  failed: 'It could not be added. Try again.',
  added: 'Added. Drag it into place, then choose Match Again in Adjust.',
} as const;

/** After Not Now the question stays away until the page is loaded again; a click then takes what the photo's colors suggest. */
let finderDeclined = false;

/** The photo things are taken from. Kept beside React's state, so that closing the window lets go of it at once. */
interface Held {
  readonly closing: AbortController;
  readonly look: OffscreenCanvas;
  readonly photo: OtherPhoto;
  readonly pick: ThingPick;
  shape: OffscreenCanvas | null;
}

export interface AddFromPhotoDialogProps { readonly onOpenChange: (open: boolean) => void; readonly open: boolean }

/** Layer ▸ Add from Another Photo…: choose a photo, click a thing in it, and it stands in the open one. */
export function AddFromPhotoDialog(props: AddFromPhotoDialogProps) {
  return <AddFromPhotoWindow key={useDialogVisit(props.open)} {...props} />;
}

function AddFromPhotoWindow({ onOpenChange, open }: AddFromPhotoDialogProps) {
  const actions = useCanvasActions(), asking = usePutBehindFinderAsk() !== null;
  const [photo, setPhoto] = useState<Pick<OtherPhoto, 'height' | 'name' | 'width'> | null>(null);
  const [busy, setBusy] = useState<'opening' | 'adding' | null>(null);
  const [looking, setLooking] = useState<PressPoint | null>(null);
  const [chosen, setChosen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [shadow, setShadow] = useState(true);
  const [away, setAway] = useState(false);
  const held = useRef<Held | null>(null), opening = useRef<AbortController | null>(null);
  const sheet = useRef<HTMLCanvasElement>(null), stage = useRef<HTMLDivElement>(null);
  const chooseButton = useRef<HTMLButtonElement>(null), addButton = useRef<HTMLButtonElement>(null), files = useRef<HTMLInputElement>(null);

  const letGo = useCallback(() => {
    opening.current?.abort();
    held.current?.closing.abort();
    opening.current = held.current = null;
    askForPutBehindFinder(null);
  }, []);
  useEffect(() => letGo, [letGo]);
  const close = () => { letGo(); onOpenChange(false); };
  const back = () => { letGo(); setPhoto(null); setProblem(null); setLooking(null); };

  const paint = useCallback(() => {
    if (held.current && sheet.current && sheet.current.width > 0) drawPick(sheet.current, held.current.look, held.current.shape, window.devicePixelRatio);
  }, []);
  useLayoutEffect(() => {
    const node = stage.current;
    if (!node || !photo) return;
    const fits = new ResizeObserver(() => {
      const canvas = sheet.current, scale = Math.min(node.clientWidth / photo.width, node.clientHeight / photo.height), density = window.devicePixelRatio;
      if (!canvas || scale <= 0) return;
      canvas.width = Math.round(photo.width * scale * density);
      canvas.height = Math.round(photo.height * scale * density);
      canvas.style.width = `${canvas.width / density}px`;
      canvas.style.height = `${canvas.height / density}px`;
      paint();
    });
    fits.observe(node);
    return () => fits.disconnect();
  }, [paint, photo]);
  useEffect(() => {
    const watch = (event: KeyboardEvent) => setAway(event.altKey);
    window.addEventListener('keydown', watch);
    window.addEventListener('keyup', watch);
    return () => { window.removeEventListener('keydown', watch); window.removeEventListener('keyup', watch); };
  }, []);
  // Return adds, as soon as there is something to add.
  useEffect(() => { if (chosen && !looking) addButton.current?.focus({ preventScroll: true }); }, [chosen, looking]);

  const take = async (name: string, read: (signal: AbortSignal) => Promise<OtherPhoto | null>) => {
    letGo();
    const closing = opening.current = new AbortController(), { signal } = closing;
    setBusy('opening');
    setProblem(null);
    setLooking(null);
    try {
      const other = await read(signal);
      if (!other) throw new Error('The canvas had no time to draw the photo.');
      if (signal.aborted) return;
      const { height, width } = other;
      const work: Held = held.current = {
        closing, photo: other, look: photoPicture(other.look), shape: null,
        pick: createThingPick(other, (mark) => { work.shape = mark && chosenShape(mark, width, height); setChosen(mark !== null); paint(); }, signal),
      };
      setChosen(false);
      setPhoto({ height, name: other.name, width });
      void lookAhead(other, signal);
    } catch (error) {
      if (signal.aborted) return;
      setPhoto(null);
      setProblem(fileOpenFailure(error, COPY.unreadable(name), name));
    } finally {
      if (!signal.aborted) setBusy(null);
    }
  };
  const takeFile = (file: File | undefined) => {
    const longest = Math.min(LONGEST, useEditorStore.getState().resourceBridge?.maxTextureSize ?? LONGEST);
    if (file) void take(file.name, (signal) => openPhotoFile(file, longest, signal));
  };
  const takeTab = (tab: DocumentTabSession) => {
    if (actions) void take(tab.displayTitle ?? tab.title, (signal) => openPhotoTab(tab, actions, signal));
  };

  const look = async (point: PressPoint, less: boolean) => {
    const work = held.current, over = stage.current;
    if (!work || !over) return;
    askForPutBehindFinder(null);
    setProblem(null);
    setLooking(point);
    const ask = (now: Pick<PutBehindFinderAsk, 'progress' | 'stage'>) => askForPutBehindFinder({
      ...now, over,
      onDownload: () => { void look(point, less); },
      onStop: () => { finderDeclined = true; void look(point, less); },
    });
    // A finder that is on this device already reports every byte as loaded at once: nothing is downloaded then.
    let downloads = false;
    const answer = await work.pick.click(point, less, {
      guess: finderDeclined,
      onDownload: (progress) => {
        downloads ||= progress.loaded < progress.total;
        if (downloads) ask({ stage: 'downloading', progress });
      },
    }).catch(() => ({ found: false, finder: 'cannot-run' } as const));
    if (!answer) return;
    askForPutBehindFinder(null);
    setLooking(null);
    if (answer.found) return;
    setProblem(COPY.nothing);
    if (answer.finder !== 'used' && answer.finder !== 'cannot-run' && !finderDeclined) ask({ stage: answer.finder === 'not-here' ? 'ask' : answer.finder });
  };
  const click = ({ altKey, currentTarget, nativeEvent: { offsetX, offsetY } }: MouseEvent<HTMLCanvasElement>) => {
    if (!photo || busy) return;
    const at = (offset: number, shown: number, size: number) => Math.min(size - 1, Math.max(0, (offset / shown) * size));
    void look({ x: at(offsetX, currentTarget.clientWidth, photo.width), y: at(offsetY, currentTarget.clientHeight, photo.height) }, altKey && chosen);
  };

  const add = async () => {
    const work = held.current, before = useEditorStore.getState();
    if (!work || busy) return;
    const { closing: { signal }, photo: { cut: cutOut, name, origin }, pick } = work;
    setBusy('adding');
    setProblem(null);
    const added = await pick.chosen().then((mark) => mark && cutOut(mark)).then((cut) => cut !== null && addThing({ cut, name, origin, shadow }, signal)).catch(() => false);
    if (signal.aborted) return;
    setBusy(null);
    if (!added) { setProblem(COPY.failed); return; }
    useEditorStore.getState().setActiveTool('transform');
    showDocumentEditSuccess(actions?.showToast, COPY.added, before);
    close();
  };

  const drop = {
    onDragOver: (event: DragEvent) => { event.preventDefault(); },
    onDrop: (event: DragEvent) => { event.preventDefault(); if (busy !== 'adding') takeFile(event.dataTransfer.files[0]); },
  };
  return (
    <Dialog
      footer={<>
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={close} type="button">{COPY.cancel}</button>
        <button className={DIALOG_SUBMIT_BUTTON_CLASS} data-add-from-photo-submit="" disabled={!photo || !chosen} ref={addButton} type="button" {...busyRefusal(busy !== null, () => { void add(); })}>
          <SteadyLabel busy={busy === 'adding'} rest={COPY.add} working={COPY.adding} />
        </button>
      </>}
      icon={ImagePlus}
      initialFocusRef={chooseButton}
      onOpenChange={(next) => { if (!next) close(); }}
      open={open}
      returnFocusTarget={() => window.document.getElementById('canvas-workspace')}
      subtitle={photo?.name}
      surfaceWidthClass={DIALOG_WIDTH_XL}
      title={COPY.title}
      titleLeading={photo ? <button aria-label={COPY.back} className={BUTTON_ICON} onClick={back} title={COPY.back} type="button"><ArrowLeft aria-hidden="true" className="h-4 w-4" /></button> : undefined}
    >
      <div className="flex h-[min(600px,calc(100vh-200px))] flex-col gap-3" {...drop}>
        {photo ? <>
          <div className="relative grid min-h-0 flex-1 place-items-center overflow-hidden rounded-floating bg-control-fill" data-add-from-photo-stage="" ref={stage}>
            <div className="relative">
              <canvas
                aria-label={COPY.photo} className="block" onClick={click} ref={sheet} role="img"
                style={{ cursor: canvasCursor(!chosen ? 'cursor-crosshair' : away ? 'cursor-select-subtract' : 'cursor-select-add', { tool: 'marquee' }) }}
              />
              {looking ? <span aria-hidden="true" className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgb(18_18_24/0.75)]"
                style={{ left: `${(looking.x / photo.width) * 100}%`, top: `${(looking.y / photo.height) * 100}%` }} /> : null}
            </div>
          </div>
          <div className="flex min-h-7 items-center justify-between gap-4">
            <p className="flex min-w-0 items-center gap-2 text-[12px] leading-4 text-secondary" role="status">
              {asking ? null : looking || busy === 'opening' ? <><BusyMark size={14} />{looking ? COPY.finding : COPY.opening}</> : problem ?? (chosen ? COPY.more : COPY.click)}
            </p>
            <Switch checked={shadow} className="shrink-0" data-add-from-photo-shadow="" label={COPY.shadow} onChange={(event) => { setShadow(event.target.checked); }} />
          </div>
        </> : <ChoosePhoto busy={busy === 'opening'} chooseRef={chooseButton} onChoose={() => files.current?.click()} onTab={takeTab} problem={problem} />}
        <input accept={PHOTO_ACCEPT} aria-label={COPY.choose} className="hidden" data-add-from-photo-input="" onChange={(event) => { takeFile(event.target.files?.[0]); event.target.value = ''; }} ref={files} tabIndex={-1} type="file" />
      </div>
    </Dialog>
  );
}

interface ChoosePhotoProps {
  readonly busy: boolean;
  readonly chooseRef: RefObject<HTMLButtonElement>;
  readonly onChoose: () => void;
  readonly onTab: (tab: DocumentTabSession) => void;
  readonly problem: string | null;
}

/** The photos that are open besides this one, and a place to drop one. */
function ChoosePhoto({ busy, chooseRef, onChoose, onTab, problem }: ChoosePhotoProps) {
  const activeTabId = useDocumentTabsStore((state) => state.activeTabId), tabs = useDocumentTabsStore((state) => state.tabs);
  const others = tabs.filter(({ id, session }) => id !== activeTabId && session?.document);
  // The button is away while a photo opens and in the second step.
  useEffect(() => { if (!busy) chooseRef.current?.focus({ preventScroll: true }); }, [busy, chooseRef]);
  return <>
    {others.length > 0 ? <section className="space-y-2">
      <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.openPhotos}</h3>
      <div className="-m-1 grid max-h-[292px] grid-cols-5 gap-3 overflow-y-auto p-1">
        {others.map((tab) => {
          const name = tab.displayTitle ?? tab.title;
          return <button className="focus-ring mo-press min-w-0 rounded text-left" data-add-from-photo-tab={tab.id} key={tab.id} onClick={() => onTab(tab)} title={name} type="button">
            <span className="block aspect-[4/3] overflow-hidden rounded bg-control-fill">
              {tab.preview ? <img alt="" className="block h-full w-full object-cover" draggable={false} src={tab.preview} /> : null}
            </span>
            <span className="mt-1.5 block truncate text-[11px] leading-4 text-secondary">{name}</span>
          </button>;
        })}
      </div>
    </section> : null}
    <div className="flex min-h-[180px] flex-1 flex-col items-center justify-center gap-3 rounded-floating bg-control-fill px-6 text-center text-[13px] text-secondary shadow-[inset_0_0_0_1px_var(--control-hairline)]">
      {busy ? <p className="flex items-center gap-2" role="status"><BusyMark size={16} />{COPY.opening}</p> : <>
        <p role={problem ? 'alert' : undefined}>{problem ?? COPY.drop}</p>
        <button className={BUTTON_SECONDARY} onClick={onChoose} ref={chooseRef} type="button">{COPY.choose}</button>
      </>}
    </div>
  </>;
}
