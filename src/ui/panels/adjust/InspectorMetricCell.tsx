import type { ReactNode } from 'react';

import { clsx } from 'clsx';

/** Keeps the type figures' names to one short word each, so two cells line up at the dock's narrowest width. */
export type MetricGlyphName = 'size' | 'line' | 'spacing' | 'weight';

const GLYPH_PATHS: Record<MetricGlyphName, string> = {
  size: 'M1.5 12.5 4.75 4 8 12.5M2.6 9.75H6.9M12 3.5V12.5M10.25 5.25 12 3.5l1.75 1.75M10.25 10.75 12 12.5l1.75-1.75',
  line: 'M2 2.25H14M2 13.75H14M5 11 8 4.75 11 11M6 9H10',
  spacing: 'M2 2.5V13.5M14 2.5V13.5M5 11 8 4.75 11 11M6 9H10',
  weight: 'M2 4H14M2 8H14M2 8.5H14M2 12H14M2 12.5H14M2 13H14',
};

function MetricGlyph({ name }: { name: MetricGlyphName }) {
  return (
    <svg aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" fill="none" stroke="currentColor" strokeLinecap="round"
      strokeLinejoin="round" strokeWidth={1.25} viewBox="0 0 16 16"><path d={GLYPH_PATHS[name]} /></svg>
  );
}

/** One figure of an inspector grid: glyph, name and number share one filled field, so every cell has the same edges. */
export function InspectorMetricCell({ children, disabled = false, glyph }: { children: ReactNode; disabled?: boolean; glyph?: MetricGlyphName }) {
  return (
    <div
      className={clsx(
        'flex h-7 min-w-0 items-center gap-1.5 overflow-hidden rounded pl-2 transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11 [&>label]:min-w-0 [&>label]:flex-1 [&>label]:items-center [&>label]:justify-between',
        disabled ? 'bg-[var(--button-disabled-fill)]' : 'bg-control-fill hover:bg-control-fill-hover',
        'has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-inset has-[input:focus-visible]:ring-control has-[input[aria-invalid=true]]:ring-1 has-[input[aria-invalid=true]]:ring-inset has-[input[aria-invalid=true]]:ring-danger',
      )}
      data-metric-cell={glyph ?? ''}
    >
      {glyph ? <MetricGlyph name={glyph} /> : null}
      {children}
    </div>
  );
}
