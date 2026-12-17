import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ReactElement } from 'react';
import { ASK_CORNER_SPARK, ASK_RING_RADIUS, askGlyphStrokeWidth, askSparkPath, type AskGlyphSize } from './askSpark';
import { holdLoopWhileHidden } from './askLoopPause';
import { usePrefersReducedMotion } from './compareSplit';

/**
 * The drawn glyph family for Ask and the image engine. One 16-unit grid, one stroke weight per size, and three
 * motifs that carry the meaning: the spark is where Ask acts, the frame is the photo (an open corner means
 * something leaves it), and the one tinted shape is what changes. Dashed means not there yet or going away.
 * Every glyph is decoration: the words beside it carry the name.
 */
export type AskGlyphName =
  | 'remove' | 'add' | 'relight' | 'recolour' | 'background' | 'cleanUp' | 'reframe' | 'tone' | 'retry'
  | 'area' | 'whole' | 'reference' | 'referenceAdd' | 'referenceUsed' | 'draft' | 'fullSize' | 'onDevice'
  | 'engine' | 'spark' | 'photoSpark';

export type { AskGlyphSize } from './askSpark';
export type AskGlyphMotion = 'draw' | 'twinkle' | 'march';

export interface AskGlyphProps {
  readonly name: AskGlyphName;
  readonly size?: AskGlyphSize;
  /** `ask` paints the spark, and only the spark, in the Ask hue; everything else follows the text colour. */
  readonly tone?: 'ask' | 'current';
  /**
   * Opt-in, default none. `draw`: the glyph draws itself once on mount. `twinkle`: the spark turns 45 degrees
   * while the nearest `group` ancestor is hovered or focused. `march`: the `area` dashes travel while `live`.
   * Under reduced motion nothing moves and the glyph mounts as drawn.
   */
  readonly motion?: AskGlyphMotion;
  /** Work is happening now. The only loop (`march`) runs while this is true and stops with it. */
  readonly live?: boolean;
  readonly className?: string;
}

export { ASK_GLYPH_STROKE_PX } from './askSpark';

/**
 * The tick and the cross drawn bare, with no ring round them: they fill the glyph's own box (the ring's inside
 * drawings are a third of it and turn to a blob when used alone). Same stroke as the rest of the family.
 */
export const ASK_BARE_TICK_PATH = 'M3.25 8.5l3 3 6.5-7';
export const ASK_BARE_CROSS_PATH = 'M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5';

const MO = { enter: 240, arrive: 320, swap: 160, stagger: 40, staggerSteps: 5, sparkDelay: 200, halfTempo: 1200 } as const;
/** The app's ease-out (`--ease-out`), spelled out because Web Animations cannot read the custom property. */
const EASE_OUT = 'cubic-bezier(0.2, 0, 0, 1)';
const TINT = 0.22;
const SPARK_STROKE = 0.75;
/** The full-size spark is `AskMark` itself, stroke and all, so swapping one for the other changes no pixel. */
const FULL_SPARK_STROKE = 1.5;
const TWINKLE = '[transform-box:fill-box] origin-center transition-transform duration-[240ms] motion-safe:group-hover:rotate-45 motion-safe:group-focus-visible:rotate-45';

/**
 * `line` strokes; `tint` strokes and fills at 22%; `shade` is the tint with no stroke; `dot` is solid ink;
 * `spark` is the Ask spark. `dash` is a pattern whose gaps already allow for the round caps (each cap adds half
 * a stroke to both ends of a dash), and `offset` places it so dashes sit symmetrically on the shape.
 */
type Kind = 'line' | 'tint' | 'shade' | 'dot' | 'spark';
type Shape =
  | Readonly<{ el: 'path'; d: string }>
  | Readonly<{ el: 'circle'; cx: number; cy: number; r: number }>
  | Readonly<{ el: 'rect'; x: number; y: number; width: number; height: number; rx: number }>;
type Mark = Readonly<{ kind: Kind; shape: Shape; dash?: string; offset?: number; stroke?: number }>;

const path = (d: string, kind: Kind = 'line'): Mark => ({ kind, shape: { el: 'path', d } });
const circle = (cx: number, cy: number, r: number, kind: Kind = 'line'): Mark => ({ kind, shape: { el: 'circle', cx, cy, r } });
const rect = (x: number, y: number, side: number, rx: number, kind: Kind = 'line'): Mark => ({ kind, shape: { el: 'rect', x, y, width: side, height: side, rx } });
const spark = (d: string, stroke = SPARK_STROKE): Mark => ({ ...path(d, 'spark'), stroke });
const dashed = (mark: Mark, dash: number, period: number, offset: number): Mark => (
  { ...mark, dash: `${dash} ${Math.round((period - dash) * 1000) / 1000}`, offset }
);

const C = spark(ASK_CORNER_SPARK);
const FRAME = (kind: Kind = 'line') => rect(2.25, 2.25, 11.5, 2.75, kind);
const FRAME_OPEN = path('M8 2.25H5A2.75 2.75 0 0 0 2.25 5V11A2.75 2.75 0 0 0 5 13.75H11A2.75 2.75 0 0 0 13.75 11V8');
const BRACKET_TOP_LEFT = path('M2.25 6V5A2.75 2.75 0 0 1 5 2.25H6');
const BRACKET_BOTTOM_LEFT = path('M2.25 10V11A2.75 2.75 0 0 0 5 13.75H6');
const BRACKET_BOTTOM_RIGHT = path('M13.75 10V11A2.75 2.75 0 0 1 11 13.75H10');
const BRACKET_TOP_RIGHT = path('M10 2.25H11A2.75 2.75 0 0 1 13.75 5V6');
const SHEET_BACK = path('M5.25 5.25V4.5A2.25 2.25 0 0 1 7.5 2.25H11.5A2.25 2.25 0 0 1 13.75 4.5V8.5A2.25 2.25 0 0 1 11.5 10.75H10.75');
const SHEET_FRONT = (kind: Kind = 'line') => rect(2.25, 5.25, 8.5, 2.25, kind);

/** The object every kind of edit acts on: one footprint, so the kinds read as one thing having things done to it. */
const OBJECT = { cx: 6.25, cy: 9.75, r: 4 } as const;
/** Six dashes around the object, with a gap turned to face the corner spark. */
const OBJECT_GOING = dashed(circle(OBJECT.cx, OBJECT.cy, OBJECT.r), 1.3, 4.189, 1.7);
/** Eight dashes round the marked area: one centred on each corner and each side. The period is perimeter / 8. */
const AREA_PERIOD = 4.606;
const AREA = dashed(rect(2.75, 2.75, 10.5, 3, 'tint'), 1.6, AREA_PERIOD, 3.156);

const GLYPHS: Readonly<Record<AskGlyphName, readonly Mark[]>> = {
  remove: [OBJECT_GOING, C],
  add: [rect(2.25, 6.25, 7.5, 2, 'tint'), C],
  relight: [circle(OBJECT.cx, OBJECT.cy, OBJECT.r), path('M3.42 6.92A4 4 0 0 0 9.08 12.58A7 7 0 0 1 3.42 6.92Z', 'shade'), C],
  recolour: [path('M7.13 8.41A3 3 0 1 0 7.13 13.09'), circle(9, 10.75, 3, 'tint'), C],
  background: [FRAME_OPEN, path('M5.25 13.75V10.5A2.75 2.75 0 0 1 10.75 10.5V13.75'), C],
  cleanUp: [circle(6.25, 9.75, 1, 'dot'), circle(4.25, 11.75, 0.8, 'dot'), circle(2.75, 13.25, 0.6, 'dot'), spark(askSparkPath(10.5, 5.5, 4))],
  reframe: [BRACKET_TOP_LEFT, BRACKET_BOTTOM_LEFT, BRACKET_BOTTOM_RIGHT, rect(5.25, 6.75, 4, 1.25, 'tint'), C],
  tone: [circle(8, 8, ASK_RING_RADIUS), path('M8 2.25A5.75 5.75 0 0 1 8 13.75Z', 'tint')],
  retry: [path('M7.25 4.25A4.75 4.75 0 1 0 11.98 9.41'), C],
  area: [AREA],
  whole: [FRAME('tint')],
  reference: [SHEET_BACK, SHEET_FRONT()],
  referenceAdd: [SHEET_BACK, SHEET_FRONT(), path('M6.5 7.75V11.25M4.75 9.5H8.25')],
  referenceUsed: [SHEET_BACK, SHEET_FRONT('tint'), spark(askSparkPath(6.5, 9.5, 2.5))],
  draft: [BRACKET_TOP_LEFT, BRACKET_TOP_RIGHT, BRACKET_BOTTOM_RIGHT, BRACKET_BOTTOM_LEFT, rect(5.25, 5.25, 5.5, 1.5, 'tint')],
  fullSize: [FRAME('tint'), path('M9.25 4.75H11.25V6.75'), path('M6.75 11.25H4.75V9.25')],
  onDevice: [rect(2.25, 2.25, 11.5, 3.5), spark(askSparkPath(8, 8, 3.5))],
  engine: [FRAME_OPEN, circle(6, 10, 1, 'dot'), circle(8.25, 7.75, 0.8, 'dot'), C],
  spark: [spark(askSparkPath(8, 8, 5.75), FULL_SPARK_STROKE)],
  photoSpark: [FRAME_OPEN, path('M2.25 11L5.5 7.75L8.25 10.25L10 8.75L13.75 10.75'), C],
};

export const ASK_GLYPH_NAMES = Object.keys(GLYPHS) as readonly AskGlyphName[];

/** Glyphs whose meaning is their dash pattern: drawing the stroke on would show them solid first, so they fade in. */
const FADES_IN: ReadonlySet<AskGlyphName> = new Set<AskGlyphName>(['remove', 'area']);

/** `useLayoutEffect` in a browser so a drawing glyph never paints whole for a frame; `useEffect` where there is no layout. */
const useBeforePaint = typeof document === 'undefined' ? useEffect : useLayoutEffect;

function shapeNode(mark: Mark, key: number, paint: string, drawing: boolean, twinkle: boolean): ReactElement {
  const { kind, shape } = mark;
  const look = kind === 'spark'
    ? { 'data-ask-glyph-spark': 'true', fill: paint, stroke: paint, strokeWidth: mark.stroke, className: twinkle ? TWINKLE : undefined,
      style: drawing ? { transformBox: 'fill-box', transformOrigin: 'center' } as const : undefined }
    : kind === 'tint' ? { 'data-ask-glyph-tint': 'true', fill: 'currentColor', fillOpacity: TINT }
      : kind === 'shade' ? { 'data-ask-glyph-tint': 'true', fill: 'currentColor', fillOpacity: TINT, stroke: 'none' }
        : kind === 'dot' ? { fill: 'currentColor', stroke: 'none' } : {};
  const stroke = mark.dash ? { strokeDasharray: mark.dash, strokeDashoffset: mark.offset }
    // `pathLength` lets one keyframe pair draw any stroke; it does nothing until a dash pattern is animated on.
    : drawing && (kind === 'line' || kind === 'tint') ? { pathLength: 1 } : {};
  if (shape.el === 'circle') return <circle key={key} cx={shape.cx} cy={shape.cy} r={shape.r} {...look} {...stroke} />;
  if (shape.el === 'rect') return <rect key={key} x={shape.x} y={shape.y} width={shape.width} height={shape.height} rx={shape.rx} {...look} {...stroke} />;
  return <path key={key} d={shape.d} {...look} {...stroke} />;
}

/**
 * Draw-on, once. The dash is 1 of a 2.3-long pattern and starts 1.15 back, not 1, so the round cap of the dash
 * that has not arrived yet stays off the path's first point. The pattern exists only inside the animation: when
 * it ends the stroke is the plain attribute again, so the rested glyph is the same pixels as an unanimated one.
 */
function drawOn(svg: SVGSVGElement, marks: readonly Mark[], fade: boolean): Animation[] {
  if (fade) return [svg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MO.enter, easing: EASE_OUT })];
  return marks.map((mark, index) => {
    const node = svg.children[index]!;
    const delay = Math.min(index, MO.staggerSteps) * MO.stagger;
    if (mark.kind === 'spark') {
      return node.animate([{ opacity: 0, transform: 'scale(0.4)' }, { opacity: 1, transform: 'scale(1)' }],
        { duration: MO.swap, delay: MO.sparkDelay, easing: EASE_OUT, fill: 'backwards' });
    }
    if (mark.kind === 'dot' || mark.kind === 'shade' || mark.dash) {
      return node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MO.swap, delay, easing: EASE_OUT, fill: 'backwards' });
    }
    const filled = mark.kind === 'tint';
    return node.animate([
      { strokeDasharray: '1 1.3', strokeDashoffset: 1.15, ...(filled ? { fillOpacity: 0 } : {}) },
      { strokeDasharray: '1 1.3', strokeDashoffset: 0, ...(filled ? { fillOpacity: TINT } : {}) },
    ], { duration: MO.arrive, delay, easing: EASE_OUT, fill: 'backwards' });
  });
}

export function AskGlyph({ name, size = 14, tone = 'current', motion, live = false, className }: AskGlyphProps) {
  const reduced = usePrefersReducedMotion();
  const root = useRef<SVGSVGElement>(null);
  const marks = GLYPHS[name];
  const drawing = motion === 'draw' && !reduced;
  const marching = motion === 'march' && name === 'area' && live && !reduced;

  useBeforePaint(() => {
    const svg = root.current;
    if (!drawing || !svg || typeof svg.animate !== 'function') return undefined;
    const animations = drawOn(svg, GLYPHS[name], FADES_IN.has(name));
    return () => { for (const animation of animations) animation.cancel(); };
    // Once per mount of a given glyph; a new `name` is a new drawing.
  }, [drawing, name]);

  useEffect(() => {
    const dashes = root.current?.firstElementChild;
    if (!marching || !dashes || typeof dashes.animate !== 'function') return undefined;
    const from = AREA.offset ?? 0;
    // One period exactly, so the loop has no seam.
    const animation = dashes.animate([{ strokeDashoffset: from }, { strokeDashoffset: from - AREA_PERIOD }],
      { duration: MO.halfTempo, easing: 'linear', iterations: Infinity });
    const release = holdLoopWhileHidden(animation);
    return () => { release(); animation.cancel(); };
  }, [marching]);

  const paint = tone === 'ask' ? 'var(--ask)' : 'currentColor';
  return <svg ref={root} data-ask-glyph={name} data-ask-glyph-live={live ? 'true' : undefined} aria-hidden="true" focusable="false"
    width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor"
    strokeWidth={Math.round(askGlyphStrokeWidth(size) * 1000) / 1000} strokeLinecap="round" strokeLinejoin="round"
    className={className ? `shrink-0 ${className}` : 'shrink-0'}>
    {marks.map((mark, index) => shapeNode(mark, index, paint, drawing, motion === 'twinkle'))}
  </svg>;
}
