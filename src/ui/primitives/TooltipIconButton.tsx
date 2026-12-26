import type { ReactNode } from 'react';

import { clsx } from 'clsx';

import { IconButton, type IconButtonProps } from './IconButton';
import { Tooltip } from './Tooltip';

interface TooltipIconButtonProps extends IconButtonProps {
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** The key hint, shown as the tooltip's chip (see Tooltip). */
  shortcut?: string;
  /** See Tooltip: the text may end in a one-letter key. */
  letterKeys?: boolean;
  /** See Tooltip: pressing toggles the tip open alongside hover and focus. */
  openOnPress?: boolean;
  tooltip: ReactNode;
}

export function TooltipIconButton({
  // Forwarded as `boolean | undefined`, exactly as IconButton takes it: an
  // undeclared `active` is a plain button, a declared one is a toggle in both
  // states.
  active,
  children,
  className,
  disabled = false,
  label,
  letterKeys,
  openOnPress,
  shortcut,
  side = 'right',
  size = 'md',
  tooltip,
  ...props
}: TooltipIconButtonProps) {
  // One element in both states. Swapping to a different element when the button turned
  // disabled unmounted a focused button and dropped focus to the page (Save active color,
  // Clear recent). A disabled button stays focusable with aria-disabled, so its tooltip
  // still opens. As the old stand-in did, it takes none of the caller's other props: no
  // handlers (so no action runs) and no data attributes, which callers use to find the
  // enabled control to move focus to (GradientRampWidget, ColorPanel saved picks).
  const buttonProps = disabled ? { 'aria-disabled': 'true' as const } : props;

  return (
    <Tooltip content={tooltip} letterKeys={letterKeys} openOnPress={openOnPress} shortcut={shortcut} side={side}>
      <IconButton
        active={active}
        className={clsx(
          disabled && 'cursor-not-allowed opacity-dim hover:bg-transparent hover:text-secondary active:bg-transparent',
          className,
        )}
        label={label}
        size={size}
        {...buttonProps}
      >
        {children}
      </IconButton>
    </Tooltip>
  );
}
