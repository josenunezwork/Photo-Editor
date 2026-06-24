import type { ReactNode } from 'react';

import { clsx } from 'clsx';

import { IconButton, iconButtonClassName, type IconButtonProps } from './IconButton';
import { Tooltip } from './Tooltip';

interface TooltipIconButtonProps extends IconButtonProps {
  side?: 'top' | 'right' | 'bottom' | 'left';
  tooltip: ReactNode;
}

export function TooltipIconButton({
  active = false,
  children,
  className,
  disabled = false,
  label,
  side = 'right',
  size = 'md',
  tooltip,
  ...props
}: TooltipIconButtonProps) {
  if (disabled) {
    return (
      <Tooltip content={tooltip} side={side}>
        <span
          aria-disabled="true"
          aria-label={label}
          aria-pressed={active || undefined}
          className={iconButtonClassName({
            active,
            className: clsx('cursor-not-allowed opacity-40 hover:bg-transparent hover:text-secondary active:bg-transparent', className),
            size,
          })}
          role="button"
          tabIndex={0}
        >
          {children}
        </span>
      </Tooltip>
    );
  }

  return (
    <Tooltip content={tooltip} side={side}>
      <IconButton active={active} className={className} disabled={disabled} label={label} size={size} {...props}>
        {children}
      </IconButton>
    </Tooltip>
  );
}
