import {
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import * as SelectPrimitive from '@radix-ui/react-select';
import { clsx } from 'clsx';
import { Check, ChevronDown, ChevronRight, ChevronUp } from 'lucide-react';

import { Tooltip } from './Tooltip';
import { escapeClearsFilter, MENU_FILTER_ROWS, MenuFilterEmpty, MenuFilterLine, menuFilterFind, menuFilterWords, useMenuFilter, type MenuFilter } from './menuFilter';
import { MenuIcon, MenuKeys, MenuPicture, MenuReason } from './menuParts';
import { MENU_GROUP_LABEL_CLASS, MENU_MOTION_CLASS, MENU_ROW_DIM_CLASS, MENU_SEPARATOR_CLASS, POPOVER_COLLISION_PADDING } from './menuStyles';
import {
  selectDisabledTriggerLabel,
  selectDisplayLabel,
  selectOptionLabel,
  selectPreviewAllowsFocus,
  selectPreviewAnnouncement,
  selectPreviewDescription,
  selectWidestLabel,
  type SelectMetaOption,
  type SelectMetaOptionGroup,
} from './selectMeta';

export type SelectOption = SelectMetaOption & {
  disabled?: boolean;
  /** Why it is unavailable, written under the label. */
  disabledReason?: string;
  /** Drawn in a 16 px column before the label; one option with an icon gives the whole list the column. */
  icon?: ReactNode;
  /** A small picture of what the option gives, in the 36 x 24 box of `MenuPicture`; it too gives the whole list the column. */
  picture?: ReactNode;
  /** Which end of the row `picture` sits at; the start unless told otherwise. */
  pictureSide?: 'leading' | 'trailing';
  /** The full text for a hover tooltip, when the label is shortened. */
  title?: string;
  /** A key chord shown right-aligned in muted text, in the same glyphs the menus use. Display only; it binds nothing. */
  shortcut?: string;
};

export type SelectOptionGroup = Omit<SelectMetaOptionGroup, 'options'> & {
  options: SelectOption[];
  /** Starts closed under its title, which opens it. A filter still finds its rows, and the chosen one is never put away. */
  folded?: boolean;
};

export interface SelectPreviewConfig {
  description: string;
  onChange: (value: string | null) => void;
}

interface SelectProps {
  value: string;
  options?: SelectOption[];
  groups?: SelectOptionGroup[];
  label: string;
  className?: string;
  /** Extra classes for the portaled listbox, e.g. `!z-over-studio` inside a surface stacked above `z-dialog`. */
  contentClassName?: string;
  disabled?: boolean;
  disabledTooltip?: ReactNode;
  onChange?: (value: string) => void;
  /** Runs after the closing popup releases its modal visibility and focus ownership. */
  onClosed?: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  preview?: SelectPreviewConfig;
  /** One quiet line above the rows, for something true of the whole list. */
  note?: string;
  tooltip?: ReactNode;
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
  /**
   * The trigger button, for a dialog that has to open focus here.
   *
   * A named prop rather than `forwardRef`, matching `NumberInput.inputRef` and
   * `Panel.headerButtonRef`: the root this component renders is Radix's `Root`, which
   * emits no DOM, so a forwarded root ref would have nothing to attach to and callers
   * would have to guess which element they got.
   */
  triggerRef?: Ref<HTMLButtonElement>;
  /** The trigger's native `title`, for a caller whose shown label truncates and wants the full text on hover. */
  triggerTitle?: string;
  /** The id of a line that explains this control; it joins the trigger's `aria-describedby`. */
  describedBy?: string;
  /** Marks the trigger `aria-invalid`, for a field a form refuses. */
  invalid?: boolean;
}

/** Read by `VALUE_CLASS` below; Radix's Value drops `className` and `style` but passes attributes through. */
const WIDEST_ATTRIBUTE = 'data-widest';
/**
 * The shown value truncates instead of pushing the chevron out, and an unseen line under it holds the widest option, so
 * choosing another one never changes the trigger's width and never moves the controls beside it.
 */
const VALUE_CLASS =
  '[&>span:first-child]:min-w-0 [&>span:first-child]:truncate [&>span:first-child]:text-left '
  + '[&>span:first-child]:after:invisible [&>span:first-child]:after:block [&>span:first-child]:after:h-0 [&>span:first-child]:after:overflow-hidden [&>span:first-child]:after:content-[attr(data-widest)]';

export function Select({
  value,
  options = [],
  groups = [],
  label,
  className,
  contentClassName,
  disabled = false,
  disabledTooltip,
  onChange,
  onClosed,
  open,
  onOpenChange,
  preview,
  note,
  tooltip,
  triggerRef,
  triggerTitle,
  describedBy,
  invalid = false,
  tooltipSide = 'bottom',
}: SelectProps) {
  const previewEnabled = preview !== undefined;
  const previewDescriptionId = useId();
  const [previewValue, setPreviewValue] = useState<string | null>(null);
  const previewValueRef = useRef<string | null>(null);
  const previewCallbackRef = useRef<SelectPreviewConfig['onChange'] | null>(
    preview?.onChange ?? null,
  );
  const activePreviewCallbackRef = useRef<
    SelectPreviewConfig['onChange'] | null
  >(null);
  const previewEnabledRef = useRef(previewEnabled);
  const disabledRef = useRef(disabled);
  const previewOpenRef = useRef(false);
  const inputModalityRef = useRef<
    ReactPointerEvent['pointerType'] | 'keyboard' | null
  >(null);

  previewEnabledRef.current = previewEnabled;
  disabledRef.current = disabled;

  if (preview) {
    previewCallbackRef.current = preview.onChange;
  }

  const clearPreview = useCallback(() => {
    if (previewValueRef.current === null) {
      return;
    }

    const activeCallback = activePreviewCallbackRef.current;
    previewValueRef.current = null;
    activePreviewCallbackRef.current = null;
    setPreviewValue(null);
    activeCallback?.(null);
  }, []);

  const previewFocusedValue = useCallback((nextValue: string) => {
    if (
      !previewEnabledRef.current ||
      disabledRef.current ||
      !previewOpenRef.current ||
      !selectPreviewAllowsFocus(inputModalityRef.current)
    ) {
      return;
    }

    const nextCallback = previewCallbackRef.current;

    if (!nextCallback) {
      return;
    }

    if (
      previewValueRef.current === nextValue &&
      activePreviewCallbackRef.current === nextCallback
    ) {
      return;
    }

    if (
      previewValueRef.current !== null &&
      activePreviewCallbackRef.current &&
      activePreviewCallbackRef.current !== nextCallback
    ) {
      activePreviewCallbackRef.current(null);
    }

    previewValueRef.current = nextValue;
    activePreviewCallbackRef.current = nextCallback;
    setPreviewValue(nextValue);
    nextCallback(nextValue);
  }, []);

  const recordPointerModality = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      inputModalityRef.current = event.pointerType;
    },
    [],
  );

  const recordKeyboardModality = useCallback(() => {
    inputModalityRef.current = 'keyboard';
  }, []);

  // Radix mounts a closed Select's content and every item (hidden) so the
  // trigger can show the chosen item's text, and each mount then settles with
  // state updates: an options-bar tool switch paid several extra commits per
  // list. The content mounts on the first open and stays (for the exit
  // animation and the next open); until then the trigger shows the chosen
  // option's label itself.
  const [itemsMounted, setItemsMounted] = useState(open === true);
  const showItems = itemsMounted || open === true;
  // Inside a form Radix also renders a hidden native <select> whose options come from the mounted items. Until the
  // list first opens it has none, so a value set by code (a preset) makes it echo a change event carrying some other
  // value, which reverted Export Image's Format and read as "Modified settings". With no items mounted no person can
  // pick anything, so any change reported then is that echo. The echo also fires after the list has opened, when code
  // selects an option added in the same render or a value the list does not offer; it then carries ''. Radix items
  // cannot have an empty value, so an empty change is always that echo unless a caller really offers ''.
  const showItemsRef = useRef(showItems);
  showItemsRef.current = showItems;
  const offersEmptyRef = useRef(false);
  offersEmptyRef.current =
    options.some((option) => option.value === '') ||
    groups.some((group) => group.options.some((option) => option.value === ''));

  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (open) setItemsMounted(true);
      previewOpenRef.current = open;
      if (!open) {
        clearPreview();
        inputModalityRef.current = null;
      }
      onOpenChange?.(open);
    },
    [clearPreview, onOpenChange],
  );

  const handleValueChange = useCallback(
    (nextValue: string) => {
      if (!showItemsRef.current) return;
      if (nextValue === '' && !offersEmptyRef.current) return;
      clearPreview();
      onChange?.(nextValue);
    },
    [clearPreview, onChange],
  );

  useEffect(() => {
    if (!previewEnabled || disabled || open === false) {
      clearPreview();
    }
    if (open === false) {
      previewOpenRef.current = false;
      inputModalityRef.current = null;
    }
  }, [clearPreview, disabled, open, previewEnabled]);

  useEffect(
    () => () => {
      if (previewValueRef.current === null) {
        return;
      }

      const activeCallback = activePreviewCallbackRef.current;
      previewValueRef.current = null;
      activePreviewCallbackRef.current = null;
      activeCallback?.(null);
    },
    [],
  );

  const filterRef = useRef<MenuFilter | null>(null);
  const triggerClassName = clsx(
    // The select-trigger of the button system (docs/DESIGN_SYSTEM.md, Buttons): the quiet button fill with no border, so
    // it lines up with the buttons beside it; hover lifts the fill, focus draws the accent ring.
    'control-field focus-ring group flex h-7 min-w-0 items-center justify-between gap-2 rounded px-2 text-[12px] transition-colors duration-150 ease-pro',
    VALUE_CLASS,
    // One or the other, never both: Tailwind orders classes by name, and the enabled fill used to win over the disabled one.
    disabled
      ? 'cursor-default bg-[var(--button-disabled-fill)] text-[var(--button-disabled-text)]'
      : 'bg-button-fill text-primary hover:bg-button-fill-hover data-[state=open]:bg-button-fill-hover data-[placeholder]:text-secondary aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-inset aria-[invalid=true]:ring-danger',
    className,
  );
  const disabledTooltipContent = disabledTooltip ?? tooltip;
  const accessiblePreviewDescription = previewEnabled
    ? selectPreviewDescription(preview.description)
    : undefined;
  const previewDescription = previewEnabled ? (
    <span className="sr-only" id={previewDescriptionId}>
      {accessiblePreviewDescription}
    </span>
  ) : null;

  // One trigger in both states. Swapping to a stand-in element (or setting native
  // `disabled`, which blurs) when the select turned disabled dropped a focused trigger's
  // focus to the page: Tab to Blend mode, Alt+] onto an adjustment layer, and focus was
  // gone. A disabled trigger stays mounted and focusable with aria-disabled, keeps the
  // caller's triggerRef, and refuses to open.
  const triggerLabel = disabled && disabledTooltipContent
    ? selectDisabledTriggerLabel(label, selectDisplayLabel(value, options, groups))
    : label;
  const trigger = (
    <SelectPrimitive.Trigger
      ref={triggerRef}
      aria-describedby={[describedBy, previewEnabled ? previewDescriptionId : undefined].filter(Boolean).join(' ') || undefined}
      aria-disabled={disabled ? 'true' : undefined}
      aria-invalid={invalid ? true : undefined}
      aria-label={triggerLabel}
      className={triggerClassName}
      onClick={disabled ? preventSelectOpen : undefined}
      onKeyDown={(event) => {
        if (disabled && SELECT_OPEN_KEYS.has(event.key)) {
          event.preventDefault();
          return;
        }
        // Skip Radix's closed typeahead so a tool key can bubble without also changing the value.
        if (event.currentTarget.getAttribute('aria-expanded') === 'false'
          && event.key.length === 1 && event.key !== ' '
          && !event.altKey && !event.ctrlKey && !event.metaKey) {
          event.preventDefault();
        }
      }}
      onKeyDownCapture={previewEnabled ? recordKeyboardModality : undefined}
      onPointerDown={disabled ? preventSelectOpen : undefined}
      onPointerDownCapture={previewEnabled ? recordPointerModality : undefined}
      title={triggerTitle}
    >
      <SelectPrimitive.Value {...{ [WIDEST_ATTRIBUTE]: selectWidestLabel(options, groups) }}>{showItems ? undefined : selectOptionLabel(value, options, groups)}</SelectPrimitive.Value>
      <SelectPrimitive.Icon asChild>
        <ChevronDown aria-hidden="true" className={clsx('h-3.5 w-3.5 shrink-0 transition-transform duration-150 ease-pro motion-reduce:transition-none group-data-[state=open]:rotate-180', disabled ? 'text-[var(--button-disabled-text)]' : 'text-muted')} />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
  // The Tooltip wrapper stays whenever either tooltip exists, so turning disabled never
  // re-parents (and so remounts) the trigger; a state with no tooltip text keeps it shut.
  const triggerTooltip = disabled ? disabledTooltipContent : tooltip;
  const hasTooltipWrapper = Boolean(tooltip) || Boolean(disabledTooltip);

  const previewAnnouncement = previewEnabled
    ? selectPreviewAnnouncement(previewValue, value, options, groups)
    : '';

  return (
    <>
      {previewDescription}
      <SelectPrimitive.Root
        disabled={false}
        open={open}
        onOpenChange={handleOpenChange}
        onValueChange={disabled ? undefined : handleValueChange}
        value={value}
      >
        {hasTooltipWrapper ? (
          <Tooltip content={triggerTooltip} open={triggerTooltip ? undefined : false} side={tooltipSide}>
            {trigger}
          </Tooltip>
        ) : (
          trigger
        )}
        {showItems ? <SelectPrimitive.Portal>
          <SelectPrimitive.Content
            // Radix restores focus to the trigger when the content UNMOUNTS, which is
            // after the pop-out animation, not at the moment of the choice. A field the
            // user (or a test) focused during that window would have its focus yanked
            // back, and the next Enter would re-open this list. Only restore when focus
            // is still inside the closing list or has fallen to the body.
            onCloseAutoFocus={(event) => {
              const active = document.activeElement;
              if (
                active instanceof HTMLElement
                && active !== document.body
                && !active.closest('[role="listbox"]')
              ) {
                event.preventDefault();
              }
              onClosed?.();
            }}
            className={'z-dialog flex max-h-[var(--radix-select-content-available-height)] min-w-[max(8rem,var(--radix-select-trigger-width))] max-w-[min(20rem,calc(100vw-24px))] flex-col overflow-hidden rounded-floating border border-hairline bg-panel-raised text-[12px] text-primary shadow-floating ' + MENU_MOTION_CLASS + (contentClassName ? ' ' + contentClassName : '')}
            data-gimpshop-focus-layer="true"
            onKeyDownCapture={
              previewEnabled ? recordKeyboardModality : undefined
            }
            onPointerDownCapture={
              previewEnabled ? recordPointerModality : undefined
            }
            onPointerMoveCapture={
              previewEnabled ? recordPointerModality : undefined
            }
            collisionPadding={POPOVER_COLLISION_PADDING}
            onEscapeKeyDown={(event) => { escapeClearsFilter(filterRef, event); }}
            position="popper"
            sideOffset={4}
          >
            <SelectRows
              filterRef={filterRef}
              groups={groups}
              note={note}
              onFocus={previewEnabled ? previewFocusedValue : undefined}
              onNone={clearPreview}
              options={options}
              value={value}
            />
            {previewEnabled ? <span aria-atomic="true" aria-live="polite" className="sr-only">{previewAnnouncement}</span> : null}
          </SelectPrimitive.Content>
        </SelectPrimitive.Portal> : null}
      </SelectPrimitive.Root>
    </>
  );
}

// The keys Radix's trigger opens the list on.
const SELECT_OPEN_KEYS = new Set([' ', 'Enter', 'ArrowUp', 'ArrowDown']);

/** Radix composes the trigger's handlers and skips its own when the event is default-prevented. */
function preventSelectOpen(event: { preventDefault: () => void }) {
  event.preventDefault();
}

const SCROLL_HINT_CLASS = 'flex h-5 shrink-0 items-center justify-center text-muted';
const readyOptions = (surface: HTMLElement) => [...surface.querySelectorAll<HTMLElement>('[role="option"]:not([data-disabled]):not([data-filtered])')];
const chosenOption = (surface: HTMLElement) => surface.querySelector<HTMLElement>('[role="option"][data-state="checked"]');

/** Everything inside the list. Radix mounts it afresh at each open, so a filter never outlives the list it was typed in. */
function SelectRows({ filterRef, groups, note, onFocus, onNone, options, value }: {
  filterRef: MutableRefObject<MenuFilter | null>;
  groups: SelectOptionGroup[];
  note?: string;
  onFocus?: (value: string) => void;
  onNone: () => void;
  options: SelectOption[];
  value: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const all = groups.length > 0 ? groups.flatMap((group) => group.options) : options;
  const long = all.length > MENU_FILTER_ROWS;
  const filter = useMenuFilter({
    active: long,
    home: chosenOption,
    onNone,
    rows: readyOptions,
    // Null while Radix keeps the closed list's rows in a detached fragment.
    surface: () => listRef.current?.closest<HTMLElement>('[role="listbox"]') ?? null,
  });
  useLayoutEffect(() => {
    if (!listRef.current?.isConnected) return;
    filterRef.current = filter;
    return () => { filterRef.current = null; };
  });
  const words = menuFilterWords(filter.query);
  const named = groups.length > 0
    ? groups.flatMap((group) => group.options.map((option) => ({ group: group.label, option })))
    : options.map((option) => ({ group: '', option }));
  const found = words.length === 0 ? null : new Set(menuFilterFind(named, words, ({ group, option }) => ({
    group, own: [option.label, option.title].join(' '),
  })).map(({ option }) => option));
  const count = found?.size ?? all.length;
  // Radix looks again at whether the list can scroll only when it scrolls.
  useLayoutEffect(() => { listRef.current?.dispatchEvent(new Event('scroll')); }, [count]);
  const columns = {
    icons: all.some((option) => Boolean(option.icon)),
    pictures: all.some((option) => Boolean(option.picture) && option.pictureSide !== 'trailing'),
  };
  // The title row goes once it has opened its group, so the hand moves on to the first row it opened.
  const firstRowRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const first = firstRowRef.current;
    if (first === null) return;
    firstRowRef.current = null;
    const target = readyOptions(listRef.current!).find((option) => option.dataset.value === first);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'center' });
  });
  const [unfolded, setUnfolded] = useState<readonly string[]>([]);
  const isFolded = (group: SelectOptionGroup) => Boolean(group.folded) && !unfolded.includes(group.label)
    && !group.options.some((option) => option.value === value);
  const row = (option: SelectOption, folded = false) => (
    <SelectItem columns={columns} hidden={found === null ? folded : !found.has(option)} key={option.value} onFocus={onFocus} option={option} />
  );
  return (
    <>
      {long ? <div className="shrink-0 px-1 pt-1 [&>*]:mb-0"><MenuFilterLine count={count} filter={filter} /></div> : null}
      {/* No width of its own, so a sentence wraps instead of widening the list. */}
      {note ? <div className="w-0 min-w-full shrink-0 border-b border-hairline px-3 py-2 text-[11px] leading-4 text-secondary" role="presentation">{note}</div> : null}
      <SelectPrimitive.ScrollUpButton className={SCROLL_HINT_CLASS}>
        <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" />
      </SelectPrimitive.ScrollUpButton>
      <SelectPrimitive.Viewport className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1" ref={listRef}>
        {groups.length > 0
          ? groups.map((group, groupIndex) => (
              // While filtering, the group titles stand aside: the matches are one short list.
              <SelectPrimitive.Group key={group.label}>
                {words.length === 0 && groupIndex > 0 ? <SelectPrimitive.Separator className={MENU_SEPARATOR_CLASS} /> : null}
                <SelectPrimitive.Label className={words.length > 0 || isFolded(group) ? 'sr-only' : MENU_GROUP_LABEL_CLASS}>{group.label}</SelectPrimitive.Label>
                {words.length === 0 && isFolded(group) ? (
                  <SelectFoldRow count={group.options.length} label={group.label} onFocus={onNone}
                    onOpen={() => {
                      setUnfolded((labels) => [...labels, group.label]);
                      firstRowRef.current = group.options.find((option) => !option.disabled)?.value ?? null;
                    }} />
                ) : null}
                {group.options.map((option) => row(option, isFolded(group)))}
              </SelectPrimitive.Group>
            ))
          : options.map((option) => row(option))}
        {count === 0 && words.length > 0 ? <MenuFilterEmpty /> : null}
      </SelectPrimitive.Viewport>
      <SelectPrimitive.ScrollDownButton className={SCROLL_HINT_CLASS}>
        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
      </SelectPrimitive.ScrollDownButton>
    </>
  );
}

/** Not a value: Radix would choose it and close the list, so each of its own handlers is stopped before that. */
function SelectFoldRow({ count, label, onFocus, onOpen }: { count: number; label: string; onFocus: () => void; onOpen: () => void }) {
  const pointer = useRef('');
  return (
    <SelectPrimitive.Item
      aria-expanded={false}
      aria-label={label + ', ' + count.toString() + ' more'}
      aria-labelledby={undefined}
      className="focus-ring flex min-h-7 cursor-default select-none items-center gap-1.5 rounded-inner py-1 pl-2 pr-2 text-secondary outline-none data-[highlighted]:bg-control-fill-hover data-[highlighted]:text-primary"
      onClick={(event) => { event.preventDefault(); if (pointer.current !== 'mouse') onOpen(); }}
      onFocus={onFocus}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        onOpen();
      }}
      onPointerDown={(event) => { pointer.current = event.pointerType; }}
      onPointerUp={(event) => { event.preventDefault(); if (event.pointerType === 'mouse') onOpen(); }}
      textValue={label}
      value={'fold:' + label}
    >
      <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
      <span className="flex-1">{label}</span>
      <span className="numeric text-[11px]">{count}</span>
    </SelectPrimitive.Item>
  );
}

function SelectItem({
  columns,
  hidden,
  onFocus,
  option,
}: {
  columns: { icons: boolean; pictures: boolean };
  /** Filtered out. The row stays mounted: Radix draws the chosen one's label in the trigger from here. */
  hidden: boolean;
  onFocus?: (value: string) => void;
  option: SelectOption;
}) {
  const trailing = option.pictureSide === 'trailing';
  const reason = option.disabled ? option.disabledReason : undefined;
  return (
    <SelectPrimitive.Item
      aria-label={option.ariaLabel}
      // Radix labels an item by its text; an explicit label (the full name behind a shortened one) must win.
      {...(option.ariaLabel ? { 'aria-labelledby': undefined } : {})}
      data-filtered={hidden ? '' : undefined}
      data-value={option.value}
      disabled={option.disabled}
      className={clsx(
        'focus-ring group relative min-h-7 cursor-default select-none items-center justify-between gap-4 rounded-inner py-1 pl-[30px] pr-2 text-secondary outline-none !transition-none data-[disabled]:cursor-not-allowed data-[state=checked]:text-primary data-[highlighted]:bg-control-fill-hover data-[highlighted]:text-primary',
        hidden ? 'hidden' : 'flex',
      )}
      onFocus={onFocus ? () => onFocus(option.value) : undefined}
      title={option.title}
      value={option.value}
    >
      <SelectPrimitive.ItemIndicator className={clsx('absolute left-2 inline-flex items-center', reason ? 'top-[7px]' : 'inset-y-0')}>
        <Check aria-hidden="true" className="h-3.5 w-3.5 text-accent-hover" />
      </SelectPrimitive.ItemIndicator>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {columns.icons ? <span className={MENU_ROW_DIM_CLASS}><MenuIcon>{option.icon}</MenuIcon></span> : null}
        {columns.pictures ? <span className={MENU_ROW_DIM_CLASS}><MenuPicture>{trailing ? null : option.picture}</MenuPicture></span> : null}
        <span className="min-w-0 flex-1">
          <span className={'block truncate ' + MENU_ROW_DIM_CLASS}><SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText></span>
          {reason ? <MenuReason>{reason}</MenuReason> : null}
        </span>
      </span>
      {trailing && option.picture ? <MenuPicture>{option.picture}</MenuPicture> : null}
      {option.shortcut ? <span className="contents" data-select-shortcut="true"><MenuKeys keys={option.shortcut} /></span> : null}
    </SelectPrimitive.Item>
  );
}
