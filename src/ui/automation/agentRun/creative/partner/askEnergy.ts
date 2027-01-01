import { ENERGY_DRAINED, ENERGY_REST, energyView, type EnergyTints, type EnergyView } from '@/ui/primitives/energy';
import { energyTints } from '@/ui/primitives/energyTints';
import { energyOutline, energySampleBase64Rgba } from '@/ui/automation/agentRun/creative/partner/askEnergyPixels';
import type { GeneralImagePhotoWorkStep } from '@/ui/automation/agentRun/generalImage/generalImageCanvasResultCopy';

/**
 * Ask's states as energy (docs/adr/0235-draft-adr-energy-light-only-where-ask-is-working-in-the.md). Read-only: every input is something Ask already
 * shows in words, so the light can never claim more than the words beside it.
 */

/** About the luminance of the ground round the photo (`--bg-canvas`), which a whole photo's light is judged against. */
const GROUND_LUMINANCE = { dark: 0.03, light: 0.55 } as const;

/** What `--energy-veil` (60% black), the casing that travels with an area light, leaves of the photo under it. Keep the two in step. */
export const ASK_ENERGY_AREA_VEIL = 0.4;

/** While the engine works on the photo: the step it reports, or rest when it reports none. */
export function askEnergyForPhotoStep(step: GeneralImagePhotoWorkStep | null): EnergyView {
  switch (step) {
    case 'reading': return energyView('reading');
    case 'planning': return energyView('planning');
    case 'painting': return energyView('working');
    case 'checking': return energyView('proving');
    default: return ENERGY_REST;
  }
}

// The listening level: the lowest level that is still lit.
const BEHIND_DRAFT_LEVEL = 0.25;

/**
 * While a draft is already on the photo and the engine is still improving it: the same step, held at the
 * lowest lit level, so the light says "still working" without competing with the draft under it.
 */
export function askEnergyBehindDraft(step: GeneralImagePhotoWorkStep | null): EnergyView {
  const view = askEnergyForPhotoStep(step);
  return view.level > 0 ? { ...view, level: Math.min(view.level, BEHIND_DRAFT_LEVEL) } : view;
}

/** Fractions (0..1) of a mask's frame that hold the marked pixels (alpha at least 128); null when nothing is marked. */
export type AskEnergyBounds = Readonly<{ left: number; top: number; right: number; bottom: number }>;

export function askEnergyMaskBounds(mask: Readonly<{ width: number; height: number }>, rgba: ArrayLike<number> | null): AskEnergyBounds | null {
  if (!rgba || !(mask.width > 0 && mask.height > 0) || rgba.length < mask.width * mask.height * 4) return null;
  // Sampled on a grid of at most 640 on the long side, like the outline: placement needs a box, not exact pixels.
  const stride = Math.max(1, Math.floor(Math.max(mask.width, mask.height) / 640));
  let minX = mask.width, minY = mask.height, maxX = -1, maxY = -1;
  for (let y = 0; y < mask.height; y += stride) {
    for (let x = 0; x < mask.width; x += stride) {
      if ((rgba[(y * mask.width + x) * 4 + 3] ?? 0) < 128) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return maxX < 0 ? null : { left: minX / mask.width, top: minY / mask.height, right: Math.min(mask.width, maxX + stride) / mask.width, bottom: Math.min(mask.height, maxY + stride) / mask.height };
}

/** Room left between the photo's edge and the pill, in CSS pixels. */
export const PILL_INSET = 12;

type Box = Readonly<{ left: number; top: number; width: number; height: number }>;

/** Where the working pill sits: which edge of the photo, its top, and its horizontal centre, in the frame's pixels. */
export type AskEnergyPillPlace = Readonly<{ edge: 'top' | 'bottom'; top: number; centre: number }>;

/**
 * Where the working pill sits, so it never covers what the light is drawing or the result's controls: the photo edge
 * with more room between it and the marked object first, centred, then moved sideways off the mark, then the other
 * edge. `limits` keeps the pill clear of the canvas chrome above and below the photo. Without a mark the pill keeps
 * the bottom edge. When every place is blocked it takes the farther edge, centred.
 */
export function askEnergyPillPlace(marked: Box | null, frame: Box, pill: Readonly<{ width: number; height: number }>, obstacles: readonly (Box | null)[],
  limits: Readonly<{ minTop: number; maxTop: number; minCentre: number; maxCentre: number }> | null = null): AskEnergyPillPlace {
  const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));
  const topOf = (edge: 'top' | 'bottom') => {
    const raw = edge === 'top' ? frame.top + PILL_INSET : frame.top + frame.height - PILL_INSET - pill.height;
    return limits ? clamp(raw, limits.minTop, limits.maxTop) : raw;
  };
  const centreOf = (value: number) => limits ? clamp(value, limits.minCentre, limits.maxCentre) : value;
  const overlaps = (a: Box, b: Box | null) => b !== null && a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
  const middle = frame.left + frame.width / 2;
  const preferred: 'top' | 'bottom' = marked && marked.top - frame.top > frame.top + frame.height - (marked.top + marked.height) ? 'top' : 'bottom';
  const other: 'top' | 'bottom' = preferred === 'top' ? 'bottom' : 'top';
  // Sideways, away from the mark: past its far side, on the side of the photo it leaves more room on.
  const sideways = marked ? marked.left + marked.width / 2 < middle
    ? Math.max(middle, marked.left + marked.width + PILL_INSET + pill.width / 2)
    : Math.min(middle, marked.left - PILL_INSET - pill.width / 2) : middle;
  const candidates: AskEnergyPillPlace[] = [preferred, other].flatMap(edge => [middle, sideways].map((centre): AskEnergyPillPlace => ({ edge, top: topOf(edge), centre: centreOf(centre) })));
  const free = candidates.find(place => {
    const box = { left: place.centre - pill.width / 2, top: place.top, width: pill.width, height: pill.height };
    return !overlaps(box, marked) && obstacles.every(obstacle => !overlaps(box, obstacle));
  });
  return free ?? candidates[0]!;
}

/** Keep writes at full size and reports a measured fraction; until the first report it is unknown, not zero. */
export function askEnergyForKeep(keeping: boolean, progress: number | null): EnergyView {
  return keeping ? energyView('keeping', progress) : ENERGY_REST;
}

/** The panel's line: a paused or held request is drained (grey, still); a running one travels. */
export function askEnergyForPanelStage(stage: string | null): EnergyView {
  if (stage === null) return ENERGY_REST;
  return stage === 'paused' ? ENERGY_DRAINED : energyView('working');
}

type Rgba = Readonly<{ width: number; height: number; rgbaBase64: string }>;
type Frame = Readonly<{ left: string; top: string; width: string; height: string }>;

/**
 * The light's tones for this request, from 144 pixels of the capture Ask already holds. An area request
 * captures its padded area, so its samples are that area and its light is judged on the area under the
 * dark track; a whole photo is judged against the canvas surround, where its light falls.
 */
export function askEnergyTints(source: Rgba | null, area: boolean): EnergyTints | null {
  if (!source) return null;
  return energyTints(energySampleBase64Rgba(source), area ? { veil: ASK_ENERGY_AREA_VEIL } : { backdrop: GROUND_LUMINANCE[document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'] });
}

/**
 * Where a draft's reveal opens from and how far it has to open: the middle of the area that changed and
 * just past that area's corners, or the photo's middle and corners. `circle()` measures its percentage on
 * the frame's diagonal over √2, so the radius is worked out in pixels first; a radius that overshoots
 * spends the animation on nothing visible.
 */
export function askEnergyReveal(areaFrame: Frame | null, frame: Readonly<{ width: number; height: number }>): Readonly<{ origin: string; radius: string }> {
  const whole = { origin: '50% 50%', radius: '75%' };
  if (!areaFrame || !(frame.width > 0 && frame.height > 0)) return whole;
  const [left, top, width, height] = [areaFrame.left, areaFrame.top, areaFrame.width, areaFrame.height].map(value => Number.parseFloat(value));
  if (![left, top, width, height].every(Number.isFinite)) return whole;
  const reach = Math.hypot(width! / 100 * frame.width, height! / 100 * frame.height) / 2;
  const reference = Math.hypot(frame.width, frame.height) / Math.SQRT2;
  const round = (value: number) => String(Math.round(value * 10) / 10);
  return { origin: `${round(left! + width! / 2)}% ${round(top! + height! / 2)}%`, radius: `${round(Math.min(150, reach / reference * 100 + 2))}%` };
}

/** The top-bar button and composer rule lives in the shell (the button is precached); re-exported for Ask's own callers. */
export { askButtonEnergy, askComposerEnergy, type AskChromeEnergy } from '@/lib/shell/askEnergyChrome';

/**
 * A marked shape's outline as a CSS `url(...)`, drawn once on a small 2D canvas (display only; it never
 * touches the photo's pixels). Null when the mask covers everything or nothing, cannot be read, or there is
 * no canvas: the caller then lights the frame instead.
 */
export function askEnergyOutlineUrl(mask: Readonly<{ width: number; height: number }>, rgba: ArrayLike<number> | null): string | null {
  if (!rgba || typeof document === 'undefined') return null;
  let covered = true;
  for (let offset = 3; offset < rgba.length && covered; offset += 4) covered = (rgba[offset] ?? 0) >= 128;
  if (covered) return null;
  const outline = energyOutline(rgba, mask.width, mask.height);
  if (!outline) return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = outline.width; canvas.height = outline.height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    const image = context.createImageData(outline.width, outline.height);
    image.data.set(outline.data);
    context.putImageData(image, 0, 0);
    return `url(${canvas.toDataURL('image/png')})`;
  } catch { return null; }
}
