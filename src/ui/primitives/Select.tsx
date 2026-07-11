import type { ReactNode } from 'react';

import * as SelectPrimitive from '@radix-ui/react-select';
import { clsx } from 'clsx';
import { Check, ChevronDown } from 'lucide-react';

import { Tooltip } from './Tooltip';
import {
  selectDisabledTriggerLabel,
  selectDisplayLabel,
  type SelectMetaOption,
  type SelectMetaOptionGroup,
} from './selectMeta';

export interface SelectOption extends SelectMetaOption {}

export interface SelectOptionGroup extends SelectMetaOptionGroup {}

interface SelectProps {
  value: string;
  options?: SelectOption[];
  groups?: SelectOptionGroup[];
  label: string;
  className?: string;
  disabled?: boolean;
  disabledTooltip?: ReactNode;
  onChange?: (value: string) => void;
  tooltip?: ReactNode;
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
}

export function Select({
  value,
  options = [],
  groups = [],
  label,
  className,
  disabled = false,
  disabledTooltip,
  onChange,
  tooltip,
  tooltipSide = 'bottom',
}: SelectProps) {
  const hasGroups = groups.length > 0;
  const triggerClassName = clsx(
    'focus-ring flex h-7 min-w-0 items-center justify-between gap-2 rounded border border-border bg-input px-2 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-input data-[placeholder]:text-muted',
    disabled && 'cursor-not-allowed opacity-40 hover:bg-input',
    className,
  );
  const disabledTooltipContent = disabledTooltip ?? tooltip;

  if (disabled && disabledTooltipContent) {
    const displayLabel = selectDisplayLabel(value, options, groups);

    return (
      <Tooltip content={disabledTooltipContent} side={tooltipSide}>
        <span
          aria-disabled="true"
          aria-label={selectDisabledTriggerLabel(label, displayLabel)}
          className={triggerClassName}
          role="button"
          tabIndex={0}
        >
          <span className="min-w-0 truncate">{displayLabel}</span>
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
        </span>
      </Tooltip>
    );
  }

  const trigger = (
    <SelectPrimitive.Trigger
      aria-label={label}
      className={triggerClassName}
      disabled={disabled}
    >
      <SelectPrimitive.Value />
      <SelectPrimitive.Icon asChild>
        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );

  return (
    <SelectPrimitive.Root disabled={disabled} onValueChange={disabled ? undefined : onChange} value={value}>
      {tooltip ? <Tooltip content={tooltip} side={tooltipSide}>{trigger}</Tooltip> : trigger}
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          className="z-50 min-w-[8rem] origin-[var(--radix-select-content-transform-origin)] overflow-hidden rounded border border-border bg-panel-raised py-1 text-[12px] text-primary shadow-xl shadow-black/30 data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out"
          position="popper"
          sideOffset={4}
        >
          <SelectPrimitive.Viewport>
            {hasGroups
              ? groups.map((group, groupIndex) => (
                  <SelectPrimitive.Group key={group.label}>
                    {groupIndex > 0 ? <SelectPrimitive.Separator className="my-1 h-px bg-border" /> : null}
                    <SelectPrimitive.Label className="px-2 py-1 text-[10px] uppercase tracking-normal text-muted">
                      {group.label}
                    </SelectPrimitive.Label>
                    {group.options.map((option) => (
                      <SelectItem key={option.value} option={option} />
                    ))}
                  </SelectPrimitive.Group>
                ))
              : options.map((option) => <SelectItem key={option.value} option={option} />)}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

function SelectItem({ option }: { option: SelectOption }) {
  return (
    <SelectPrimitive.Item
      className="focus-ring relative flex h-7 cursor-default select-none items-center rounded-sm px-7 text-secondary outline-none transition-colors duration-150 ease-pro data-[highlighted]:bg-hover data-[highlighted]:text-primary"
      value={option.value}
    >
      <SelectPrimitive.ItemIndicator className="absolute left-2 inline-flex items-center">
        <Check aria-hidden="true" className="h-3.5 w-3.5 text-accent" />
      </SelectPrimitive.ItemIndicator>
      <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}
