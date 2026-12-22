import type { ReactNode } from 'react';

/**
 * The filled part of a progress track. It is the track's full width, slid left by what remains, so a step moves a layer
 * instead of laying the page out again, and its leading end stays round. The track clips it: `overflow-hidden rounded-full`.
 */
export function ProgressFill({ percent, tone = 'bg-accent', children, ...data }: {
  /** 0 to 100; anything outside is held at the nearer end. */
  readonly percent: number;
  readonly tone?: 'bg-accent' | 'bg-ask' | 'bg-secondary';
  readonly children?: ReactNode;
  readonly [data: `data-${string}`]: string | undefined;
}) {
  const share = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  return <span {...data} className={`relative block h-full w-full overflow-hidden rounded-full ${tone} transition-transform duration-[var(--motion-base)] ease-pro`}
    style={{ transform: `translateX(${String(share - 100)}%)` }}>{children}</span>;
}
