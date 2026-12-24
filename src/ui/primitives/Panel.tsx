import { useId, useRef, type MouseEvent, type ReactNode, type Ref } from 'react';

import { clsx } from 'clsx';
import { ChevronDown, FoldVertical } from 'lucide-react';

import { PANEL_DOCK_PANEL_LABELS } from '@/lib/shell/panelDock';
import { panelDockBadgeShowsLabel } from '@/lib/shell/panelDockView';
import { currentPlatformLabel, shortcutPlatform } from '@/lib/shell/shortcutLabels';

import { PanelBodyMotion } from './layoutMotion';
import { Tooltip } from './Tooltip';

interface PanelProps {
  title: string;
  scrollGroup?: 'stack' | 'inspector';
  badge?: PanelHeaderBadge;
  collapsed: boolean;
  onToggle: (event: MouseEvent<HTMLButtonElement>) => void;
  /** Folds every other panel. Left out while this is already the only one open. */
  onShowOnly?: () => void;
  headerButtonRef?: Ref<HTMLButtonElement>;
  children: ReactNode;
  workingHeight?: number;
  /** The height a flexible panel never goes under, when its content asks for more than the class's own. */
  leastHeight?: number;
}

export function Panel({ title, badge, collapsed, onToggle, onShowOnly, headerButtonRef, children, scrollGroup, workingHeight, leastHeight }: PanelProps) {
  const contentId = useId();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  // The Adjust panel (id `properties`) fills its group before the specialist panels that follow in the group scroll.
  const expandedClassName = title === 'Layers' ? 'min-h-[212px] flex-[2]'
    : title === PANEL_DOCK_PANEL_LABELS.properties ? 'h-full shrink-0' : workingHeight ? 'shrink-0' : 'min-h-[84px] flex-1';
  const layoutClassName = scrollGroup ? ' flex flex-col ' + (collapsed ? 'shrink-0' : expandedClassName) : '';

  return (
    <section className={'relative min-h-0 min-w-0 w-full overflow-clip transition-none graphite-panel rounded-panel border-b border-strong bg-panel' + layoutClassName} style={scrollGroup && !collapsed && (workingHeight || leastHeight) ? { height: workingHeight, minHeight: leastHeight } : undefined}>
      <PanelHeader
        badge={badge}
        collapsed={collapsed}
        contentId={contentId}
        headerButtonRef={headerButtonRef}
        onShowOnly={onShowOnly}
        onToggle={onToggle}
        title={title}
      />
      <div className={'min-h-0 min-w-0 w-full' + (scrollGroup ? ' flex-1 overflow-y-auto overscroll-contain' : '')} data-pro-dock-scroll={scrollGroup} aria-label={scrollGroup ? title : undefined} role={scrollGroup ? 'region' : undefined} hidden={collapsed} id={contentId} ref={bodyRef}>
        {collapsed ? null : children}
      </div>
      <PanelBodyMotion of={bodyRef} open={!collapsed} />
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
  /** Folds every other panel. Left out while this is already the only one open. */
  onShowOnly?: () => void;
  headerButtonRef?: Ref<HTMLButtonElement>;
}

export function PanelHeader({ title, badge, collapsed, contentId, onShowOnly, onToggle, headerButtonRef }: PanelHeaderProps) {
  const toggleMeta = panelHeaderToggleMeta(title, collapsed, badge);

  return (
    // The header stays outside an independently scrolling Pro panel body. The toggle lies under the whole strip, so a
    // press anywhere on it folds the panel and only the actions above it answer for themselves. Its 8 px inset plus the
    // dock's 1px left border keeps it clear of the 4px vertical dock resize handle's 24px spacing box.
    <header className={'group/header sticky top-0 z-10 flex h-8 shrink-0 items-center justify-end gap-0.5 border-b border-border bg-panel-raised pr-9' + (title === 'Layers' ? ' [@media(pointer:coarse)]:h-12' : '')}>
      <Tooltip content={toggleMeta.tooltip} side="left">
        <button
          aria-controls={contentId}
          aria-expanded={!collapsed}
          aria-label={toggleMeta.ariaLabel}
          className={clsx('focus-ring absolute inset-x-1 inset-y-0.5 flex min-w-0 items-center gap-2 rounded px-2 text-left text-[12px] font-medium transition-colors duration-[var(--mo-hover)] hover:bg-hover hover:text-primary active:bg-active',
            collapsed ? 'text-secondary' : 'text-primary')}
          onClick={onToggle}
          ref={headerButtonRef}
          type="button"
        >
          <span className="truncate">{title}</span>
          {badge && panelDockBadgeShowsLabel(badge) ? (
            <span
              aria-hidden="true"
              className={panelHeaderBadgeClassName(badge.tone)}
            >
              {badge.label}
            </span>
          ) : null}
          {/* Down is open, as in the sections inside a panel; folded points right. */}
          <ChevronDown aria-hidden="true" className={clsx('ml-auto h-3.5 w-3.5 shrink-0 text-muted transition-[transform,opacity] duration-[var(--mo-move)] group-hover/header:opacity-100',
            collapsed ? '-rotate-90 opacity-70' : 'opacity-50')} />
        </button>
      </Tooltip>
      {onShowOnly ? (
        <Tooltip content={'Show only ' + title} side="left">
          {/* Out of the tab order: Option-Enter on the header itself does the same. */}
          <button
            aria-label={'Show only the ' + title + ' panel'}
            className="mo-press relative grid h-6 w-6 place-items-center rounded text-muted opacity-0 hover:bg-active hover:text-primary group-hover/header:opacity-100 [@media(pointer:coarse)]:hidden"
            onClick={onShowOnly}
            tabIndex={-1}
            type="button"
          >
            <FoldVertical aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </Tooltip>
      ) : null}
      {title === 'Layers' ? <div className="relative flex items-center" data-layer-header-actions="true" /> : null}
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
  const base = 'numeric inline-block max-w-[96px] shrink-0 truncate text-[11px] font-normal';

  if (tone === 'notice') {
    return base + ' rounded bg-accent-muted px-1.5 py-0.5 text-primary';
  }

  // Counts sit in the header as quiet text, so a dock of folded panels is not a column of pills.
  return base + ' text-muted';
}
