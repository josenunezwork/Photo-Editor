import { dilate, erode } from '@/lib/marketplace/morphology';
import { estimateStudioSweepField, sampleStudioSweepAt } from '@/lib/marketplace/plainBackgroundCutout';
import { subjectMaskOverlap, type deriveClassicalSubject } from './methodLocalSubject';

/**
 * When the object model drew the quick outline's own product closer. `inside`, `covers`: least share of the model's outline that lies in the
 * quick one, and of the quick one that it keeps. `product`: most of its own area that what it leaves out may hold in colours that are not the
 * backdrop's; six right outlines measured 0.02 or less, a mug without its handle 0.1. `person`: the share of the outline from which a person
 * mask means a person or an animal. It lay on 0.92 to 0.96 of people and a dog, and on 0.47 to 0.72 of a mug and three shoes.
 */
const CLOSER = Object.freeze({ inside: 0.98, covers: 0.7, product: 0.04, person: 0.85 });
/** Working pixels past the model's outline that are its own soft edge, how far a colour may be from the backdrop's, and the least light it is known in. */
const EDGE = 3, NEAR = 14, SHADE = 0.35;

/** Why the model's outline does not stand in for the quick one, or null when it is the same product drawn closer. Both on the working grid. */
export function notCloser({ working, workingAlpha, sweep }: ReturnType<typeof deriveClassicalSubject>, closer: Uint8Array, people: Uint8Array | null): string | null {
  const { width, height, data } = working, field = sweep ?? estimateStudioSweepField(working);
  if (!workingAlpha || !field) return 'contradicts-classical-mask';
  const { inside, otherInside } = subjectMaskOverlap(closer, workingAlpha);
  if (inside < CLOSER.inside || otherInside < CLOSER.covers) return 'contradicts-classical-mask';
  if (people && subjectMaskOverlap(closer, people).inside >= CLOSER.person) return 'person-or-animal';
  // What the quick outline holds beyond the closer one is backdrop, lit or in shade. A handle or a strap there would be lost unseen.
  const on = closer.map(v => v >= 128 ? 1 : 0), near = dilate(on, width, height, EDGE), other = new Uint8Array(on.length), ground = new Float64Array(3);
  let area = 0, left = 0;
  for (let i = 0; i < on.length; i++) {
    area += on[i]!;
    if (near[i] || workingAlpha[i]! < 128) continue;
    sampleStudioSweepAt(field, i % width, Math.floor(i / width), ground);
    const [r, g, b] = ground as unknown as [number, number, number], [pr, pg, pb] = [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!];
    const lit = Math.max(SHADE, Math.min(1.05, (r * pr + g * pg + b * pb) / Math.max(1, r * r + g * g + b * b)));
    if (Math.hypot(r * lit - pr, g * lit - pg, b * lit - pb) > NEAR) other[i] = 1;
  }
  for (const v of erode(other, width, height, 1)) left += v;
  return left > CLOSER.product * area ? 'contradicts-classical-mask' : null;
}
