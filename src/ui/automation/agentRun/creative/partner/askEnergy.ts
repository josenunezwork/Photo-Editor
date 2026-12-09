import { ENERGY_DRAINED, ENERGY_REST, energyOutline, energySampleBase64Rgba, energyTints, energyView, type EnergyTints, type EnergyView } from '@/ui/primitives/energy';
import type { GeneralImagePhotoWorkStep } from '@/ui/automation/agentRun/generalImage/generalImageCanvasResultCopy';

/**
 * Ask's states as energy (docs/adr/0235-draft-adr-energy-light-only-where-ask-is-working-in-the.md). Read-only: every input is something Ask already
 * shows in words, so the light can never claim more than the words beside it.
 */

/** The canvas surround is dark in both appearances, so a whole photo's light is always judged against it. */
export const ASK_ENERGY_SURROUND_LUMINANCE = 0.03;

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
  return energyTints(energySampleBase64Rgba(source), area ? { veil: ASK_ENERGY_AREA_VEIL } : { backdrop: ASK_ENERGY_SURROUND_LUMINANCE });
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

/**
 * The top-bar Ask button and the composer, from three facts already on screen: a lit energy primitive is
 * mounted (`working`), a draft is on the photo (`draft`), and Ask's panel is showing (`askShowing`).
 *
 * Button: grey at rest; lit while Ask works; lit when a draft waits and Ask's panel is not showing, because
 * then the button is the way back to something waiting. With the panel showing and a draft waiting it is
 * grey: Keep is the lit control.
 * Composer: carries the light while Ask works; steps back to a neutral focus line while a draft waits.
 */
export type AskChromeEnergy = 'rest' | 'working' | 'waiting';
export function askButtonEnergy(input: Readonly<{ working: boolean; draft: boolean; askShowing: boolean }>): AskChromeEnergy {
  if (input.working) return 'working';
  return input.draft && !input.askShowing ? 'waiting' : 'rest';
}
export function askComposerEnergy(input: Readonly<{ working: boolean; draft: boolean }>): AskChromeEnergy {
  return input.working ? 'working' : input.draft ? 'waiting' : 'rest';
}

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
