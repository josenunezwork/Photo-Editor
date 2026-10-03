import { HEAL_AUTOMATIC_MAX_DIAMETER } from '@/lib/shell/healReadout';
import { CLONE_SOURCE_ROUTES } from '@/lib/shell/cloneSourceRoutes';
import { SHORTCUTS } from '@/lib/shell/keymap';


export const toolOptionsBarCopy = {
  controlsLabel: (toolLabel: string) => `${toolLabel} tool options`,
  next: 'Show next tool options',
  previous: 'Show previous tool options',
  quickMaskPaintState: 'Quick Mask · Selection mask',
  quickMaskPausedState: 'Quick Mask · Paused · ' + SHORTCUTS.quickMask,
  cropAspectRatio: 'Crop aspect ratio',
  cropStartCanvas: 'Start from Canvas',
  cropStartSelection: 'Start from Selection',
  cropStartCanvasHint: 'Start a crop preview from the full canvas, or return to the existing preview',
  cropStartSelectionHint: 'Start a crop preview from the current selection’s rectangular bounds; selection stays unchanged until Apply',
  cropSelectionUnavailableHint: 'Make a selection to start from its rectangular bounds',
  cropEntryUnavailableHint: 'Return to an available canvas to start a crop preview',

  /**
   * The brush-tip picker's accessible name.
   *
   * The visible label is the chosen tip; the accessible name used to be the
   * bare category, so a voice-control user saying what they could read could
   * not activate the control (WCAG 2.5.3 Label in Name). Keeping “Brush tip”
   * as the prefix leaves every existing name match a prefix match.
   */
  brushTipTrigger: (tipName: string) => `Brush tip: ${tipName}`,
  brushTipLibraryFull: (limit: number) => `${limit} custom brush tips saved. Delete one above to free a slot for another import.`,
  brushTipDeleteFailed: 'Could not delete the brush tip from local storage.',

  /** The arming toggle: its label is the name the refusals quote. */
  cloneSourceArm: 'Set source',
  cloneSourceArmTooltip: 'Set the clone source with the next canvas press',
  healSourceArmTooltip: 'Set the healing source with the next canvas press',

  quadRotationUnavailableLabel: (layerName: string) => `Rotation angle unavailable for ${layerName} while perspective is active`,
  quadRotationUnavailableTooltip: (layerName: string) => `Clear the perspective transform for ${layerName} before editing rotation angle`,

  gradientStopColor: (ordinal: number) => `Gradient stop ${ordinal} color`,
  gradientStopPosition: (ordinal: number) => `Gradient stop ${ordinal} position`,
  gradientStopOpacity: (ordinal: number) => `Gradient stop ${ordinal} opacity`,
  deleteGradientStop: (ordinal: number) => `Delete gradient stop ${ordinal}`,

  /** Why a Clone drag painted nothing: no source point is set yet. */
  cloneSourceRefusal: `Set the clone source first — ${CLONE_SOURCE_ROUTES}.`,
  /** Above the automatic diameter, healing needs a source the user checked. */
  healCheckedSourceRefusal: `Healing brushes above ${HEAL_AUTOMATIC_MAX_DIAMETER} px need a checked source — ${CLONE_SOURCE_ROUTES}.`,
  /** The bounded local search ran and came back empty. */
  healBoundedSourceRefusal: `Spot Heal found no bounded source here — ${CLONE_SOURCE_ROUTES}.`,

  cloneRecipeTooltip: `Clone setup: ${CLONE_SOURCE_ROUTES} to set the source; Fixed repeats from the original point, Aligned follows brush movement.`,
  healRecipeTooltip: `Spot Heal finds a bounded local source from the click; ${CLONE_SOURCE_ROUTES} to pin one. The brush copies source texture but blends its tone into the surrounding pixels for a seamless repair.`,
} as const;
