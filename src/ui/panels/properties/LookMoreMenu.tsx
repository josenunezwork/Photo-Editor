import { useRef } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { clsx } from 'clsx';
import { Copy, MoreHorizontal, Star } from 'lucide-react';

import { Pencil } from '@/ui/icons/toolIcons';
import { Trash2 } from '@/ui/icons/startupIcons';
import { MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DANGER_CLASS, MENU_ROW_ICON_CLASS, MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS } from '@/ui/primitives/menuStyles';
import { LOOK_CELL_ACTION_CLASS, LOOK_CELL_ACTION_HIDDEN_CLASS } from './LookCell';
import { LOOK_LIST_COPY, lookFavoriteMenuLabel, lookMoreLabel } from './lookListCopy';

export type LookMenuAction = 'favorite' | 'rename' | 'duplicate' | 'delete';

interface LookMoreMenuProps {
  readonly favorite: boolean;
  readonly label: string;
  readonly onAction: (action: LookMenuAction) => void;
  readonly tabbable: boolean;
}

const ROW_CLASS = `${MENU_ROW_CLASS} ${MENU_ROW_ICON_CLASS}`;
const ICON_CLASS = 'h-3.5 w-3.5 shrink-0';

/** What a person can do with a look they saved. */
export function LookMoreMenu({ favorite, label, onAction, tabbable }: LookMoreMenuProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pendingRef = useRef<LookMenuAction | null>(null);
  const row = (action: LookMenuAction, text: string, Icon: typeof Star, className = ROW_CLASS) => (
    <DropdownMenu.Item className={className} onSelect={() => { pendingRef.current = action; }}>
      <Icon aria-hidden="true" className={ICON_CLASS} />
      <span>{text}</span>
    </DropdownMenu.Item>
  );

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button aria-label={lookMoreLabel(label)}
          className={clsx(LOOK_CELL_ACTION_CLASS, LOOK_CELL_ACTION_HIDDEN_CLASS, 'data-[state=open]:opacity-100')}
          data-look-more="true" ref={triggerRef} tabIndex={tabbable ? 0 : -1} type="button">
          <MoreHorizontal aria-hidden="true" className={ICON_CLASS} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" {...MENU_PLACEMENT} className={'min-w-[180px] ' + MENU_SURFACE_CLASS}
          data-gimpshop-focus-layer="true" sideOffset={4}
          onCloseAutoFocus={(event) => {
            const action = pendingRef.current;
            pendingRef.current = null;
            if (!action) return;
            // Each action seats focus itself; it runs once the menu has let go, with the trigger as the place to come back to.
            event.preventDefault();
            triggerRef.current?.focus({ preventScroll: true });
            onAction(action);
          }}>
          {row('favorite', lookFavoriteMenuLabel(favorite), Star)}
          {row('rename', LOOK_LIST_COPY.rename, Pencil)}
          {row('duplicate', LOOK_LIST_COPY.duplicate, Copy)}
          <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
          {row('delete', LOOK_LIST_COPY.delete, Trash2, `${MENU_ROW_DANGER_CLASS} ${MENU_ROW_ICON_CLASS}`)}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
