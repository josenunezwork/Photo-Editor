import { useId, type MouseEvent, type ReactNode, type Ref } from 'react';

import { ChevronDown, ChevronRight } from 'lucide-react';

import { PANEL_DOCK_PANEL_LABELS } from '@/lib/shell/panelDock';
import { panelDockBadgeShowsLabel } from '@/lib/shell/panelDockView';
import { currentPlatformLabel, shortcutPlatform } from '@/lib/shell/shortcutLabels';

import { Tooltip } from './Tooltip';

interface PanelProps {
  title: string;
  scrollGroup?: 'stack' | 'inspector';
  badge?: PanelHeaderBadge;
  collapsed: boolean;
  onToggle: (event: MouseEvent<HTMLButtonElement>) => void;
  headerButtonRef?: Ref<HTMLButtonElement>;
  children: ReactNode;
  workingHeight?: number;
}

export function Panel({ title, badge, collapsed, onToggle, headerButtonRef, children, scrollGroup, workingHeight }: PanelProps) {
  const contentId = useId();
  // The Adjust panel (id `properties`) fills its group before the specialist panels that follow in the group scroll.
  const expandedClassName = title === 'Layers' ? 'min-h-[216px] flex-[2]'
    : title === PANEL_DOCK_PANEL_LABELS.properties ? 'h-full shrink-0' : workingHeight ? 'shrink-0' : 'min-h-[84px] flex-1';
  const layoutClassName = scrollGroup ? ' flex flex-col ' + (collapsed ? 'shrink-0' : expandedClassName) : '';

  return (
    <section className={'min-h-0 min-w-0 w-full overflow-clip graphite-panel rounded-panel border-b border-strong bg-panel' + layoutClassName} style={scrollGroup && !collapsed && workingHeight ? { height: workingHeight } : undefined}>
      <PanelHeader
        badge={badge}
        collapsed={collapsed}
        contentId={contentId}
        headerButtonRef={headerButtonRef}
        onToggle={onToggle}
        title={title}
      />
      <div className={'min-h-0 min-w-0 w-full' + (scrollGroup ? ' flex-1 overflow-y-auto overscroll-contain' : '')} data-pro-dock-scroll={scrollGroup} aria-label={scrollGroup ? title : undefined} role={scrollGroup ? 'region' : undefined} hidden={collapsed} id={contentId}>
        {collapsed ? null : children}
      </div>
    </section>
  );
}

export interface PanelHeaderBadge {
  ariaLabel: string;
  label: string;
  tone?: PanelHeaderBadgeTone;
  tooltip: string;
}

/** `notice` is for a setting left on that changes what tools do; a plain count is never one. */
export type PanelHeaderBadgeTone = 'active' | 'muted' | 'neutral' | 'notice';

export interface PanelHeaderToggleMeta {
  ariaLabel: string;
  tooltip: string;
}

interface PanelHeaderProps {
  title: string;
  badge?: PanelHeaderBadge;
  collapsed: boolean;
  contentId: string;
  onToggle: (event: MouseEvent<HTMLButtonElement>) => void;
  headerButtonRef?: Ref<HTMLButtonElement>;
}

export function PanelHeader({ title, badge, collapsed, contentId, onToggle, headerButtonRef }: PanelHeaderProps) {
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  const toggleMeta = panelHeaderToggleMeta(title, collapsed, badge);
  const button = (
    <button
      aria-controls={contentId}
      aria-expanded={!collapsed}
      aria-label={toggleMeta.ariaLabel}
      className="focus-ring flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 text-left text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover"
      onClick={onToggle}
      ref={headerButtonRef}
      type="button"
    >
      <Chevron aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
      <span className="truncate">{title}</span>
      {badge && panelDockBadgeShowsLabel(badge) ? (
        <span
          aria-hidden="true"
          className={panelHeaderBadgeClassName(badge.tone)}
        >
          {badge.label}
        </span>
      ) : null}
    </button>
  );

  return (
    // The header stays outside an independently scrolling Pro panel body.
    // `items-stretch`, not `items-center`: the toggle owns the hover wash and
    // the focus ring, so centring it in a 36 px row left a 271x20 control with
    // a dead band above and below — one of the five that fail WCAG 2.2 SC 2.5.8
    // even with the spacing exception, repeated six times down the Inspector
    // group. The button declares its own `items-center`, so its chevron, title
    // and badge stay centred while the control fills the strip.
    // `px-2.5` (10px) plus the dock's 1px left border keeps the toggle's left
    // edge clear of the 4px vertical dock resize handle's 24px spacing box.
    <header className={'sticky top-0 z-10 flex h-9 shrink-0 items-stretch justify-between border-b border-border bg-panel-raised px-2.5' + (title === 'Layers' ? ' [@media(pointer:coarse)]:h-12' : '')}>
      <Tooltip content={toggleMeta.tooltip} side="left">
        {button}
      </Tooltip>
      {title === 'Layers' ? <div className="flex items-center" data-layer-header-actions="true" /> : null}
    </header>
  );
}

export function panelHeaderToggleMeta(
  title: string,
  collapsed: boolean,
  badge?: Pick<PanelHeaderBadge, 'ariaLabel' | 'tooltip'>,
  platform = currentPlatformLabel(),
): PanelHeaderToggleMeta {
  const action = collapsed ? 'Expand' : 'Collapse';
  const base = action + ' ' + title + ' panel';
  // Not "focus": the gesture collapses every other visible panel and persists
  // that layout (workspaceSlice `focusPanel`), which is "show only this panel".
  const key = shortcutPlatform(platform) === 'mac' ? '⌥' : 'Alt';
  // The tooltip stays short; the badge's counts live only in the accessible name.
  const tooltip = action + ' ' + title + ' (' + key + '-click: only this panel)';

  return {
    ariaLabel: badge ? base + '. ' + badge.ariaLabel : base,
    tooltip,
  };
}

export function panelHeaderBadgeClassName(tone: PanelHeaderBadgeTone = 'neutral'): string {
  // 96 px holds the longest Navigator reading ("<0.1% visible") whole; a longer label still ellipsises.
  const base = 'numeric ml-auto inline-block max-w-[96px] shrink-0 truncate rounded border px-1.5 py-0.5 text-center text-[11px] font-normal';

  if (tone === 'notice') {
    return base + ' border-accent-muted bg-accent-muted text-primary';
  }

  // Counts sit in the header as quiet text, so a dock of folded panels is not a column of pills.
  return base + ' border-transparent ' + (tone === 'muted' ? 'text-muted' : 'text-secondary');
}
