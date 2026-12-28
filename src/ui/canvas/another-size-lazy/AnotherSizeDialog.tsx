import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { Check, Proportions } from 'lucide-react';

import type { Compositor } from '@/engine/Compositor';
import type { FrameSize, Rgb } from '@/lib/document/canvasFrame';
import { MAX_DOCUMENT_TABS } from '@/lib/document/documentTabLimit';
import type { GroundFit } from '@/lib/document/sameInAnotherSize';
import { linkToGive, type SizeInHand } from '@/lib/document/sizeNews';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { useAnotherSizeDialog } from '@/lib/shell/anotherSizeState';
import { dimensionText } from '@/lib/shell/copyFormat';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { createId, type Layer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { NEW_WORK_OPEN_OPTIONS } from '@/ui/canvas/hooks/documentIoContracts';
import { SizeFields } from '@/ui/dialogs/SizeOnlyDialog';
import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';
import { Dialog, ToggleGroup } from '@/ui/primitives';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { fileInSize, lookAtPicture, pictureInSize, placementShare, readPreviewPixels, readSourcePixelCache, type PictureInHand } from './anotherSize';
import { ANOTHER_SIZE_COPY as COPY } from './copy';
import { printsOf, readPrints } from './pixelPrints';

/** `dpi` is for a size that is printed; the others keep the picture's own. */
interface NamedSize extends FrameSize { readonly name: string; readonly dpi?: number }

const SIZES: readonly NamedSize[] = [
  { name: 'Square', width: 1080, height: 1080 }, { name: 'Portrait', width: 1080, height: 1350 },
  { name: 'Story', width: 1080, height: 1920 }, { name: 'Banner', width: 1600, height: 600 },
  { name: 'Wide', width: 1920, height: 1080 }, { name: 'Postcard', width: 1800, height: 1200, dpi: 300 },
  { name: 'Letter', width: 2550, height: 3300, dpi: 300 }, { name: 'A4', width: 2480, height: 3508, dpi: 300 },
];
const PREVIEW = { width: 132, height: 116 };
const PREVIEW_SHARP = 2;
const close = (): void => { useAnotherSizeDialog.setState({ open: false }); };
/** Ten seconds in all. */
const LOOK_TRIES = 40, LOOK_AGAIN_MS = 250;
const FACE_WAIT_MS = 1500;

interface Preview { readonly url: string; readonly fill: Rgb | null; readonly place: string }

function previewPlace(picture: PictureInHand, size: FrameSize, fit: GroundFit): string {
  const share = fit === 'cover' ? placementShare(picture, size, fit).toFixed(4) : '0.5000';
  const calm = picture.look?.calm;
  const flags = `${fit === 'cover' && picture.look && picture.keep ? '|k' : ''}${calm?.hasFindings ? '|s' : ''}${calm?.faces || calm?.people ? '|f' : ''}`;
  return `${share}${flags}`;
}

/** The picture as it will be, drawn small. The layout is all proportions, so a small canvas shows the large one. */
async function previewIn(compositor: Compositor, picture: PictureInHand, size: FrameSize, fit: GroundFit, signal: AbortSignal): Promise<Preview | null> {
  const scale = PREVIEW_SHARP * Math.min(PREVIEW.width / size.width, PREVIEW.height / size.height);
  const small = { width: Math.max(8, Math.round(size.width * scale)), height: Math.max(8, Math.round(size.height * scale)) };
  const made = pictureInSize(picture, small, fit), { fill } = made;
  const pixels = await readPreviewPixels(compositor, picture, made, signal);
  if (!pixels || signal.aborted) return null;
  const canvas = globalThis.document.createElement('canvas');
  canvas.width = pixels.width; canvas.height = pixels.height;
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
  return { url: canvas.toDataURL(), fill, place: previewPlace(picture, size, fit) };
}

function SizeCard({ chosen, disabled, onPick, pickRef, preview, size }: {
  chosen: boolean; disabled: boolean; onPick: () => void; pickRef?: RefObject<HTMLButtonElement>; preview: Preview | null | undefined; size: NamedSize;
}) {
  const ratio = size.width / size.height;
  return (
    <button aria-label={COPY.card(size.name, size.width, size.height) + (preview === null ? `, ${COPY.noPreview}` : '')} aria-pressed={chosen} className={'relative flex min-w-0 flex-col items-center rounded-floating px-1 pb-1.5 pt-2 [@media(min-height:760px)]:pb-2 [@media(min-height:760px)]:pt-2.5 ' + choiceCard(chosen)}
      data-dialog-choice="" disabled={disabled} onClick={onPick} ref={pickRef} type="button">
      <span aria-hidden="true" className="grid h-[94px] w-full place-items-center [--preview-h:94px] [@media(min-height:760px)]:h-[116px] [@media(min-height:760px)]:[--preview-h:116px]">
        <span className={'block max-h-full overflow-hidden rounded-[2px] shadow-[0_0_0_1px_var(--control-edge)] ' + (preview && !preview.fill ? 'checkerboard' : 'bg-control-fill-hover')}
          style={{ aspectRatio: `${size.width.toString()} / ${size.height.toString()}`, width: `max(3px, min(${PREVIEW.width.toString()}px, calc(var(--preview-h) * ${ratio.toString()})))`, maxWidth: '100%', minHeight: 3, ...(preview?.fill ? { background: `rgb(${preview.fill.join(' ')})` } : {}) }}>
          {preview ? <img alt="" className="block h-full w-full" data-size-preview={size.name} draggable={false} src={preview.url} /> : null}
          {preview === null ? <span className="grid h-full place-items-center px-1 text-center text-[11px] leading-4 text-secondary">{COPY.noPreview}</span> : null}
        </span>
      </span>
      <span className="mt-1 max-w-full truncate text-[12px] font-medium leading-4 text-primary [@media(min-height:760px)]:mt-1.5">{size.name}</span>
      <span className="numeric whitespace-nowrap text-[11px] leading-4 text-secondary">{dimensionText(size.width, size.height)}</span>
      {chosen ? <span aria-hidden="true" className="absolute right-1.5 top-1.5 grid h-4 w-4 place-items-center rounded-full bg-accent text-on-accent"><Check size={11} strokeWidth={3} /></span> : null}
    </button>
  );
}

function AnotherSizeBody({ firstRef, formId, onState }: {
  firstRef: RefObject<HTMLButtonElement>; formId: string; onState: (state: { chosen: number; status: string | null }) => void;
}) {
  const actions = useCanvasActions();
  const [source] = useState(() => useEditorStore.getState().document!);
  const [{ fitInto }] = useState(() => useAnotherSizeDialog.getState());
  const [picture, setPicture] = useState<PictureInHand | null>(null);
  const [fit, setFit] = useState<GroundFit | null>(fitInto && 'whole');
  const [chosen, setChosen] = useState<readonly string[]>(fitInto ? [COPY.own] : []);
  const [own, setOwn] = useState<FrameSize>(fitInto ?? { width: 1200, height: 628 });
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [unseen, setUnseen] = useState(false);
  const [previews, setPreviews] = useState<ReadonlyMap<string, Preview | null>>(new Map());
  const sizes: readonly NamedSize[] = [
    ...SIZES.filter(({ height, width }) => width !== source.width || height !== source.height), { name: COPY.own, ...own }];
  // An even or graded ground is stretched whatever was asked for: there is nothing in it to cut off.
  const ground = picture && !picture.photoGround ? 'stretch' : fit ?? picture?.startFit ?? 'cover';
  const keyOf = (size: NamedSize) => [size.name, size.width, size.height, ground].join();
  const wanted = sizes.map(keyOf).join('|');
  const left = useRef(false);
  const makeAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      makeAbort.current?.abort();
      makeAbort.current = null;
    };
  }, []);
  useEffect(() => { onState({ chosen: chosen.length, status }); }, [chosen.length, onState, status]);

  useEffect(() => {
    const stop = new AbortController();
    void (async () => {
      // A tab that has just come to the front is still loading its layers, and cannot be read until it has.
      for (let tries = 0; tries < LOOK_TRIES && !stop.signal.aborted; tries += 1) {
        const compositor = shopReadyPort()?.renderer();
        const seen = compositor && await lookAtPicture(compositor, source, stop.signal, {
          waitFacesMs: fitInto ? 0 : FACE_WAIT_MS,
        }).catch(() => null);
        if (stop.signal.aborted) return;
        if (seen) {
          setPicture(seen);
          void seen.settle?.then((updated) => { if (!stop.signal.aborted) setPicture(updated); });
          return;
        }
        await new Promise((resolve) => { setTimeout(resolve, LOOK_AGAIN_MS); });
      }
      if (!stop.signal.aborted) setUnseen(true);
    })();
    return () => stop.abort();
  }, [fitInto, source]);

  useEffect(() => {
    const compositor = shopReadyPort()?.renderer();
    if (!picture || !compositor || status) return undefined;
    const stop = new AbortController();
    void (async () => {
      for (const size of sizes) {
        if (stop.signal.aborted) return;
        const key = keyOf(size);
        const existing = previews.get(key);
        if (existing === null || (existing && existing.place === previewPlace(picture, size, ground))) continue;
        const preview = await previewIn(compositor, picture, size, ground, stop.signal).catch(() => null);
        if (!stop.signal.aborted) setPreviews((now) => new Map([...now, [key, preview]]));
      }
    })();
    return () => stop.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `wanted` names every size and the ground; a preview that arrives must not start the round again.
  }, [picture, wanted, status]);

  const make = async () => {
    const compositor = shopReadyPort()?.renderer();
    const { activeTabId, tabs } = useDocumentTabsStore.getState();
    const picked = sizes.filter(({ name }) => chosen.includes(name));
    if (!compositor || !actions || !activeTabId || picked.length === 0 || status) return;
    if (shopReadyPort()?.editIsActive()) { setProblem(COPY.busy); return; }
    if (tabs.length + picked.length > MAX_DOCUMENT_TABS) { setProblem(COPY.noRoom(MAX_DOCUMENT_TABS - tabs.length)); return; }
    setProblem(null);
    const title = (tabs.find(({ id }) => id === activeTabId)?.title ?? source.name).replace(/\.[a-z0-9]{2,8}$/i, '');
    const taken = new Set(tabs.map((tab) => tab.title));
    const files: File[] = [];
    let at = picked[0]!.name;
    const stop = new AbortController();
    makeAbort.current = stop;
    try {
      setStatus(COPY.looking);
      await awaitPendingFullResolutionUpgrade(source.id);
      if (left.current || stop.signal.aborted) return;
      const live = useEditorStore.getState().document!;
      const needsPlacement = (picture?.photoGround ?? false) && (fit ?? picture?.startFit ?? 'cover') === 'cover';
      const seen = picture?.document === live ? (needsPlacement && picture.settle ? await picture.settle : picture) : await lookAtPicture(compositor, live, stop.signal);
      if (left.current || stop.signal.aborted) return;
      if (!seen) throw new Error('The picture could not be read.');
      const cache = await readSourcePixelCache(compositor, live, activeTabId, stop.signal);
      if (left.current || stop.signal.aborted) return;
      await readPrints(compositor, live.layers, stop.signal);
      if (left.current || stop.signal.aborted) return;
      const pixels = (layer: Layer) => printsOf(compositor, layer);
      const from: SizeInHand = { document: live, link: linkToGive(live, pixels, { family: createId('family'), size: createId('size') }), pixels };
      // All of them are read before the first tab opens, which takes the picture's pixels out of the renderer.
      for (const [index, size] of picked.entries()) {
        at = size.name;
        setStatus(COPY.making(size.name, index + 1, picked.length));
        await new Promise((resolve) => { setTimeout(resolve, 0); });
        if (left.current || stop.signal.aborted) return;
        const label = size.name === COPY.own ? dimensionText(size.width, size.height, '').trim() : size.name;
        let name = `${title} ${label}`;
        for (let copy = 2; taken.has(name); copy += 1) name = `${title} ${label} ${copy.toString()}`;
        taken.add(name);
        files.push(await fileInSize(compositor, activeTabId, seen, size, seen.photoGround ? fit ?? seen.startFit : 'stretch', name, from, cache));
        if (left.current || stop.signal.aborted) return;
      }
      const store = useEditorStore.getState();
      if (store.document === live) store.linkSizes(activeTabId, from.link, store.savedProjectName !== null || actions.canSaveCurrentDocumentInHub?.());
    } catch {
      if (left.current || stop.signal.aborted) return;
      setStatus(null);
      setProblem(COPY.failed(at));
      return;
    } finally {
      if (makeAbort.current === stop) makeAbort.current = null;
    }
    close();
    for (const file of files) {
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      if (!(await actions.openFileByMode(file, 'open', NEW_WORK_OPEN_OPTIONS)).opened) return;
      // Each is drawn before the next one opens: a picture opened over one that is still being drawn shows up in stripes.
      await useEditorStore.getState().resourceBridge?.whenPhotoDrawn?.();
    }
  };

  const pick = (name: string) => { setProblem(null); setChosen((now) => (now.includes(name) ? now.filter((entry) => entry !== name) : [...now, name])); };
  const card = (size: NamedSize, index: number) => (
    <SizeCard chosen={chosen.includes(size.name)} disabled={status !== null} key={size.name} onPick={() => pick(size.name)} pickRef={index === 0 ? firstRef : undefined}
      preview={unseen ? null : previews.get(keyOf(size))} size={size} />
  );
  return (
    <form className="space-y-4" id={formId} onSubmit={(event) => { event.preventDefault(); void make(); }}>
      <p className="text-[12px] leading-4 text-secondary">{COPY.hint}</p>
      <div aria-label={COPY.sizes} className="grid grid-cols-4 gap-2" role="group">{sizes.slice(0, -1).map(card)}</div>
      <div className="grid grid-cols-4 items-center gap-2">
        {card(sizes.at(-1)!, -1)}
        <div className="col-span-3 space-y-3 pl-3">
          <SizeFields height={own.height} notice={notice} onHeightChange={(height) => { setOwn({ ...own, height }); if (height !== own.height && !chosen.includes(COPY.own)) pick(COPY.own); }} onNoticeChange={setNotice}
            onWidthChange={(width) => { setOwn({ ...own, width }); if (width !== own.width && !chosen.includes(COPY.own)) pick(COPY.own); }} width={own.width} />
          {picture?.photoGround ? (
            <div className="flex items-center gap-3">
              <span className="text-[12px] text-secondary">{COPY.photo}</span>
              <ToggleGroup items={[{ label: COPY.cover, value: 'cover' }, { label: COPY.whole, value: 'whole' }]} label={COPY.photo}
                onValueChange={(value) => setFit(value as GroundFit)} value={ground} />
            </div>
          ) : null}
        </div>
      </div>
      {problem ? <p className="text-[12px] leading-4 text-danger" role="alert">{problem}</p> : null}
    </form>
  );
}

export function AnotherSizeDialog() {
  const open = useAnotherSizeDialog((state) => state.open);
  const formId = useId();
  const visit = useDialogVisit(open);
  const firstRef = useRef<HTMLButtonElement>(null);
  const [{ chosen, status }, setState] = useState<{ chosen: number; status: string | null }>({ chosen: 0, status: null });
  const sourceSize = useEditorStore((state) => (state.document ? dimensionText(state.document.width, state.document.height) : ''));
  return (
    <Dialog
      footer={(
        <>
          <span aria-live="polite" className="mr-auto self-center text-[12px] text-secondary">{status}</span>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={close} type="button">Cancel</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={chosen === 0 || status !== null} form={formId} title={chosen === 0 ? COPY.none : undefined} type="submit">{COPY.make(chosen)}</button>
        </>
      )}
      icon={Proportions}
      initialFocusRef={firstRef as RefObject<HTMLElement>}
      onOpenChange={(next) => { if (!next) close(); }}
      open={open}
      subtitle={sourceSize}
      surfaceWidthClass="w-[min(680px,calc(100vw-24px))]"
      title={COPY.title}
      tone="tool"
    >
      {open ? <AnotherSizeBody firstRef={firstRef} formId={formId} key={visit} onState={setState} /> : null}
    </Dialog>
  );
}
