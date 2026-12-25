import type { ReactElement } from 'react';

import * as ContextMenu from '@radix-ui/react-context-menu';

import type { DropdownItem } from './Dropdown';
import { MENU_PLACEMENT, MENU_ROW_CLASS, MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS } from './menuStyles';

/** The right-click twin of a panel's "⋯" menu, on its header and on its glyph in the strip. Plain rows only. */
export function PanelContextMenu({ items, label, children }: { items: readonly DropdownItem[]; label: string; children: ReactElement }) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content {...MENU_PLACEMENT} aria-label={label} className={'min-w-[180px] ' + MENU_SURFACE_CLASS} data-gimpshop-focus-layer="true">
          {items.map((item, index) => item.label === '-'
            ? <ContextMenu.Separator className={MENU_SEPARATOR_CLASS} key={`separator-${String(index)}`} />
            : (
              <ContextMenu.Item className={MENU_ROW_CLASS + ' data-[disabled]:opacity-dim'} disabled={item.disabled} key={item.label} onSelect={() => { void item.onSelect?.(); }}>
                {item.label}
              </ContextMenu.Item>
            ))}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
