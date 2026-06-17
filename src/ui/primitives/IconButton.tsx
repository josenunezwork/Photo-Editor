import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

import { clsx } from 'clsx';

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  label: string;
  size?: 'sm' | 'md';
  children: ReactNode;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { active = false, label, size = 'md', className, children, ...props },
  ref,
) {
  return (
    <button
      aria-label={label}
      aria-pressed={active || undefined}
      className={clsx(
        'focus-ring inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow] duration-150 ease-pro hover:bg-hover hover:text-primary active:bg-active disabled:cursor-not-allowed disabled:opacity-40',
        active && 'border-accent-muted bg-active text-primary shadow-[inset_2px_0_0_var(--accent)]',
        size === 'sm' ? 'h-7 w-7' : 'h-9 w-9',
        className,
      )}
      ref={ref}
      type="button"
      {...props}
    >
      {children}
    </button>
  );
});
