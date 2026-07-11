import type { ReactNode } from 'react';

import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group';
import { clsx } from 'clsx';

import { Tooltip } from './Tooltip';

export interface ToggleGroupItem {
  value: string;
  label: string;
  ariaLabel?: string;
  icon?: ReactNode;
  tooltip?: string;
  disabled?: boolean;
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
      className="inline-flex overflow-hidden rounded border border-border bg-input"
      onValueChange={(next) => {
        if (next) {
          onValueChange?.(next);
        }
      }}
      type="single"
      value={value}
    >
      {items.map((item) => {
        const control = (
          <ToggleGroupPrimitive.Item
            aria-label={item.ariaLabel ?? item.label}
            className={clsx(
              'focus-ring inline-flex h-7 min-w-7 items-center justify-center gap-1 border-r border-border px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro last:border-r-0 hover:bg-hover hover:text-primary data-[state=on]:bg-active data-[state=on]:text-primary data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[disabled]:hover:bg-transparent data-[disabled]:hover:text-secondary',
            )}
            disabled={item.disabled}
            value={item.value}
          >
            {item.icon}
            <span>{item.label}</span>
          </ToggleGroupPrimitive.Item>
        );

        return item.tooltip ? (
          <Tooltip content={item.tooltip} key={item.value} side="bottom">
            {control}
          </Tooltip>
        ) : (
          <span className="contents" key={item.value}>{control}</span>
        );
      })}
    </ToggleGroupPrimitive.Root>
  );
}
