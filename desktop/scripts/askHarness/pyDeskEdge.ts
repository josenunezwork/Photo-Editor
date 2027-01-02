/** The last step of each cut-out (cg/fine_edge.py): two networks of this Mac draw its edge hair by hair. Where they cannot, no mask comes back, and why. */
import { bringsItsCut } from '@/lib/automation/askSet/photoFacts';

import type { NamedTool } from '../pydesk/deskToolsPort';
import type { EdgeHost } from './fineEdge/edgeHost';
import { finerEdge, stillSaid, type Patience } from './fineEdge/finerEdge';
import { asPicture, isMaskOf, maskIn } from './pyDeskPictures';

/** So long a desk waits for room in memory, for all its photos together. An idle model of another app stays resident for minutes, so a set waits briefly for one that is leaving and otherwise uses the mask's own edge. */
const WAITS_MS = 15_000;

/** `own`: a program drew the mask itself. `said`: what speaks against it. `settled`: two cut-out models, or one and the light in them, had their say on its openings. `waits`: of a set, whose edges are all to be of one hand. */
export function edgeTool(host?: EdgeHost, patience: Patience = { left: WAITS_MS }): NamedTool {
  return ({ own, said, settled, waits }, [photo, mask, ...more]) => (!photo || !isMaskOf(mask, photo) || more.length || typeof own !== 'boolean' || typeof said !== 'string' || typeof settled !== 'boolean' || typeof waits !== 'boolean' ? null : {
    // Whether it may wait is no part of the question: an answer for one photo is good for the same one in a set.
    args: { own, said, settled },
    make: async ([of, cover], signal) => {
      // What came cut out keeps the edge that somebody gave it.
      if (bringsItsCut(of!)) return { value: { by: 'mask', why: '', isPassing: false, isSame: false, still: [] }, blocks: [] };
      const { by, isPassing, isSame, mask: made, why } = await finerEdge(of!, maskIn(asPicture(of!), cover!).data, signal, { isOwn: own, isSettled: settled, ...(host ? { host } : {}), ...(waits ? { patience } : {}) });
      // Two that looked by themselves and drew one line need no third word on it.
      return { value: { by, why, isPassing, isSame, still: by === 'networks' && !isSame ? stillSaid(said, of!, made) : [] }, blocks: by === 'networks' ? [made] : [], isPassing };
    },
    sizes: ({ by }) => (by === 'networks' ? [photo.width * photo.height] : []),
  });
}
