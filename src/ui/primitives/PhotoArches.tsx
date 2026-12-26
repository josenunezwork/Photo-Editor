import { useRef } from 'react';

import { BRAND_DOOR_ALONE } from '@/lib/brandDrawing';

/** With more photos than this, each arch stands for the same number of photos. */
const MOST = 40;
/** An arch is 85 wide and 100 high; this is the way from one to the next. */
const STEP = 120;
/** An arch's height in px where there is room for it. */
const TALL = 10;

const FILL = { done: 'var(--text-primary)', failed: 'var(--border-control)', rest: 'var(--control-track)', work: 'var(--door)' } as const;

interface Failures { readonly at: readonly number[]; readonly done: number; readonly failed: number }
const NONE: Failures = { at: [], done: 0, failed: 0 };

/** Where the failures sit, read from the counts: a rise in `failed` names the photos just handled, and a `done` that goes back is a new run. */
function failuresAfter(last: Failures, done: number, failed: number): Failures {
  const base = done < last.done ? NONE : last;
  if (done === base.done && failed === base.failed) return base;
  const fresh = Array.from({ length: Math.max(0, failed - base.failed) }, (_, back) => done - 1 - back);
  return { at: [...base.at.slice(0, failed), ...fresh], done, failed };
}

/**
 * One small arch for each photo of a run, beside the words and numbers that say the same: done ones in the color of the
 * text, the one at work coral, the rest dim. A failed photo's arch is mid-gray and stands taller, so it reads without its
 * color. Forty arches at most, and smaller ones where the room is narrow. A run over one photo has none: its one arch would
 * read as the sign for something new.
 */
export function PhotoArches({ done, total, failed = 0, atWork = true, className }: {
  readonly done: number;
  readonly total: number;
  /** How many of the finished photos failed or wait for the person. */
  readonly failed?: number;
  /** False while nothing is in work: paused, stopped, ended. */
  readonly atWork?: boolean;
  readonly className?: string;
}) {
  const failures = useRef(NONE);
  failures.current = failuresAfter(failures.current, done, failed);
  if (total < 2) return null;
  const each = Math.ceil(total / MOST);
  const count = Math.ceil(total / each);
  const wide = count * STEP - 34;
  return <svg aria-hidden="true" className={className} data-photo-arches={count} focusable="false" viewBox={`7 -10 ${wide.toString()} 120`}
    style={{ minWidth: 0, width: `min(100%, ${((wide * TALL) / 100).toString()}px)` }}>
    {Array.from({ length: count }, (_, at) => {
      const from = at * each, end = Math.min(total, from + each), x = (at * STEP).toString();
      const state = failures.current.at.some((place) => place >= from && place < end) ? 'failed' : end <= done ? 'done' : atWork && from <= done ? 'work' : 'rest';
      return <path d={BRAND_DOOR_ALONE} data-arch={state} key={at} transform={state === 'failed' ? `translate(${x} -10) scale(1 1.2)` : `translate(${x} 0)`}
        style={{ fill: FILL[state], transition: 'fill var(--mo-swap) var(--ease-out)' }} />;
    })}
  </svg>;
}
