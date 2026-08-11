import type { ReactNode } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, ChevronRight } from 'lucide-react';

import type { EditorCommandSideEffect } from '@/lib/automation/recipe/editorCommands';

import { Tooltip } from './Tooltip';
import { dropdownItemDisabledMeta } from './dropdownMeta';

export interface DropdownItem {
  label: string;
  children?: DropdownItem[];
  shortcut?: string;
  checked?: boolean;
  commandAliasTitle?: string;
  commandId?: string;
  /** Visible to the operator and command palette, never registered for agent automation. */
  humanOnly?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  /** Marks a command that opens a dialog/input surface. Drives the palette's
   * requiresInput flag; the trailing '…' on the label is purely cosmetic. */
  opensDialog?: boolean;
  /**
   * The command's automation side-effect class, declared here rather than
   * guessed from `label`. Required for anything destructive or externally
   * visible: those classes drive `requiresConfirmation`, and a label rename
   * must never be able to move a command out of one. Omit it only for the
   * broad view/reversible-edit body of the menu, which falls back to inference.
   */
  sideEffect?: EditorCommandSideEffect;
  onSelect?: () => unknown | Promise<unknown>;
}

const MENU_CONTENT_CLASS = 'z-50 max-h-[calc(100vh-24px)] max-w-[min(420px,calc(100vw-24px))] min-w-[230px] origin-[var(--radix-dropdown-menu-content-transform-origin)] overflow-y-auto rounded border border-border bg-panel-raised p-1 text-[12px] text-primary shadow-xl shadow-black/30 data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out';
const MENU_ITEM_CLASS = 'focus-ring flex min-h-7 cursor-default select-none items-center justify-between gap-4 rounded px-2 py-1 text-secondary outline-none transition-colors duration-150 ease-pro data-[disabled]:cursor-not-allowed data-[disabled]:opacity-55 data-[highlighted]:bg-hover data-[highlighted]:text-primary';

function DropdownItemContent({ item }: { item: DropdownItem }) {
  const disabledMeta = dropdownItemDisabledMeta(item.label, item.disabled, item.disabledReason);

  return (
    <>
      <span className="flex min-w-0 items-center gap-2">
        {typeof item.checked === 'boolean' ? (
          <span aria-hidden="true" className="grid h-3.5 w-3.5 shrink-0 place-items-center text-accent-hover">
            {item.checked ? <Check className="h-3.5 w-3.5" /> : null}
          </span>
        ) : null}
        <span className="min-w-0 truncate">{item.label}</span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {disabledMeta.reasonLabel ? (
          <span className="max-w-[168px] truncate rounded border border-border bg-input px-1.5 py-0.5 text-[10px] leading-none text-muted">
            {disabledMeta.reasonLabel}
          </span>
        ) : null}
        {item.shortcut ? <span className="numeric text-[11px] text-muted">{item.shortcut}</span> : null}
        {item.children?.length ? <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-muted" /> : null}
      </span>
    </>
  );
}

function DropdownItems({ items }: { items: DropdownItem[] }) {
  return items.map((item, index) => {
    if (item.label === '-') {
      return <DropdownMenu.Separator className="my-1 h-px bg-border" key={`separator-${index}`} />;
    }

    const disabledMeta = dropdownItemDisabledMeta(item.label, item.disabled, item.disabledReason);

    if (item.children?.length) {
      return (
        <DropdownMenu.Sub key={`${item.label}-${index}`}>
          <DropdownMenu.SubTrigger
            aria-label={disabledMeta.ariaLabel}
            className={MENU_ITEM_CLASS}
            disabled={item.disabled}
          >
            <DropdownItemContent item={item} />
          </DropdownMenu.SubTrigger>
          <DropdownMenu.Portal>
            <DropdownMenu.SubContent
              alignOffset={-4}
              className={MENU_CONTENT_CLASS}
              data-gimpshop-focus-layer="true"
              sideOffset={2}
            >
              <DropdownItems items={item.children} />
            </DropdownMenu.SubContent>
          </DropdownMenu.Portal>
        </DropdownMenu.Sub>
      );
    }

    return (
      <DropdownMenu.Item
        aria-checked={typeof item.checked === 'boolean' ? item.checked : undefined}
        aria-label={disabledMeta.ariaLabel}
        className={MENU_ITEM_CLASS}
        disabled={item.disabled}
        key={`${item.label}-${index}`}
        onSelect={item.onSelect}
        role={typeof item.checked === 'boolean' ? 'menuitemradio' : 'menuitem'}
      >
        <DropdownItemContent item={item} />
      </DropdownMenu.Item>
    );
  });
}

interface DropdownProps {
  trigger: ReactNode;
  items: DropdownItem[];
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  triggerDisabled?: boolean;
  triggerDisabledLabel?: string;
  triggerTooltip?: ReactNode;
  triggerTooltipSide?: 'top' | 'right' | 'bottom' | 'left';
}

export function Dropdown({
  trigger,
  items,
  align = 'start',
  side = 'bottom',
  triggerDisabled = false,
  triggerDisabledLabel,
  triggerTooltip,
  triggerTooltipSide = 'bottom',
}: DropdownProps) {
  const triggerNode = (
    <DropdownMenu.Trigger asChild disabled={triggerDisabled}>
      {trigger}
    </DropdownMenu.Trigger>
  );
  const disabledTooltipLabel = triggerDisabledLabel ?? (typeof triggerTooltip === 'string' ? triggerTooltip : undefined);
  const tooltipTrigger = triggerDisabled ? (
    <span
      aria-disabled="true"
      aria-label={disabledTooltipLabel}
      className="focus-ring inline-grid cursor-not-allowed rounded"
      role="button"
      tabIndex={0}
    >
      {triggerNode}
    </span>
  ) : triggerNode;

  return (
    <DropdownMenu.Root>
      {triggerTooltip ? (
        <Tooltip content={triggerTooltip} side={triggerTooltipSide}>
          {tooltipTrigger}
        </Tooltip>
      ) : triggerNode}
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          className={MENU_CONTENT_CLASS}
          data-gimpshop-focus-layer="true"
          side={side}
          sideOffset={4}
        >
          <DropdownItems items={items} />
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
