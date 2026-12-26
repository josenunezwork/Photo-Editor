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

/**
 * The numbers the Shape tool's options show: those of the ready shape in hand, or of the one the next drag draws. A shape
 * picked while another is in hand is for the next drag; the one in hand has its numbers back once a layer was chosen.
 */
export function useReadyShapeNumbers({ activeLayerId, change, shape }: {
  readonly activeLayerId: string | undefined;
  readonly change: (change: (shape: VectorShape) => VectorShape, keep: () => void) => void;
  readonly shape: VectorShape | null;
}): ReadyShapeNumbers | null {
  const { armed, pickedOver, values } = useReadyShapeArm();
  const drawings = useReadyShapeDrawings();
  const saved = Boolean(shape?.ready);
  useEffect(() => { if (saved) readyShapeDrawings(); }, [saved]);
  useEffect(() => { if (pickedOver !== null && activeLayerId !== pickedOver) useReadyShapeArm.setState({ pickedOver: null }); }, [activeLayerId, pickedOver]);

  const inHand = shape && drawings?.knobsOfReadyShape(shape);
  if (inHand && drawings && (!armed || armed.key === inHand.key || activeLayerId !== pickedOver)) {
    return {
      of: `hand-${inHand.key}`,
      knobs: inHand.knobs,
      values: inHand.values,
      set: (index, value) => {
        const next = inHand.values.map((each, at) => (at === index ? value : each));
        change((each) => drawings.retunedReadyShape(each, next) ?? each, () => rememberReadyShapeValues(inHand.key, next));
      },
    };
  }
  return armed && armed.knobs.length > 0 ? { of: `next-${armed.key}`, knobs: armed.knobs, values, set: setReadyShapeKnob } : null;
}
