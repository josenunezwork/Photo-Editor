/**
 * The two routes to a clone or healing source point, written once.
 *
 * Alt-click on the canvas was the only one that existed, so on a tablet the Clone Stamp
 * was a tool that could never do anything and every sentence about it named a key the
 * hardware does not emit. The Tool Options “Set source” toggle is the pointer route.
 *
 * This is a leaf module on purpose. Three surfaces need the fragment — the tool hints
 * (`statusHints.ts`), the guide pills (`toolOptionControls.ts`) and the Tool Options refusals and
 * recipes (`@/ui/layout/toolOptionsBarCopy`) — and they sit in two layers that may not
 * import each other (`src/lib` must not reach into `src/ui`; see
 * `eslint.config.js`). Hanging the constants off either shell module instead
 * puts `toolStatus` and `statusHints` in an import cycle, which leaves `SHORTCUTS`
 * undefined at module-evaluation time. Importing nothing, this file can be read by all
 * three, so no surface can go back to naming one hand.
 */

import { currentPlatformLabel, shortcutPlatform } from '@/lib/shell/shortcutLabels';

/**
 * The modifier key as the keyboard prints it: Option on a Mac, Alt elsewhere.
 * Same answer as `altKeyName` in `statusHints.ts`, kept here because `toolOptionControls.ts`
 * cannot import `statusHints.ts` (keymap -> toolStatus cycle).
 */
export function altKeyLabel(platform = currentPlatformLabel()): string {
  return shortcutPlatform(platform) === 'mac' ? 'Option' : 'Alt';
}

/** The long form, for a refusal or a recipe that has room for the whole instruction. */
export function cloneSourceRoutes(platform = currentPlatformLabel()): string {
  return altKeyLabel(platform) + '-click the canvas or press “Set source” in Tool Options';
}

export const CLONE_SOURCE_ROUTES = cloneSourceRoutes();

/** The same two routes, sized for a status hint or a `·`-joined guide pill. */
export function cloneSourceRoutesBrief(platform = currentPlatformLabel()): string {
  return altKeyLabel(platform) + '-click or Set source';
}

export const CLONE_SOURCE_ROUTES_BRIEF = cloneSourceRoutesBrief();
