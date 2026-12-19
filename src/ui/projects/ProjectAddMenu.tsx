import { useId, useRef, type RefObject, type SyntheticEvent } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, Plus } from 'lucide-react';

import type { PersonEvent } from '@/lib/platform/photosLibraryImport';
import type { ProjectOptionsAction } from './ProjectOptionsMenu';

const ITEM = 'focus-ring flex min-h-8 cursor-default select-none items-center rounded px-2 py-1.5 text-secondary outline-none transition-colors duration-150 ease-pro data-[highlighted]:bg-hover data-[highlighted]:text-primary aria-disabled:opacity-60 [@media(pointer:coarse)]:min-h-11';

/**
 * An Add item. `onSelect` receives the person's own event that chose it: Radix's select event is
 * script-made (`isTrusted` false), so an action that answers a person only (Import from Photos)
 * needs the pointer, key or click event that produced the choice.
 */
export interface ProjectAddAction extends Omit<ProjectOptionsAction, 'onSelect'> {
  onSelect: (trigger: PersonEvent) => void;
}

/**
 * The project header's one **Add** menu: Add Photos…, where folders can be picked Add Folder…, and on
 * the desktop app Import from Photos…. Each item keeps the accessible name and `data-*` hook it had as a header button, and a refused
 * item stays focusable with `aria-disabled` so its reason is still read; choosing it does nothing.
 */
export function ProjectAddMenu({ label, items, triggerClassName, triggerRef }: {
  label: string;
  items: readonly ProjectAddAction[];
  triggerClassName: string;
  triggerRef: RefObject<HTMLButtonElement>;
}) {
  const detailIdPrefix = useId();
  // The trusted event that is choosing an item. Radix selects inside the same dispatch (a click, or the
  // click it makes from Enter/Space or a pointer release), so the record is dropped once that dispatch ends.
  const personEventRef = useRef<Event | null>(null);
  const notePersonEvent = (event: SyntheticEvent) => {
    const native = event.nativeEvent;
    if (!native.isTrusted) return;
    personEventRef.current = native;
    queueMicrotask(() => { if (personEventRef.current === native) personEventRef.current = null; });
  };
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button className={triggerClassName} data-project-add-menu="true" ref={triggerRef} type="button">
          <Plus aria-hidden="true" className="h-3.5 w-3.5" />
          {label}
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          className="z-50 min-w-[220px] max-w-[320px] rounded-floating bg-elevated p-1 text-[12px] [box-shadow:var(--shadow-dialog)]"
          sideOffset={4}
        >
          {items.map(item => (
            <DropdownMenu.Item
              aria-describedby={item.detail ? detailIdPrefix + item.key : undefined}
              aria-disabled={item.refused ? true : undefined}
              aria-label={item.ariaLabel ?? item.label}
              className={ITEM}
              key={item.key}
              onClick={notePersonEvent}
              onKeyDown={notePersonEvent}
              onPointerUp={notePersonEvent}
              onSelect={(event) => {
                const trigger = personEventRef.current ?? event;
                personEventRef.current = null;
                if (item.refused) {
                  event.preventDefault();
                  return;
                }
                item.onSelect(trigger);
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
