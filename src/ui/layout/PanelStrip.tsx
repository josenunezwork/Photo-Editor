import { useRef, type KeyboardEvent, type MouseEvent } from 'react';

import { clsx } from 'clsx';
import { Activity, History, Layers, Map as MapIcon, Palette, type LucideIcon } from 'lucide-react';

import { panelColumnLabel, type PanelColumnId } from '@/lib/shell/panelDock';
import { SaveSteps } from '@/ui/icons/glyphs/history';
import { ChannelsPanelGlyph, ProjectPanelGlyph } from '@/ui/icons/glyphs/panel';
import { SlidersHorizontal } from '@/ui/icons/startupIcons';
import { Tooltip, type DropdownItem } from '@/ui/primitives';
import { BUTTON_ICON_TOGGLE } from '@/ui/primitives/buttonStyles';
import type { PanelHeaderBadge } from '@/ui/primitives/Panel';
import { PanelContextMenu } from '@/ui/primitives/PanelContextMenu';

/** One drawing per panel, on its tab, in the strip and on the plate a drag carries. */
export const PANEL_ICONS: Record<PanelColumnId, LucideIcon> = {
  layers: Layers,
  properties: SlidersHorizontal,
  history: History,
  color: Palette,
  automation: SaveSteps,
  scopes: Activity,
  navigator: MapIcon,
  channels: ChannelsPanelGlyph,
  project: ProjectPanelGlyph,
};

export interface PanelStripItem {
  readonly id: PanelColumnId;
  readonly open: boolean;
  readonly badge: PanelHeaderBadge;
  readonly menu: DropdownItem[];
}

/**
 * The Pro dock's foot: every panel that is not hidden, in the column's order, the open ones lit. A folded panel takes no
 * other room, and one that opens leaves its glyph where it was, so the same place folds it again.
 */
export function PanelStrip({ items, onToggle }: { items: readonly PanelStripItem[]; onToggle: (id: PanelColumnId, event: MouseEvent<HTMLButtonElement>) => void }) {
  const row = useRef<HTMLDivElement | null>(null);
  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    // The canvas would nudge or delete the layer with these.
    if (['ArrowUp', 'ArrowDown', 'Delete', 'Backspace'].includes(event.key) && !event.metaKey && !event.ctrlKey) event.preventDefault();
    if (event.altKey || event.metaKey || event.ctrlKey || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = Array.from(row.current?.querySelectorAll<HTMLButtonElement>('[data-dock-glyph]') ?? []);
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const to = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : at + (event.key === 'ArrowLeft' ? -1 : 1);
    buttons[(to + buttons.length) % buttons.length]?.focus();
  };
  return (
    <div
      aria-label="Panels"
      className="graphite-dock-divider flex shrink-0 gap-0.5 border-t border-strong bg-panel px-1.5 py-1 [@media(pointer:coarse)]:flex-wrap"
      data-dock-strip="true"
      onKeyDown={step}
      ref={row}
      role="toolbar"
    >
      {items.map(({ id, open, badge, menu }) => {
        const Icon = PANEL_ICONS[id];
        const label = panelColumnLabel(id);
        return (
          <PanelContextMenu items={menu} key={id} label={label + ' panel'}>
            <span className="flex min-w-0 max-w-9 flex-1">
              <Tooltip content={label} detail={badge.tone === 'muted' ? undefined : badge.tooltip} side="top">
                <button
                  aria-label={label + ' panel'}
                  aria-description={badge.ariaLabel}
                  aria-pressed={open}
                  className={clsx(BUTTON_ICON_TOGGLE, 'relative !w-full !shrink')}
                  data-dock-glyph={id}
                  onClick={(event) => onToggle(id, event)}
                  type="button"
                >
                  <Icon aria-hidden="true" className="h-4 w-4" />
                  {/* A setting left on in a folded panel still changes what the tools do. */}
                  {badge.tone === 'notice' && !open ? <span aria-hidden="true" className="pointer-events-none absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-accent" /> : null}
                </button>
              </Tooltip>
            </span>
          </PanelContextMenu>
        );
      })}
    </div>
  );
}
