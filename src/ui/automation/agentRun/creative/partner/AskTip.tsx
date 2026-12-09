import type { ReactNode } from 'react';

import { Tooltip, TooltipProvider } from '@/ui/primitives';

/** A hover and focus tip for one Ask control. It carries its own provider so a control never needs one above it. */
export function AskTip({ content, side = 'top', children }: Readonly<{ content: ReactNode; side?: 'top' | 'right' | 'bottom' | 'left'; children: ReactNode }>) {
  return <TooltipProvider><Tooltip content={content} side={side}>{children}</Tooltip></TooltipProvider>;
}
