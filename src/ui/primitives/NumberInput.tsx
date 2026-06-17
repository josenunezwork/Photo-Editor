import type { InputHTMLAttributes } from 'react';

import { clsx } from 'clsx';

interface NumberInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: string;
}

export function NumberInput({ label, className, ...props }: NumberInputProps) {
  return (
    <label className="flex items-center gap-2 text-[11px] text-secondary">
      <span className="w-8 text-muted">{label}</span>
      <input
        className={clsx(
          'focus-ring numeric h-7 w-full rounded border border-border bg-input px-2 text-right text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover',
          className,
        )}
        type="number"
        {...props}
      />
    </label>
  );
}

