import { useLayoutEffect, useRef } from 'react';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { PROJECT_METHOD_RUNNING_COPY as COPY } from './projectMethodRunningCopy';
import type { ProjectMethodRunningReason } from './ProjectMethodRunningView';

/** Local copy of the shared motion tokens until the shared module lands. */
const MO = { swap: 160, enter: 240, arrive: 320 } as const;
const SETTLE = 'cubic-bezier(0.16, 1, 0.3, 1)';
/** The view passes its own limit; this default only keeps the type-only import from the view cycle-free. */
const DEFAULT_REASON_LIMIT = 4;
const MIN_REASON_BAR_PX = 8;

interface Segment {
  readonly key: 'ready' | 'needsCheck' | 'settled' | 'remaining';
  readonly count: number;
  readonly className: string;
  readonly style?: string;
}

/**
 * Re-orders rows with a FLIP translate and fades a new row in. Layout is read once per render and only
 * transform and opacity are animated; under reduced motion rows simply jump.
 */
function useRankMotion(keys: readonly string[], reduced: boolean) {
  const nodes = useRef(new Map<string, HTMLElement>());
  const tops = useRef(new Map<string, number>());
  const signature = keys.join('|');
  useLayoutEffect(() => {
    const next = new Map<string, number>();
    for (const [key, node] of nodes.current) next.set(key, node.getBoundingClientRect().top);
    if (!reduced) {
      for (const [key, node] of nodes.current) {
        if (typeof node.animate !== 'function') continue;
        const before = tops.current.get(key);
        const after = next.get(key)!;
        if (before === undefined) {
          if (tops.current.size > 0) node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MO.swap, easing: SETTLE });
        } else if (before !== after) {
          node.animate([{ transform: `translateY(${before - after}px)` }, { transform: 'translateY(0)' }], { duration: MO.enter, easing: SETTLE });
        }
      }
    }
    tops.current = next;
  }, [signature, reduced]);
  return (key: string) => (node: HTMLElement | null) => {
    if (node) nodes.current.set(key, node); else nodes.current.delete(key);
  };
}

/**
 * The run's one progress bar, split into ready, need a check and remaining, with a legend. It carries the progressbar
 * role for the whole run; segment share is each segment's flex-grow, so a count change moves the bar without touching width.
 */
export function ProjectMethodRunningSplit({ completed, total, ready, needsCheck, retried, remaining }: {
  readonly completed: number;
  readonly total: number;
  readonly ready: number;
  readonly needsCheck: number;
  readonly retried: number;
  readonly remaining: number;
}) {
  const reduced = usePrefersReducedMotion();
  // Done rows that are neither ready nor held (kept, undone, made with an older Look) so the filled share equals `completed`.
  const settled = Math.max(0, completed - ready - needsCheck);
  const segments: readonly Segment[] = [
    { key: 'ready', count: ready, className: 'bg-accent' },
    { key: 'needsCheck', count: needsCheck, className: 'bg-warn' },
    { key: 'settled', count: settled, className: 'bg-accent-muted' },
    { key: 'remaining', count: remaining, className: '', style: 'var(--control-track-fill)' },
  ];
  const drawn = segments.filter(segment => segment.count > 0);
  return <div className="grid gap-1.5" data-project-method-running-tally="true">
    <div aria-label={COPY.progressLabel} aria-valuemax={total} aria-valuemin={0} aria-valuenow={completed}
      className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full" data-project-method-running-split="true" role="progressbar">
      {drawn.map(segment => <div className={`h-full min-w-0 rounded-full ${segment.className}`} data-project-method-running-segment={segment.key}
        key={segment.key} style={{
          flexGrow: segment.count, flexBasis: 0, background: segment.style,
          transition: reduced ? 'none' : `flex-grow ${MO.arrive}ms ${SETTLE}`,
        }} />)}
    </div>
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums text-secondary" data-project-method-running-legend="true">
      <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-accent" />{COPY.ready(ready)}</li>
      <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-warn" />{COPY.needsCheck(needsCheck)}</li>
      {settled ? <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-accent-muted" />{COPY.settled(settled)}</li> : null}
      {retried ? <li className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-muted" />{COPY.retried(retried)}</li> : null}
    </ul>
  </div>;
}

/** The ranked reasons photos were held, each with a bar scaled to the largest. */
export function ProjectMethodRunningReasons({ holdReasons, limit = DEFAULT_REASON_LIMIT }: {
  readonly holdReasons: readonly ProjectMethodRunningReason[];
  readonly limit?: number;
}) {
  const reduced = usePrefersReducedMotion();
  const rows = holdReasons.slice(0, limit);
  const refFor = useRankMotion(rows.map(row => row.key), reduced);
  const largest = Math.max(1, ...rows.map(row => row.count));
  if (rows.length === 0) return null;
  return <div className="grid gap-1" data-project-method-running-reasons="true">
    <p className="text-[11px] text-secondary">{COPY.reasonsLead}</p>
    <ul aria-label={COPY.reasonsLead} className="grid gap-1">
      {rows.map(row => <li className="grid h-4 grid-cols-[minmax(0,1fr)_96px_auto] items-center gap-2" data-project-method-running-reason={row.key}
        key={row.key} ref={refFor(row.key)}>
        <span className="truncate text-[12px] text-primary" title={row.title}>{row.title}</span>
        <span aria-hidden="true" className="relative block h-[3px] w-full rounded-full bg-[var(--control-track-fill)]">
          <span className="absolute inset-y-0 left-0 w-full origin-left rounded-full bg-warn" data-project-method-running-reason-bar="true"
            style={{
              transform: `scaleX(${Math.max(row.count / largest, MIN_REASON_BAR_PX / 96)})`,
              transition: reduced ? 'none' : `transform ${MO.enter}ms ${SETTLE}`,
            }} />
        </span>
        <span className="text-right text-[11px] tabular-nums text-secondary">{row.count}</span>
      </li>)}
    </ul>
  </div>;
}
