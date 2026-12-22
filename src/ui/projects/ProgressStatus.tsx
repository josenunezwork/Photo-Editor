import type { HTMLAttributes } from 'react';
import { useThrottledLiveAnnouncement } from '@/ui/hooks/useThrottledLiveAnnouncement';

interface SpokenProgressProps {
  /** The step the words belong to; a new step is spoken at once. `null` is not counting, so every change is spoken. */
  readonly phase: string | null;
  readonly text: string;
  readonly done?: number;
  readonly total?: number;
}

/** Progress words for a screen reader only: the start, each quarter, and otherwise at most one every five seconds. */
export function SpokenProgress({ phase, text, done, total }: SpokenProgressProps) {
  const spoken = useThrottledLiveAnnouncement({
    phase: phase ?? 'settled',
    text,
    progress: done !== undefined && total ? done / total : null,
    throttle: phase !== null,
  });
  return <span aria-atomic="true" aria-live="polite" className="sr-only" role="status">{spoken}</span>;
}

/**
 * A progress line drawn on every tick and spoken only as {@link SpokenProgress} speaks it. The drawn line is hidden
 * from a screen reader so the same count is not met twice; do not give it `role="status"`, which re-reads every tick.
 */
export function ProgressStatus({ as: Line = 'p', phase, text, done, total, ...line }:
  SpokenProgressProps & Omit<HTMLAttributes<HTMLElement>, 'children' | 'role'> & { readonly as?: 'p' | 'span' }) {
  return <>
    <Line {...line} aria-hidden="true">{text}</Line>
    <SpokenProgress done={done} phase={phase} text={text} total={total} />
  </>;
}
