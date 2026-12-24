import { useCallback, useRef } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { clsx } from 'clsx';
import type { LucideIcon } from 'lucide-react';

import type { ToolId } from '@/model/EditorValueTypes';
import { ariaKeyShortcut } from '@/lib/shell/keymap';
import { MenuKeys } from '@/ui/primitives/menuParts';
import { MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_ICON_CLASS, MENU_SURFACE_CLASS } from '@/ui/primitives/menuStyles';
import { MOTION_EASE, MOTION_MS, MOTION_RISE_PX, motionStill } from '@/ui/primitives/motion';

/** Where the open slot's button stands inside the rail's scroll column. */
export interface ToolSlotFlyoutSeat {
  key: ToolId;
  open: boolean;
  /** Opened with the arrow key, so a row must hold focus from the start. */
  byKey: boolean;
  height: number;
  left: number;
  top: number;
  width: number;
}

/** The surface slides out of the slot. Played from script: the shared menu surface owns the CSS animation. */
function slideFromSlot(content: HTMLDivElement) {
  if (motionStill() || typeof content.animate !== 'function') return;
  content.animate(
    [{ opacity: 0, transform: `translateX(-${MOTION_RISE_PX}px)` }, { opacity: 1, transform: 'none' }],
    { duration: MOTION_MS.enter, easing: MOTION_EASE.out },
  );
}

/**
 * The tools that share one slot of the Pro rail. It opens from a press held on the slot, so its trigger is only an
 * unseen box over that button: a Radix trigger would open on every press and take the click that chooses the tool.
 */
export function ToolSlotFlyout({
  activeTool,
  label,
  onClose,
  onRefocus,
  onSelect,
  seat,
  shownTool,
  tools,
}: {
  activeTool: ToolId;
  label: string;
  onClose: () => void;
  onRefocus: (key: ToolId) => void;
  onSelect: (tool: ToolId) => void;
  seat: ToolSlotFlyoutSeat;
  /** The tool the slot shows: the arrow keys start from it. */
  shownTool: ToolId;
  tools: readonly { icon: LucideIcon; id: ToolId; label: string; shortcut: string }[];
}) {
  const shownRow = useRef<HTMLDivElement>(null);
  const { byKey } = seat;
  const arrived = useRef<HTMLDivElement | null>(null);
  const arrive = useCallback((content: HTMLDivElement | null) => {
    // Radix hands the same node back on later renders: a second run would restart the slide and pull focus back.
    if (!content || content === arrived.current) return;
    arrived.current = content;
    slideFromSlot(content);
    // Radix focuses the surface itself as it mounts; the row takes over on the next frame.
    if (byKey) requestAnimationFrame(() => { shownRow.current?.focus({ preventScroll: true }); });
  }, [byKey]);

  return (
    <DropdownMenu.Root onOpenChange={(open) => { if (!open) onClose(); }} open={seat.open}>
      <DropdownMenu.Trigger asChild>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute"
          style={{ height: seat.height, left: seat.left, top: seat.top, width: seat.width }}
          tabIndex={-1}
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          alignOffset={-4}
          aria-label={label}
          aria-labelledby={undefined}
          className={clsx(MENU_SURFACE_CLASS, 'min-w-[184px] data-[state=open]:!animate-none')}
          {...MENU_PLACEMENT}
          data-gimpshop-focus-layer="true"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            onRefocus(seat.key);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft') return;
            event.preventDefault();
            onClose();
          }}
          ref={arrive}
          side="right"
          sideOffset={6}
        >
          {tools.map((tool) => (
            <DropdownMenu.Item
              aria-checked={tool.id === activeTool}
              aria-keyshortcuts={ariaKeyShortcut(tool.shortcut)}
              className={clsx(MENU_ROW_CLASS, MENU_ROW_ICON_CLASS, tool.id === activeTool && 'bg-accent-surface-strong !text-primary')}
              key={tool.id}
              onSelect={() => onSelect(tool.id)}
              ref={tool.id === shownTool ? shownRow : undefined}
              role="menuitemradio"
            >
              <tool.icon aria-hidden="true" className="h-4 w-4 shrink-0" />
              <span className="min-w-0 truncate">{tool.label}</span>
              <MenuKeys keys={tool.shortcut} />
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
