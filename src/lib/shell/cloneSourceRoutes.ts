/**
 * The two routes to a clone or healing source point, written once.
 *
 * Alt-click on the canvas was the only one that existed, so on a tablet the Clone Stamp
 * was a tool that could never do anything and every sentence about it named a key the
 * hardware does not emit. The Tool Options “Set source” toggle is the pointer route.
 *
 * This is a leaf module on purpose. Three surfaces need the fragment — the tool hints
 * (`toolHints.ts`), the guide pills (`toolStatus.ts`) and the Tool Options refusals and
 * recipes (`@/ui/layout/toolOptionsBarCopy`) — and they sit in two layers that may not
 * import each other (`src/lib` must not reach into `src/ui`; see
 * `eslintLayering.lint.test.ts`). Hanging the constants off either shell module instead
 * puts `toolStatus` and `toolHints` in an import cycle, which leaves `SHORTCUTS`
 * undefined at module-evaluation time. Importing nothing, this file can be read by all
 * three, so no surface can go back to naming one hand.
 */

/** The long form, for a refusal or a recipe that has room for the whole instruction. */
export const CLONE_SOURCE_ROUTES = 'Alt-click the canvas or press “Set source” in Tool Options';

/** The same two routes, sized for a status hint or a `·`-joined guide pill. */
export const CLONE_SOURCE_ROUTES_BRIEF = 'Alt-click or Set source';
