import { useId, type RefObject } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, Plus } from 'lucide-react';

import type { ProjectOptionsAction } from './ProjectOptionsMenu';

const ITEM = 'focus-ring flex min-h-8 cursor-default select-none items-center rounded px-2 py-1.5 text-secondary outline-none data-[highlighted]:bg-hover data-[highlighted]:text-primary aria-disabled:opacity-60 [@media(pointer:coarse)]:min-h-11';

/**
 * The project header's one **Add** menu: Add Photos… and, where folders can be picked, Add Folder….
 * Each item keeps the accessible name and `data-*` hook it had as a header button, and a refused
 * item stays focusable with `aria-disabled` so its reason is still read; choosing it does nothing.
 */
export function ProjectAddMenu({ label, items, triggerClassName, triggerRef }: {
  label: string;
  items: readonly ProjectOptionsAction[];
  triggerClassName: string;
  triggerRef: RefObject<HTMLButtonElement>;
}) {
  const detailIdPrefix = useId();
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button className={triggerClassName} data-project-add-menu="true" ref={triggerRef} type="button">
          <Plus aria-hidden="true" className="h-3.5 w-3.5" />
          {label}
          <ChevronDown aria-hidden="true" className="h-3 w-3 text-muted" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          className="z-50 min-w-[220px] max-w-[320px] rounded border border-border bg-panel-raised p-1 text-[12px] shadow-xl shadow-black/30"
          sideOffset={4}
        >
          {items.map(item => (
            <DropdownMenu.Item
              aria-describedby={item.detail ? detailIdPrefix + item.key : undefined}
              aria-disabled={item.refused ? true : undefined}
              aria-label={item.ariaLabel ?? item.label}
              className={ITEM}
              key={item.key}
              onSelect={(event) => {
                if (item.refused) {
                  event.preventDefault();
                  return;
                }
                item.onSelect();
              }}
              {...{ [item.dataAttribute]: 'true' }}
            >
              <span>
                <span className="block text-primary">{item.label}</span>
                {item.detail ? <span className="block text-[11px] text-secondary" id={detailIdPrefix + item.key}>{item.detail}</span> : null}
              </span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
