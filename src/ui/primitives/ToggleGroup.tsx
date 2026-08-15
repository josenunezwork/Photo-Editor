import type { ReactNode } from 'react';

import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group';
import { clsx } from 'clsx';

import { Tooltip } from './Tooltip';

export interface ToggleGroupItem {
  ariaLabel?: string;
  disabled?: boolean;
  disabledReason?: string;
  icon?: ReactNode;
  label: string;
  tooltip?: string;
  value: string;
}

interface ToggleGroupProps {
  value: string;
  items: ToggleGroupItem[];
  label: string;
  onValueChange?: (value: string) => void;
}

export function ToggleGroup({ value, items, label, onValueChange }: ToggleGroupProps) {
  return (
    <ToggleGroupPrimitive.Root
      aria-label={label}
      className="inline-flex overflow-hidden rounded border border-control-border bg-input"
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
          'focus-ring inline-flex h-7 min-w-7 items-center justify-center gap-1 border-r border-border px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro last:border-r-0 hover:bg-hover hover:text-primary data-[state=on]:bg-active data-[state=on]:text-primary',
          item.disabled && 'cursor-not-allowed opacity-40 hover:bg-transparent hover:text-secondary',
        );
        const content = (
          <>
            {item.icon}
            <span>{item.label}</span>
          </>
        );
        const control = item.disabled ? (
          <button
            aria-disabled="true"
            aria-label={itemLabel}
            aria-pressed={item.value === value}
            className={itemClassName}
            data-disabled=""
            data-state={item.value === value ? 'on' : 'off'}
            onClick={(event) => event.preventDefault()}
            type="button"
          >
            {content}
          </button>
        ) : (
          <ToggleGroupPrimitive.Item
            aria-label={itemLabel}
            className={itemClassName}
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
