import { clsx } from 'clsx';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useRef, type ReactNode } from 'react';

import type { InspectorDisclosureId } from '@/lib/shell/panelDock';
import { Tooltip } from '@/ui/primitives';
import { FoldMotion } from '@/ui/primitives/layoutMotion';

export interface InspectorDisclosureProps {
  children: ReactNode;
  id: InspectorDisclosureId;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  summary: string;
  title: string;
}

export function InspectorInlineDisclosure({ children, id, onOpenChange, open, summary, title }: InspectorDisclosureProps) {
  const contentId = 'inspector-inline-disclosure-' + id;
  const wrapper = useRef<HTMLDivElement>(null);
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <div className="border-t border-border" data-inspector-section={id} ref={wrapper}>
      <FoldMotion of={wrapper} open={open} />
      <button
        aria-controls={open ? contentId : undefined}
        aria-expanded={open}
        className="focus-ring flex min-h-7 w-full min-w-0 items-center gap-2 px-3 py-1 text-left transition-colors duration-150 ease-pro hover:bg-hover"
        onClick={() => onOpenChange(!open)}
        type="button"
      >
        <Chevron aria-hidden="true" className="h-3 w-3 shrink-0 text-muted" />
        <span className="shrink-0 text-[12px] font-semibold text-primary">{title}</span>
        <span className="numeric min-w-0 flex-1 truncate text-right text-[11px] text-secondary" title={summary || undefined}>{summary}</span>
      </button>
      {open ? <div id={contentId}>{children}</div> : null}
    </div>
  );
}

/** Where a rule worth knowing goes instead of a standing line of help: hover, focus or press shows it. */
export function InfoMark({ text }: { text: string }) {
  return (
    <Tooltip content={text} openOnPress side="bottom">
      <button aria-label={text} className="focus-ring grid h-5 w-5 shrink-0 place-items-center rounded-full text-muted transition-colors duration-150 ease-pro hover:text-primary" type="button">
        <svg aria-hidden="true" className="h-3 w-3" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth={1.4} viewBox="0 0 12 12">
          <circle cx={6} cy={6} r={5} /><path d="M6 5.5v3M6 3.4h.01" />
        </svg>
      </button>
    </Tooltip>
  );
}

export function TextActionButton({
  disabled,
  icon,
  label,
  onClick,
  tooltip,
}: {
  disabled?: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void;
  tooltip: string;
}) {
  const className = clsx(
    'btn btn-quiet focus-ring mo-press grid h-7 place-items-center rounded bg-button-fill text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover',
  );

  if (disabled) {
    return (
      <Tooltip content={tooltip} side="bottom">
        <span
          aria-disabled="true"
          aria-label={label}
          className={className}
          role="button"
          tabIndex={0}
        >
          {icon}
        </span>
      </Tooltip>
    );
  }

  return (
    <Tooltip content={tooltip} side="bottom">
      <button
        aria-label={label}
        className={className}
        onClick={onClick}
        type="button"
      >
        {icon}
      </button>
    </Tooltip>
  );
}

export function TooltipButton({
  children,
  className,
  disabled = false,
  label,
  onClick,
  tooltip,
}: {
  children: ReactNode;
  className: string;
  disabled?: boolean;
  label: string;
  onClick: () => void;
  tooltip: string;
}) {
  const controlClassName = clsx(
    className,
    disabled && 'cursor-not-allowed opacity-dim hover:border-border hover:text-muted',
  );

  if (disabled) {
    return (
      <Tooltip content={tooltip} side="bottom">
        <span
          aria-disabled="true"
          aria-label={label}
          className={controlClassName}
          role="button"
          tabIndex={0}
        >
          {children}
        </span>
      </Tooltip>
    );
  }

  return (
    <Tooltip content={tooltip} side="bottom">
      <button
        aria-label={label}
        className={controlClassName}
        onClick={onClick}
        type="button"
      >
        {children}
      </button>
    </Tooltip>
  );
}
