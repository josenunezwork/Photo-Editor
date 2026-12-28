import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCanvasDraftPresent, useSelectionOverlayActive } from '@/lib/shell/canvasDraftPresence';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { ASK_AREA_TAG_HEIGHT, ASK_AREA_TAG_STEM, askAreaTagAnchor, askAreaTagPlacement } from './askAreaAnchor';
import { AskAreaCrossGlyph } from './AskAreaChip';
import { askAreaMarkCoverage } from './askAreaClickedPart';
import { ASK_AREA_COPY } from './askAreaCopy';
import { isAskAreaPointPick, useAskAreaShownMask } from './askAreaHideCover';
import { cutOutMarked, layerOnPhoto, putBehindMarked } from './askAreaLayerJobs';
import { setAskAreaLinked, useAskAreaLinked, useAskAreaLinkSection } from './askAreaLink';
import {
  ASK_AREA_CONTEXT_EVENT,
  askAreaMenuRows,
  followAskAreaMenuContext,
  readAskAreaContextRequest,
  setAskAreaBrushSign,
  setAskAreaMenuContext,
  takeAskAreaContextRequest,
  useAskAreaBrushSign,
  useAskAreaMenuContext,
  useAskAreaMenuHandlers,
  type AskAreaBrushSign,
  type AskAreaMenuJob,
} from './askAreaMenu';
import { startAskAreaRefinement } from './askAreaMarkRefinement';
import { clearAskMarkedArea, getAskAreaRawState, resolveActiveAskArea, setAskAreaToolMode, useActiveAskArea } from './askAreaState';
import { useAskAreaAllPhotos } from './useAskAreaAllPhotos';
import { MOTION_MS } from '@/ui/primitives/motion';

/** Local copy of the motion tokens this file uses, until the shared module lands. */
const MO = { swap: MOTION_MS.swap, markLanded: 120, rise: 4 } as const;
/** The pill's width before it has been measured (the words are fixed, so the first guess is close). */
const PILL_WIDTH_GUESS = 340;

function focusAskComposer(): void {
  document.querySelector<HTMLTextAreaElement>('textarea[data-ask-composer="true"]')?.focus({ preventScroll: true });
}

function useElementSize(element: HTMLElement | null): Readonly<{ width: number; height: number }> {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!element) return undefined;
    const read = () => setSize((was) => (was.width === element.clientWidth && was.height === element.clientHeight
      ? was : { width: element.clientWidth, height: element.clientHeight }));
    read();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return size;
}

const ITEM = 'btn btn-ghost focus-ring ask-focus-ring mo-press inline-flex h-[18px] items-center rounded-full px-1.5 transition-colors duration-150 ease-pro hover:bg-button-fill';
const ICON = 'btn btn-ghost focus-ring ask-focus-ring mo-press inline-flex h-[18px] w-[18px] items-center justify-center rounded-full text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary aria-pressed:bg-ask-muted aria-pressed:text-primary';

function SignGlyph({ sign }: { readonly sign: AskAreaBrushSign }) {
  return (
    <svg aria-hidden="true" focusable="false" width={12} height={12} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={(1.25 * 16) / 12} strokeLinecap="round">
      <path d={sign === 'add' ? 'M3.5 8H12.5M8 3.5V12.5' : 'M3.5 8H12.5'} />
    </svg>
  );
}

export interface AskAreaPhotoTagProps {
  readonly disabled?: boolean;
  /** A job was chosen: send its words. Without it, Ask's provided handler is used. */
  readonly onJob?: (job: AskAreaMenuJob) => void;
  /** More was chosen: open the job list filtered to area jobs. */
  readonly onMore?: () => void;
  /** True when Remove may take the paid route here, so it shows the paid badge; without it, Ask's provided word decides. */
  readonly removePaid?: boolean;
}

/**
 * The mark's small menu on the photo: a pill seated on the mark's top edge that says what can be done there (Remove
 * object, Recolor, Blur, Cut Out, More), then the brush that adds to or takes away from the mark, then Clear. While that brush is
 * on, the pill shows its one-line hint instead of the jobs. It is a child of `#canvas-workspace` beside the overlay's
 * section and exists only while that section draws the mark. Hovering or focusing it lights the composer chip, and
 * the chip lights it and the outline (`askAreaLink`). While mounted it also answers a right-click on the photo
 * (`ASK_AREA_CONTEXT_EVENT`).
 */
export function AskAreaPhotoTag({ disabled = false, onJob, onMore, removePaid }: AskAreaPhotoTagProps) {
  const openDocument = useDocumentExceptEffectPreview();
  const viewport = useEditorStore((s) => s.viewport);
  const quickMaskActive = useEditorStore((s) => s.quickMaskActive);
  const area = useActiveAskArea(openDocument);
  const draftPresent = useCanvasDraftPresent();
  const selectionOverlayBusy = useSelectionOverlayActive();
  const section = useAskAreaLinkSection();
  const linked = useAskAreaLinked();
  const reducedMotion = usePrefersReducedMotion();
  const provided = useAskAreaMenuHandlers();
  const context = useAskAreaMenuContext();
  const brushSign = useAskAreaBrushSign();
  const host = section?.parentElement ?? null;
  const workspace = useElementSize(host);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const [pillWidth, setPillWidth] = useState(PILL_WIDTH_GUESS);
  /** How much of it is In All Photos, which comes a moment after the rest. */
  const [lateWidth, setLateWidth] = useState(0);
  const [entered, setEntered] = useState(false);
  /** The job on the layers that is under way: it reads the outline up close first. */
  const [busy, setBusy] = useState<'cut-out' | 'put-behind' | null>(null);

  const width = openDocument?.width ?? 0;
  const height = openDocument?.height ?? 0;
  const brushing = area.toolMode === 'brush' && area.pendingRequest === null;
  const settled = area.hasArea && (area.toolMode === 'idle' || brushing) && !area.finding && !draftPresent && !quickMaskActive && !selectionOverlayBusy && host !== null;
  // A selection's own data seats the tag: reading its `featheredMask` would blur the whole photo for a label.
  const selectionMask = settled && area.source === 'selection' ? openDocument?.selection?.data ?? null : null;
  const askMask = useAskAreaShownMask(settled && area.source === 'ask' ? area.featheredMask : null, width, height);
  const mask = selectionMask ?? askMask;
  const anchor = useMemo(() => (mask ? askAreaTagAnchor(mask, width, height) : null), [mask, width, height]);
  const shown = settled && anchor !== null;
  // The whole mark, not the one the photo shows while its cover fades.
  const wholeMask = area.hasArea ? area.source === 'selection' ? openDocument?.selection?.data ?? null : area.featheredMask : null;
  const findInAllPhotos = useAskAreaAllPhotos(shown && !brushing ? openDocument : null, wholeMask), inOtherPhotos = findInAllPhotos !== null;

  useEffect(() => {
    if (!shown) { setEntered(false); return undefined; }
    const timer = setTimeout(() => setEntered(true), MO.markLanded);
    return () => clearTimeout(timer);
  }, [shown]);

  useLayoutEffect(() => {
    const measured = pillRef.current?.offsetWidth ?? 0;
    if (shown && measured > 0 && measured !== pillWidth) setPillWidth(measured);
    setLateWidth(pillRef.current?.querySelector<HTMLElement>('[data-ask-area-tag-row="in-all-photos"]')?.offsetWidth ?? 0);
    // Everything that changes what the pill holds, and so how wide it is.
  }, [pillWidth, shown, brushing, mask, context, openDocument, provided, onJob, onMore, removePaid, inOtherPhotos]);

  // A chip or tag that goes away under the pointer never sends its leave: the link is dropped with the area.
  const hasArea = area.hasArea;
  useEffect(() => {
    if (!hasArea) setAskAreaLinked(null);
    return () => setAskAreaLinked(null);
  }, [hasArea]);
  useEffect(() => {
    if (!shown) setAskAreaLinked(null);
  }, [shown]);

  // The right-click's layers stay with the mark it was made on, and go when that mark does.
  const liveMask = wholeMask;
  useEffect(() => { followAskAreaMenuContext(liveMask); }, [liveMask, context]);
  useEffect(() => () => setAskAreaMenuContext(null), []);
  // The brush goes back to adding once it is put down, however it was put down.
  const toolMode = area.toolMode;
  useEffect(() => { if (toolMode === 'idle') setAskAreaBrushSign('add'); }, [toolMode]);

  useEffect(() => {
    if (disabled || draftPresent) return undefined;
    const onContext = (event: Event) => {
      const request = readAskAreaContextRequest(event);
      const live = useEditorStore.getState().document;
      if (!request || !live || live.id !== request.documentId) return;
      const raw = getAskAreaRawState();
      const marked = resolveActiveAskArea(live, raw);
      const markedMask = marked.source === 'selection' ? live.selection?.data ?? null : marked.featheredMask;
      const busy = raw.toolMode !== 'idle' || raw.finding || raw.pendingRequest !== null;
      if (takeAskAreaContextRequest(request, { mask: markedMask, width: live.width, height: live.height, busy })) event.preventDefault();
    };
    window.addEventListener(ASK_AREA_CONTEXT_EVENT, onContext);
    return () => window.removeEventListener(ASK_AREA_CONTEXT_EVENT, onContext);
  }, [disabled, draftPresent]);

  if (!shown || !anchor || !host || !openDocument || !mask) return null;

  const place = askAreaTagPlacement(anchor, viewport, workspace, pillWidth, lateWidth);
  const link = (on: boolean) => setAskAreaLinked(on ? 'tag' : null);
  const chooseJob = onJob ?? provided?.onJob;
  const chooseMore = onMore ?? provided?.onMore;
  const pickLayers = context !== null && context.mask === liveMask ? context.request : null;
  const coverage = brushing ? 0 : askAreaMarkCoverage(mask, area.source === 'selection' ? openDocument.selection : null);
  const onPhoto = brushing || !liveMask ? null : layerOnPhoto(openDocument, liveMask);
  const rows = brushing ? [] : askAreaMenuRows({ coverage, layersUnderPointer: pickLayers?.layerIds.length ?? 0, somethingOnPhoto: onPhoto !== null, inOtherPhotos })
    // A job or More with nobody to hand it to is not offered.
    .filter(row => row.kind === 'job' ? chooseJob !== undefined : row.kind === 'more' ? chooseMore !== undefined : true);
  // While one job is under way the others are grey, so the pressed one stands out as the one at work.
  const off = disabled || busy !== null || undefined;
  const act = (run: () => void) => () => { if (!off) run(); };
  const onLayers = (job: 'cut-out' | 'put-behind') => act(() => {
    const marked = area.source === 'selection' ? openDocument.selection : area.featheredMask;
    const doing = job === 'cut-out' ? marked && cutOutMarked(marked) : onPhoto && liveMask && putBehindMarked(onPhoto, liveMask);
    if (!doing) return;
    setBusy(job);
    void doing.then((done) => { setBusy(null); if (done) focusAskComposer(); });
  });
  const armBrush = (sign: AskAreaBrushSign) => act(() => {
    if (brushing && brushSign === sign) {
      setAskAreaToolMode('idle');
      return;
    }
    setAskAreaBrushSign(sign);
    setAskAreaToolMode('brush');
  });
  const signButton = (sign: AskAreaBrushSign) => (
    <button
      type="button"
      data-ask-area-tag-brush={sign}
      aria-label={sign === 'add' ? ASK_AREA_COPY.menuBrushAdd : ASK_AREA_COPY.menuBrushTakeAway}
      title={sign === 'add' ? ASK_AREA_COPY.menuBrushAdd : ASK_AREA_COPY.menuBrushTakeAway}
      aria-pressed={brushing && brushSign === sign}
      aria-disabled={off}
      className={ICON}
      onClick={armBrush(sign)}
    >
      <SignGlyph sign={sign} />
    </button>
  );

  return createPortal(
    <div
      data-ask-area-tag={place.below ? 'below' : 'above'}
      data-automation-workspace-host="true"
      className="pointer-events-none absolute left-0 top-0 z-[8]"
      // Follows pan and zoom with no transition: the tag is part of the photo, not chrome arriving.
      style={{ transform: `translate(${String(place.left)}px, ${String(place.top)}px)` }}
    >
      <div
        data-ask-area-tag-entered={entered ? 'true' : 'false'}
        className="transition-[opacity,transform] ease-pro motion-reduce:transition-none"
        style={{
          opacity: entered ? 1 : 0,
          transform: entered || reducedMotion ? 'none' : `translateY(${String(MO.rise)}px)`,
          transitionDuration: `${String(MO.swap)}ms`,
        }}
      >
        {place.stemX !== null ? (
          <svg
            aria-hidden="true"
            focusable="false"
            data-ask-area-tag-stem="true"
            width="5"
            height={ASK_AREA_TAG_STEM}
            viewBox={`0 0 5 ${String(ASK_AREA_TAG_STEM)}`}
            className="pointer-events-none absolute"
            style={{ left: place.stemX - 2.5, top: place.below ? -ASK_AREA_TAG_STEM : ASK_AREA_TAG_HEIGHT }}
          >
            <path d={`M2.5 0V${String(ASK_AREA_TAG_STEM)}`} stroke="rgb(18 18 24 / 0.85)" strokeWidth="3.5" />
            <path d={`M2.5 0V${String(ASK_AREA_TAG_STEM)}`} stroke="#ffffff" strokeWidth="1.5" />
          </svg>
        ) : null}
        <div
          ref={pillRef}
          role="group"
          aria-label={ASK_AREA_COPY.menuLabel}
          data-ask-area-tag-pill="true"
          data-ask-area-tag-linked={linked !== null ? 'true' : undefined}
          className={`pointer-events-auto inline-flex select-none items-center whitespace-nowrap rounded-full border bg-[color-mix(in_srgb,var(--bg-panel-raised)_90%,transparent)] px-0.5 text-[11px] font-medium leading-4 text-primary shadow-md backdrop-blur-sm transition-colors duration-150 ease-pro motion-reduce:transition-none ${
            linked !== null ? 'border-ask' : 'border-border'}`}
          style={{ height: ASK_AREA_TAG_HEIGHT }}
          onPointerEnter={() => link(true)}
          onPointerLeave={() => link(false)}
          onFocus={() => link(true)}
          onBlur={() => link(false)}
        >
          {brushing ? <span data-ask-area-tag-hint="true" className="px-1.5 text-secondary">{ASK_AREA_COPY.menuBrushHint}</span> : null}
          {rows.map((row) => {
            if (row.kind === 'mark-less') {
              return (
                <button key="mark-less" type="button" data-ask-area-tag-row="mark-less" title={ASK_AREA_COPY.menuMarkLessTooltip} aria-disabled={off} className={ITEM} onClick={armBrush('take-away')}>
                  {ASK_AREA_COPY.menuMarkLess}
                </button>
              );
            }
            if (row.kind === 'more') {
              return (
                <button key="more" type="button" data-ask-area-tag-row="more" aria-label={ASK_AREA_COPY.menuMoreLabel} aria-disabled={off} className={ITEM} onClick={act(() => chooseMore?.())}>
                  {ASK_AREA_COPY.menuMore}<span aria-hidden="true" className="ml-0.5 text-secondary">›</span>
                </button>
              );
            }
            if (row.kind === 'cut-out') {
              return (
                <button key="cut-out" type="button" data-ask-area-tag-row="cut-out" title={ASK_AREA_COPY.menuCutOutTooltip} aria-busy={busy === 'cut-out' || undefined} aria-disabled={off} className={ITEM} onClick={onLayers('cut-out')}>
                  {ASK_AREA_COPY.menuCutOut}
                </button>
              );
            }
            if (row.kind === 'put-behind') {
              return (
                <button key="put-behind" type="button" data-ask-area-tag-row="put-behind" title={onPhoto ? ASK_AREA_COPY.menuPutBehindTooltip(onPhoto.name) : undefined} aria-busy={busy === 'put-behind' || undefined} aria-disabled={off} className={ITEM} onClick={onLayers('put-behind')}>
                  {ASK_AREA_COPY.menuPutBehind}
                </button>
              );
            }
            if (row.kind === 'in-all-photos') {
              return (
                <button key="in-all-photos" type="button" data-ask-area-tag-row="in-all-photos" title={ASK_AREA_COPY.menuAllPhotosTooltip} aria-disabled={off} className={ITEM} onClick={act(() => findInAllPhotos?.())}>
                  {ASK_AREA_COPY.menuAllPhotos}
                </button>
              );
            }
            if (row.kind === 'pick-layer') {
              return (
                <button key="pick-layer" type="button" data-ask-area-tag-row="pick-layer" aria-disabled={off} className={`${ITEM} text-secondary`}
                  onClick={act(() => { setAskAreaMenuContext(null); pickLayers?.pickLayer(); })}>
                  {ASK_AREA_COPY.menuPickLayer}
                </button>
              );
            }
            const paid = row.job.paid === true && (removePaid ?? provided?.removePaid === true);
            return (
              <button key={row.job.id} type="button" data-ask-area-tag-row={row.job.id} title={paid ? ASK_AREA_COPY.menuPaidTooltip : undefined} aria-disabled={off} className={ITEM}
                onClick={act(() => {
                  // The request waits for the outline. The paid way draws the place anew and gets the mark as it is.
                  if (row.job.id === 'remove' && !paid && liveMask && isAskAreaPointPick(liveMask)) startAskAreaRefinement(liveMask, async signal => (await import('./askAreaFade')).showAskAreaFade(signal));
                  chooseJob?.(row.job);
                })}>
                {row.job.label}
                {paid ? <span aria-hidden="true" data-ask-area-tag-paid="true" className="ml-1 rounded-full border border-border px-1.5 text-[11px] leading-3 text-secondary">{ASK_AREA_COPY.menuPaid}</span> : null}
              </button>
            );
          })}
          {rows.length > 0 ? <span aria-hidden="true" className="mx-0.5 h-3 w-px bg-border" /> : null}
          {signButton('add')}
          {signButton('take-away')}
          <button
            type="button"
            data-ask-area-tag-remove="true"
            aria-label={ASK_AREA_COPY.removeArea}
            title={ASK_AREA_COPY.removeAreaTooltip}
            aria-disabled={off}
            className={ICON}
            onClick={act(() => { clearAskMarkedArea(openDocument); focusAskComposer(); })}
          >
            <AskAreaCrossGlyph />
          </button>
        </div>
      </div>
    </div>,
    host,
  );
}
