import { useRef, type ReactNode } from 'react';

import { ChevronDown, ChevronRight } from 'lucide-react';

import { Tooltip } from '@/ui/primitives';
import { FoldMotion } from '@/ui/primitives/layoutMotion';

import { COLOR_PANEL_MORE_COPY as COPY } from './colorPanelMoreCopy';

const CONTENT_ID = 'color-panel-more-content';
const SUMMARY_ID = 'color-panel-more-summary';
const CONTENTS_ID = 'color-panel-more-contents';

/**
 * One disclosure for the Essentials Color panel's secondary sections. Closed, its children are
 * not mounted, so nothing inside is in the tab order or the accessibility tree; open, they follow
 * the toggle in DOM order. `summary` names what is waiting inside while it is closed.
 */
export function ColorPanelMore({ children, onOpenChange, open, summary }: {
  children: ReactNode;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  summary: string;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const Chevron = open ? ChevronDown : ChevronRight;
  const showSummary = !open && summary.length > 0;

  return (
    <div data-color-panel-more={open ? 'open' : 'closed'} ref={wrapper}>
      <FoldMotion of={wrapper} open={open} />
      <div className="flex min-w-0 items-center gap-2">
        <Tooltip content={COPY.contents} side="bottom">
          <button
            aria-controls={open ? CONTENT_ID : undefined}
            aria-describedby={showSummary ? CONTENTS_ID + ' ' + SUMMARY_ID : CONTENTS_ID}
            aria-expanded={open}
            className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
            onClick={() => onOpenChange(!open)}
            type="button"
          >
            <Chevron aria-hidden="true" className="h-3.5 w-3.5" />
            {COPY.label}
          </button>
        </Tooltip>
        <span className="sr-only" id={CONTENTS_ID}>{COPY.contents}</span>
        {showSummary ? (
          <span className="numeric min-w-0 truncate text-[11px] text-muted" id={SUMMARY_ID}>{summary}</span>
        ) : null}
      </div>
      {open ? (
        <div aria-label={COPY.regionLabel} className="mt-3 space-y-3" id={CONTENT_ID} role="region">
          {children}
        </div>
      ) : null}
    </div>
  );
}
