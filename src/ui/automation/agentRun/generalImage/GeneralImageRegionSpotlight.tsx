import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { useEditorStore } from '@/state/editorStore';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';
import { releaseLinkedRegion, setLinkedRegion, useLinkedRegion } from './generalImageRegionLink';

const BRACKET_OFFSET = 2;
const BRACKET_RISE = 4;
/** The number sits inside the top-left bracket's elbow, clear of its casing, so the lit object keeps all four corners. */
const BADGE_INSET = 3;
const CASING = 'rgb(18 18 24 / .85)';

type Size = Readonly<{ width: number; height: number }>;
type Box = Readonly<{ left: number; top: number; width: number; height: number }>;
export type GeneralImageSpotlightRegion = Readonly<{ id: string; number: number; bounds: Readonly<{ x: number; y: number; width: number; height: number }> }>;

/**
 * Where source-pixel bounds sit in the canvas area, in screen px: the bounds as fractions of the source, laid on the
 * open document's frame at the viewport's pan and zoom. Null when the document is not the source's proportions (a crop
 * since) or, when the source's document id is known, not that document (another photo of the same proportions), so light
 * never lands on the wrong object.
 */
export function generalImageSpotlightBox(bounds: GeneralImageSpotlightRegion['bounds'], source: Size, document: (Size & Readonly<{ id?: string }>) | null, viewport: Readonly<{ zoom: number; panX: number; panY: number }>, documentId: string | null = null): Box | null {
  if (!document || (documentId !== null && document.id !== documentId)) return null;
  if (!(source.width > 0 && source.height > 0 && document.width > 0 && document.height > 0)) return null;
  if (Math.abs(document.width * source.height - document.height * source.width) > 0.01 * document.width * source.height) return null;
  const fw = document.width * viewport.zoom, fh = document.height * viewport.zoom;
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const left = clamp(bounds.x / source.width), top = clamp(bounds.y / source.height);
  const right = clamp((bounds.x + bounds.width) / source.width), bottom = clamp((bounds.y + bounds.height) / source.height);
  if (!(right > left && bottom > top)) return null;
  return { left: viewport.panX + left * fw, top: viewport.panY + top * fh, width: (right - left) * fw, height: (bottom - top) * fh };
}

function brackets(box: Box): readonly { corner: string; d: string; dx: number; dy: number }[] {
  const x0 = box.left - BRACKET_OFFSET, y0 = box.top - BRACKET_OFFSET;
  const x1 = box.left + box.width + BRACKET_OFFSET, y1 = box.top + box.height + BRACKET_OFFSET;
  // 10..16 px arms, never longer than half a side, so the four corners never meet on a small object.
  const arm = Math.min(Math.min(16, Math.max(10, Math.min(box.width, box.height) * 0.25)), Math.min(x1 - x0, y1 - y0) / 2);
  return [
    { corner: 'tl', d: `M${String(x0)} ${String(y0 + arm)}V${String(y0)}H${String(x0 + arm)}`, dx: -1, dy: -1 },
    { corner: 'tr', d: `M${String(x1 - arm)} ${String(y0)}H${String(x1)}V${String(y0 + arm)}`, dx: 1, dy: -1 },
    { corner: 'br', d: `M${String(x1)} ${String(y1 - arm)}V${String(y1)}H${String(x1 - arm)}`, dx: 1, dy: 1 },
    { corner: 'bl', d: `M${String(x0 + arm)} ${String(y1)}H${String(x0)}V${String(y1 - arm)}`, dx: -1, dy: 1 },
  ];
}

/**
 * Lights the linked detected object on the photo: the rest of the photo dimmed, corner brackets at the object's bounds,
 * and, while the list is open with nothing linked, a numbered badge per object that links its row. DOM over the canvas
 * area only; it draws nothing while a draft is on the photo, because the draft shows its own area frame. While the
 * working layer already numbers each object (`numbersOnPhoto`), the badges stay unseen and let pointers through, so each
 * object shows one number and a stroke that starts on an object's corner still reaches the canvas.
 */
export function GeneralImageRegionSpotlight({ regions, sourceSize, listOpen, documentId = null, numbersOnPhoto = false }: Readonly<{ regions: readonly GeneralImageSpotlightRegion[]; sourceSize: Size; listOpen: boolean; documentId?: string | null; numbersOnPhoto?: boolean }>) {
  const linked = useLinkedRegion();
  const draftPresent = useCanvasDraftPresent();
  const viewport = useEditorStore(state => state.viewport);
  const openDocument = useEditorStore(state => state.document);
  const reducedMotion = usePrefersReducedMotion();
  const [host, setHost] = useState<HTMLElement | null>(null);
  // The drawn region trails the link by one exit so the light fades out instead of vanishing.
  const [shown, setShown] = useState<string | null>(linked);
  const groupRef = useRef<SVGGElement>(null);
  useEffect(() => { setHost(document.getElementById('canvas-workspace')); }, []);

  useEffect(() => {
    if (linked !== null) { setShown(linked); return; }
    const group = groupRef.current;
    if (!group || typeof group.animate !== 'function') { setShown(null); return; }
    const exit = group.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOTION_MS.exit, easing: MOTION_EASE.in, fill: 'forwards' });
    exit.onfinish = () => { setShown(null); };
    return () => { exit.onfinish = null; exit.cancel(); };
  }, [linked]);

  useLayoutEffect(() => {
    const group = groupRef.current;
    if (shown === null || shown !== linked || !group || typeof group.animate !== 'function') return;
    const played = [group.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.swap, easing: MOTION_EASE.out })];
    if (!reducedMotion) {
      for (const corner of group.querySelectorAll<SVGGElement>('[data-general-image-region-bracket]')) {
        const dx = Number(corner.dataset.dx) * BRACKET_RISE, dy = Number(corner.dataset.dy) * BRACKET_RISE;
        played.push(corner.animate([{ transform: `translate(${String(dx)}px, ${String(dy)}px)` }, { transform: 'none' }], { duration: MOTION_MS.swap, easing: MOTION_EASE.out }));
      }
    }
    return () => { for (const animation of played) animation.cancel(); };
  }, [shown, linked, reducedMotion]);

  // A link this layer made must not outlive it: an unmounted badge never sends its pointer leave.
  const regionsRef = useRef(regions);
  regionsRef.current = regions;
  useEffect(() => () => { for (const region of regionsRef.current) releaseLinkedRegion(region.id); }, []);

  if (!host || draftPresent) return null;
  const photo = openDocument ? { left: viewport.panX, top: viewport.panY, width: openDocument.width * viewport.zoom, height: openDocument.height * viewport.zoom } : null;
  const boxes = regions.flatMap(region => {
    const box = generalImageSpotlightBox(region.bounds, sourceSize, openDocument, viewport, documentId);
    return box ? [{ ...region, box }] : [];
  });
  const lit = shown === null ? null : boxes.find(region => region.id === shown) ?? null;
  const badges = listOpen ? boxes.filter(region => linked === null || linked === region.id) : [];
  if (!photo || (!lit && badges.length === 0)) return null;
  const hold = (event: PointerEvent) => { event.stopPropagation(); };

  return createPortal(<div data-general-image-region-spotlight={lit?.id ?? 'idle'} data-automation-workspace-host="true" aria-hidden="true" className="pointer-events-none absolute inset-0 z-[10] overflow-hidden">
    {lit ? <svg className="absolute inset-0 h-full w-full overflow-visible" focusable="false">
      <g ref={groupRef} key={lit.id} data-general-image-region-lit={lit.id}>
        <path data-general-image-region-dim="true" fillRule="evenodd" fill="rgb(0 0 0 / .28)"
          d={`M${String(photo.left)} ${String(photo.top)}h${String(photo.width)}v${String(photo.height)}h${String(-photo.width)}Z`
            + `M${String(lit.box.left)} ${String(lit.box.top)}h${String(lit.box.width)}v${String(lit.box.height)}h${String(-lit.box.width)}Z`} />
        {brackets(lit.box).map(corner => <g key={corner.corner} data-general-image-region-bracket={corner.corner} data-dx={corner.dx} data-dy={corner.dy}
          fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d={corner.d} stroke={CASING} strokeWidth={3.5} />
          <path d={corner.d} stroke="white" strokeWidth={1.5} />
        </g>)}
      </g>
    </svg> : null}
    {badges.map(region => <span key={region.id} data-general-image-region-badge={region.id} data-unseen={numbersOnPhoto ? 'true' : undefined}
      className={`numeric absolute flex h-4 w-4 items-center justify-center rounded text-[11px] font-medium leading-none text-white transition-colors duration-[120ms] ease-[var(--ease-out)] ${numbersOnPhoto ? 'pointer-events-none opacity-0' : 'pointer-events-auto'} ${linked === region.id ? 'bg-ask' : ''}`}
      style={{ left: region.box.left + BADGE_INSET, top: region.box.top + BADGE_INSET, backgroundColor: linked === region.id ? undefined : CASING }}
      onPointerEnter={() => { setLinkedRegion(region.id); }} onPointerLeave={() => { releaseLinkedRegion(region.id); }}
      onPointerDown={numbersOnPhoto ? undefined : hold}>{String(region.number)}</span>)}
  </div>, host);
}
