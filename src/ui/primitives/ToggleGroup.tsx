import type { ReactNode } from 'react';

import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group';
import { clsx } from 'clsx';

import { Tooltip } from './Tooltip';

export interface ToggleGroupItem {
  ariaLabel?: string;
  disabled?: boolean;
  describedBy?: string;
  disabledReason?: string;
  icon?: ReactNode;
  label: string;
  tooltip?: string;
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

export function ToggleGroup({ value, items, label, coarse = 'default', onValueChange, tabIndex }: ToggleGroupProps) {
  const removed = tabIndex !== undefined && tabIndex < 0;
  return (
    <ToggleGroupPrimitive.Root
      aria-label={label}
      // One segmented look everywhere (dialog-language.md "Controls"): a filled track with a 2px inset, and the selected
      // segment raised onto the dialog surface with a 1px shadow. `control-segmented` (not `control-track`) keeps the
      // older dark-theme segment overrides in index.css off it.
      className="control-segmented inline-flex gap-0.5 rounded bg-control-fill p-0.5"
      // Radix's roving focus would make the root itself a tab stop again, so it is off while removed.
      rovingFocus={!removed}
      onValueChange={(next) => {
        if (next) {
          onValueChange?.(next);
        }
      }}
      type="single"
      value={value}
    >
      {items.map((item) => {
        const itemLabel = toggleGroupItemAriaLabel(item);
        const itemClassName = clsx(
          'focus-ring control-segment inline-flex h-6 min-w-6 items-center justify-center gap-1 rounded-[6px] px-2 text-[12px] text-secondary transition-[color,background-color,box-shadow] duration-150 ease-pro hover:text-primary data-[state=on]:bg-elevated data-[state=on]:text-primary data-[state=on]:shadow-[0_1px_2px_rgba(0,0,0,0.2),0_0_0_0.5px_rgba(0,0,0,0.1)]',
          coarse === 'floor' && TOGGLE_GROUP_COARSE_FLOOR_CLASS,
          item.disabled && 'cursor-not-allowed opacity-40 hover:text-secondary',
        );
        const content = (
          <>
            {item.icon}
            <span>{item.label}</span>
          </>
        );
        const control = item.disabled ? (
          <button
            aria-describedby={item.describedBy}
            aria-disabled="true"
            aria-label={itemLabel}
            aria-pressed={item.value === value}
            className={itemClassName}
            data-disabled=""
            data-state={item.value === value ? 'on' : 'off'}
            onClick={(event) => event.preventDefault()}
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
            tabIndex={removed ? tabIndex : undefined}
            value={item.value}
          >
            {content}
          </ToggleGroupPrimitive.Item>
        );

        const tooltip = item.disabledReason ?? item.tooltip;

        return tooltip ? (
          <Tooltip content={tooltip} key={item.value} side="bottom">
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
