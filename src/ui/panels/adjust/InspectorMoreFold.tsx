import { useId, useRef, type ReactNode } from 'react';

import { ChevronDown, ChevronRight } from 'lucide-react';

import { FoldMotion } from '@/ui/primitives/layoutMotion';

/**
 * One fold round everything a panel holds beyond the everyday controls. The rows stay mounted while it is closed, and
 * keep their place in the tree while it is `off`, so what they hold (a search, a draft) outlives both.
 */
export function InspectorMoreFold({ children, holds, off, onOpenChange, open, title }: {
  readonly children: ReactNode;
  /** What is inside, in a few words, shown at the row's right edge while closed. */
  readonly holds: string;
  /** No fold here: the rows simply show. */
  readonly off: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly title: string;
}) {
  const contentId = useId();
  const wrapper = useRef<HTMLDivElement>(null);
  const shown = off || open;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div ref={wrapper}>
      <FoldMotion of={wrapper} open={shown} />
      {off ? null : (
        <button
          aria-controls={contentId}
          aria-expanded={open}
          className="focus-ring flex min-h-7 w-full min-w-0 items-center gap-2 border-t border-border px-3 py-1 text-left transition-colors duration-150 ease-pro hover:bg-hover"
          onClick={() => onOpenChange(!open)}
          type="button"
        >
          <Chevron aria-hidden="true" className="h-3 w-3 shrink-0 text-muted" />
          <span className="shrink-0 text-[12px] font-semibold text-primary">{title}</span>
          {open ? null : <span className="min-w-0 flex-1 truncate text-right text-[11px] text-secondary">{holds}</span>}
        </button>
      )}
      <div hidden={!shown} id={contentId}>{children}</div>
    </div>
  );
}
