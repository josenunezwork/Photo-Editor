import { forwardRef, memo, useImperativeHandle, useState } from 'react';
import { Pause, Play } from 'lucide-react';

import { Slider } from '@/ui/primitives';

export interface MotionPlaybackBarHandle {
  setPhase(next: number): void;
}

export interface MotionPlaybackBarProps {
  readonly initialPhase: number;
  readonly durationSec: number;
  readonly playing: boolean;
  readonly disabled: boolean;
  readonly playLabel: string;
  readonly pauseLabel: string;
  readonly scrubLabel: string;
  readonly durationText: string;
  readonly dataNamespace: 'moving-picture' | 'before-after';
  readonly onTogglePlay: () => void;
  readonly onScrub: (nextPhase: number) => void;
}

function formatClock(seconds: number): string {
  return `${seconds.toFixed(1)} s`;
}

/** Isolated playback scrubber + clock updated at ~12 Hz so live playback never re-renders the dialog form. */
export const MotionPlaybackBar = memo(forwardRef<MotionPlaybackBarHandle, MotionPlaybackBarProps>(function MotionPlaybackBar(
  {
    dataNamespace,
    disabled,
    durationSec,
    durationText,
    initialPhase,
    onScrub,
    onTogglePlay,
    pauseLabel,
    playLabel,
    playing,
    scrubLabel,
  },
  ref,
) {
  const [phase, setPhase] = useState(initialPhase);

  useImperativeHandle(ref, () => ({ setPhase }), []);

  const playDataProps = dataNamespace === 'before-after'
    ? { 'data-before-after-play': '' }
    : { 'data-moving-picture-play': '' };
  const scrubberDataProps = dataNamespace === 'before-after'
    ? { 'data-before-after-scrubber': '' }
    : {};

  return (
    <div className="flex items-center gap-2.5 px-0.5">
      <button
        aria-label={playing ? pauseLabel : playLabel}
        className="focus-ring flex h-7 w-7 shrink-0 items-center justify-center rounded bg-control-fill text-primary transition-colors duration-[var(--motion-fast)] hover:bg-control-fill-hover disabled:opacity-dim"
        disabled={disabled}
        onClick={onTogglePlay}
        type="button"
        {...playDataProps}
      >
        {playing ? <Pause size={13} /> : <Play size={13} />}
      </button>
      <div className="min-w-0 flex-1" {...scrubberDataProps}>
        <Slider
          disabled={disabled}
          label={scrubLabel}
          max={1}
          min={0}
          onChange={(next) => {
            const clamped = Math.min(0.999, Math.max(0, next));
            setPhase(clamped);
            onScrub(clamped);
          }}
          step={0.005}
          value={phase}
          valueText={formatClock(phase * durationSec)}
        />
      </div>
      <span className="numeric min-w-[68px] shrink-0 text-right text-[11px] text-secondary">
        {formatClock(phase * durationSec)} / {durationText}
      </span>
    </div>
  );
}));
