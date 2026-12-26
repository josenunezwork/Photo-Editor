import type { ReactElement, ReactNode } from 'react';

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

/** The icon column. Empty in a row without an icon, so the labels of a menu that mixes the two still line up. */
export function MenuIcon({ children }: { children?: ReactNode }) {
  return <span aria-hidden="true" className="grid h-4 w-4 shrink-0 place-items-center [&>svg]:h-4 [&>svg]:w-4">{children}</span>;
}

/**
 * A small picture of what the row gives: a thumbnail, a swatch, a stroke. The caller's node fills the box, so give it
 * `h-full w-full` (and `object-cover` for a photo). Decorative: the label still has to name the row.
 */
export function MenuPicture({ children }: { children?: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={'grid h-6 w-9 shrink-0 place-items-center overflow-hidden rounded-inner' + (children ? ' bg-control-fill ring-1 ring-inset ring-hairline' : '')}
      data-menu-picture="true"
    >
      {children}
    </span>
  );
}

export function MenuKeys({ keys }: { keys: string }) {
  if (!keys.trim()) return null;
  return <span aria-hidden="true" className={MENU_KEYS_CLASS} data-menu-keys="true">{shortcutGlyphLabel(keys)}</span>;
}

/** A longer reason may be cut, so its row also needs `MenuReasonTip`. */
export const MENU_REASON_LENGTH = 44;

/**
 * Why a row is unavailable, quietly under its label, in two lines at most. It takes the width its menu already has (`w-0 min-w-full`), so a
 * long sentence wraps instead of widening every row.
 */
export function MenuReason({ children }: { children: ReactNode }) {
  return <span aria-hidden="true" className="w-0 min-w-full line-clamp-2 text-[11px] leading-[14px] text-muted" data-menu-reason="true">{children}</span>;
}

/** Shows why a row is unavailable, on hover and on keyboard focus. With no reason it is the row alone. */
export function MenuReasonTip({ children, reason, side = 'right' }: { children: ReactElement; reason: string | null | undefined; side?: 'left' | 'right' }) {
  return reason ? <Tooltip content={reason} side={side}>{children}</Tooltip> : children;
}
