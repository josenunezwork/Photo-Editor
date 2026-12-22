import { useEffect, useRef, useState } from 'react';

import { askKeyTitle } from '@/lib/shell/askKeys';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';

import { AskTip } from './AskTip';
import { ASK_CONTROL_CLASS } from './askCopy';
import { ASK_RING_RADIUS } from '@/ui/primitives/askSpark';
import { MOTION_MS } from '@/ui/primitives/motion';

const MO = { swap: MOTION_MS.swap, ring: MOTION_MS.handoff } as const;

export type AskStopControlProps = Readonly<{
  onStop: () => void;
  label: string;
  stoppingLabel: string;
  compact?: boolean;
  /** Only where Escape already stops; this control adds no key handling. */
  keyHint?: boolean;
}>;

/**
 * The once-only press behind every Stop: the first press calls `onStop` and locks; later presses do nothing. The
 * lock holds until the owner unmounts, or until `live` goes false (a Stop that shares its button with another
 * action, as the composer's send button does, is released that way for the next turn).
 */
export function useAskStopOnce(onStop: (() => void) | null, live = true): { readonly locked: boolean; readonly press: () => void } {
  const [locked, setLocked] = useState(false);
  const firedRef = useRef(false);
  useEffect(() => {
    if (live) return;
    firedRef.current = false;
    setLocked(false);
  }, [live]);
  const press = () => {
    if (!onStop || firedRef.current) return;
    firedRef.current = true;
    onStop();
    setLocked(true);
  };
  return { locked: live && locked, press };
}

/**
 * One Stop for the rail, the strip and (later) the thread. The press calls `onStop` once, then the
 * control stays locked and says it is stopping until its parent unmounts it: a second press must
 * never send a second stop, and a parent that keeps it mounted has not stopped yet. It uses
 * `aria-disabled` rather than `disabled` so focus stays where the person left it.
 */
export function AskStopControl({ onStop, label, stoppingLabel, compact = false, keyHint = false }: AskStopControlProps) {
  const reduced = usePrefersReducedMotion();
  const { locked, press } = useAskStopOnce(onStop);
  const animate = locked && !reduced;
  const ease = { transitionTimingFunction: 'var(--ease-out)' } as const;
  const button = <button type="button" data-ask-stop="true" aria-disabled={locked || undefined} onClick={press}
    aria-keyshortcuts={keyHint ? 'Escape' : undefined}
    className={`${ASK_CONTROL_CLASS} group gap-1.5 ${compact ? 'text-[11px]' : ''} ${locked ? 'cursor-default' : ''}`}>
    <svg data-ask-stop-glyph="true" viewBox="0 0 16 16" width={12} height={12} aria-hidden="true" focusable="false"
      fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round"
      className={`shrink-0 ${locked ? '' : 'transition-colors group-hover:text-[color-mix(in_srgb,var(--danger)_80%,transparent)] group-focus-visible:text-[color-mix(in_srgb,var(--danger)_80%,transparent)]'}`}
      style={{ transitionDuration: `${MO.swap}ms`, ...ease }}>
      <circle cx="8" cy="8" r={ASK_RING_RADIUS} pathLength="1" strokeDasharray="1" strokeDashoffset={animate ? -1 : 0} transform="rotate(-90 8 8)"
        style={animate ? { transition: `stroke-dashoffset ${MO.ring}ms var(--ease-out)` } : undefined} />
      <rect x="5.75" y="5.75" width="4.5" height="4.5" rx="1.25" fill="currentColor"
        className="[transform-box:fill-box] origin-center"
        style={{ transform: animate ? 'scale(0.6)' : 'scale(1)', transition: animate ? `transform ${MO.swap}ms var(--ease-out)` : undefined }} />
    </svg>
    <span data-reserve={stoppingLabel} className="inline-grid after:invisible after:h-0 after:overflow-hidden after:content-[attr(data-reserve)]">{locked ? stoppingLabel : label}</span>
  </button>;
  return keyHint ? <AskTip content={askKeyTitle(label, 'Esc')}>{button}</AskTip> : button;
}
