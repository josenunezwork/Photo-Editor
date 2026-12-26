import { useEffect } from 'react';

import { readyShapeDrawings, useReadyShapeDrawings } from '@/lib/vector/readyShapeDrawings';
import type { ReadyShapeKnob } from '@/lib/vector/readyShapes';
import type { VectorShape } from '@/model/VectorContent';
import { rememberReadyShapeValues, setReadyShapeKnob, useReadyShapeArm } from './readyShapeArm';

export interface ReadyShapeNumbers {
  /** Another one means other sliders, not the same ones with new values. */
  readonly of: string;
  readonly knobs: readonly ReadyShapeKnob[];
  readonly values: readonly number[];
  readonly set: (index: number, value: number) => void;
}

/** The numbers the Shape tool's options show: those of the shape in its frame, or else of the one the next drag draws. */
export function useReadyShapeNumbers(shape: VectorShape | null, change: (change: (shape: VectorShape) => VectorShape, keep: () => void) => void): ReadyShapeNumbers | null {
  const { armed, values } = useReadyShapeArm();
  const drawings = useReadyShapeDrawings();
  const saved = Boolean(shape?.ready);
  useEffect(() => { if (saved) readyShapeDrawings(); }, [saved]);

  if (!shape) return armed && armed.knobs.length > 0 ? { of: `next-${armed.key}`, knobs: armed.knobs, values, set: setReadyShapeKnob } : null;
  const inHand = drawings?.knobsOfReadyShape(shape);
  return drawings && inHand ? {
    of: `hand-${inHand.key}`,
    knobs: inHand.knobs,
    values: inHand.values,
    set: (index, value) => {
      const next = inHand.values.map((each, at) => (at === index ? value : each));
      change((each) => drawings.retunedReadyShape(each, next) ?? each, () => rememberReadyShapeValues(inHand.key, next));
    },
  } : null;
}
