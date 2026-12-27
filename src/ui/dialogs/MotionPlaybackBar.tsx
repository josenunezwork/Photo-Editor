import { forwardRef, memo, useImperativeHandle, useState, type ReactNode } from 'react';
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
  /** How the clock is written; seconds with one decimal unless said otherwise. */
  readonly formatTime?: (seconds: number) => string;
  readonly dataNamespace: 'moving-picture' | 'before-after' | 'photo-film';
  /** Another button at the end of the row. */
  readonly children?: ReactNode;
  readonly onTogglePlay: () => void;
  readonly onScrub: (nextPhase: number) => void;
}

function formatClock(seconds: number): string {
  return `${seconds.toFixed(1)} s`;
}

/** The player under every film's picture. Its own clock moves ~12 times a second, so playback never redraws the window. */
export const MotionPlaybackBar = memo(forwardRef<MotionPlaybackBarHandle, MotionPlaybackBarProps>(function MotionPlaybackBar(
  {
    children,
    dataNamespace,
    disabled,
    durationSec,
    durationText,
    formatTime = formatClock,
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

  return (
    <div className="flex items-center gap-2.5 px-0.5">
      <button
        aria-label={playing ? pauseLabel : playLabel}
        className="focus-ring flex h-7 w-7 shrink-0 items-center justify-center rounded bg-control-fill text-primary transition-colors duration-[var(--motion-fast)] hover:bg-control-fill-hover disabled:opacity-dim"
        disabled={disabled}
        onClick={onTogglePlay}
        type="button"
        {...{ [`data-${dataNamespace}-play`]: '' }}
      >
        {playing ? <Pause size={13} /> : <Play size={13} />}
      </button>
      <div className="min-w-0 flex-1" {...{ [`data-${dataNamespace}-scrubber`]: '' }}>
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
          step={Math.min(0.005, 0.05 / durationSec)}
          value={phase}
          valueText={formatTime(phase * durationSec)}
        />
      </div>
      <span className="numeric min-w-[68px] shrink-0 text-right text-[11px] text-secondary">
        {formatTime(phase * durationSec)} / {durationText}
      </span>
      {children}
    </div>
  );
}));
