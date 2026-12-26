import { useRef, type KeyboardEvent, type ReactNode } from 'react';

import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group';
import { clsx } from 'clsx';

import { Tooltip } from './Tooltip';
import { GLIDE_TARGET_ATTRIBUTE, useGlidingMark } from './useGlidingMark';

export interface ToggleGroupItem {
  ariaLabel?: string;
  disabled?: boolean;
  describedBy?: string;
  disabledReason?: string;
  icon?: ReactNode;
  /**
   * Shows only the icon. `label` stays the accessible name and, unless `tooltip` says otherwise, the
   * tooltip, so an icon-only segment is never unnamed.
   */
  iconOnly?: boolean;
  /** Optional class on the visible label span (e.g. responsive hide on narrow bars). */
  labelClassName?: string;
  label: string;
  tooltip?: string;
  /** The quiet second line under the tooltip's name (see Tooltip). */
  detail?: string;
  value: string;
}

/**
 * `'floor'` raises every item to the 44 px coarse-pointer target (UX9 G9).
 *
 * It is opt-in rather than the default because the largest group of call sites lives in the tool
 * options bar, whose height is `--optionsbar-h` = 40 px and whose own coarse floor is therefore
 * `h-10` (`ToolOptionsBar.tsx:2115`). A blanket 44 px tier would overflow that bar. Dialog and
 * panel call sites have the room, so they opt in.
 */
export type ToggleGroupCoarseTier = 'default' | 'floor';

interface ToggleGroupProps {
  value: string;
  items: ToggleGroupItem[];
  label: string;
  /** Coarse-pointer sizing tier; omit to keep the 28 px density this primitive has always had. */
  coarse?: ToggleGroupCoarseTier;
  onValueChange?: (value: string) => void;
  /**
   * Pass -1 to take the whole group out of the tab order, for a container that keeps one tab stop
   * for many items (a results section's roving card). Omit for the usual one-stop arrow-key group.
   */
  tabIndex?: number;
}

/**
 * Written as a literal because Tailwind scans source text: a computed class string would not be
 * generated. `ToggleGroup.test.ts` pins it.
 */
export const TOGGLE_GROUP_COARSE_FLOOR_CLASS =
  '[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11';

/** The sliding selection pill. Written as a literal so Tailwind scans it; `ToggleGroup.test.ts` pins it. */
export const TOGGLE_GROUP_PILL_CLASS =
  'pointer-events-none absolute left-0 top-0 rounded-[6px] bg-[var(--segment-thumb)] opacity-0 shadow-[0_1px_2px_rgba(0,0,0,0.2),0_0_0_0.5px_rgba(0,0,0,0.1)] transition-[transform,width,height] duration-[var(--motion-glide)] ease-pro motion-reduce:transition-none';

const ARROW_STEP: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowLeft: -1, ArrowUp: -1 };

export function ToggleGroup({ value, items, label, coarse = 'default', onValueChange, tabIndex }: ToggleGroupProps) {
  const removed = tabIndex !== undefined && tabIndex < 0;
  const tabStop = items.find((item) => item.value === value && !item.disabled)?.value ?? items.find((item) => !item.disabled)?.value;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);
  useGlidingMark(rootRef, pillRef, items.some((item) => item.value === value) ? value : null, items.map((item) => item.value).join('|'));

  // Arrow keys, Home and End move the selection itself (a segmented control, not a toolbar), skipping
  // unavailable segments and wrapping. Capture phase, so Radix's focus-only roving does not also move.
  const handleKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (removed || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const enabled = items.filter((item) => !item.disabled);
    if (enabled.length === 0) return;
    const current = enabled.findIndex((item) => item.value === value);
    let next: number;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = enabled.length - 1;
    else if (event.key in ARROW_STEP) next = (current + (current < 0 && ARROW_STEP[event.key]! < 0 ? 0 : ARROW_STEP[event.key]!) + enabled.length) % enabled.length;
    else return;
    event.preventDefault();
    event.stopPropagation();
    const target = enabled[next]!;
    if (target.value !== value) onValueChange?.(target.value);
    rootRef.current
      ?.querySelectorAll<HTMLElement>('[' + GLIDE_TARGET_ATTRIBUTE + ']')
      .forEach((node) => { if (node.getAttribute(GLIDE_TARGET_ATTRIBUTE) === target.value) node.focus(); });
  };

  return (
    <ToggleGroupPrimitive.Root
      onKeyDownCapture={handleKeyDownCapture}
      ref={rootRef}
      aria-label={label}
      // One segmented look everywhere (dialog-language.md "Controls"): a filled track with a 2px inset, and the selected
      // segment raised on `--segment-thumb` with a 1px shadow. `control-segmented` (not `control-track`) keeps the
      // older dark-theme segment overrides in index.css off it.
      className="control-segmented relative inline-grid max-w-full min-w-0 auto-cols-[minmax(min-content,1fr)] grid-flow-col gap-0.5 rounded bg-control-fill p-0.5"
      // Roving tabindex is kept here (one tab stop on the selected segment) so the arrow keys, which move the
      // selection, and the tab order can never disagree; Radix's own roving focus only moves focus.
      rovingFocus={false}
      onValueChange={(next) => {
        if (next) {
          onValueChange?.(next);
        }
      }}
      type="single"
      value={value}
    >
      <span aria-hidden="true" className={TOGGLE_GROUP_PILL_CLASS} ref={pillRef} />
      {items.map((item) => {
        const itemLabel = toggleGroupItemAriaLabel(item);
        const itemClassName = clsx(
          'focus-ring control-segment mo-press relative inline-flex h-6 min-w-6 items-center justify-center gap-1 whitespace-nowrap rounded-[6px] px-2 text-[12px] hover:text-primary [&_svg]:shrink-0',
          // Read from the value, not `data-state`: a segment's Tooltip writes its own open/closed state there.
          item.value === value ? 'text-primary' : 'text-secondary hover:bg-control-fill-hover',
          coarse === 'floor' && TOGGLE_GROUP_COARSE_FLOOR_CLASS,
          item.disabled && 'cursor-not-allowed opacity-dim hover:text-secondary hover:bg-transparent',
        );
        const content = (
          <>
            {item.icon}
            {item.iconOnly && item.icon ? null : <span className={item.labelClassName}>{item.label}</span>}
          </>
        );
        const control = item.disabled ? (
          <button
            // The same role as its neighbours, so a screen reader counts it: "radio, 2 of 3, unavailable".
            aria-checked={item.value === value}
            aria-describedby={item.describedBy}
            aria-disabled="true"
            aria-label={itemLabel}
            className={itemClassName}
            data-disabled=""
            {...{ [GLIDE_TARGET_ATTRIBUTE]: item.value }}
            data-state={item.value === value ? 'on' : 'off'}
            onClick={(event) => event.preventDefault()}
            role="radio"
            tabIndex={removed ? tabIndex : undefined}
            type="button"
          >
            {content}
          </button>
        ) : (
          <ToggleGroupPrimitive.Item
            aria-describedby={item.describedBy}
            aria-label={itemLabel}
            className={itemClassName}
            {...{ [GLIDE_TARGET_ATTRIBUTE]: item.value }}
            tabIndex={removed ? tabIndex : item.value === tabStop ? 0 : -1}
            value={item.value}
          >
            {content}
          </ToggleGroupPrimitive.Item>
        );

        const tooltip = item.disabledReason ?? item.tooltip ?? (item.iconOnly && item.icon ? item.label : undefined);

        return tooltip ? (
          <Tooltip content={tooltip} detail={item.disabledReason ? undefined : item.detail} key={item.value} letterKeys={item.disabledReason === undefined} side="bottom">
            {control}
          </Tooltip>
        ) : (
          <span className="contents" key={item.value}>{control}</span>
        );
      })}
    </ToggleGroupPrimitive.Root>
  );
}

export function toggleGroupItemAriaLabel(item: ToggleGroupItem): string {
  const label = item.ariaLabel ?? item.label;

  if (!item.disabled) {
    return label;
  }

  const reason = item.disabledReason ?? item.tooltip;
  return reason ? label + '. Unavailable: ' + reason : label + '. Unavailable.';
}
