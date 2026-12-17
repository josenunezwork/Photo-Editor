import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { ASK_AREA_TAG_HEIGHT, ASK_AREA_TAG_STEM, askAreaTagAnchor, askAreaTagPlacement } from './askAreaAnchor';
import { ASK_AREA_COPY } from './askAreaCopy';
import { useAskAreaShownMask } from './askAreaHideCover';
import { setAskAreaLinked, useAskAreaLinked, useAskAreaLinkSection } from './askAreaLink';
import { clearAskMarkedArea, useActiveAskArea } from './askAreaState';

/** Local copy of the motion tokens this file uses, until the shared module lands. */
const MO = { swap: 160, markLanded: 120, rise: 4 } as const;
/** The pill's width before it has been measured (the words are fixed, so the first guess is close). */
const PILL_WIDTH_GUESS = 92;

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

/**
 * The marked area's name on the photo: a small pill seated on the mark's top edge that carries the composer chip's
 * words and its Clear. It is a child of `#canvas-workspace` beside the overlay's section and exists only while that
 * section draws a settled mark, so it never names an area the photo is not showing. Hovering or focusing it lights
 * the composer chip, and the chip lights it and the outline (`askAreaLink`).
 */
export function AskAreaPhotoTag({ disabled = false }: { readonly disabled?: boolean }) {
  const openDocument = useDocumentExceptEffectPreview();
  const viewport = useEditorStore((s) => s.viewport);
  const area = useActiveAskArea(openDocument);
  const draftPresent = useCanvasDraftPresent();
  const section = useAskAreaLinkSection();
  const linked = useAskAreaLinked();
  const reducedMotion = usePrefersReducedMotion();
  const host = section?.parentElement ?? null;
  const workspace = useElementSize(host);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const [pillWidth, setPillWidth] = useState(PILL_WIDTH_GUESS);
  const [enteredFor, setEnteredFor] = useState<Float32Array | null>(null);

  const width = openDocument?.width ?? 0;
  const height = openDocument?.height ?? 0;
  const settled = area.hasArea && area.toolMode === 'idle' && !area.finding && !draftPresent && host !== null;
  // A selection's own data seats the tag: reading its `featheredMask` would blur the whole photo for a label.
  const selectionMask = settled && area.source === 'selection' ? openDocument?.selection?.data ?? null : null;
  const askMask = useAskAreaShownMask(settled && area.source === 'ask' ? area.featheredMask : null, width, height);
  const mask = selectionMask ?? askMask;
  const anchor = mask ? askAreaTagAnchor(mask, width, height) : null;
  const shown = settled && anchor !== null;

  useEffect(() => {
    if (!shown || !mask) return undefined;
    const timer = setTimeout(() => setEnteredFor(mask), MO.markLanded);
    return () => clearTimeout(timer);
  }, [mask, shown]);

  useLayoutEffect(() => {
    const measured = pillRef.current?.offsetWidth ?? 0;
    if (shown && measured > 0 && measured !== pillWidth) setPillWidth(measured);
  }, [pillWidth, shown]);

  // A chip or tag that goes away under the pointer never sends its leave: the link is dropped with the area.
  const hasArea = area.hasArea;
  useEffect(() => {
    if (!hasArea) setAskAreaLinked(null);
    return () => setAskAreaLinked(null);
  }, [hasArea]);
  useEffect(() => {
    if (!shown) setAskAreaLinked(null);
  }, [shown]);

  if (!shown || !anchor || !host || !openDocument) return null;

  const place = askAreaTagPlacement(anchor, viewport, workspace, pillWidth);
  const entered = enteredFor === mask;
  const link = (on: boolean) => setAskAreaLinked(on ? 'tag' : null);

  return createPortal(
    <div
      data-ask-area-tag={place.below ? 'below' : 'above'}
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
          data-ask-area-tag-pill="true"
          data-ask-area-tag-linked={linked === 'chip' ? 'true' : undefined}
          className={`pointer-events-auto inline-flex select-none items-center gap-1 whitespace-nowrap rounded-full border bg-[color-mix(in_srgb,var(--bg-panel-raised)_90%,transparent)] pl-2 pr-0.5 text-[11px] font-medium leading-4 text-primary shadow-md backdrop-blur-sm transition-colors duration-[120ms] ease-pro motion-reduce:transition-none ${
            linked === 'chip' ? 'border-ask' : 'border-border'}`}
          style={{ height: ASK_AREA_TAG_HEIGHT }}
          onPointerEnter={() => link(true)}
          onPointerLeave={() => link(false)}
          onFocus={() => link(true)}
          onBlur={() => link(false)}
        >
          <svg aria-hidden="true" focusable="false" data-ask-glyph="area-dot" width="12" height="12" viewBox="0 0 16 16" className="-mx-[3px] shrink-0">
            <circle cx="8" cy="8" r="4" fill="var(--ask)" />
          </svg>
          <button
            type="button"
            data-ask-area-tag-words="true"
            className="focus-ring ask-focus-ring rounded-sm px-0.5"
            onClick={focusAskComposer}
          >
            {ASK_AREA_COPY.thisArea}
          </button>
          <button
            type="button"
            data-ask-area-tag-remove="true"
            aria-label={ASK_AREA_COPY.removeArea}
            title={ASK_AREA_COPY.removeAreaTooltip}
            disabled={disabled}
            className="focus-ring ask-focus-ring inline-flex h-4 w-4 items-center justify-center rounded-full text-secondary hover:bg-hover hover:text-primary disabled:opacity-50"
            onClick={() => { clearAskMarkedArea(openDocument); focusAskComposer(); }}
          >
            <svg aria-hidden="true" focusable="false" data-ask-glyph="cross" width="12" height="12" viewBox="0 0 16 16"
              fill="none" stroke="currentColor" strokeWidth={1.25 * 16 / 12} strokeLinecap="round" strokeLinejoin="round">
              <path d="M5.75 5.75L10.25 10.25M10.25 5.75L5.75 10.25" />
            </svg>
          </button>
        </div>
      </div>
    </div>,
    host,
  );
}
