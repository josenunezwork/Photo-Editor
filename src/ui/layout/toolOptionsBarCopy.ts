import { HEAL_AUTOMATIC_MAX_DIAMETER } from '@/lib/shell/healReadout';

/**
 * The two routes to a clone or healing source point, written once.
 *
 * Alt-click on the canvas was the only one that existed, so on a tablet the
 * Clone Stamp was a tool that could never do anything and all three of its
 * refusals named a key the hardware does not emit. The Tool Options toggle is
 * the pointer route; every sentence that asks for a source names both from this
 * fragment, so the refusals and the recipes cannot drift apart.
 */
const CLONE_SOURCE_ROUTES = 'Alt-click the canvas or press “Set source” in Tool Options';

export const toolOptionsBarCopy = {
  controlsLabel: (toolLabel: string) => `${toolLabel} tool options`,
  next: 'Show next tool options',
  previous: 'Show previous tool options',

  /**
   * The brush-tip picker's accessible name.
   *
   * The visible label is the chosen tip; the accessible name used to be the
   * bare category, so a voice-control user saying what they could read could
   * not activate the control (WCAG 2.5.3 Label in Name). Keeping “Brush tip”
   * as the prefix leaves every existing name match a prefix match.
   */
  brushTipTrigger: (tipName: string) => `Brush tip: ${tipName}`,

  /** The arming toggle: its label is the name the refusals quote. */
  cloneSourceArm: 'Set source',
  cloneSourceArmTooltip: 'Set the clone source with the next canvas press',
  healSourceArmTooltip: 'Set the healing source with the next canvas press',

  /** Why a Clone drag painted nothing: no source point is set yet. */
  cloneSourceRefusal: `Set the clone source first — ${CLONE_SOURCE_ROUTES}.`,
  /** Above the automatic diameter, healing needs a source the user checked. */
  healCheckedSourceRefusal: `Healing brushes above ${HEAL_AUTOMATIC_MAX_DIAMETER} px need a checked source — ${CLONE_SOURCE_ROUTES}.`,
  /** The bounded local search ran and came back empty. */
  healBoundedSourceRefusal: `Spot Heal found no bounded source here — ${CLONE_SOURCE_ROUTES}.`,

  cloneRecipeTooltip: `Clone recipe: ${CLONE_SOURCE_ROUTES} to set the source; Fixed repeats from the original point, Aligned follows brush movement.`,
  healRecipeTooltip: `Spot Heal finds a bounded local source from the click; ${CLONE_SOURCE_ROUTES} to pin one. The brush copies source texture but blends its tone into the surrounding pixels for a seamless repair.`,
} as const;
