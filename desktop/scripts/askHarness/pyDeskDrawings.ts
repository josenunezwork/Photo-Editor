/** What cg.open reaches in the app for a drawing (.svg): it is drawn in a closed window of its own. */
import type { MoreTools } from '../pydesk/deskToolsPort';
import { drawSvg } from './svgDrawing';
import { MOST_SVG_LETTERS, MOST_SVG_SIDE } from './svgFrames';

/** Goes into the print of each call: raise it when the same file would be drawn otherwise. */
const MADE = 1;
export const DRAWING_TOOLS: MoreTools = {
  open: ({ drawing, width }, pictures) => {
    if (pictures.length || typeof drawing !== 'string' || drawing.length > MOST_SVG_LETTERS || !(width === null || (Number.isSafeInteger(width) && Number(width) >= 1 && Number(width) <= MOST_SVG_SIDE))) return null;
    return {
      args: { made: MADE, drawing, width },
      make: async (_, signal) => {
        const drawn = await drawSvg({ text: drawing, width: width as number | null }, signal);
        return 'why' in drawn ? { value: { why: drawn.why, notes: [] }, blocks: [], isPassing: true } : { value: { why: null, notes: drawn.notes, width: drawn.width, height: drawn.height }, blocks: [drawn.data] };
      },
      sizes: ({ height, why, width: wide }) => (why === null ? [Number(wide) * Number(height) * 4] : []),
    };
  },
};
