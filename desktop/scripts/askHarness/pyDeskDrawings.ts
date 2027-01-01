/** What cg.open reaches in the app for a drawing (.svg): it is drawn in a closed window of its own. */
import type { MoreTools } from '../pydesk/deskToolsPort';
import { drawSvg } from './svgDrawing';
import { MOST_CLEAN_LETTERS, MOST_SVG_SIDE } from './svgFrames';

/** Goes into the print of each call: raise it when the same file would be drawn otherwise. */
const MADE = 2;
/** The file comes as a picture so many pixels wide, four letters in each of them: a line of the desk is too short for one with photos in it. */
const WIDE = 1024;
export const DRAWING_TOOLS: MoreTools = {
  open: ({ bytes, width }, [file, ...more]) => {
    if (!file || more.length || !Number.isSafeInteger(bytes) || Number(bytes) < 1 || Number(bytes) > MOST_CLEAN_LETTERS || file.width !== WIDE || file.height !== Math.ceil(Number(bytes) / WIDE / 4) || !(width === null || (Number.isSafeInteger(width) && Number(width) >= 1 && Number(width) <= MOST_SVG_SIDE))) return null;
    return {
      args: { made: MADE, bytes, width },
      make: async ([held], signal) => {
        const drawn = await drawSvg({ text: new TextDecoder().decode(held!.data.subarray(0, Number(bytes))), width: width as number | null, isClean: true }, signal);
        return 'why' in drawn ? { value: { why: drawn.why, notes: [] }, blocks: [], isPassing: true } : { value: { why: null, notes: drawn.notes, width: drawn.width, height: drawn.height }, blocks: [drawn.data] };
      },
      sizes: ({ height, why, width: wide }) => (why === null ? [Number(wide) * Number(height) * 4] : []),
    };
  },
};
