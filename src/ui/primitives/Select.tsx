import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectOptionGroup {
  label: string;
  options: SelectOption[];
}

interface SelectProps {
  value: string;
  options?: SelectOption[];
  groups?: SelectOptionGroup[];
  label: string;
  onChange?: (value: string) => void;
}

export function Select({ value, options = [], groups = [], label, onChange }: SelectProps) {
  const hasGroups = groups.length > 0;

  return (
    <SelectPrimitive.Root onValueChange={onChange} value={value}>
      <SelectPrimitive.Trigger
        aria-label={label}
        className="focus-ring flex h-7 min-w-0 items-center justify-between gap-2 rounded border border-border bg-input px-2 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover data-[placeholder]:text-muted"
      >
        <SelectPrimitive.Value />
        <SelectPrimitive.Icon asChild>
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          className="z-50 min-w-[8rem] overflow-hidden rounded border border-border bg-panel-raised py-1 text-[12px] text-primary shadow-xl shadow-black/30"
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
