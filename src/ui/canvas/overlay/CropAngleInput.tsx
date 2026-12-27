import { useState } from 'react';

import { DraftNumberInput } from '@/ui/primitives/DraftNumberInput';
import { cropActionStripCopy } from './cropActionStripCopy';

const DEGREE = Math.PI / 180;
/** Whole tenths, as the slider and a turn by hand give. */
const shownDegrees = (angle: number) => Number((angle / DEGREE).toFixed(1)) || 0;

interface CropAngleInputProps {
  /** Radians. */
  angle: number;
  /** True when vertical perspective (`tip`) is active so resetting Straighten also clears it. */
  hasTip?: boolean;
  onAngle: (angle: number) => void;
  onClamp: (typed: number, kept: number) => void;
  /** Enter over the angle the photo already has: `true`. Over one just typed, which the photo now shows: `false`. */
  onEnter: (settled: boolean) => void;
  onReset: () => void;
}

/** The straighten angle as a number field. The photo turns while it is typed; Escape turns it back. */
export function CropAngleInput({ angle, hasTip = false, onAngle, onClamp, onEnter, onReset }: CropAngleInputProps) {
  // The angle before the edit in hand. The field works its sums out from this one: from the angle it has just shown,
  // "*2" would double again at every keystroke.
  const [before, setBefore] = useState<number | null>(null);
  const shown = shownDegrees(before ?? angle);
  return (
    <DraftNumberInput
      aria-label={cropActionStripCopy.straightenField}
      className="!w-14"
      label={cropActionStripCopy.straighten}
      labelReset={{ edited: shownDegrees(angle) !== 0 || hasTip, help: cropActionStripCopy.resetAngle, onReset: () => { setBefore(null); onReset(); } }}
      max={45}
      min={-45}
      onBlur={() => setBefore(null)}
      onClamp={onClamp}
      onCommit={(degrees) => { setBefore(null); onAngle(degrees * DEGREE); }}
      onDraftValue={(degrees) => {
        if (degrees === null) {
          if (before !== null) onAngle(before);
          return;
        }
        if (before === null) setBefore(angle);
        onAngle(degrees * DEGREE);
      }}
      onEnterCommit={(degrees) => onEnter(degrees === shown)}
      step={0.1}
      unit="°"
      value={shown}
    />
  );
}
