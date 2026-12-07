import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

import { clsx } from 'clsx';

export type IconButtonSize = 'sm' | 'md' | 'lg';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  label: string;
  size?: IconButtonSize;
  children: ReactNode;
}

export function iconButtonClassName({
  active = false,
  className,
  size = 'md',
}: {
  active?: boolean;
  className?: string;
  size?: IconButtonSize;
}): string {
  return clsx(
    'focus-ring inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow,transform] duration-150 ease-pro hover:bg-hover hover:text-primary active:scale-95 active:bg-active disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100',
    // The pressed marker is a box-shadow utility, which outranks `.focus-ring:focus-visible`; restate the ring so a
    // pressed toggle keeps its keyboard focus indicator.
    active && 'border-accent-muted bg-active text-primary shadow-[inset_2px_0_0_var(--accent)] focus-visible:shadow-[inset_0_0_0_2px_var(--accent-hover),0_0_0_3px_color-mix(in_srgb,var(--accent-hover)_45%,transparent)]',
    size === 'md' && 'graphite-icon-button',
    size === 'sm' ? 'h-7 w-7' : size === 'lg' ? 'h-11 w-11' : 'h-9 w-9',
    className,
  );
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  // No default: `undefined` means "the caller did not declare this a toggle",
  // which is the only way an ordinary icon button stays a plain button while a
  // real toggle is exposed as one in BOTH states. Stripping the attribute in the
  // off state left 23 of the rail's 24 tools announced as plain buttons, and the
  // one selected tool announced as a different KIND of control.
  { active, label, size = 'md', className, children, ...props },
  ref,
) {
  return (
    <button
      aria-label={label}
      aria-pressed={active}
      className={iconButtonClassName({ active: active ?? false, className, size })}
      ref={ref}
      type="button"
      {...props}
    >
      {children}
    </button>
  );
});
