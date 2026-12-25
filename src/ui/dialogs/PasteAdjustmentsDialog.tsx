import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { clsx } from 'clsx';

import type { ReadbackPixels } from '@/engine/Compositor';
import { fittedLeftOutText } from '@/lib/effect/fittedSteps';
import { ADJUSTMENT_PARTS, adjustmentPartOf, type AdjustmentPart } from '@/lib/effect/copiedAdjustments';
import type { Document } from '@/model/Document';
import { closePasteAdjustments, useAdjustmentClipboardStore, type CopiedAdjustment, type CopiedAdjustments, type PasteAdjustmentsRequest } from '@/state/adjustmentClipboardStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Adjustment } from '@/ui/icons/glyphs/correct';
import { Checkbox, Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBMIT_REASON_CLASS, DIALOG_WIDTH_LG } from '@/ui/primitives/dialogLayout';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { pasteAdjustments, previewPaste } from './pasteAdjustments';
import { ADJUSTMENT_PART_LABEL, boundReasonText, PASTE_ADJUSTMENTS_COPY as COPY, PASTE_REFUSAL_TEXT, pasteActionLabel } from './pasteAdjustmentsCopy';

/** The longest side of a picture, in device pixels: one photo alone is shown twice as large as a tile of many. */
const PICTURE_EDGE = { alone: 640, tile: 320 } as const;

interface PhotoRow {
  readonly tabId: string;
  readonly name: string;
  readonly isOnScreen: boolean;
  readonly before: Document;
  /** Null when the photo cannot take the paste; `refusal` says why. */
  readonly after: Document | null;
  readonly refusal: string | null;
}

interface PhotoPictures {
  readonly before: ReadbackPixels;
  readonly after: ReadbackPixels | null;
  /** The version `after` shows; another one means the picture is out of date. */
  readonly shows: Document | null;
}

/** Draws the ticked photos one after another, the one on screen first. A picture stays up until its next one is ready. */
function usePastePictures(rows: readonly PhotoRow[], ticked: ReadonlySet<string>, edge: number, draw: CanvasActions['drawPhotoVersions']): ReadonlyMap<string, PhotoPictures | null> {
  const [pictures, setPictures] = useState<ReadonlyMap<string, PhotoPictures | null>>(new Map());
  const held = useRef(pictures);
  useEffect(() => {
    let isOver = false;
    const put = (tabId: string, next: PhotoPictures | null) => {
      held.current = new Map(held.current).set(tabId, next);
      setPictures(held.current);
    };
    void (async () => {
      for (const { after, before, tabId } of [...rows].sort((a, b) => Number(b.isOnScreen) - Number(a.isOnScreen))) {
        const have = held.current.get(tabId);
        if (have && (have.shows === after || !ticked.has(tabId))) continue;
        const drawn = await draw?.(after ? [before, after] : [before], edge).catch(() => null) ?? null;
        if (isOver) return;
        put(tabId, drawn?.[0] ? { before: drawn[0], after: drawn[1] ?? null, shows: after } : null);
      }
    })();
    return () => { isOver = true; };
  }, [draw, edge, rows, ticked]);
  return pictures;
}

function Picture({ isStale, label, pixels }: { isStale: boolean; label: string; pixels: ReadbackPixels | null | undefined }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context || !pixels) return;
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    const image = context.createImageData(pixels.width, pixels.height);
    image.data.set(pixels.data);
    context.putImageData(image, 0, 0);
  }, [pixels]);
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="relative grid aspect-[3/2] place-items-center overflow-hidden rounded bg-inset">
        {pixels ? <canvas className="absolute inset-0 h-full w-full object-contain" ref={canvasRef} /> : null}
        {pixels === null ? <span className="text-[11px] text-secondary">{COPY.noPicture}</span> : null}
        {isStale ? <SkeletonSheen /> : null}
      </span>
      <span className="text-[11px] leading-4 text-secondary">{label}</span>
    </span>
  );
}

function PhotoTile({ isTicked, onToggle, pictures, row }: { isTicked: boolean; onToggle: () => void; pictures: PhotoPictures | null | undefined; row: PhotoRow }) {
  const { after, isOnScreen, name, refusal } = row;
  const isStale = pictures === undefined || (isTicked && pictures !== null && pictures.shows !== after);
  return (
    <li className="flex min-w-0 flex-col" data-paste-photo={row.tabId}>
      {/* The pictures are a larger target for the tick box under them, which is what a keyboard or screen reader uses. */}
      <div aria-hidden="true" className={clsx('grid grid-cols-2 gap-1.5', !isTicked && 'opacity-dim', !refusal && 'cursor-pointer')} onClick={refusal ? undefined : onToggle}>
        <Picture isStale={pictures === undefined} label={COPY.before} pixels={pictures && pictures.before} />
        <Picture isStale={isStale} label={COPY.after} pixels={pictures && (pictures.after ?? pictures.before)} />
      </div>
      <Checkbox checked={isTicked} className="min-w-0" description={refusal ?? (isOnScreen ? COPY.openNow : undefined)} disabled={refusal !== null}
        disabledReason={refusal ?? undefined} label={<span className="block truncate" title={name}>{name}</span>} onChange={onToggle} />
    </li>
  );
}

const namesOf = (items: readonly CopiedAdjustment[]): string => [...new Set(items.map(({ label }) => label))].join(', ');

function toggled<T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
}

function PasteAdjustmentsBody({ copied, onClose, open, request }: { copied: CopiedAdjustments; onClose: () => void; open: boolean; request: PasteAdjustmentsRequest }) {
  const formId = useId();
  const reasonId = useId();
  const submitRef = useRef<HTMLButtonElement>(null);
  const actions = useCanvasActions();
  // The list is the one the dialog opened with: nothing behind it can open or close a photo.
  const [{ activeTabId, others, open: onScreen }] = useState(() => {
    const { activeTabId: active, tabs: all } = useDocumentTabsStore.getState();
    const photos = all.filter(({ session }) => session?.document);
    return { activeTabId: active, open: photos.filter(({ id }) => id === active),
      others: photos.filter(({ id, session }) => session?.document?.id !== copied.documentId && (request.into === 'others' || id !== active)) };
  });
  const [showsOthers, setShowsOthers] = useState(request.into === 'others');
  const tabs = useMemo(() => (request.into === 'others' ? others : showsOthers ? [...onScreen, ...others] : onScreen), [onScreen, others, request, showsOthers]);
  const layerId = request.into === 'this' ? request.layerId : null;
  const [left, setLeft] = useState<ReadonlySet<AdjustmentPart>>(new Set());
  const [added, setAdded] = useState<ReadonlySet<CopiedAdjustment>>(new Set());
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set([...onScreen, ...others].map(({ id }) => id)));

  const free = copied.items.filter(({ bound }) => bound === null);
  const bound = copied.items.filter((item) => item.bound !== null);
  const parts = ADJUSTMENT_PARTS.flatMap((part) => {
    const items = free.filter(({ node }) => adjustmentPartOf(node.type) === part);
    return items.length > 0 ? [{ items, part }] : [];
  });
  const items = useMemo(() => copied.items.filter((item) => (item.bound === null ? !left.has(adjustmentPartOf(item.node.type)) : added.has(item))), [added, copied, left]);
  const rows = useMemo(() => tabs.map((tab): PhotoRow => {
    const isOnScreen = tab.id === activeTabId;
    const before = (isOnScreen ? useEditorStore.getState().document : null) ?? tab.session!.document!;
    const outcome = items.length > 0 ? previewPaste(tab, items, layerId) : null;
    return { tabId: tab.id, name: tab.displayTitle ?? tab.title, isOnScreen, before, after: outcome?.ok ? outcome.document : null,
      refusal: outcome && !outcome.ok ? PASTE_REFUSAL_TEXT[outcome.reason] : null };
  }), [activeTabId, items, layerId, tabs]);
  const ticked = useMemo(() => new Set(rows.filter(({ refusal, tabId }) => !refusal && chosen.has(tabId)).map(({ tabId }) => tabId)), [chosen, rows]);
  const isAlone = tabs.length === 1;
  const pictures = usePastePictures(rows, ticked, isAlone ? PICTURE_EDGE.alone : PICTURE_EDGE.tile, actions?.drawPhotoVersions);

  const willing = rows.filter(({ refusal }) => !refusal).map(({ tabId }) => tabId);
  const isAllTicked = willing.length > 0 && willing.every((id) => ticked.has(id));
  const isOnlyThis = ticked.size === 1 && activeTabId !== null && ticked.has(activeTabId);
  const refusal = items.length === 0 ? COPY.nothingChosen
    : ticked.size === 0 ? (rows.length === 1 && rows[0]!.refusal ? rows[0]!.refusal : COPY.noPhotos) : null;

  return (
    <Dialog
      dismissable={false}
      escapeDismissable
      footer={(
        <>
          <span className="mr-auto self-center text-[11px] leading-4 text-secondary">{COPY.staysBehind}</span>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">Cancel</button>
          <button aria-describedby={refusal ? reasonId : undefined} aria-disabled={refusal ? 'true' : undefined}
            className={clsx(DIALOG_SUBMIT_BUTTON_CLASS, refusal && DIALOG_SUBMIT_REASON_CLASS)} form={formId}
            onClick={refusal ? (event) => event.preventDefault() : undefined} ref={submitRef} title={refusal ?? undefined} type="submit">
            {pasteActionLabel(ticked.size, isOnlyThis || ticked.size === 0)}
          </button>
          {refusal ? <span className="sr-only" id={reasonId}>{refusal}</span> : null}
        </>
      )}
      icon={Adjustment}
      initialFocusRef={submitRef}
      onOpenChange={(next) => { if (!next) onClose(); }}
      open={open}
      scrollHint
      subtitle={`From ${copied.photoName}`}
      surfaceWidthClass={DIALOG_WIDTH_LG}
      title={COPY.title}
    >
      <form className="space-y-4" id={formId} onSubmit={(event) => {
        event.preventDefault();
        if (refusal || !actions) return;
        onClose();
        pasteAdjustments([...ticked], items, layerId, actions);
      }}>
        <fieldset className="grid grid-cols-2 gap-x-4">
          <legend className="pb-1 text-[12px] text-secondary">{COPY.parts}</legend>
          {parts.map(({ items: held, part }) => (
            <Checkbox checked={!left.has(part)} description={namesOf(held)} key={part} label={ADJUSTMENT_PART_LABEL[part]} onChange={() => setLeft((current) => toggled(current, part))} />
          ))}
          {bound.map((item) => (
            <Checkbox checked={added.has(item)} description={boundReasonText(item.bound!, copied.photoName)} key={item.node.id} label={item.label}
              onChange={() => setAdded((current) => toggled(current, item))} />
          ))}
          {copied.leftBehind ? <p className="col-span-2 pt-1 text-[11px] leading-4 text-secondary">{fittedLeftOutText(copied.leftBehind)}.</p> : null}
        </fieldset>
        <fieldset>
          <legend className="sr-only">{COPY.photos}</legend>
          <div className="flex min-h-8 items-center justify-between border-t border-hairline pt-2">
            <span aria-hidden="true" className="text-[12px] text-secondary">{COPY.photos}</span>
            {willing.length > 1 ? (
              <button className="btn btn-ghost focus-ring mo-press h-7 rounded px-2 text-[12px] text-secondary hover:bg-button-fill hover:text-primary"
                onClick={() => setChosen(new Set(isAllTicked ? [] : willing))} type="button">{isAllTicked ? COPY.selectNone : COPY.selectAll}</button>
            ) : null}
          </div>
          <ul className={clsx('mt-1 grid gap-x-5 gap-y-2', !isAlone && 'grid-cols-2')}>
            {rows.map((row) => (
              <PhotoTile isTicked={ticked.has(row.tabId)} key={row.tabId} onToggle={() => setChosen((current) => toggled(current, row.tabId))} pictures={pictures.get(row.tabId)} row={row} />
            ))}
          </ul>
          {!showsOthers && others.length > 0 ? (
            <button className="btn btn-ghost focus-ring mo-press -ml-2 h-7 rounded px-2 text-[12px] text-secondary hover:bg-button-fill hover:text-primary"
              onClick={() => setShowsOthers(true)} type="button">{COPY.others(others.length)}</button>
          ) : null}
        </fieldset>
      </form>
    </Dialog>
  );
}

/** Edit ▸ Paste Adjustments: what to paste, and which open photos get it, each shown before and after. */
export function PasteAdjustmentsDialog() {
  const copied = useAdjustmentClipboardStore((state) => state.copied);
  const request = useAdjustmentClipboardStore((state) => state.request);
  // Kept through the closing animation, and a new body for every visit.
  const [visit, setVisit] = useState({ copied, key: 0, request });
  if (request && (visit.request !== request || visit.copied !== copied)) setVisit({ copied, key: visit.key + 1, request });
  if (!visit.copied || !visit.request) return null;
  return <PasteAdjustmentsBody copied={visit.copied} key={visit.key} onClose={closePasteAdjustments} open={request !== null} request={visit.request} />;
}
