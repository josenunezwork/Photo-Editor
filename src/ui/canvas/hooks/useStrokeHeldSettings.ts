import { useCallback, useMemo, useReducer, useRef } from 'react';

import type { CanvasInteractionPorts } from './canvasInteractionPorts';
import type { CanvasInteractionState } from './useCanvasInteractionState';

type StrokeSettings = Pick<CanvasInteractionPorts, 'activeTool' | 'foregroundColor' | 'toolOptions'>;

/** The options a frame applies to the whole stroke so far. Size, hardness and flow shape only the dabs still to come. */
const WHOLE_STROKE_OPTIONS = [
  'brushOpacity', 'paintBlendMode', 'dodgeBurnMode', 'dodgeBurnRange', 'dodgeBurnExposure', 'spongeMode', 'spongeRate',
] as const satisfies readonly (keyof StrokeSettings['toolOptions'])[];

/** The gesture that owns the drawable until its own pointer settles it, whichever paint tool began it. */
export function liveDrawableStroke(state: CanvasInteractionState) {
  return state.strokeRef.current ?? state.healStrokeRef.current ?? state.cloneRef.current
    ?? state.convolveRef.current ?? state.smudgeRef.current ?? state.liquifyRef.current;
}

/**
 * The tool, color and options the canvas gestures work with. While a stroke is down they stay as the press found them:
 * each frame draws the stroke anew from its coverage, so E pressed a moment before the release would turn paint
 * already on the photo into erased pixels, and X or a digit would repaint it. The release hands over the new ones.
 */
export function useStrokeHeldSettings(live: StrokeSettings, strokeIsDown: () => boolean) {
  const heldRef = useRef<StrokeSettings | null>(null);
  const [, renderWithLive] = useReducer((count: number) => count + 1, 0);
  const held = heldRef.current && strokeIsDown() ? heldRef.current : null;
  const activeTool = held?.activeTool ?? live.activeTool;
  const foregroundColor = held?.foregroundColor ?? live.foregroundColor;
  const heldOptions = held?.toolOptions ?? live.toolOptions;
  const toolOptions = useMemo(() => (
    WHOLE_STROKE_OPTIONS.every((name) => heldOptions[name] === live.toolOptions[name])
      ? live.toolOptions
      : { ...live.toolOptions, ...Object.fromEntries(WHOLE_STROKE_OPTIONS.map((name) => [name, heldOptions[name]])) }
  ), [heldOptions, live.toolOptions]);
  // Stable, so that a cancelled stroke lets go too: Escape gives up the pointer, and its release may never reach the canvas.
  const letGo = useCallback(() => {
    if (!heldRef.current) return;
    heldRef.current = null;
    renderWithLive();
  }, []);
  return {
    activeTool,
    foregroundColor,
    toolOptions,
    hold: () => { if (strokeIsDown()) heldRef.current = { activeTool, foregroundColor, toolOptions }; },
    letGo,
  };
}
