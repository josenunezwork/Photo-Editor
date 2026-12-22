import type { ReactNode } from 'react';

import { Tooltip } from '@/ui/primitives';

/** A hover and focus tip for one Ask control, at the top by default. The app root supplies the provider. */
export function AskTip({ content, side = 'top', children }: Readonly<{ content: ReactNode; side?: 'top' | 'right' | 'bottom' | 'left'; children: ReactNode }>) {
  return <Tooltip content={content} letterKeys side={side}>{children}</Tooltip>;
}
