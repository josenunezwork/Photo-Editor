import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

import { clsx } from 'clsx';

export type IconButtonSize = 'sm' | 'md' | 'lg';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  /**
   * The active fill is drawn by a shared mark that moves between buttons
   * (`ACTIVE_MARK_CLASS_NAME`); the button keeps only its active text colour.
   */
  activeMarkOutside?: boolean;
  label: string;
  size?: IconButtonSize;
  children: ReactNode;
}

/** The active button's fill, border and accent edge, shared by a button and a gliding mark. */
export const ACTIVE_MARK_CLASS_NAME = 'border-accent-muted bg-active shadow-[inset_2px_0_0_var(--accent)]';

export function iconButtonClassName({
  active = false,
  activeMarkOutside = false,
  className,
  size = 'md',
}: {
  active?: boolean;
  activeMarkOutside?: boolean;
  className?: string;
  size?: IconButtonSize;
}): string {
  return clsx(
    'focus-ring inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow,transform] duration-150 ease-pro hover:bg-hover hover:text-primary active:scale-95 active:bg-active disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100',
    active && 'text-primary',
    active && !activeMarkOutside && ACTIVE_MARK_CLASS_NAME,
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
  { active, activeMarkOutside = false, label, size = 'md', className, children, ...props },
  ref,
) {
  return (
    <button
      aria-label={label}
      aria-pressed={active}
      className={iconButtonClassName({ active: active ?? false, activeMarkOutside, className, size })}
      ref={ref}
      type="button"
      {...props}
    >
      {children}
    </button>
  );
});
