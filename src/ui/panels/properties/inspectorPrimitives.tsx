import { clsx } from 'clsx';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

import type { InspectorDisclosureId } from '@/lib/shell/panelDock';
import { Tooltip } from '@/ui/primitives';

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
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <div className="border-t border-border" data-inspector-section={id}>
      <button
        aria-controls={open ? contentId : undefined}
        aria-expanded={open}
        className="focus-ring flex min-h-8 w-full min-w-0 items-center gap-2 px-3 py-1.5 text-left transition-colors duration-150 ease-pro hover:bg-hover"
        onClick={() => onOpenChange(!open)}
        type="button"
      >
        <Chevron aria-hidden="true" className="h-3 w-3 shrink-0 text-muted" />
        <span className="min-w-0 flex-1 truncate text-[10px] font-semibold uppercase tracking-normal text-muted">{title}</span>
        <span className="numeric max-w-[52%] truncate text-right text-[10px] text-secondary">{summary}</span>
      </button>
      {open ? <div id={contentId}>{children}</div> : null}
    </div>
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
    'focus-ring grid h-7 place-items-center rounded border border-border bg-panel text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary',
    disabled && 'cursor-not-allowed opacity-40 hover:bg-panel hover:text-secondary',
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
    disabled && 'cursor-not-allowed opacity-40 hover:border-border hover:text-muted',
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
