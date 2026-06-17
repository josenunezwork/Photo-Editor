import type { ReactNode } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronRight } from 'lucide-react';

export interface DropdownItem {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  onSelect?: () => void;
}

interface DropdownProps {
  trigger: ReactNode;
  items: DropdownItem[];
  align?: 'start' | 'center' | 'end';
}

export function Dropdown({ trigger, items, align = 'start' }: DropdownProps) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          className="z-50 min-w-[210px] rounded border border-border bg-panel-raised p-1 text-[12px] text-primary shadow-xl shadow-black/30"
          sideOffset={4}
        >
          {items.map((item, index) =>
            item.label === '-' ? (
              <DropdownMenu.Separator className="my-1 h-px bg-border" key={`separator-${index}`} />
            ) : (
              <DropdownMenu.Item
                className="focus-ring flex h-7 cursor-default select-none items-center justify-between gap-8 rounded px-2 text-secondary outline-none transition-colors duration-150 ease-pro data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-hover data-[highlighted]:text-primary"
                disabled={item.disabled}
                key={`${item.label}-${index}`}
                onSelect={item.onSelect}
              >
                <span>{item.label}</span>
                {item.shortcut ? <span className="numeric text-[11px] text-muted">{item.shortcut}</span> : null}
              </DropdownMenu.Item>
            ),
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

interface SubmenuIndicatorProps {
  children: ReactNode;
}

export function SubmenuIndicator({ children }: SubmenuIndicatorProps) {
  return (
    <span className="inline-flex items-center gap-1">
      {children}
      <ChevronRight aria-hidden="true" className="h-3 w-3 text-muted" />
    </span>
  );
}
