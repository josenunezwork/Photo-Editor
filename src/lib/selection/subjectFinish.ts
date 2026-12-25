import { findSubjectAcrossSurfaces } from './subjectAcrossSurfaces';
import { clearSubjectOpenings, findSubjectOpenings } from './subjectOpenings';
import { fitSubjectOutline } from './subjectOutline';

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

export interface FoundSubject {
  /** 0 to 255 at the photo's size. */
  readonly alpha: Uint8Array;
  /** The finder's own doubt about it. */
  readonly unsure: boolean;
  /** Found by contrast alone, the last resort, whose outline may run through the product. */
  readonly byContrast?: boolean;
}

export interface SubjectFinishPorts {
  /** The photo as shown, no longer than about 1500 pixels, and at its own size. */
  preview(): Promise<Photo | null>;
  full(): Promise<Photo | null>;
  /** Fits an answer at the preview's size to the photo at its own size. */
  refine(seed: Uint8Array, grid: { readonly width: number; readonly height: number }): Promise<Uint8Array | null>;
}

/** How well a product across surfaces must be told from them, and lie on the photo's edges, to need no second look. */
const SURE_EXPLAINED = 0.98, SURE_ON_EDGE = 0.97;

/**
 * The last look at a found subject before a person sees it, for Select Subject and Replace Background alone: Ask, the
 * engine and the batch take the finder's answer as it is, and theirs must not move. Where the finder went by contrast alone or gave
 * up (`found` null), a product in front of a wall and a table is looked for whole; then openings still filled with the old
 * backdrop are cleared. Null when there is still no subject.
 */
export async function finishFoundSubject(
  found: FoundSubject | null, width: number, height: number, { preview, full, refine }: SubjectFinishPorts,
): Promise<FoundSubject | null> {
  const small = await preview();
  if (!small) return found;
  for (let i = 3; i < small.data.length; i += 4) if (small.data[i] !== 255) return found;
  let result = found;
  if (!found || found.byContrast) {
    const whole = findSubjectAcrossSurfaces(small);
    if (whole && (!found || whole.completes(found.alpha, width, height))) {
      const outlined = fitSubjectOutline(whole.seed, whole.width, whole.height, small);
      const alpha = small.width === width && small.height === height ? outlined : await refine(outlined, { width: small.width, height: small.height });
      if (alpha?.length === width * height) result = { alpha, unsure: whole.notched || whole.explained < SURE_EXPLAINED || whole.onEdge < SURE_ON_EDGE };
    }
  }
  if (!result) return null;
  const { width: w, height: h } = small;
  let mask = result.alpha;
  if (w !== width || h !== height) {
    mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) mask[y * w + x] = result.alpha[Math.floor((y + 0.5) * height / h) * width + Math.floor((x + 0.5) * width / w)]!;
  }
  const openings = findSubjectOpenings(mask, small);
  if (!openings.length) return result;
  const photo = w === width && h === height ? small : await full();
  if (photo?.width !== width || photo.height !== height) return result;
  return { alpha: clearSubjectOpenings(result.alpha, photo, openings, w, h), unsure: result.unsure || openings.some(opening => opening.doubtful) };
}
