import type { ReactNode } from 'react';

import { ChevronDown, ChevronRight } from 'lucide-react';

import { Tooltip } from './Tooltip';

interface PanelProps {
  title: string;
  badge?: PanelHeaderBadge;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}

export function Panel({ title, badge, collapsed, onToggle, children }: PanelProps) {
  return (
    <section className="min-h-0 border-b border-strong bg-panel">
      <PanelHeader badge={badge} collapsed={collapsed} onToggle={onToggle} title={title} />
      {!collapsed ? <div className="min-h-0">{children}</div> : null}
    </section>
  );
}

export interface PanelHeaderBadge {
  ariaLabel: string;
  label: string;
  tooltip: string;
}

interface PanelHeaderProps {
  title: string;
  badge?: PanelHeaderBadge;
  collapsed: boolean;
  onToggle: () => void;
}

export function PanelHeader({ title, badge, collapsed, onToggle }: PanelHeaderProps) {
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  const button = (
    <button
      aria-label={badge ? title + ' panel. ' + badge.ariaLabel : title + ' panel'}
      className="focus-ring flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 text-left text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover"
      onClick={onToggle}
      type="button"
    >
      <Chevron aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
      <span className="truncate">{title}</span>
      {badge ? (
        <span
          aria-hidden="true"
          className="numeric ml-auto shrink-0 rounded border border-border bg-input px-1.5 py-0.5 text-[10px] font-normal text-muted"
        >
          {badge.label}
        </span>
      ) : null}
    </button>
  );

  return (
    <header className="flex h-9 items-center justify-between border-b border-border bg-panel-raised px-2">
      {badge ? (
        <Tooltip content={badge.tooltip} side="left">
          {button}
        </Tooltip>
      ) : button}
    </header>
  );
}
