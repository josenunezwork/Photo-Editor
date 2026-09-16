/**
 * The eight project color tags, in canonical swatch-row order — the one list
 * every project surface iterates or validates against.
 *
 * It lives in `src/model` because the consumers span all four layers: the
 * `src/ui/projects` swatch picker and hub filter chips, the automation project
 * commands, the `src/lib/library` IndexedDB load guard, the `.gimpshoproj`
 * archive codec, and the hosted project-sync row validator. `src/lib` may not
 * import `src/ui` (the layering block in `eslint.config.js`, proven by
 * `src/lib/eslintLayering.lint.test.ts`), so the list cannot live beside the
 * UI-owned hex map in `@/ui/projects/projectColor`; that map's key order is
 * asserted equal to this order by `projectColor.test.ts` instead.
 *
 * Order is load-bearing: it is the left-to-right swatch row the picker and the
 * filter chips both render. The companion test pins the list against the
 * `ProjectColorTag` union exhaustively, so adding a member to the union without
 * adding it here fails to compile.
 */

import type { ProjectColorTag } from '@/lib/library/types';

/** The eight tags in swatch-row order. */
export const PROJECT_COLOR_TAGS: readonly ProjectColorTag[] = [
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'gray',
];

/** {@link PROJECT_COLOR_TAGS} as a membership set, for the validating callers. */
export const PROJECT_COLOR_TAG_SET: ReadonlySet<ProjectColorTag> = new Set(PROJECT_COLOR_TAGS);
