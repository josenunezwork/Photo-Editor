import { useLayoutEffect, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';

/**
 * What a slider's value means, drawn as its track. `amount` is a plain bar. `size` a wedge, `opacity` a checker
 * turning solid, `hardness` a soft end becoming a crisp one and `feather` its mirror; those four keep the fill up to the value. The
 * colour kinds are ramps with no fill. A value that goes both ways is any kind with an `origin`.
 */
export type SliderKind = 'amount' | 'size' | 'opacity' | 'hardness' | 'feather' | 'temperature' | 'tint' | 'hue' | 'saturation' | 'exposure';

const RAMPS: ReadonlySet<SliderKind> = new Set(['temperature', 'tint', 'hue', 'saturation', 'exposure']);

const KIND_BY_PARAM: Readonly<Record<string, SliderKind>> = {
  brightness: 'exposure', exposure: 'exposure', feather: 'feather', hue: 'hue', lightness: 'exposure', opacity: 'opacity', radius: 'size',
  saturation: 'saturation', size: 'size', temperature: 'temperature', tint: 'tint', vibrance: 'saturation',
};

/** The kind an effect parameter's stored name stands for. */
export function sliderKindOfParam(name: string): SliderKind {
  return Object.hasOwn(KIND_BY_PARAM, name) ? KIND_BY_PARAM[name]! : 'amount';
}

/** `clip` is the filled part, as a CSS inset; `at` is where the value sits, 0-100. */
export function SliderTrackArt({ at, clip, gradient, kind }: { at: number; clip: string; gradient?: string; kind: SliderKind }) {
  const ramp = gradient !== undefined || RAMPS.has(kind);
  return (
    <span aria-hidden="true" className="slider-art" data-kind={gradient ? undefined : kind} data-ramp={ramp ? '' : undefined}
      style={gradient ? { ['--slider-ramp' as string]: gradient } : undefined}>
      <span className="slider-ink" data-slider-base="" />
      {ramp ? null : <span className="slider-fill" data-slider-range="" style={{ clipPath: clip, ['--slider-at' as string]: `${at}%` }} />}
    </span>
  );
}

/** Nine units wide, not eight, so the one-unit line in the middle lands on whole pixels. */
export function SliderThumbArt({ catches }: { catches: number }) {
  return <>
    {catches > 0 ? <span className="slider-catch" key={catches} /> : null}
    <svg className="slider-thumb" preserveAspectRatio="none" viewBox="0 0 9 16">
      <rect className="slider-grip" height="8" rx="0.5" width="1" x="4" y="4" />
      <circle className="slider-mark" cx="4.5" cy="8" r="1.75" />
    </svg>
  </>;
}

const PLATE_GAP_PX = 8;
const PLATE_EDGE_PX = 6;

/** The words a plate standing on `bottom` would cover. */
function wordsUnder(middle: number, bottom: number, half: number, height: number): DOMRect | null {
  for (const x of [middle - half, middle, middle + half]) {
    for (const node of document.elementFromPoint(x, bottom - height / 2)?.childNodes ?? []) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const words = range.getBoundingClientRect();
      if (words.left < middle + half && words.right > middle - half && words.top < bottom && words.bottom > bottom - height) return words;
    }
  }
  return null;
}

/** Moves the plate toward the track's middle until it clears the slider's own name, or a figure written beside it. */
function besideWords(middle: number, bottom: number, half: number, height: number, trackMiddle: number): number {
  if (typeof document.elementFromPoint !== 'function') return middle;
  let place = middle;
  for (let step = 0; step < 3; step += 1) {
    const words = wordsUnder(place, bottom, half, height);
    if (!words) return place;
    place = middle < trackMiddle ? words.right + PLATE_EDGE_PX + half : words.left - PLATE_EDGE_PX - half;
  }
  // No room between the two: it stands over the thumb.
  return middle;
}

/**
 * The value above the thumb while it is dragged. It is placed on the body, so no scrolling panel cuts it, and set to the
 * thumb's own position after every render: it follows with no easing. `thumb` must be a plain element's ref: Radix's
 * composed refs are empty while a child's layout effect runs.
 */
export function SliderPlate({ leaving, still, text, thumb }: { leaving: boolean; thumb: RefObject<HTMLElement | null>; still: boolean; text: string }) {
  const plate = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const dot = thumb.current?.getBoundingClientRect();
    const element = plate.current;
    if (!dot || !element) return;
    const body = element.firstElementChild as HTMLElement;
    const half = body.offsetWidth / 2 + PLATE_EDGE_PX;
    const middle = dot.left + dot.width / 2;
    const bottom = dot.top - PLATE_GAP_PX;
    const track = thumb.current?.closest('.slider-root')?.getBoundingClientRect() ?? dot;
    const left = besideWords(Math.max(half, Math.min(window.innerWidth - half, middle)), bottom, body.offsetWidth / 2, body.offsetHeight, track.left + track.width / 2);
    element.toggleAttribute('data-aside', Math.abs(middle - left) > half - 2 * PLATE_EDGE_PX);
    element.style.transform = `translate(${left}px, ${bottom}px)`;
    element.style.setProperty('--slider-tail', `${middle - left}px`);
  });
  return createPortal(
    <div aria-hidden="true" className="slider-plate" data-leaving={leaving ? '' : undefined} data-slider-bubble="" data-still={still ? '' : undefined} ref={plate}>
      <div className="slider-plate-body">{text}
        <svg className="slider-plate-tail" style={{ marginLeft: 'var(--slider-tail)' }} viewBox="0 0 9 4"><path d="M0 0h9C7 0 5.8 4 4.5 4S2 0 0 0z" /></svg>
      </div>
    </div>, document.body);
}
