import { memo, useCallback, useMemo, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useMenuIcons } from '@/ui/layout/menuBar/useMenuIcons';
import { Dropdown, type DropdownItem } from '@/ui/primitives/Dropdown';
import { WhatsNewDot } from '@/ui/layout/menuBar/WhatsNewDot';
import { useHasUnseenNews } from '@/ui/layout/menuBar/whatsNewStore';

/**
 * One menu of the bar. The trigger keeps its identity across renders, so the
 * closed menu's Radix tree skips the bar's re-renders (see Dropdown) and only
 * an open menu reads the rebuilt items.
 */
export const MenuBarMenu = memo(function MenuBarMenu({
  admit,
  index,
  isActive,
  isOpen,
  items,
  label,
  onHorizontalExit,
  onOpenChange,
  onSearchAll,
  onTriggerFocus,
  onTriggerKeyDown,
  onTriggerPointerEnter,
  registerTrigger,
}: {
  admit: (group: string, item: DropdownItem) => boolean;
  index: number;
  isActive: boolean;
  isOpen: boolean;
  items: DropdownItem[];
  label: string;
  onHorizontalExit: (index: number, direction: -1 | 1) => void;
  onOpenChange: (label: string, index: number, open: boolean) => void;
  onSearchAll: (words: string) => void;
  onTriggerFocus: (index: number) => void;
  onTriggerKeyDown: (index: number, event: ReactKeyboardEvent<HTMLButtonElement>) => void;
  onTriggerPointerEnter: (label: string, index: number) => void;
  registerTrigger: (label: string, node: HTMLButtonElement | null) => void;
}) {
  const triggerRef = useCallback((node: HTMLButtonElement | null) => {
    registerTrigger(label, node);
  }, [label, registerTrigger]);
  const handleOpenChange = useCallback((open: boolean) => {
    onOpenChange(label, index, open);
  }, [index, label, onOpenChange]);
  const handleHorizontalExit = useCallback((direction: -1 | 1) => {
    onHorizontalExit(index, direction);
  }, [index, onHorizontalExit]);
  const { items: rows, prepare: prepareIcons } = useMenuIcons(label, items, isOpen);
  const hasNews = useHasUnseenNews() && label === 'Help';
  const trigger = useMemo(() => (
    <button
      className="btn btn-ghost focus-ring mo-press relative h-7 rounded px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary data-[state=open]:bg-active data-[state=open]:text-primary"
      onFocus={() => onTriggerFocus(index)}
      onKeyDown={(event) => onTriggerKeyDown(index, event)}
      onPointerEnter={(event) => { prepareIcons(); if (event.pointerType !== 'touch') onTriggerPointerEnter(label, index); }}
      ref={triggerRef}
      role="menuitem"
      tabIndex={isActive ? 0 : -1}
      type="button"
    >
      {hasNews ? <>{label}<WhatsNewDot /></> : label}
    </button>
  ), [hasNews, index, isActive, label, prepareIcons, onTriggerFocus, onTriggerKeyDown, onTriggerPointerEnter, triggerRef]);
  const beforeSelect = useCallback((item: DropdownItem) => admit(label, item), [admit, label]);
  return (
    <Dropdown
      beforeSelect={beforeSelect}
      items={rows}
      modal={false}
      onHorizontalExit={handleHorizontalExit}
      onOpenChange={handleOpenChange}
      onSearchAll={onSearchAll}
      open={isOpen}
      trigger={trigger}
      triggerRole="menuitem"
    />
  );
});
