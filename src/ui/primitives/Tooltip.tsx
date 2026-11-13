import type { ReactNode } from 'react';

import * as TooltipPrimitive from '@radix-ui/react-tooltip';

interface TooltipProps {
  children: ReactNode;
  content: ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** Controlled state, for a caller that must veto an open (see Dialog's close button). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export const TooltipProvider = TooltipPrimitive.Provider;

export function Tooltip({ children, content, onOpenChange, open, side = 'right' }: TooltipProps) {
  return (
    <TooltipPrimitive.Root delayDuration={250} onOpenChange={onOpenChange} open={open}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          className="z-50 origin-[var(--radix-tooltip-content-transform-origin)] rounded border border-border bg-panel-raised px-2 py-1.5 text-[11px] text-primary shadow-lg shadow-black/30 data-[state=delayed-open]:animate-pop-in data-[state=instant-open]:animate-pop-in"
          side={side}
          sideOffset={8}
        >
          {content}
          <TooltipPrimitive.Arrow className="fill-panel-raised" />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

