/** A tool of the app that broke off: what its cell hears, and what the record keeps for whoever mends the app. */
import { ToldFailure } from './deskToolsPort';
import { oneLine } from './frames';

/** What the image library says to its own callers, and the same for a cell, which has only the call of cg. */
const KNOWN: readonly (readonly [RegExp, string])[] = [
  [/mask is empty|nothing is painted there/u, 'What the mask holds is clear in the picture, so there is nothing to work on. Take a mask that lies on what is painted there, or a picture with a ground.'],
  [/leaves no ground around it/u, 'The mask holds the whole picture, or nearly, so no ground is left to fill the place from. Take a smaller mask, or a picture with more ground around the thing.'],
  [/only enlarge a photo from the rows it needs/u, 'A picture that is one pixel wide or high cannot be enlarged so much. Take a larger one, or fill the place with its color.'],
];
const OWN_FAULT = 'The app broke off inside its own tool, so nothing was made. Try the call with another mask, place or size, or do this step with numpy and cv2. The cause stands in the record of the desk.';

/** Up to the last name of a path: folders are named after a person and their work. */
const FOLDERS = /(?:file:\/\/)?(?:~|(?<![\w.:/])\/(?:Users|home|private|tmp|var|Volumes|Applications|Library|opt))\/(?:.*\/)?/gu;
const MOST = 600;
function causeOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const own = error.name === 'Error' ? error.message : `${error.name}: ${error.message}`;
  return error.cause === undefined || error.cause === error ? own : `${own} (${error.cause instanceof Error ? error.cause.message : String(error.cause)})`;
}

export function brokenTool(error: unknown): { readonly why: string; readonly cause: string } {
  const cause = oneLine(causeOf(error), 4 * MOST).replace(FOLDERS, '').slice(0, MOST);
  if (error instanceof ToldFailure) return { why: error.message, cause };
  return { why: (error instanceof Error ? KNOWN.find(([said]) => said.test(error.message))?.[1] : undefined) ?? OWN_FAULT, cause };
}
