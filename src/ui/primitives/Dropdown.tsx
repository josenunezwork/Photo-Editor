import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronRight } from 'lucide-react';

import type { EditorCommandSideEffect } from '@/lib/automation/recipe/editorCommands';

import { MENU_PREVIEW_COPY } from '@/lib/shell/menuEffectPreviewCopy';

import { Tooltip } from './Tooltip';
import { dropdownItemDisabledMeta } from './dropdownMeta';
import { MenuCheck, MenuKeys, MenuReasonTip } from './menuParts';
import {
  ignoreInClosingMenu, MENU_GROUP_LABEL_CLASS, MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DANGER_CLASS, MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS,
  REFUSED_ROW_PROPS, SUBMENU_PLACEMENT,
} from './menuStyles';
import { useSubmenu } from './useSubmenu';

export interface DropdownItem {
  label: string;
  /** Drawn in a 16 px slot before the label, in place of the tick column; the tick then follows the label. Give one to every row of a menu or to none. */
  icon?: ReactNode;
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
  /**
   * On a `'-'` separator row: a small heading drawn under the rule, naming the group of rows that follows.
   * Display only; a separator is never a command, so nothing that walks the items sees a new kind of row.
   */
  groupLabel?: string;
  commandAliasTitle?: string;
  /** The registered command title, when the row prints a shorter label because its submenu already says the rest. */
  commandTitle?: string;
  commandId?: string;
  /** Rows that do the same thing share one; Search Commands lists the first and finds it by every title. */
  actionKey?: string;
  /** An alternate menu location for a command already registered by another row. */
  menuOnly?: boolean;
  /** Visible to the operator and command palette, never registered for agent automation. */
  humanOnly?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  /**
   * `'danger'` draws a destructive row: danger-coloured label and a danger-tinted highlight. Omit it
   * for every ordinary row, which renders exactly as before.
   */
  tone?: 'danger';
  /** Disabled only because the document is already as the command would leave it; see `EditorCommandSource`. */
  alreadySatisfied?: boolean;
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

const MENU_CONTENT_CLASS = 'min-w-[220px] ' + MENU_SURFACE_CLASS;

function dropdownItemClass(item: DropdownItem): string {
  return item.tone === 'danger' ? MENU_ROW_DANGER_CLASS : MENU_ROW_CLASS;
}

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

/**
 * A row that has a reason stays in the arrow keys and type-ahead, so the reason (its tooltip and its name) can be
 * reached without a pointer. A row with nothing to say is skipped, as Radix does.
 */
function dropdownItemRefusal(item: DropdownItem) {
  const meta = dropdownItemDisabledMeta(item.label, item.disabled, item.disabledReason);
  const refused = meta.reasonLabel !== null;
  return {
    reason: meta.reasonLabel,
    refused,
    rowProps: { 'aria-label': meta.ariaLabel, disabled: item.disabled && !refused, ...(refused ? REFUSED_ROW_PROPS : {}) },
  };
}

function DropdownItemContent({ item, previewing = false, ticks }: { item: DropdownItem; previewing?: boolean; ticks: boolean }) {
  return (
    <>
      {/*
        One row per item. A disabled command's reason used to be a chip on a second
        line, which made the Image menu 410 px wide for 20-character labels; it now
        lives in the tooltip `MenuReasonTip` puts around the row, and in the
        item's aria-label, so the row is the same height whether or not it is
        available. Only the label and the chord dim, so the menu stays readable.
      */}
      <span className="flex min-w-0 flex-1 items-center gap-2 group-data-[disabled]:opacity-dim">
        {ticks && !item.icon ? <MenuCheck on={item.checked === true} /> : null}
        {item.icon ? <span aria-hidden="true" className="grid h-4 w-4 shrink-0 place-items-center">{item.icon}</span> : null}
        <span className="min-w-0 truncate">{item.label}</span>
        {item.icon && item.checked ? <MenuCheck on /> : null}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {previewing ? <span aria-hidden="true" className="text-[11px] text-secondary">{MENU_PREVIEW_COPY.hint}</span> : null}
        {item.shortcut ? <MenuKeys keys={item.shortcut} /> : null}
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

interface DropdownRowProps extends Omit<DropdownItemsProps, 'items'> {
  item: DropdownItem;
  /** Whether this menu keeps a tick column. */
  ticks: boolean;
}

function DropdownItems({ items, beforeSelect, onManagedFocusSelect }: DropdownItemsProps) {
  // One checkable row gives every row of its menu the tick column, so the labels line up.
  const ticks = items.some((item) => typeof item.checked === 'boolean');
  return items.map((item, index) => {
    if (item.label === '-') {
      return (
        <Fragment key={`separator-${index}`}>
          {index > 0 || !item.groupLabel ? <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} /> : null}
          {item.groupLabel ? (
            <DropdownMenu.Label className={MENU_GROUP_LABEL_CLASS}>
              {item.groupLabel}
            </DropdownMenu.Label>
          ) : null}
        </Fragment>
      );
    }

    if (item.children?.length) {
      return <DropdownSubmenu beforeSelect={beforeSelect} item={item} key={`${item.label}-${index}`} onManagedFocusSelect={onManagedFocusSelect} ticks={ticks} />;
    }

    return <PreviewableDropdownItem beforeSelect={beforeSelect} item={item} key={`${item.label}-${index}`} onManagedFocusSelect={onManagedFocusSelect} ticks={ticks} />;
  });
}

function DropdownSubmenu({ item, beforeSelect, onManagedFocusSelect, ticks }: DropdownRowProps) {
  const submenu = useSubmenu();
  const { reason, refused, rowProps } = dropdownItemRefusal(item);

  if (refused) {
    // An Item, not a SubTrigger: a SubTrigger that is not `disabled` would open on hover.
    return (
      <MenuReasonTip reason={reason}>
        <DropdownMenu.Item {...rowProps} aria-haspopup="menu" className={dropdownItemClass(item)} data-tone={item.tone} onSelect={(event) => event.preventDefault()}>
          <DropdownItemContent item={item} ticks={ticks} />
        </DropdownMenu.Item>
      </MenuReasonTip>
    );
  }

  return (
    <DropdownMenu.Sub {...submenu.rootProps}>
      <DropdownMenu.SubTrigger {...rowProps} className={dropdownItemClass(item)} data-tone={item.tone}>
        <DropdownItemContent item={item} ticks={ticks} />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent
          {...SUBMENU_PLACEMENT}
          {...submenu.contentProps}
          className={MENU_CONTENT_CLASS}
          data-gimpshop-focus-layer="true"
        >
          <DropdownItems beforeSelect={beforeSelect} items={item.children ?? []} onManagedFocusSelect={onManagedFocusSelect} />
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}

function PreviewableDropdownItem({ item, beforeSelect, onManagedFocusSelect, ticks }: DropdownRowProps) {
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
  const { reason, refused, rowProps } = dropdownItemRefusal(item);
  return (
    <MenuReasonTip reason={reason}>
    <DropdownMenu.Item
      {...rowProps}
      aria-checked={typeof item.checked === 'boolean' ? item.checked : undefined}
      className={dropdownItemClass(item)}
      data-tone={item.tone}
      onBlur={end}
      onFocus={schedule}
      onPointerEnter={(event) => { if (event.pointerType !== 'touch') schedule(); }}
      onPointerLeave={(event) => { end(); ignoreInClosingMenu(event); }}
      onPointerMove={ignoreInClosingMenu}
      onSelect={(event) => {
        if (refused) { event.preventDefault(); return; }
        end();
        if (beforeSelect?.(item) === false) return;
        if (item.managesFocusOnClose) onManagedFocusSelect();
        return item.onSelect?.();
      }}
      role={dropdownItemRole(item)}
    >
      <DropdownItemContent item={item} previewing={previewing} ticks={ticks} />
    </DropdownMenu.Item>
    </MenuReasonTip>
  );
}

interface DropdownProps {
  trigger: ReactNode;
  items: DropdownItem[];
  beforeSelect?: DropdownItemsProps['beforeSelect'];
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onHorizontalExit?: (direction: -1 | 1) => void;
  triggerRole?: 'menuitem';
  modal?: boolean;
  triggerDisabled?: boolean;
  triggerDisabledLabel?: string;
  triggerTooltip?: ReactNode;
  triggerTooltipSide?: 'top' | 'right' | 'bottom' | 'left';
}

/** The live items of one Dropdown, read by its content only while the menu is open. */
interface DropdownItemsStore {
  get: () => Pick<DropdownProps, 'beforeSelect' | 'items'>;
  subscribe: (listener: () => void) => () => void;
}

function useDropdownItemsStore(items: DropdownItem[], beforeSelect: DropdownProps['beforeSelect']): DropdownItemsStore {
  const [store] = useState(() => {
    let current: Pick<DropdownProps, 'beforeSelect' | 'items'> = { beforeSelect, items };
    const listeners = new Set<() => void>();
    return {
      get: () => current,
      publish: (next: Pick<DropdownProps, 'beforeSelect' | 'items'>) => {
        if (next.items === current.items && next.beforeSelect === current.beforeSelect) return;
        current = next;
        listeners.forEach((listener) => listener());
      },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    };
  });
  // After commit, so an open menu re-renders with the items of the render that
  // committed, never with ones a discarded render produced.
  useLayoutEffect(() => { store.publish({ beforeSelect, items }); });
  return store;
}

/**
 * Item lists are usually rebuilt on every render of their owner (the menu bar
 * rebuilds ~250 leaves on each document change), so the closed Radix tree is
 * memoised apart from them: it re-renders only when its trigger or placement
 * changes, and the content, mounted only while open, reads the items itself.
 * Give `trigger` a stable identity (memoise it) to get the saving.
 */
export function Dropdown({
  items,
  beforeSelect,
  ...shell
}: DropdownProps) {
  const store = useDropdownItemsStore(items, beforeSelect);
  return <DropdownShell {...shell} store={store} />;
}

const DropdownShell = memo(function DropdownShell({
  trigger,
  align = 'start',
  side = 'bottom',
  open,
  onOpenChange,
  onHorizontalExit,
  triggerRole,
  modal,
  store,
  triggerDisabled = false,
  triggerDisabledLabel,
  triggerTooltip,
  triggerTooltipSide = 'bottom',
}: Omit<DropdownProps, 'items' | 'beforeSelect'> & { store: DropdownItemsStore }) {
  // Armed by a `managesFocusOnClose` item or horizontal menubar switch and
  // consumed by the single close that follows it. Radix's submenu content
  // already prevents its own close-auto-focus, so only this root content has to
  // be taught the exception.
  const suppressCloseAutoFocusRef = useRef(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const triggerNode = (
    <DropdownMenu.Trigger asChild disabled={triggerDisabled} role={triggerRole}>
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
      modal={modal}
      onOpenChange={(nextOpen) => {
        // Never let an armed flag survive into an unrelated later close.
        if (nextOpen) {
          suppressCloseAutoFocusRef.current = false;
        }
        onOpenChange?.(nextOpen);
      }}
      open={open}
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
          {...MENU_PLACEMENT}
          data-gimpshop-focus-layer="true"
          onCloseAutoFocus={(event) => {
            const switchingMenus = Boolean(onHorizontalExit)
              && document.querySelector('[data-gimpshop-focus-layer="true"][data-state="open"]') !== null;
            if (!suppressCloseAutoFocusRef.current && !switchingMenus) {
              return;
            }

            suppressCloseAutoFocusRef.current = false;
            // Radix composes this ahead of its own restore handler and skips
            // that handler once the event is defaultPrevented.
            event.preventDefault();
          }}
          onKeyDown={(event) => {
            if (!onHorizontalExit || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
              return;
            }
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
              return;
            }
            const target = event.target;
            // Submenu content portals outside `contentRef`; ignore keys originating inside a nested
            // submenu (React bubbles synthetic events through portals) so ArrowLeft closes that
            // submenu instead of switching the top-level menu.
            if (!(target instanceof Node) || !contentRef.current?.contains(target)) {
              return;
            }
            if (event.key === 'ArrowRight') {
              if (target instanceof Element && target.closest('[aria-haspopup="menu"]:not([aria-disabled="true"])')) {
                return;
              }
              event.preventDefault();
              suppressCloseAutoFocusRef.current = true;
              onHorizontalExit(1);
              return;
            }
            event.preventDefault();
            suppressCloseAutoFocusRef.current = true;
            onHorizontalExit(-1);
          }}
          ref={contentRef}
          side={side}
          sideOffset={4}
        >
          <DropdownStoreItems
            onManagedFocusSelect={() => {
              suppressCloseAutoFocusRef.current = true;
            }}
            store={store}
          />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
});

function DropdownStoreItems({ onManagedFocusSelect, store }: { onManagedFocusSelect: () => void; store: DropdownItemsStore }) {
  const { beforeSelect, items } = useSyncExternalStore(store.subscribe, store.get);
  return <DropdownItems beforeSelect={beforeSelect} items={items} onManagedFocusSelect={onManagedFocusSelect} />;
}
