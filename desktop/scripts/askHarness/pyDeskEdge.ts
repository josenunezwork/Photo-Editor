/** The last step of each cut-out (cg/fine_edge.py): two networks of this Mac draw its edge hair by hair. Where they cannot, no mask comes back, and why. */
import type { NamedTool } from '../pydesk/deskToolsPort';
import type { EdgeHost } from './fineEdge/edgeHost';
import { finerEdge } from './fineEdge/finerEdge';
import { asPicture, isMaskOf, maskIn } from './pyDeskPictures';

/** `own`: a program drew the mask itself. */
export const edgeTool = (host?: EdgeHost): NamedTool => ({ own }, [photo, mask, ...more]) => (!photo || !isMaskOf(mask, photo) || more.length || typeof own !== 'boolean' ? null : {
  args: { own },
  make: async ([of, cover], signal) => {
    const { by, isPassing, mask: made, why } = await finerEdge(of!, maskIn(asPicture(of!), cover!).data, signal, { isOwn: own, ...(host ? { host } : {}) });
    return { value: { by, why }, blocks: by === 'networks' ? [made] : [], isPassing };
  },
  sizes: ({ by }) => (by === 'networks' ? [photo.width * photo.height] : []),
});
