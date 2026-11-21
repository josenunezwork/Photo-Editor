import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, ChevronRight } from 'lucide-react';

import type { EditorCommandSideEffect } from '@/lib/automation/recipe/editorCommands';

import { MENU_PREVIEW_COPY } from '@/lib/shell/menuEffectPreviewCopy';

import { Tooltip } from './Tooltip';
import { dropdownItemDisabledMeta } from './dropdownMeta';

export interface DropdownItem {
  label: string;
  children?: DropdownItem[];
  shortcut?: string;
  checked?: boolean;
  /**
   * Marks a `checked` item as an independent on/off switch rather than one
   * option out of a mutually exclusive set.
   *
   * `checked` on its own cannot tell those apart, and the role it picks is what
   * assistive technology narrates: `menuitemradio` announces "one of several
   * linked alternatives — arrow between them to swap", `menuitemcheckbox`
   * announces "a switch you can turn on or off". Nearly every checked item in
   * this app is a genuine group (tool selection, adjustment scope, workspace
   * mode), so the radio role stays the default and a standalone toggle — today
   * only Select ▸ Toggle Quick Mask — opts out here.
   *
   * Both roles are already listed in `LOCAL_SHORTCUT_BOUNDARY_SELECTOR`
   * (`src/lib/shell/keymap.ts`), so this moves the announcement and nothing
   * else: no keymap boundary, focus model, or styling hook reads either value.
   */
  standaloneToggle?: boolean;
  commandAliasTitle?: string;
  commandId?: string;
  /** An alternate menu location for a command already registered by another row. */
  menuOnly?: boolean;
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
  /**
   * Opt in when this item's handler opens a surface that takes focus for itself
   * — typically one that marks the app chrome `inert`.
   *
   * Radix restores focus to the menu trigger when the menu closes. If the
   * trigger has since been made `inert` (or otherwise unfocusable), that
   * restoration silently fails and focus collapses to `<body>`, stranding
   * keyboard and assistive-technology users outside every surface. The restore
   * also runs *after* the opened surface has focused itself, so it undoes the
   * surface's own focus placement.
   *
   * Setting this suppresses the restore for that one selection: the menu leaves
   * focus wherever the opened surface put it. Leave it unset for the ordinary
   * body of the menu, where returning focus to the trigger is correct.
   */
  managesFocusOnClose?: boolean;
  preview?: { prepare?: () => boolean; show: () => boolean; hide: () => void };
  onSelect?: () => unknown | Promise<unknown>;
}

const MENU_CONTENT_CLASS = 'z-50 max-h-[var(--radix-dropdown-menu-content-available-height,calc(100vh-24px))] max-w-[min(420px,calc(100vw-24px))] min-w-[230px] origin-[var(--radix-dropdown-menu-content-transform-origin)] overflow-y-auto floating-material rounded-floating border border-border bg-panel-raised p-1 text-[12px] text-primary shadow-xl shadow-black/30 data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out';
// `group` plus the per-span `group-data-[disabled]` dimming below, rather than
// one `data-[disabled]:opacity-55` on the row: dimming the whole row composited
// the unavailable-reason chip down to about 2.74 against the surface behind it,
// making the explanation of why a command is unavailable the least legible thing
// in the menu. The label and the chord dim; the explanation does not.
const MENU_ITEM_CLASS = 'focus-ring group flex min-h-7 cursor-default select-none items-center justify-between gap-4 rounded px-2 py-1 text-secondary outline-none transition-colors duration-150 ease-pro data-[disabled]:cursor-not-allowed data-[highlighted]:bg-hover data-[highlighted]:text-primary';

/**
 * The leaf item's ARIA role. `aria-checked` is only meaningful on the two
 * checkable roles, so it and this are decided from the same input — a checked
 * item is a radio option unless it declares itself a standalone toggle.
 */
function dropdownItemRole(item: DropdownItem): 'menuitem' | 'menuitemcheckbox' | 'menuitemradio' {
  if (typeof item.checked !== 'boolean') {
    return 'menuitem';
  }

  return item.standaloneToggle ? 'menuitemcheckbox' : 'menuitemradio';
}

function DropdownItemContent({ item, previewing = false }: { item: DropdownItem; previewing?: boolean }) {
  const disabledMeta = dropdownItemDisabledMeta(item.label, item.disabled, item.disabledReason);

  return (
    <>
      {/*
        The reason is a row under the label, not a chip beside it. As a `shrink-0`
        peer in the right-hand cluster it won the width fight against the command's
        own name: 30 of the menu tree's 33 visible reasons were cut mid-word inside
        198px, and "Merge Selected as HDR (Exposure Fusion)" was drawn at 178 of the
        240px it needs. A column gives the sentence the menu's own width, which the
        420px content cap already bounds. MENU_ITEM_CLASS stays `items-center`: it
        centres this column and the chord against each other, and `items-start`
        would un-centre every enabled single-line row in all nine menus.

        `flex-wrap`, not `flex-col`: a reason that fits beside its label stays on
        the label's line and only a longer one drops under it. An unconditional
        second line grew Edit from 557 to 719 px — eight short reasons such as
        "Nothing to undo" — and put Preferences below the fold at 1280×720.
      */}
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="flex min-w-0 items-center gap-2 group-data-[disabled]:opacity-55">
          {typeof item.checked === 'boolean' ? (
            <span aria-hidden="true" className="grid h-3.5 w-3.5 shrink-0 place-items-center text-accent-hover">
              {item.checked ? <Check className="h-3.5 w-3.5" /> : null}
            </span>
          ) : null}
          <span className="min-w-0 truncate">{item.label}</span>
        </span>
        {disabledMeta.reasonLabel ? (
          // The full sentence already reaches assistive technology through the
          // item's aria-label. A native title is the reveal the command palette
          // uses for the identical chip; a Radix tooltip inside an open menu
          // fights the menu's own focus layer. It stays here now as the reveal
          // for the rare reason still wider than the menu.
          <span
            className="max-w-full whitespace-normal rounded border border-border bg-input px-1.5 py-0.5 text-[10px] leading-4 text-secondary"
            title={disabledMeta.reasonLabel}
          >
            {disabledMeta.reasonLabel}
          </span>
        ) : null}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {previewing ? <span aria-hidden="true" className="text-[10px] text-secondary">{MENU_PREVIEW_COPY.hint}</span> : null}
        {item.shortcut ? <span className="numeric text-[11px] text-secondary group-data-[disabled]:opacity-55">{item.shortcut}</span> : null}
        {item.children?.length ? <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-muted" /> : null}
      </span>
    </>
  );
}

interface DropdownItemsProps {
  items: DropdownItem[];
  beforeSelect?: (item: DropdownItem) => boolean;
  /** Called before a `managesFocusOnClose` item's own handler runs. */
  onManagedFocusSelect: () => void;
}

function DropdownItems({ items, beforeSelect, onManagedFocusSelect }: DropdownItemsProps) {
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
              <DropdownItems beforeSelect={beforeSelect} items={item.children} onManagedFocusSelect={onManagedFocusSelect} />
            </DropdownMenu.SubContent>
          </DropdownMenu.Portal>
        </DropdownMenu.Sub>
      );
    }

    return <PreviewableDropdownItem beforeSelect={beforeSelect} item={item} key={`${item.label}-${index}`} onManagedFocusSelect={onManagedFocusSelect} />;
  });
}

function PreviewableDropdownItem({ item, beforeSelect, onManagedFocusSelect }: Omit<DropdownItemsProps, 'items'> & { item: DropdownItem }) {
  const [previewing, setPreviewing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const idle = useRef<number>();
  const generation = useRef(0);
  useEffect(() => {
    if (!item.preview?.prepare || item.disabled || window.matchMedia?.('(pointer: coarse)').matches) return;
    let cancelled = false;
    const prepare = () => { if (!cancelled) item.preview?.prepare?.(); };
    // Radix mounts items only while their menu is open; close cancels pending work.
    if (window.requestIdleCallback) {
      const task = window.requestIdleCallback(prepare);
      return () => { cancelled = true; window.cancelIdleCallback?.(task); };
    }
    const task = window.setTimeout(prepare, 0);
    return () => { cancelled = true; window.clearTimeout(task); };
  }, [item.disabled, item.preview]);
  const end = useCallback(() => {
    generation.current += 1;
    clearTimeout(timer.current);
    if (idle.current !== undefined) window.cancelIdleCallback?.(idle.current);
    item.preview?.hide();
    setPreviewing(false);
  }, [item.preview]);
  const schedule = () => {
    end();
    if (!item.preview || item.disabled || window.matchMedia?.('(pointer: coarse)').matches) return;
    const ticket = generation.current;
    timer.current = setTimeout(() => {
      const show = () => {
        if (ticket === generation.current) setPreviewing(item.preview?.show() ?? false);
      };
      // Histogram readback waits until input has yielded; stale idle work never runs.
      if (window.requestIdleCallback) idle.current = window.requestIdleCallback(show, { timeout: 250 });
      else timer.current = setTimeout(show, 0);
    }, 120);
  };
  useEffect(() => {
    window.addEventListener('blur', end);
    document.addEventListener('visibilitychange', end);
    return () => {
      window.removeEventListener('blur', end);
      document.removeEventListener('visibilitychange', end);
      end();
    };
  }, [end]);
  return (
    <DropdownMenu.Item
      aria-checked={typeof item.checked === 'boolean' ? item.checked : undefined}
      aria-label={dropdownItemDisabledMeta(item.label, item.disabled, item.disabledReason).ariaLabel}
      className={MENU_ITEM_CLASS}
      disabled={item.disabled}
      onBlur={end}
      onFocus={schedule}
      onPointerEnter={(event) => { if (event.pointerType !== 'touch') schedule(); }}
      onPointerLeave={end}
      onSelect={() => {
        end();
        if (beforeSelect?.(item) === false) return;
        if (item.managesFocusOnClose) onManagedFocusSelect();
        return item.onSelect?.();
      }}
      role={dropdownItemRole(item)}
    >
      <DropdownItemContent item={item} previewing={previewing} />
    </DropdownMenu.Item>
  );
}

interface DropdownProps {
  trigger: ReactNode;
  items: DropdownItem[];
  beforeSelect?: DropdownItemsProps['beforeSelect'];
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
  beforeSelect,
  align = 'start',
  side = 'bottom',
  triggerDisabled = false,
  triggerDisabledLabel,
  triggerTooltip,
  triggerTooltipSide = 'bottom',
}: DropdownProps) {
  // Armed by a `managesFocusOnClose` item and consumed by the single close that
  // follows it. Radix's submenu content already prevents its own close-auto-focus,
  // so only this root content has to be taught the exception.
  const suppressCloseAutoFocusRef = useRef(false);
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
    <DropdownMenu.Root
      onOpenChange={(open) => {
        // Never let an armed flag survive into an unrelated later close.
        if (open) {
          suppressCloseAutoFocusRef.current = false;
        }
      }}
    >
      {triggerTooltip ? (
        <Tooltip content={triggerTooltip} side={triggerTooltipSide}>
          {tooltipTrigger}
        </Tooltip>
      ) : triggerNode}
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          className={MENU_CONTENT_CLASS}
          collisionPadding={8}
          data-gimpshop-focus-layer="true"
          onCloseAutoFocus={(event) => {
            if (!suppressCloseAutoFocusRef.current) {
              return;
            }

            suppressCloseAutoFocusRef.current = false;
            // Radix composes this ahead of its own restore handler and skips
            // that handler once the event is defaultPrevented.
            event.preventDefault();
          }}
          side={side}
          sideOffset={4}
        >
          <DropdownItems
            beforeSelect={beforeSelect}
            items={items}
            onManagedFocusSelect={() => {
              suppressCloseAutoFocusRef.current = true;
            }}
          />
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
