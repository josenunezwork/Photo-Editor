// @ts-check
/**
 * Every merge helper settles a conflict in these with main's copy. The list changes only when an editor file outside
 * `src/` comes or goes; `npm run pins` and `ready.mjs` name a path that a merge lost.
 */
export const LANDING_PINS = new Set(['scripts/featureProjects/workingSet/editor-source.json']);
