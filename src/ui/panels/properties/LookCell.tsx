import type { ReactNode } from 'react';

import { clsx } from 'clsx';
import { Star } from 'lucide-react';

import { Tooltip } from '@/ui/primitives/Tooltip';
import { lookFavoriteLabel } from './lookListCopy';

/** The look's own button fills the cell up to its action. */
export const LOOK_CELL_BUTTON_CLASS =
  'focus-ring mo-press h-full min-w-0 flex-1 truncate rounded pl-2 pr-1 text-left text-[12px] font-medium text-primary transition-colors duration-150 ease-pro';

export const LOOK_CELL_ACTION_CLASS =
  'focus-ring grid h-full w-6 shrink-0 place-items-center rounded text-muted transition-[color,opacity] duration-150 ease-pro hover:text-primary focus-visible:opacity-100 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:opacity-100';

/** At rest a cell is only its name; its action appears with the pointer or the keyboard, in room that is always kept for it. */
export const LOOK_CELL_ACTION_HIDDEN_CLASS = 'opacity-0 group-hover/look:opacity-100 group-focus-within/look:opacity-100';

export function LookCell({ children, previewing }: { readonly children: ReactNode; readonly previewing: boolean }) {
  return (
    <div className={clsx(
      'group/look flex h-7 min-w-0 items-center rounded transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11',
      previewing ? 'bg-accent-surface-strong' : 'bg-button-fill hover:bg-button-fill-hover',
    )} data-look-cell="true">
      {children}
    </div>
  );
}

interface LookFavoriteButtonProps {
  readonly favorite: boolean;
  readonly label: string;
  readonly onToggle: () => void;
  readonly tabbable: boolean;
}

export function LookFavoriteButton({ favorite, label, onToggle, tabbable }: LookFavoriteButtonProps) {
  const name = lookFavoriteLabel(label, favorite);
  return (
    <Tooltip content={name} side="bottom">
      <button aria-label={name} className={clsx(LOOK_CELL_ACTION_CLASS, !favorite && LOOK_CELL_ACTION_HIDDEN_CLASS)}
        data-look-favorite="true" onClick={onToggle} tabIndex={tabbable ? 0 : -1} type="button">
        <Star aria-hidden="true" className={clsx('h-3.5 w-3.5', favorite && 'fill-current')} />
      </button>
    </Tooltip>
  );
}
