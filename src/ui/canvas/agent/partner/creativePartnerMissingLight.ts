import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentPlacedStepV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { autoCorrectionKind, namedCorrectionKind } from '@/lib/automation/agent/creativePartner/autoCorrectionRequest';
import { isBrightEnough } from '@/lib/automation/agent/creativePartner/measuredEnhancement';
import { readMeasuredWish } from '@/lib/automation/agent/creativePartner/namedProblems';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { sideInShade, type SideShade } from '@/lib/automation/agent/creativePartner/sideShade';
import { enhancePhoto } from '@/lib/automation/agent/creativePartner/unnamedFaults';
import { withDraftExposure } from '@/lib/automation/agent/creativePartner/photoStatisticsExposure';

type Photo = Readonly<{ renderer: Compositor; document: Document }>;
/** The photo small, each pixel the mean of what it covers, so that grain does not hide the shade's edge. Null where it cannot be read. */
async function shadeSample({ renderer, document }: Photo, signal: AbortSignal) {
  try { return typeof renderer.captureCompositeSampleAsync === 'function' ? await renderer.captureCompositeSampleAsync(document, 512, signal, undefined, true) : null; } catch { return null; }
}
const pause = (): Promise<void> => new Promise(done => { setTimeout(done, 0); });

/** The shade with its hard edge where the photo itself has it: only narrow strips along the edge are read at full size. Null where they do not show it. */
async function placedOnPhoto(shade: SideShade, { renderer, document }: Photo, signal: AbortSignal): Promise<SideShade | null> {
  const near = shade.closer?.(document.width, document.height);
  if (!near) return shade;
  if (typeof renderer.readCompositeRegionPixelsSrgbAsync !== 'function') return null;
  try {
    const pixels: ReadbackPixels[] = [];
    for (const strip of near.strips) {
      const read = await renderer.readCompositeRegionPixelsSrgbAsync(document, strip, signal);
      if (!read) return null;
      pixels.push(read);
    }
    // Placing the edge is the longest piece of work here, so the window gets its turn before and after it.
    await pause();
    const placed = near.placed(pixels);
    await pause();
    return placed;
  } catch { return null; }
}

/** A side in shade: what was said about it, the step that lights it, and where that light goes. Without `mask` the side has its light already and gets one step more. */
export interface SideShadeStep {
  readonly said: string;
  readonly step: CreativeAssignmentPlacedStepV1;
  readonly side: 'left' | 'right';
  readonly mask: ((width: number, height: number) => Uint8Array) | null;
}

/**
 * The photo says which side lies in shade, how much light it lacks and how the shade runs out. Null when no side does.
 * "One side is too dark" asks for it. "Fix this photo" does when nothing else is wrong with the photo, and then the shade
 * has to be clearer, its edge has to be found on the photo itself, and a side that the draft has lit already is let be.
 */
export async function sideShadeStep(said: readonly string[], photo: Photo, signal: AbortSignal, measured: () => Promise<Readonly<{ sample: Parameters<typeof sideInShade>[0]; whole: PhotoStatistics | null }> | null>,
  graph: CreativeAssignmentGraphV1, placeOf: (regionId: string) => string | null): Promise<SideShadeStep | null> {
  const named = said.find(text => readMeasuredWish(text) === 'even'), unnamed = said.length > 1 ? namedCorrectionKind : autoCorrectionKind;
  const text = named ?? said.find(words => (unnamed(words) ?? 'colour') !== 'colour');
  if (text === undefined) return null;
  if (named === undefined) {
    const stats = withDraftExposure((await measured())?.whole ?? null, graph, placeOf);
    if (!stats || stats.draftLightsSide || enhancePhoto(stats, unnamed(text)!).length) return null;
  }
  const sample = await shadeSample(photo, signal) ?? (await measured())?.sample, found = sample && !signal.aborted ? await sideInShade(sample, pause) : null;
  if (!found || named === undefined && !found.sure) return null;
  // The person has named the other side: that one is dark for a reason of its own.
  if ((/\b(?:left|right)\b/iu.exec(text)?.[0].toLowerCase() ?? found.side) !== found.side) return null;
  const given = graph.operations.some(operation => operation.kind === 'exposure' && operation.scope.kind === 'region' && placeOf(operation.scope.regionId) === found.side);
  const shade = given ? found : await placedOnPhoto(found, photo, signal) ?? (named === undefined ? null : found);
  if (!shade) return null;
  // Quarter stops: Ask refuses an amount that is no whole number of thousandths. The mask takes off what is too much.
  const stops = Math.ceil(shade.stops * 4) / 4;
  return { said: text, side: shade.side, mask: given ? null : (width, height) => shade.mask(width, height, stops),
    step: { text, placed: { look: given ? 'a bit brighter' : `brighter by ${stops} stops`, wording: text, target: shade.side } } };
}

/** "It's too dark" about a photo that is bright all over. */
export function askedForLightItHas(text: string, stats: PhotoStatistics | null, graph: CreativeAssignmentGraphV1): boolean {
  const seen = readMeasuredWish(text) === 'light' ? withDraftExposure(stats, graph) : null;
  return seen !== null && isBrightEnough(seen);
}
