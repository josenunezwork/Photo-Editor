import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, ChevronRight } from 'lucide-react';

import type { EditorCommandSideEffect } from '@/lib/automation/recipe/editorCommands';

import { MENU_PREVIEW_COPY } from '@/lib/shell/menuEffectPreviewCopy';
import { shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';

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
  /**
   * On a `'-'` separator row: a small heading drawn under the rule, naming the group of rows that follows.
   * Display only; a separator is never a command, so nothing that walks the items sees a new kind of row.
   */
  groupLabel?: string;
  commandAliasTitle?: string;
  /** The registered command title, when the row prints a shorter label because its submenu already says the rest. */
  commandTitle?: string;
  commandId?: string;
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

const MENU_CONTENT_CLASS = 'z-50 max-h-[var(--radix-dropdown-menu-content-available-height,calc(100vh-24px))] max-w-[min(320px,calc(100vw-24px))] min-w-[220px] origin-[var(--radix-dropdown-menu-content-transform-origin)] overflow-y-auto rounded-floating border border-border bg-[color-mix(in_srgb,var(--bg-panel-raised)_97%,transparent)] p-1 text-[12px] backdrop-blur-[20px] text-primary shadow-xl shadow-black/30 data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out';
// `group` plus the per-span `group-data-[disabled]` dimming below, rather than
// one `data-[disabled]:opacity-55` on the row: dimming the whole row composited
// the unavailable-reason chip down to about 2.74 against the surface behind it,
// making the explanation of why a command is unavailable the least legible thing
// in the menu. The label and the chord dim; the explanation does not.
const MENU_ITEM_CLASS = 'focus-ring group flex min-h-7 cursor-default select-none items-center justify-between gap-4 rounded px-2 py-1 text-secondary outline-none transition-colors duration-150 ease-pro data-[disabled]:cursor-not-allowed data-[highlighted]:bg-hover data-[highlighted]:text-primary';
// The same row with the danger hue. The label uses `--ai-error-raised`, the text-grade danger (4.71:1
// on the dark raised menu, 6.2:1 on light; plain `--danger` is 3.4:1 on dark), over a
// `--danger-surface` highlight that keeps 5.12:1 (dark) and 4.74:1 (light).
const MENU_ITEM_DANGER_CLASS = MENU_ITEM_CLASS
  .replace('text-secondary', 'text-[var(--ai-error-raised)]')
  .replace('data-[highlighted]:bg-hover', 'data-[highlighted]:bg-danger-surface')
  .replace('data-[highlighted]:text-primary', 'data-[highlighted]:text-[var(--ai-error-raised)]');

function dropdownItemClass(item: DropdownItem): string {
  return item.tone === 'danger' ? MENU_ITEM_DANGER_CLASS : MENU_ITEM_CLASS;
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
 * The reveal for a disabled command's reason: a tooltip on hover. The same
 * sentence is already in the item's aria-label, so nothing here is the only
 * route to it. Radix skips disabled items in keyboard navigation, so the pointer
 * is the one way to reach this; the label still reads aloud. The local provider
 * keeps the menu usable wherever it is mounted without an app-level one.
 */
function DisabledReasonTip({ item, children }: { item: DropdownItem; children: ReactNode }) {
  const reason = dropdownItemDisabledMeta(item.label, item.disabled, item.disabledReason).reasonLabel;

  if (!reason) {
    return <>{children}</>;
  }

  return (
    <Tooltip content={reason} side="right">{children}</Tooltip>
  );
}

function DropdownItemContent({ item, previewing = false }: { item: DropdownItem; previewing?: boolean }) {
  return (
    <>
      {/*
        One row per item. A disabled command's reason used to be a chip on a second
        line, which made the Image menu 410 px wide for 20-character labels; it now
        lives in the tooltip `DisabledReasonTip` puts around the row, and in the
        item's aria-label, so the row is the same height whether or not it is
        available. Only the label and the chord dim, so the menu stays readable.
      */}
      <span className="flex min-w-0 flex-1 items-center gap-2 group-data-[disabled]:opacity-55">
        {typeof item.checked === 'boolean' ? (
          <span aria-hidden="true" className="grid h-3.5 w-3.5 shrink-0 place-items-center text-accent-hover">
            {item.checked ? <Check className="h-3.5 w-3.5" /> : null}
          </span>
        ) : null}
        <span className="min-w-0 truncate">{item.label}</span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {previewing ? <span aria-hidden="true" className="text-[11px] text-secondary">{MENU_PREVIEW_COPY.hint}</span> : null}
        {item.shortcut ? <span className="numeric text-right text-[11px] text-secondary group-data-[disabled]:opacity-55">{shortcutGlyphLabel(item.shortcut)}</span> : null}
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
      return (
        <Fragment key={`separator-${index}`}>
          {index > 0 || !item.groupLabel ? <DropdownMenu.Separator className="my-1 h-px bg-border" /> : null}
          {item.groupLabel ? (
            <DropdownMenu.Label className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-secondary">
              {item.groupLabel}
            </DropdownMenu.Label>
          ) : null}
        </Fragment>
      );
    }

    const disabledMeta = dropdownItemDisabledMeta(item.label, item.disabled, item.disabledReason);

    if (item.children?.length) {
      return (
        <DropdownMenu.Sub key={`${item.label}-${index}`}>
          <DisabledReasonTip item={item}>
            <DropdownMenu.SubTrigger
              aria-label={disabledMeta.ariaLabel}
              className={dropdownItemClass(item)}
              data-tone={item.tone}
              disabled={item.disabled}
            >
              <DropdownItemContent item={item} />
            </DropdownMenu.SubTrigger>
          </DisabledReasonTip>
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
    <DisabledReasonTip item={item}>
    <DropdownMenu.Item
      aria-checked={typeof item.checked === 'boolean' ? item.checked : undefined}
      aria-label={dropdownItemDisabledMeta(item.label, item.disabled, item.disabledReason).ariaLabel}
      className={dropdownItemClass(item)}
      data-tone={item.tone}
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
    </DisabledReasonTip>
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
          collisionPadding={8}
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
              if (target instanceof Element && target.closest('[aria-haspopup="menu"]')) {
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
