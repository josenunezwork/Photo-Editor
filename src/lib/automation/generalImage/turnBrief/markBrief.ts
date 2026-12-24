/**
 * What a planner turn is told about the area the person marked. The text is fixed, so nothing about the mark itself is in
 * it: no name, place or size. Only ./index.ts loads this file; read its header before importing it from anywhere else.
 */
import { layerProgramOfferedQueryKinds, type GeneralImageLayerProgramContext } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartQuery } from '@/lib/automation/generalImage/layerProgramTypes';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';

/** The marked area as a query. The device ignores the key, but a key that is not a plain id (one space is enough) voids the reply. */
export const MARKED_AREA_QUERY = { kind: 'person-selection', regionKey: 'marked-area' } as const satisfies PartQuery;

/** The canvas's name for the mask of a "protect it" selection: everything except what the person selected. */
const PROTECTED_COMPLEMENT_NAME = 'Protected selection complement';

// The object comes first because a rough mark overruns it, and this query would edit the overrun too. A removal needs a
// find: only there does the device grow the marked area over the object's edge, which would otherwise stay as a ring.
const MARKED_AREA_HINT = ' Words that point without naming a target (this, that, it, here) mean what the person marked, not the whole photo: ground that object with a pick or find query.'
  + ` For a place, or when you cannot tell which object it is, ground where in a ${MARKED_AREA_QUERY.kind} query (regionKey:"${MARKED_AREA_QUERY.regionKey}"), which is exactly the area they marked, not a search for people; never use it for a removal.`;

/** Empty when nothing is marked, when the mask is the space around a protected selection, or when this turn does not offer the query. */
export function markedAreaHint(request: Pick<GeneralImageModelRequest, 'assets'>, lp: GeneralImageLayerProgramContext): string {
  const marked = lp.scene.hasUserMask === true
    && !request.assets.some(asset => asset.role === 'mask' && asset.name === PROTECTED_COMPLEMENT_NAME);
  return marked && layerProgramOfferedQueryKinds(lp).includes(MARKED_AREA_QUERY.kind) ? MARKED_AREA_HINT : '';
}
