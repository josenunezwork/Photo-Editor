// @ts-check
/**
 * Every merge helper settles a conflict in these with main's copy. The landing writes the first again. The second changes
 * only when an editor file outside `src/` comes or goes; `npm run pins` and `ready.mjs` name a path that a merge lost.
 */
export const LANDING_PINS = new Set(['scripts/bundle-baseline.json', 'scripts/featureProjects/workingSet/editor-source.json']);
