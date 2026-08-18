/**
 * The one definition of "these pixel elements are that authored layout".
 *
 * A `DesignCandidateSpecV1` carries two descriptions of the same composition:
 * the authored `layout` in permille space, and the `elements` a renderer reads
 * in pixels. They are only the same composition if the elements are *exactly*
 * what the single shared `mapStudioFrameToPixelsV1` produces from the layout —
 * so this module recomputes the projection and requires equality. It is never a
 * tolerance and never a repair.
 *
 * It lives in its own leaf module because the compiler and the Creative Council
 * both need it and neither may import the other. Before CS4a the council's
 * equivalent guard was a per-preset allowlist over element look tokens; that
 * allowlist could not survive authored layouts, and dropping it left the council
 * with nothing at all constraining `spec.elements`. This is the replacement, and
 * it is strictly stronger: it pins every element field and every coordinate,
 * not just the look token.
 *
 * Pure arithmetic over parsed data. It grants nothing and reads nothing.
 */
import { parseCreativeLayoutV1, type CreativeLayoutV1, type CreativeStudioLayoutFrameV1, type DesignCandidateSpecV1 } from './contracts';
import { mapStudioFrameToPixelsV1 } from './frameMapping';

/** One element against one authored frame, at one exact canvas size. */
export function studioElementProjectsFrameV1(
  element: DesignCandidateSpecV1['elements'][number],
  frame: CreativeStudioLayoutFrameV1,
  canvasWidth: number,
  canvasHeight: number,
): boolean {
  const mapped = mapStudioFrameToPixelsV1(frame, canvasWidth, canvasHeight);
  if (!mapped) return false;
  return element.role === frame.role
    && element.textSource === frame.textSource && element.palette === frame.palette && element.emphasis === frame.emphasis && element.preset === frame.preset
    && element.x === mapped.x
    && element.y === mapped.y
    && element.width === mapped.width
    && element.height === mapped.height;
}

/**
 * Returns the candidate's authored layout when its pixel elements are exactly
 * that layout's projection, and `null` otherwise. `null` means "these are two
 * different compositions in one record" — never "close enough".
 */
export function projectedCreativeLayoutV1(spec: DesignCandidateSpecV1): CreativeLayoutV1 | null {
  const layout = parseCreativeLayoutV1(spec.layout);
  if (!layout || layout.frames.length !== spec.elements.length) return null;
  return layout.frames.every((frame, index) => studioElementProjectsFrameV1(spec.elements[index]!, frame, spec.canvasWidth, spec.canvasHeight)) ? layout : null;
}
