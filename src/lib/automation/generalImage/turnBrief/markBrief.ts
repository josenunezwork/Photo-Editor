/**
 * What a planner turn is told about the area the person marked. The text is fixed, so nothing about the mark itself is in
 * it: no name, place or size. Only ./index.ts loads this file; read its header before importing it from anywhere else.
 */
import { layerProgramOfferedQueryKinds, type GeneralImageLayerProgramContext } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartQuery } from '@/lib/automation/generalImage/layerProgramTypes';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';

/** The marked area as a query. The device ignores the key, but a key that is not a plain id (one space is enough) voids the reply. */
export const MARKED_AREA_QUERY = { kind: 'person-selection', regionKey: 'marked-area' } as const satisfies PartQuery;

/**
 * Whether this mask is what the person has marked. `scene.hasUserMask` does not say: it is set for any mask, and after a paid
 * edit the engine's own area comes as one, `lp-target` from the draft or `selection` from the canvas. The canvas gives that id
 * to all its masks and the name `Marked area` only to an area the person marked. Its others are the engine's area, the whole
 * photo, or everything but a selection the person protects. A `kept-area` is one they marked for an earlier turn, and have
 * since cleared or replaced (`assetsAsMarkedNow`).
 */
function isPersonsMark({ id, name, role }: GeneralImageModelRequest['assets'][number]): boolean {
  return role === 'mask' && (id === 'selection' ? name === 'Marked area' : id !== 'lp-target' && id !== 'kept-area');
}

const POINTING_WORDS = ' Words that point without naming a target (this, that, it, here) mean what the person marked, not the whole photo: ground that object with a pick or find query.';

// Beside a reference "this" can be either one, so its part in the request decides, as the reference sentence of a plan turn
// says. The other turns have no such sentence, so this one names the reference itself.
const POINTING_WORDS_BESIDE_REFERENCE = ' The person also marked the photo. When their words only point (this, that, it, here), what to place or match is the attached reference (scene.logoReference), and where it goes or what changes is what they marked, not the whole photo:'
  + ' "put this here" places the reference where they marked, and "make it look like this" gives what they marked the look of the reference. Ground the marked object with a pick or find query.';

// The object comes first because a rough mark overruns it, and this query would edit the overrun too. A removal needs a
// find: only there does the device grow the marked area over the object's edge, which would otherwise stay as a ring.
const MARKED_AREA_WORDS = ` For a place, or when you cannot tell which object it is, ground where in a ${MARKED_AREA_QUERY.kind} query (regionKey:"${MARKED_AREA_QUERY.regionKey}"), which is exactly the area they marked, not a search for people; never use it for a removal.`;

/** Empty unless the person marked the photo and this turn offers the query. */
export function markedAreaHint(
  request: Pick<GeneralImageModelRequest, 'assets'>, lp: GeneralImageLayerProgramContext, hasPersonSuppliedReference: boolean,
): string {
  if (!request.assets.some(isPersonsMark) || !layerProgramOfferedQueryKinds(lp).includes(MARKED_AREA_QUERY.kind)) return '';
  return (hasPersonSuppliedReference ? POINTING_WORDS_BESIDE_REFERENCE : POINTING_WORDS) + MARKED_AREA_WORDS;
}
