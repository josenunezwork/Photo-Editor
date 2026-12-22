import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';

import * as SelectPrimitive from '@radix-ui/react-select';
import { clsx } from 'clsx';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';

import { shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';

import { Tooltip } from './Tooltip';
import { MENU_GROUP_LABEL_CLASS, MENU_SEPARATOR_CLASS } from './menuStyles';
import {
  selectDisabledTriggerLabel,
  selectDisplayLabel,
  selectOptionLabel,
  selectPreviewAllowsFocus,
  selectPreviewAnnouncement,
  selectPreviewDescription,
  selectPreviewFooterLabel,
  selectWidestLabel,
  type SelectMetaOption,
  type SelectMetaOptionGroup,
} from './selectMeta';

export type SelectOption = SelectMetaOption & {
  disabled?: boolean;
  /** The full text for a hover tooltip, when the label is shortened. */
  title?: string;
  /** A key chord shown right-aligned in muted text, in the same glyphs the menus use. Display only; it binds nothing. */
  shortcut?: string;
};

export type SelectOptionGroup = Omit<SelectMetaOptionGroup, 'options'> & { options: SelectOption[] };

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

  const hasGroups = groups.length > 0;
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

  const previewFooterLabel = previewEnabled
    ? selectPreviewFooterLabel(previewValue, value, options, groups)
    : '';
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
            className={'z-dialog flex max-h-[var(--radix-select-content-available-height)] min-w-[8rem] origin-[var(--radix-select-content-transform-origin)] flex-col overflow-hidden rounded-floating border border-hairline bg-panel-raised py-1 text-[12px] text-primary shadow-floating data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out' + (contentClassName ? ' ' + contentClassName : '')}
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
            position="popper"
            sideOffset={4}
          >
            <SelectPrimitive.ScrollUpButton className="flex h-6 shrink-0 items-center justify-center border-b border-border bg-panel-raised text-muted">
              <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" />
            </SelectPrimitive.ScrollUpButton>
            <SelectPrimitive.Viewport className="min-h-0 flex-1 overflow-y-auto px-1">
              {hasGroups
                ? groups.map((group, groupIndex) => (
                    <SelectPrimitive.Group key={group.label}>
                      {groupIndex > 0 ? (
                        <SelectPrimitive.Separator className={MENU_SEPARATOR_CLASS} />
                      ) : null}
                      <SelectPrimitive.Label className={MENU_GROUP_LABEL_CLASS}>
                        {group.label}
                      </SelectPrimitive.Label>
                      {group.options.map((option) => (
                        <SelectItem
                          key={option.value}
                          onFocus={
                            previewEnabled ? previewFocusedValue : undefined
                          }
                          option={option}
                        />
                      ))}
                    </SelectPrimitive.Group>
                  ))
                : options.map((option) => (
                    <SelectItem
                      key={option.value}
                      onFocus={previewEnabled ? previewFocusedValue : undefined}
                      option={option}
                    />
                ))}
            </SelectPrimitive.Viewport>
            <SelectPrimitive.ScrollDownButton className="flex h-6 shrink-0 items-center justify-center border-t border-border bg-panel-raised text-muted">
              <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
            </SelectPrimitive.ScrollDownButton>
            {previewEnabled ? (
              <div className="pointer-events-none shrink-0 border-t border-border px-2 py-1.5 text-[11px] text-secondary">
                <span aria-hidden="true">{previewFooterLabel}</span>
                <span aria-atomic="true" aria-live="polite" className="sr-only">
                  {previewAnnouncement}
                </span>
              </div>
            ) : null}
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

function SelectItem({
  onFocus,
  option,
}: {
  onFocus?: (value: string) => void;
  option: SelectOption;
}) {
  return (
    <SelectPrimitive.Item
      aria-label={option.ariaLabel}
      // Radix labels an item by its text; an explicit label (the full name behind a shortened one) must win.
      {...(option.ariaLabel ? { 'aria-labelledby': undefined } : {})}
      disabled={option.disabled}
      className="focus-ring relative flex h-7 cursor-default select-none items-center justify-between gap-4 rounded-inner pl-6 pr-2 text-secondary outline-none transition-colors duration-150 ease-pro data-[disabled]:cursor-not-allowed data-[disabled]:opacity-dim data-[highlighted]:bg-control-fill-hover data-[highlighted]:text-primary"
      onFocus={onFocus ? () => onFocus(option.value) : undefined}
      title={option.title}
      value={option.value}
    >
      <SelectPrimitive.ItemIndicator className="absolute left-1.5 inline-flex items-center">
        <Check aria-hidden="true" className="h-3.5 w-3.5 text-accent-hover" />
      </SelectPrimitive.ItemIndicator>
      <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
      {option.shortcut ? <span aria-hidden="true" className="numeric shrink-0 text-right text-[11px] text-secondary" data-select-shortcut="true">{shortcutGlyphLabel(option.shortcut)}</span> : null}
    </SelectPrimitive.Item>
  );
}
