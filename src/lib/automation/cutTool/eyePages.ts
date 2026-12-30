/** What the small model that looks at a cut is asked, for `cutEye.ts`: whoever calls it sends the words. */
import type { CutEyeAsk } from './cutEye';

const WHOLE = `You check how a thing was cut out of a photo, for a shop. The first picture is the photo. The second is the same with a line along the cut. The third shows only what was cut out, on flat magenta: magenta is what was taken away.
Go once round the line, clockwise from the top, and compare the pictures at each step. Then answer two questions.
"whole": is every part of the thing in the third picture? "no" when a cord, strap, handle, foot, corner or label is missing or ends in the air, when a piece is bitten out of its edge, or when it is see-through where it should be solid. Where the photo itself ends the thing, that is no fault.
"only": is there nothing but the thing? "no" when a second object, a piece of the table or wall, a shadow, or the old background in a hole came along.
A slightly rough edge is no fault. Say "no" only when you can name the place.
Answer with JSON alone: {"why": "what is wrong and where, or nothing", "whole": "yes" or "no", "only": "yes" or "no"}`;
export const EYE_PAGES: Readonly<Record<CutEyeAsk['page'], string>> = {
  places: `You check how a thing was cut out of a photo. The first picture is the photo there. The second is the same frame with only the thing that was cut out, on flat magenta: magenta is what was taken away. Each further picture shows one place of the photo close up, with a thin green line round the spot that is asked about.
For each place answer "background" when the spot shows what lies behind the thing: a drilled hole, a slot, the inside of a handle or a ring, a gap between leaves, links or wires, or a piece of backdrop beside its edge. Answer "thing" when the spot is a part of the thing itself: its print, a label, white paint, a stone or an inlay, a gloss, a pale side of it.
Answer with JSON alone, one entry for each close picture, in their order: {"places": [{"see": "what the spot is, in a few words", "is": "background" or "thing"}]}`,
  whole: WHOLE,
  together: WHOLE.replace('Answer with JSON alone: {', 'You are shown several things, each with its three pictures, one thing after the other. Do this for each of them by itself. Answer with JSON alone, a list with one entry for each, in their order: {'),
};
