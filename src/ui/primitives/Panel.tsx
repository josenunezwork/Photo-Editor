import { useId, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type Ref } from 'react';

import { clsx } from 'clsx';
import { MoreHorizontal } from 'lucide-react';

import { panelDockBadgeShowsLabel } from '@/lib/shell/panelDockView';
import { currentPlatformLabel, shortcutPlatform } from '@/lib/shell/shortcutLabels';

import { FoldMark } from './controlMarks';
import { Dropdown, type DropdownItem } from './Dropdown';
import { PanelContextMenu } from './PanelContextMenu';
import { Tooltip } from './Tooltip';

export interface PanelHeaderBadge {
  ariaLabel: string;
  label: string;
  tone?: PanelHeaderBadgeTone;
  tooltip: string;
}

/** `notice` is for a setting left on that changes what tools do; a plain count is never one. */
export type PanelHeaderBadgeTone = 'active' | 'muted' | 'neutral' | 'notice';

/** What a drag shows on a panel: the one in the hand dims, the others step aside for the line. */
export interface PanelDragPlace {
  readonly held: boolean;
  readonly shift: number;
}

export interface PanelProps {
  id: string;
  title: string;
  badge?: PanelHeaderBadge;
  /** Header included. Undefined until the dock has measured itself. */
  height?: number;
  drag?: PanelDragPlace;
  /** The kind of scroller its body is, for the code that looks it up. */
  scrollGroup: 'stack' | 'inspector';
  menu: DropdownItem[];
  headerButtonRef?: Ref<HTMLButtonElement>;
  onFold: (event: MouseEvent<HTMLButtonElement>) => void;
  onHeaderKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onHeaderPointerDown: (event: PointerEvent<HTMLElement>) => void;
  children: ReactNode;
}

/** An open panel of the Pro column. A folded one is a glyph in the strip below it (`PanelStrip`). */
export function Panel({ id, title, badge, height, drag, scrollGroup, menu, headerButtonRef, onFold, onHeaderKeyDown, onHeaderPointerDown, children }: PanelProps) {
  const contentId = useId();
  return (
    <section
      className={clsx('relative flex min-h-0 min-w-0 w-full flex-col overflow-clip graphite-panel rounded-panel border-b border-strong bg-panel', height === undefined ? 'flex-1' : 'shrink-0',
        // Only while a drag is on: the drop itself is played by `DockFoldMotion`.
        drag ? 'transition-[transform,opacity] duration-[var(--mo-move)] ease-pro' : 'transition-none', drag?.held && 'opacity-55')}
      data-dock-item={id}
      data-dock-panel={id}
      style={{ height, ...(drag?.shift ? { transform: `translateY(${String(drag.shift)}px)` } : {}) }}
    >
      <PanelHeader
        badge={badge}
        contentId={contentId}
        headerButtonRef={headerButtonRef}
        menu={menu}
        onFold={onFold}
        onKeyDown={onHeaderKeyDown}
        onPointerDown={onHeaderPointerDown}
        title={title}
      />
      <div aria-label={title} className="min-h-0 min-w-0 w-full flex-1 overflow-y-auto overscroll-contain" data-pro-dock-scroll={scrollGroup} id={contentId} role="region">
        {children}
      </div>
    </section>
  );
}

interface PanelHeaderProps {
  title: string;
  badge?: PanelHeaderBadge;
  contentId: string;
  menu: DropdownItem[];
  headerButtonRef?: Ref<HTMLButtonElement>;
  onFold: (event: MouseEvent<HTMLButtonElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
}

function PanelHeader({ title, badge, contentId, menu, onFold, onKeyDown, onPointerDown, headerButtonRef }: PanelHeaderProps) {
  const option = shortcutPlatform(currentPlatformLabel()) === 'mac' ? '⌥' : 'Alt';
  const base = 'Collapse ' + title + ' panel';

  return (
    // The header stays outside its panel's scrolling body. The button lies under the whole strip, so a press anywhere on
    // it folds the panel, a drag moves it, and only the actions above it answer for themselves. Its 4 px inset plus the
    // dock's 1px left border keeps it clear of the 4px vertical dock resize handle's 24px spacing box.
    <PanelContextMenu items={menu} label={title + ' panel'}>
      <header className={'group/header relative z-10 flex h-8 shrink-0 items-center justify-end gap-0.5 border-b border-border bg-panel-raised pr-9' + (title === 'Layers' || title === 'Adjust' ? ' [@media(pointer:coarse)]:h-12' : '')}>
        <Tooltip content={'Fold ' + title} detail="Drag to move" more={option + '-click folds the others'} side="left">
          <button
            aria-controls={contentId}
            aria-expanded
            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
            aria-label={badge ? base + '. ' + badge.ariaLabel : base}
            className="focus-ring absolute inset-x-1 inset-y-0.5 flex min-w-0 items-center gap-2 rounded px-2 text-left text-[12px] font-medium text-primary transition-colors duration-[var(--mo-hover)] hover:bg-hover active:bg-active"
            onClick={onFold}
            onKeyDown={onKeyDown}
            onPointerDown={onPointerDown}
            ref={headerButtonRef}
            type="button"
          >
            <span className="truncate">{title}</span>
            {badge && panelDockBadgeShowsLabel(badge) ? (
              <span aria-hidden="true" className={panelHeaderBadgeClassName(badge.tone)}>{badge.label}</span>
            ) : null}
            {/* Down is open, as in the sections inside a panel. */}
            <FoldMark className="ml-auto h-3.5 w-3.5 shrink-0 text-muted opacity-dim group-hover/header:opacity-100" open />
          </button>
        </Tooltip>
        <Dropdown
          align="end"
          items={menu}
          trigger={(
            <button
              aria-label={title + ' panel options'}
              className="focus-ring mo-press relative grid h-6 w-6 place-items-center rounded text-muted opacity-0 hover:bg-active hover:text-primary focus-visible:opacity-100 group-hover/header:opacity-100 data-[state=open]:bg-active data-[state=open]:text-primary data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100"
              type="button"
            >
              <MoreHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          )}
          triggerTooltip="Panel options"
          triggerTooltipSide="left"
        />
        {title === 'Layers' ? <div className="relative flex items-center" data-layer-header-actions="true" /> : null}
        {title === 'Adjust' ? <div className="relative flex items-center" data-adjust-header-actions="true" /> : null}
      </header>
    </PanelContextMenu>
  );
}

function panelHeaderBadgeClassName(tone: PanelHeaderBadgeTone = 'neutral'): string {
  // 96 px holds the longest Navigator reading ("<0.1% visible") whole; a longer label still ellipsises.
  const base = 'numeric inline-block max-w-[96px] shrink-0 truncate text-[11px] font-normal';

  if (tone === 'notice') {
    return base + ' rounded bg-accent-muted px-1.5 py-0.5 text-primary';
  }

  // Counts sit in the header as quiet text.
  return base + ' text-muted';
}
