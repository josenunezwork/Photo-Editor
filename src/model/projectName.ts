/**
 * How long a project's name can be. It lives in `src/model`, like the color tags, because the project file codec needs
 * it as much as the library above it does (`src/lib/library/projectNames.ts` holds the rest of the rules for names).
 */

/** As long as the server takes a project's name: `projects_name_length` in the project sync migration. */
export const MAX_PROJECT_NAME_CHARS = 200;

/** A name the app makes itself, such as a folder's or a copy's: cut where it must be, so that it still gets its ending. */
export function fittingProjectName(base: string, ending = ''): string {
  if (base.length + ending.length <= MAX_PROJECT_NAME_CHARS) return base + ending;
  // The cut can fall between the two halves of one character, and half a character is no text.
  return base.slice(0, MAX_PROJECT_NAME_CHARS - ending.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + ending;
}
