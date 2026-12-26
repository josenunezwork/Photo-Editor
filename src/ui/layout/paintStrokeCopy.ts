import { HEAL_AUTOMATIC_MAX_DIAMETER } from '@/lib/shell/healReadout';
import { CLONE_SOURCE_ROUTES } from '@/lib/shell/cloneSourceRoutes';

/**
 * What a stroke itself says: refusals, source prompts and the heal readout. The canvas needs these from start-up;
 * `toolOptionsBarCopy` spreads them in, so the bar and the canvas keep one wording. Copy only the bar shows belongs
 * there, where it loads with the bar.
 */
export const paintStrokeCopy = {
  /** A History step's name; one that changed a mask says so, or its row reads like paint on the photo. */
  historyLabel: (label: string, target: 'layer' | 'mask') => (target === 'mask' ? `${label} on mask` : label),
  /** Shown when a brush or retouch stroke meets a lost WebGL display context. */
  displayUnavailable: 'The photo display was interrupted. Wait a moment, then try again.',
  /** Shown once when a brush stroke, bucket click or gradient drag runs at 0% opacity and paints nothing. */
  zeroOpacityNoPaint: 'Opacity is 0%, so nothing was painted. Raise Opacity in the options bar.',
  /** Shown when a stroke or fill falls wholly outside the selection. */
  selectionLimitsPainting: 'The selection limits painting to the area inside it. Deselect to paint anywhere.',
  deselect: 'Deselect',
  /** The source sits on see-through pixels, as on a new empty layer. */
  sourceEmpty: 'Nothing to copy there on this layer.',
  sampleAllLayers: 'Use All layers',
  cloneSourceOutside: (sampleMerged: boolean) => sampleMerged
    ? 'Clone source is outside the document.'
    : 'Clone source is outside the active layer.',
  /** Why a Clone drag painted nothing: no source point is set yet. */
  cloneSourceRefusal: `Set the clone source first — ${CLONE_SOURCE_ROUTES}.`,
  /** Above the automatic diameter, healing needs a source the user checked. */
  healCheckedSourceRefusal: `Healing brushes above ${HEAL_AUTOMATIC_MAX_DIAMETER} px need a checked source — ${CLONE_SOURCE_ROUTES}.`,
  healBoundedSourceRefusal: 'Nothing nearby fits here. Try Clone or Content-Aware Fill.',
  healNoSourceRoom: `There’s no room for an automatic source here. Try another spot, or ${CLONE_SOURCE_ROUTES}.`,
  healOpaqueSourceRefusal: 'Choose a source with solid pixels around the brush.',
  healEdgeCapacity: (diameter: number) => `Up to ${diameter} px here`,
  healEdgeTooClose: 'Move inward',
  healEdgeRefusal: 'Healing needs more room at this edge. Move inward or use a smaller brush.',
  healEdgeNoRoom: 'Healing needs more room at this edge. Move the brush inward.',
  healEdgeSampledNoRoom: 'Healing needs more room. Move inward or set a source farther from the edge.',
  healUseFittingSize: (diameter: number) => `Use ${diameter} px`,
  healUnlockLayer: 'Unlock this layer to heal it.',
  healUnlockGroup: 'Unlock the group this layer is in to heal it.',
  healSelectLayer: 'Select a photo layer to heal.',
  healSourceRequired: `Choose a source — ${CLONE_SOURCE_ROUTES}.`,
} as const;
