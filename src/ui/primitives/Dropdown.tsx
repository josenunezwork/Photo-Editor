import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MutableRefObject, type ReactNode } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react';

import type { EditorCommandSideEffect } from '@/lib/automation/recipe/editorCommands';

import { MENU_PREVIEW_COPY } from '@/lib/shell/menuEffectPreviewCopy';

import { Tooltip } from './Tooltip';
import { dropdownItemDisabledMeta } from './dropdownMeta';
import { escapeClearsFilter, MENU_FILTER_ROWS, MenuFilterEmpty, MenuFilterLine, menuFilterFind, menuFilterWords, useMenuFilter, type MenuFilter } from './menuFilter';
import { MENU_FILTER_COPY } from './menuFilterCopy';
import { MENU_REASON_LENGTH, MenuCheck, MenuIcon, MenuKeys, MenuPicture, MenuReason, MenuReasonTip } from './menuParts';
import {
  MENU_GROUP_LABEL_CLASS, MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DANGER_CLASS, MENU_ROW_DIM_CLASS, MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS,
  REFUSED_ROW_PROPS, SUBMENU_PLACEMENT, takeOverFromMenu,
} from './menuStyles';
import { SUBMENU_AIM_ROW_PROPS, useSubmenu } from './useSubmenu';

export interface DropdownItem {
  label: string;
  /** Drawn in the 16 px gutter before the label. One row with an icon gives every row of its menu the gutter. */
  icon?: ReactNode;
  /**
   * A small picture of what the row gives (a thumbnail, a swatch, a stroke), in the 36 x 24 box of `MenuPicture`. Like
   * the icon, one row with a picture gives its menu the column. Not `preview`, which shows the command on the document.
   */
  picture?: ReactNode;
  /** Which end of the row `picture` sits at; the start unless told otherwise. */
  pictureSide?: 'leading' | 'trailing';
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
  /** The registered label a plain-word `menuOnly` row stands in for, so colliding plain labels keep their own command. */
  originalLabel?: string;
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
  /** Marks a parameterized automation command that requires values without opening a dialog for a person. */
  requiresInput?: boolean;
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
 * reached without a pointer; the reason is also written under the label (once for a run of rows that share it). A row with nothing to say is skipped, as Radix does.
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

/** The columns a menu keeps because at least one of its rows needs them, so that every label starts at one x. */
interface MenuColumns {
  /** The one leading gutter: an icon where the row has one, else its tick. A row with both ticks after its label. */
  lead: 'none' | 'tick' | 'icon';
  pictures: boolean;
}

interface DropdownItemContentProps {
  columns: MenuColumns;
  item: DropdownItem;
  previewing?: boolean;
  /** Written under the label. */
  reason?: string | null;
  /** The submenu a filtered row comes from. */
  trail?: string;
}

function DropdownItemContent({ columns, item, previewing = false, reason, trail }: DropdownItemContentProps) {
  const trailing = item.pictureSide === 'trailing';
  // Only the label and the chord dim, so the reason stays readable.
  return (
    <>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {columns.lead !== 'none' || columns.pictures ? (
          <span className={'flex shrink-0 items-center gap-2 ' + MENU_ROW_DIM_CLASS + (reason ? ' self-start' : '')}>
            {columns.lead === 'icon' ? <MenuIcon>{item.icon ?? <MenuCheck on={item.checked === true} />}</MenuIcon> : null}
            {columns.lead === 'tick' ? <MenuCheck on={item.checked === true} /> : null}
            {columns.pictures ? <MenuPicture>{trailing ? null : item.picture}</MenuPicture> : null}
          </span>
        ) : null}
        <span className="min-w-0 flex-1">
          <span className={'flex min-w-0 items-baseline gap-2 ' + MENU_ROW_DIM_CLASS}>
            <span className="min-w-0 truncate">{item.label}</span>
            {trail ? <span className="min-w-0 shrink-[2] truncate text-[11px] text-muted">{trail}</span> : null}
            {item.icon && item.checked ? <span className="self-center"><MenuCheck on /></span> : null}
          </span>
          {reason ? <MenuReason>{reason}</MenuReason> : null}
        </span>
      </span>
      <span className={'flex shrink-0 items-center gap-2' + (reason ? ' self-start' : '')}>
        {previewing ? <span aria-hidden="true" className="text-[11px] text-secondary">{MENU_PREVIEW_COPY.hint}</span> : null}
        {trailing && item.picture ? <MenuPicture>{item.picture}</MenuPicture> : null}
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
  columns: MenuColumns;
  /** The row above is unavailable for the same reason and already says it. */
  reasonAbove?: boolean;
  trail?: string;
}

function menuColumns(items: readonly DropdownItem[]): MenuColumns {
  return {
    lead: items.some((item) => Boolean(item.icon)) ? 'icon' : items.some((item) => typeof item.checked === 'boolean') ? 'tick' : 'none',
    pictures: items.some((item) => Boolean(item.picture) && item.pictureSide !== 'trailing'),
  };
}

function writtenReason(item: DropdownItem | undefined): string | null {
  return item ? dropdownItemDisabledMeta(item.label, item.disabled, item.disabledReason).reasonLabel : null;
}

/** "Make a selection first (M)" beside "Make a selection first" is one reason to a reader. */
function sameReason(a: string | null, b: string | null): boolean {
  const plain = (reason: string | null) => reason?.replace(/\s*\([^)]*\)\.?$/, '');
  return a !== null && plain(a) === plain(b);
}

interface FoundRow { item: DropdownItem; trail: string }

/** Every command under these rows, with the submenu it lives in. */
function dropdownLeaves(items: readonly DropdownItem[], trail = ''): FoundRow[] {
  return items.flatMap((item) => {
    if (item.label === '-') return [];
    return item.children?.length ? dropdownLeaves(item.children, trail ? trail + ' › ' + item.label : item.label) : [{ item, trail }];
  });
}

/** Rows that can run come first, and among them those that start with what was typed. */
function filterDropdownItems(items: readonly DropdownItem[], words: readonly string[]): FoundRow[] {
  const rank = ({ item }: FoundRow) => (item.disabled ? 2 : 0) + (item.label.toLocaleLowerCase('en-US').startsWith(words[0] ?? '') ? 0 : 1);
  return menuFilterFind(dropdownLeaves(items), words, ({ item, trail }) => ({
    group: trail, own: [item.label, item.commandTitle, item.commandAliasTitle].join(' '),
  })).sort((a, b) => rank(a) - rank(b));
}

function DropdownItems({ items, beforeSelect, onManagedFocusSelect }: DropdownItemsProps) {
  const columns = menuColumns(items);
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

    const reason = writtenReason(item);
    const row = { beforeSelect, columns, item, onManagedFocusSelect, reasonAbove: sameReason(reason, writtenReason(items[index - 1])) };
    return item.children?.length
      ? <DropdownSubmenu {...row} key={`${item.label}-${index}`} />
      : <PreviewableDropdownItem {...row} key={`${item.label}-${index}`} />;
  });
}

function DropdownSubmenu({ item, beforeSelect, columns, onManagedFocusSelect, reasonAbove }: DropdownRowProps) {
  const submenu = useSubmenu(item.label);
  const [subContent, setSubContent] = useState<HTMLDivElement | null>(null);
  const subScroll = useMenuScrollCue(subContent, item.children?.length ?? 0);
  const { reason, refused, rowProps } = dropdownItemRefusal(item);

  if (refused) {
    // An Item, not a SubTrigger: a SubTrigger that is not `disabled` would open on hover.
    return (
      <MenuReasonTip reason={reasonAbove || (reason?.length ?? 0) > MENU_REASON_LENGTH ? reason : null}>
        <DropdownMenu.Item {...rowProps} aria-haspopup="menu" className={dropdownItemClass(item)} data-tone={item.tone} onSelect={(event) => event.preventDefault()} textValue={item.label}>
          <DropdownItemContent columns={columns} item={item} reason={reasonAbove ? null : reason} />
        </DropdownMenu.Item>
      </MenuReasonTip>
    );
  }

  return (
    <DropdownMenu.Sub {...submenu.rootProps}>
      <DropdownMenu.SubTrigger {...rowProps} {...SUBMENU_AIM_ROW_PROPS} className={dropdownItemClass(item)} data-tone={item.tone} textValue={item.label}>
        <DropdownItemContent columns={columns} item={item} />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent
          {...SUBMENU_PLACEMENT}
          {...submenu.contentProps}
          className={MENU_CONTENT_CLASS}
          data-gimpshop-focus-layer="true"
          ref={setSubContent}
        >
          {subScroll.above ? <MenuScrollCue edge="top" /> : null}
          <DropdownItems beforeSelect={beforeSelect} items={item.children ?? []} onManagedFocusSelect={onManagedFocusSelect} />
          {subScroll.below ? <MenuScrollCue edge="bottom" /> : null}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}

function PreviewableDropdownItem({ item, beforeSelect, columns, onManagedFocusSelect, reasonAbove, trail }: DropdownRowProps) {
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
    <MenuReasonTip reason={reasonAbove || (reason?.length ?? 0) > MENU_REASON_LENGTH ? reason : null}>
    <DropdownMenu.Item
      {...rowProps}
      aria-checked={typeof item.checked === 'boolean' ? item.checked : undefined}
      className={dropdownItemClass(item)}
      data-tone={item.tone}
      onBlur={end}
      onFocus={schedule}
      onPointerEnter={(event) => { if (event.pointerType !== 'touch') schedule(); }}
      onPointerLeave={(event) => { end(); SUBMENU_AIM_ROW_PROPS.onPointerLeave(event); }}
      onPointerMove={SUBMENU_AIM_ROW_PROPS.onPointerMove}
      onSelect={(event) => {
        if (refused) { event.preventDefault(); return; }
        end();
        if (beforeSelect?.(item) === false) return;
        if (item.managesFocusOnClose) onManagedFocusSelect();
        return item.onSelect?.();
      }}
      role={dropdownItemRole(item)}
      textValue={item.label}
    >
      <DropdownItemContent columns={columns} item={item} previewing={previewing} reason={reasonAbove ? null : reason} trail={trail} />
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
  /** Where a filter that finds nothing leads: a row that looks for the same words in every command. */
  onSearchAll?: (words: string) => void;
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
  onSearchAll,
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
  const contentRef = useRef<HTMLDivElement | null>(null);
  // State too: the rows' own effects run before this element's ref is attached, so a filter that read only the ref found
  // nothing to listen on. Development hid that, because StrictMode runs the effects twice.
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const filterRef = useRef<MenuFilter | null>(null);
  const attachContent = useCallback((node: HTMLDivElement | null) => {
    contentRef.current = node;
    setContent(node);
    if (node) takeOverFromMenu(node);
  }, []);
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
          data-menu-root="true"
          onEscapeKeyDown={(event) => { escapeClearsFilter(filterRef, event); }}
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
          ref={attachContent}
          side={side}
          sideOffset={4}
        >
          <DropdownStoreItems
            content={content}
            filterRef={filterRef}
            onManagedFocusSelect={() => {
              suppressCloseAutoFocusRef.current = true;
            }}
            onSearchAll={onSearchAll}
            store={store}
          />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
});

/** The rows that can run; failing those the unavailable ones, which can still say why. */
const readyRows = (surface: HTMLElement) => {
  const rows = [...surface.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
  const ready = rows.filter((row) => !row.hasAttribute('data-disabled'));
  return ready.length > 0 ? ready : rows;
};

/** Observes whether a menu viewport overflows above or below so macOS overlay scrollbars cannot hide rows silently. */
function useMenuScrollCue(surface: HTMLElement | null, revision: number | string, hasFilter = false): { above: boolean; below: boolean } {
  const [cue, setCue] = useState({ above: false, below: false });
  useLayoutEffect(() => {
    if (!surface) {
      setCue((current) => (current.above || current.below ? { above: false, below: false } : current));
      return;
    }
    const measure = () => {
      const above = surface.scrollTop > 2;
      const below = surface.scrollHeight - surface.clientHeight - surface.scrollTop > 2;
      // Keep keyboard-focused rows clear of the sticky filter line and scroll cues.
      surface.style.scrollPaddingTop = hasFilter ? (above ? '56px' : '36px') : (above ? '28px' : '');
      surface.style.scrollPaddingBottom = below ? '28px' : '';
      setCue((current) => (current.above === above && current.below === below ? current : { above, below }));
    };
    measure();
    const frame = window.requestAnimationFrame(measure);
    surface.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(surface);
    return () => {
      window.cancelAnimationFrame(frame);
      surface.removeEventListener('scroll', measure);
      observer?.disconnect();
      surface.style.scrollPaddingTop = '';
      surface.style.scrollPaddingBottom = '';
    };
  }, [surface, revision, hasFilter]);
  return cue;
}

function MenuScrollCue({ edge, hasFilter = false }: { edge: 'top' | 'bottom'; hasFilter?: boolean }) {
  const top = edge === 'top';
  return (
    <div
      aria-hidden="true"
      className={'pointer-events-none sticky z-10 -mx-1 h-0 ' + (top ? '' : '-bottom-1')}
      data-menu-scroll-cue={edge}
      style={top ? { top: hasFilter ? 28 : -4 } : undefined}
    >
      <div
        className={'absolute inset-x-0 flex h-6 justify-center ' + (top ? 'top-0 items-start pt-0.5' : 'bottom-0 items-end pb-0.5')}
        style={{ background: `linear-gradient(to ${top ? 'bottom' : 'top'}, var(--bg-panel-raised) 72%, transparent)` }}
      >
        {top ? <ChevronUp className="h-3.5 w-3.5 text-muted" /> : <ChevronDown className="h-3.5 w-3.5 text-muted" />}
      </div>
    </div>
  );
}

function DropdownStoreItems({ content, filterRef, onManagedFocusSelect, onSearchAll, store }: {
  content: HTMLDivElement | null;
  filterRef: MutableRefObject<MenuFilter | null>;
  onManagedFocusSelect: () => void;
  onSearchAll: DropdownProps['onSearchAll'];
  store: DropdownItemsStore;
}) {
  const { beforeSelect, items } = useSyncExternalStore(store.subscribe, store.get);
  const long = items.filter((item) => item.label !== '-').length > MENU_FILTER_ROWS;
  const filter = useMenuFilter({ active: long && content !== null, rows: readyRows, surface: () => content });
  const scrollCue = useMenuScrollCue(content, `${items.length}:${filter.query}`, long);
  useLayoutEffect(() => {
    filterRef.current = filter;
    return () => { filterRef.current = null; };
  });
  if (!long) {
    return (
      <>
        {scrollCue.above ? <MenuScrollCue edge="top" /> : null}
        <DropdownItems beforeSelect={beforeSelect} items={items} onManagedFocusSelect={onManagedFocusSelect} />
        {scrollCue.below ? <MenuScrollCue edge="bottom" /> : null}
      </>
    );
  }

  const words = menuFilterWords(filter.query);
  const found = words.length > 0 ? filterDropdownItems(items, words) : [];
  const columns = menuColumns(found.map(({ item }) => item));
  return (
    <>
      <MenuFilterLine count={found.length} filter={filter} />
      {scrollCue.above ? <MenuScrollCue edge="top" hasFilter /> : null}
      {words.length === 0 ? <DropdownItems beforeSelect={beforeSelect} items={items} onManagedFocusSelect={onManagedFocusSelect} />
        : found.length === 0 ? (
          <>
            <MenuFilterEmpty />
            {onSearchAll ? (
              <DropdownMenu.Item className={MENU_ROW_CLASS} onSelect={() => { onManagedFocusSelect(); onSearchAll(filter.query.trim()); }}>
                <span className="min-w-0 truncate">{MENU_FILTER_COPY.searchAll(filter.query.trim())}</span>
              </DropdownMenu.Item>
            ) : null}
          </>
        )
          : found.map(({ item, trail }, index) => (
            <PreviewableDropdownItem
              beforeSelect={beforeSelect}
              columns={columns}
              item={item}
              reasonAbove={sameReason(writtenReason(item), writtenReason(found[index - 1]?.item))}
              key={`${trail}-${item.label}-${index}`}
              onManagedFocusSelect={onManagedFocusSelect}
              trail={trail}
            />
          ))}
      {scrollCue.below ? <MenuScrollCue edge="bottom" /> : null}
    </>
  );
}
