import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePrefersReducedMotion } from '@/ui/primitives/compareSplit';

/** The shared motion tokens, local until the motion module lands: swap is 160 ms. */
const MO = { swap: 160 } as const;
const LAYER = 'absolute inset-0 flex items-center justify-center';

/** One layer that fades 0 to 1 when it mounts. Reduced motion shows it at once. */
function FadeLayer({ children, still }: Readonly<{ children: ReactNode; still: boolean }>) {
  const [entered, setEntered] = useState(still);
  useEffect(() => {
    if (still) return undefined;
    const frame = requestAnimationFrame(() => { setEntered(true); });
    return () => { cancelAnimationFrame(frame); };
  }, [still]);
  const shown = still || entered;
  return <div className={LAYER} data-settle-layer={shown ? 'in' : 'entering'}
    style={{ opacity: shown ? 1 : 0, transition: still ? undefined : `opacity ${String(MO.swap)}ms var(--ease-ai-settle)` }}>{children}</div>;
}

/**
 * Pixels that arrive fade in over `swap`. While `identity` changes, the previous picture stays underneath until the
 * new one is in, so a re-render crossfades instead of popping. The same identity re-renders in place with no fade.
 * Fill a `relative overflow-hidden` frame; it lays its layers over the whole frame.
 */
export function SettleIn({ identity, children }: Readonly<{ identity: number; children: ReactNode }>) {
  const still = usePrefersReducedMotion();
  const last = useRef<{ identity: number; node: ReactNode } | null>(null);
  const [leaving, setLeaving] = useState<{ identity: number; node: ReactNode } | null>(null);
  const [seen, setSeen] = useState(identity);
  if (seen !== identity) {
    setSeen(identity);
    setLeaving(still ? null : last.current);
  }
  useEffect(() => { last.current = { identity, node: children }; });
  useEffect(() => {
    if (!leaving) return undefined;
    const timer = setTimeout(() => { setLeaving(null); }, MO.swap + 40);
    return () => { clearTimeout(timer); };
  }, [leaving]);
  return <>
    {leaving ? <div aria-hidden="true" className={LAYER} data-settle-layer="leaving">{leaving.node}</div> : null}
    <FadeLayer key={identity} still={still}>{children}</FadeLayer>
  </>;
}
