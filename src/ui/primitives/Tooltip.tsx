import type { ReactNode } from 'react';

import * as TooltipPrimitive from '@radix-ui/react-tooltip';

interface TooltipProps {
  children: ReactNode;
  content: ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
}

export const TooltipProvider = TooltipPrimitive.Provider;

export function Tooltip({ children, content, side = 'right' }: TooltipProps) {
  return (
    <TooltipPrimitive.Root delayDuration={250}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          className="z-50 rounded border border-border bg-panel-raised px-2 py-1.5 text-[11px] text-primary shadow-lg shadow-black/30"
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

