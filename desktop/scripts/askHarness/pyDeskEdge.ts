/** The last step of each cut-out (cg/fine_edge.py): two networks of this Mac draw its edge hair by hair. Where they cannot, no mask comes back, and why. */
import { bringsItsCut } from '@/lib/automation/askSet/photoFacts';

import type { NamedTool } from '../pydesk/deskToolsPort';
import type { EdgeHost } from './fineEdge/edgeHost';
import { finerEdge, type Patience } from './fineEdge/finerEdge';
import { asPicture, isMaskOf, maskIn } from './pyDeskPictures';

/** So long a desk waits for room in memory, for all its photos together. Another program that holds a large model mostly lets go of it within a minute. */
const WAITS_MS = 600_000;

/** `own`: a program drew the mask itself. `settled`: two cut-out models, or one and the light in them, had their say on its openings. `waits`: of a set, whose edges are all to be of one hand. */
export function edgeTool(host?: EdgeHost, patience: Patience = { left: WAITS_MS }): NamedTool {
  return ({ own, settled, waits }, [photo, mask, ...more]) => (!photo || !isMaskOf(mask, photo) || more.length || typeof own !== 'boolean' || typeof settled !== 'boolean' || typeof waits !== 'boolean' ? null : {
    // Whether it may wait is no part of the question: an answer for one photo is good for the same one in a set.
    args: { own, settled },
    make: async ([of, cover], signal) => {
      // What came cut out keeps the edge that somebody gave it.
      if (bringsItsCut(of!)) return { value: { by: 'mask', why: '', isPassing: false, isSame: false }, blocks: [] };
      const { by, isPassing, isSame, mask: made, why } = await finerEdge(of!, maskIn(asPicture(of!), cover!).data, signal, { isOwn: own, isSettled: settled, ...(host ? { host } : {}), ...(waits ? { patience } : {}) });
      return { value: { by, why, isPassing, isSame }, blocks: by === 'networks' ? [made] : [], isPassing };
    },
    sizes: ({ by }) => (by === 'networks' ? [photo.width * photo.height] : []),
  });
}
