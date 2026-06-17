import type { ReactNode } from 'react';

import { ChevronDown, ChevronRight, MoreHorizontal } from 'lucide-react';

import { IconButton } from './IconButton';
import { Tooltip } from './Tooltip';

interface PanelProps {
  title: string;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}

export function Panel({ title, collapsed, onToggle, children }: PanelProps) {
  return (
    <section className="min-h-0 border-b border-strong bg-panel">
      <PanelHeader collapsed={collapsed} onToggle={onToggle} title={title} />
      {!collapsed ? <div className="min-h-0">{children}</div> : null}
    </section>
  );
}

interface PanelHeaderProps {
  title: string;
  collapsed: boolean;
  onToggle: () => void;
}

export function PanelHeader({ title, collapsed, onToggle }: PanelHeaderProps) {
  const Chevron = collapsed ? ChevronRight : ChevronDown;

  return (
    <header className="flex h-9 items-center justify-between border-b border-border bg-panel-raised px-2">
      <button
        className="focus-ring flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 text-left text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover"
        onClick={onToggle}
        type="button"
      >
        <Chevron aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
        <span className="truncate">{title}</span>
      </button>
      <Tooltip content={`${title} panel menu`} side="left">
        <IconButton label={`${title} panel menu`} size="sm">
          <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
        </IconButton>
      </Tooltip>
    </header>
  );
}
