/**
 * A page for an SVG that says no size of its own: as large as what it draws. It is found by drawing the file small, so
 * words, styles and effects count the way the browser shows them.
 */
import type { Rgba8Pixels } from '@/lib/export/pngWriter';

import { drawSvgPicture, parseSvgText } from './svgPicture';

interface SvgPage { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** Pixels along the longest edge of a trial drawing. */
const TRIAL_EDGE = 1_024;
const TRIALS = 8;
const FIRST_LOOK: SvgPage = { x: -1_000, y: -1_000, w: 4_000, h: 4_000 };
const LARGEST_LOOK = 1_000_000;
/** What a browser gives such a file, for a drawing that fills any page it is put on. */
const BROWSER_PAGE: SvgPage = { x: 0, y: 0, w: 300, h: 150 };

/** The part of the page a trial has paint on, and whether the page goes on around it; null when it has none. */
function paintedPart({ width, height, data }: Rgba8Pixels, page: SvgPage): (SvgPage & { readonly whole: boolean }) | null {
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0, at = 3; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, at += 4) {
      if (data[at] === 0) continue;
      if (x < left) left = x;
      if (x >= right) right = x + 1;
      if (y < top) top = y;
      bottom = y + 1;
    }
  }
  if (right === 0) return null;
  const across = page.w / width, down = page.h / height;
  return {
    x: page.x + left * across, y: page.y + top * down, w: (right - left) * across, h: (bottom - top) * down,
    whole: left > 0 && top > 0 && right < width && bottom < height,
  };
}

/** A trial finds an edge up to one of its pixels too far out: a whole number within that pixel is where it was drawn. */
function onWholeUnits({ x, y, w, h }: SvgPage, unit: number): SvgPage {
  const slack = unit / 1_000;
  const start = (found: number) => { const whole = Math.ceil(found - slack); return whole - found <= unit ? whole : found; };
  const end = (found: number) => { const whole = Math.floor(found + slack); return found - whole <= unit ? whole : found; };
  const left = start(x), top = start(y);
  return { x: left, y: top, w: end(x + w) - left, h: end(y + h) - top };
}

/** The same drawing on a page around all it draws, or null when it draws nothing. */
export async function withPageAroundDrawing(text: string): Promise<{ readonly text: string; readonly size: { readonly w: number; readonly h: number } } | null> {
  const parsed = parseSvgText(text);
  if (!parsed) throw new Error('This is not an SVG.');
  const on = ({ x, y, w, h }: SvgPage) => {
    parsed.documentElement.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
    return new XMLSerializer().serializeToString(parsed);
  };
  const placed = (page: SvgPage) => ({ text: on(page), size: { w: page.w, h: page.h } });
  let page = FIRST_LOOK;
  let close = false;
  for (let trial = 0; trial < TRIALS; trial += 1) {
    const pixels = await drawSvgPicture(on(page), TRIAL_EDGE);
    if (!pixels) throw new Error('The drawing cannot be drawn.');
    const found = paintedPart(pixels, page);
    if (!found?.whole) {
      if (page.w >= LARGEST_LOOK) return found ? placed(BROWSER_PAGE) : null;
      page = { x: page.x - 3.5 * page.w, y: page.y - 3.5 * page.h, w: 8 * page.w, h: 8 * page.h };
      close = false;
      continue;
    }
    const unit = Math.max(page.w / pixels.width, page.h / pixels.height);
    if (close && Math.max(found.w, found.h) > Math.max(page.w, page.h) / 2) return placed(onWholeUnits(found, unit));
    page = { x: found.x - 2 * unit, y: found.y - 2 * unit, w: found.w + 4 * unit, h: found.h + 4 * unit };
    close = true;
  }
  return placed(BROWSER_PAGE);
}
