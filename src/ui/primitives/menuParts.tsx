import type { ReactElement } from 'react';

import { Check } from 'lucide-react';

import { shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';

import { Tooltip } from './Tooltip';
import { MENU_KEYS_CLASS } from './menuStyles';

/** The leading column of a checkable row. It keeps its width unchecked, so labels in one group line up. */
export function MenuCheck({ on }: { on: boolean }) {
  return (
    <span aria-hidden="true" className="grid h-3.5 w-3.5 shrink-0 place-items-center text-accent-hover" data-menu-mark={on ? 'on' : undefined}>
      {on ? <Check className="h-3.5 w-3.5" /> : null}
    </span>
  );
}

export function MenuKeys({ keys }: { keys: string }) {
  return <span aria-hidden="true" className={MENU_KEYS_CLASS} data-menu-keys="true">{shortcutGlyphLabel(keys)}</span>;
}

/** Shows why a row is unavailable, on hover and on keyboard focus. With no reason it is the row alone. */
export function MenuReasonTip({ children, reason, side = 'right' }: { children: ReactElement; reason: string | null | undefined; side?: 'left' | 'right' }) {
  return reason ? <Tooltip content={reason} side={side}>{children}</Tooltip> : children;
}
