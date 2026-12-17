import { useLayoutEffect, useMemo, useRef } from 'react';
import { useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { REDUCED_MOTION_QUERY, usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { ASK_AREA_COPY } from './askAreaCopy';
import { ASK_AREA_CHIP_COPY } from './askAreaChipCopy';
import { askAreaChipShape } from './askAreaChipShape';

/** Local copy of the motion tokens this chip uses, until the shared motion module lands. */
const MO = { swap: 160, exit: 120 } as const;
const SHAPE_CELLS = 12;

export interface AskAreaChipProps {
  /** The marked area's mask at the photo's size; null (or a mask that draws nothing) shows the plain dot. */
  readonly mask: Float32Array | null;
  readonly width: number;
  readonly height: number;
  readonly source: 'ask' | 'selection';
  readonly disabled?: boolean;
  readonly onRemove: () => void;
  /** True while the mark's outline on the photo is hovered or focused, so chip and outline read as one thing. */
  readonly linked?: boolean;
  /** Told when the pointer or keyboard focus enters or leaves the chip. */
  readonly onLinkChange?: (on: boolean) => void;
}

/** The 12 px clear cross of the family (1.25 px stroke), shared by the chip and the tag on the photo. */
export function AskAreaCrossGlyph() {
  return (
    <svg
      data-ask-glyph="cross"
      aria-hidden="true"
      focusable="false"
      width={12}
      height={12}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={(1.25 * 16) / 12}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5.75 5.75L10.25 10.25M10.25 5.75L5.75 10.25" />
    </svg>
  );
}

/**
 * Read at the moment of animating, not from the hook: the hook answers false on its first render, which is exactly
 * when the arrival would play.
 */
function motionAllowed(node: Element | null): node is Element {
  if (node === null || typeof node.animate !== 'function') return false;
  if (typeof document !== 'undefined' && document.hidden) return false;
  return !(typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION_QUERY).matches);
}

/**
 * The `"This area"` chip above the Ask box: a tiny silhouette of what was marked, the words, and the button that
 * clears the mark. It only shows the mark; marking and clearing stay with the caller.
 */
export function AskAreaChip({ mask, width, height, source, disabled = false, onRemove, linked = false, onLinkChange }: AskAreaChipProps) {
  const draftShowing = useCanvasDraftPresent();
  const reducedMotion = usePrefersReducedMotion();
  const shape = useMemo(() => (mask ? askAreaChipShape(mask, width, height, SHAPE_CELLS) : null), [mask, width, height]);
  const chipRef = useRef<HTMLSpanElement>(null);
  const shapeRef = useRef<SVGPathElement>(null);
  const leavingRef = useRef<SVGPathElement>(null);
  const shownShape = useRef<string | null>(null);
  // The silhouette this one replaces, drawn underneath only for the crossfade; its resting opacity is 0.
  const leavingShape = shownShape.current !== null && shownShape.current !== shape ? shownShape.current : null;

  useLayoutEffect(() => {
    const chip = chipRef.current;
    if (!motionAllowed(chip)) return;
    chip.animate(
      [{ opacity: 0, transform: 'scale(0.92)' }, { opacity: 1, transform: 'scale(1)' }],
      { duration: MO.swap, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
    );
  }, []);

  useLayoutEffect(() => {
    const previous = shownShape.current;
    shownShape.current = shape;
    if (previous === null || shape === null || previous === shape) return;
    const next = shapeRef.current;
    if (!motionAllowed(next)) return;
    next.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MO.exit, easing: 'linear' });
    leavingRef.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MO.exit, easing: 'linear' });
  }, [shape]);

  return (
    <span
      ref={chipRef}
      data-ask-area-chip="true"
      data-ask-area-source={source}
      data-ask-area-chip-linked={linked ? 'true' : undefined}
      data-ask-area-chip-hidden={draftShowing ? 'true' : undefined}
      title={draftShowing ? ASK_AREA_CHIP_COPY.hiddenUnderDraft : undefined}
      className={`inline-flex min-h-6 origin-left items-center gap-1 rounded-full border border-ask bg-ask-muted py-0.5 pr-1 text-[12px] font-medium leading-4 text-primary transition-shadow duration-[120ms] ease-pro motion-reduce:transition-none ${
        shape === null ? 'pl-2.5' : 'pl-1.5'
      } ${linked ? 'shadow-[0_0_0_2px_var(--ask-muted)]' : ''}`}
      onPointerEnter={onLinkChange ? () => onLinkChange(true) : undefined}
      onPointerLeave={onLinkChange ? () => onLinkChange(false) : undefined}
      onFocus={onLinkChange ? () => onLinkChange(true) : undefined}
      onBlur={onLinkChange ? () => onLinkChange(false) : undefined}
    >
      {shape === null ? (
        <span aria-hidden="true" data-ask-area-chip-dot="true" className="h-2 w-2 shrink-0 rounded-full bg-ask" />
      ) : (
        <svg
          data-ask-area-chip-shape="true"
          aria-hidden="true"
          focusable="false"
          width={16}
          height={16}
          viewBox={`0 0 ${SHAPE_CELLS} ${SHAPE_CELLS}`}
          shapeRendering="geometricPrecision"
          className="shrink-0 overflow-hidden rounded-[2px] bg-ask-muted"
          style={{ fill: 'var(--ask)', opacity: draftShowing ? 0.6 : undefined }}
        >
          {leavingShape !== null && !reducedMotion ? <path ref={leavingRef} data-ask-area-chip-shape-leaving="true" d={leavingShape} style={{ opacity: 0 }} /> : null}
          <path ref={shapeRef} d={shape} />
        </svg>
      )}
      <span>{ASK_AREA_COPY.thisArea}</span>
      {draftShowing ? <span className="sr-only">{ASK_AREA_CHIP_COPY.hiddenUnderDraft}</span> : null}
      <button
        type="button"
        aria-label={ASK_AREA_COPY.removeArea}
        title={ASK_AREA_COPY.removeAreaTooltip}
        disabled={disabled}
        className="focus-ring ask-focus-ring inline-flex h-5 w-5 items-center justify-center rounded-full text-primary hover:bg-hover disabled:opacity-50"
        onClick={onRemove}
      >
        <AskAreaCrossGlyph />
      </button>
    </span>
  );
}
