import { useId, useRef, useState } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { clsx } from 'clsx';
import { Copy, MoreHorizontal, RefreshCw, Star } from 'lucide-react';

import type { LookUpdateOption } from '@/lib/effect/lookUpdateSummary';
import { Pencil } from '@/ui/icons/toolIcons';
import { Trash2 } from '@/ui/icons/startupIcons';
import {
  CLOSING_ROW_PROPS,
  MENU_PLACEMENT,
  MENU_ROW_CLASS,
  MENU_ROW_DANGER_CLASS,
  MENU_ROW_DIM_CLASS,
  MENU_ROW_ICON_CLASS,
  MENU_ROW_STACKED_CLASS,
  MENU_SEPARATOR_CLASS,
  MENU_SURFACE_CLASS,
  REFUSED_ROW_PROPS,
} from '@/ui/primitives/menuStyles';
import { LOOK_CELL_ACTION_CLASS, LOOK_CELL_ACTION_HIDDEN_CLASS } from './LookCell';
import { LOOK_LIST_COPY, lookFavoriteMenuLabel, lookMoreLabel } from './lookListCopy';

export type LookMenuAction = 'update' | 'favorite' | 'rename' | 'duplicate' | 'delete';

interface LookMoreMenuProps {
  readonly favorite: boolean;
  readonly label: string;
  readonly onAction: (action: LookMenuAction) => void;
  /** True for a saved look; false for a built-in look (which offers Favorites and Duplicate only). */
  readonly saved: boolean;
  readonly tabbable: boolean;
  /** Lazily evaluates what Update with This Photo will change only while this saved look's menu is open. */
  readonly getUpdate?: () => LookUpdateOption;
}

const ROW_CLASS = `${MENU_ROW_CLASS} ${MENU_ROW_ICON_CLASS}`;
const UPDATE_ROW_CLASS = `${MENU_ROW_CLASS} ${MENU_ROW_STACKED_CLASS} py-1.5`;
const ICON_CLASS = 'h-3.5 w-3.5 shrink-0';

/** What a person can do with a look: saved looks can be updated, renamed, copied or deleted; built-in looks can be favorited or copied. */
export function LookMoreMenu({ favorite, getUpdate, label, onAction, saved, tabbable }: LookMoreMenuProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pendingRef = useRef<LookMenuAction | null>(null);
  const lastUpdateRef = useRef<LookUpdateOption | undefined>(undefined);
  if (open && saved) lastUpdateRef.current = getUpdate?.();
  const update = saved ? lastUpdateRef.current : undefined;
  const lineId = `${id}-update-line`;
  const scopeId = `${id}-update-scope`;
  const row = (action: LookMenuAction, text: string, Icon: typeof Star, className = ROW_CLASS) => (
    <DropdownMenu.Item {...CLOSING_ROW_PROPS} className={className} onSelect={() => { pendingRef.current = action; }}>
      <Icon aria-hidden="true" className={ICON_CLASS} />
      <span>{text}</span>
    </DropdownMenu.Item>
  );

  return (
    <DropdownMenu.Root onOpenChange={setOpen} open={open}>
      <DropdownMenu.Trigger asChild>
        <button aria-label={lookMoreLabel(label)}
          className={clsx(LOOK_CELL_ACTION_CLASS, LOOK_CELL_ACTION_HIDDEN_CLASS, 'data-[state=open]:opacity-100')}
          data-look-more="true" ref={triggerRef} tabIndex={tabbable ? 0 : -1} type="button">
          <MoreHorizontal aria-hidden="true" className={ICON_CLASS} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" {...MENU_PLACEMENT} className={(saved ? 'w-[276px] ' : 'min-w-[180px] ') + MENU_SURFACE_CLASS}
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
          {saved && update ? (
            <>
              <DropdownMenu.Item
                {...CLOSING_ROW_PROPS}
                {...(!update.enabled ? REFUSED_ROW_PROPS : {})}
                aria-describedby={update.enabled ? `${lineId} ${scopeId}` : lineId}
                aria-label={LOOK_LIST_COPY.update}
                className={UPDATE_ROW_CLASS}
                data-look-update="true"
                onSelect={(event) => {
                  if (!update.enabled) { event.preventDefault(); return; }
                  pendingRef.current = 'update';
                }}
              >
                <span className={`flex items-center gap-2 ${MENU_ROW_DIM_CLASS}`}>
                  <RefreshCw aria-hidden="true" className={ICON_CLASS} />
                  <span>{LOOK_LIST_COPY.update}</span>
                </span>
                <span className="pl-[22px] text-[11px] leading-4 text-secondary" id={lineId}>{update.line}</span>
              </DropdownMenu.Item>
              {update.enabled ? (
                <p className="pb-1 pl-[30px] pr-2 text-[11px] leading-4 text-muted [text-wrap:balance]" data-look-update-scope="true" id={scopeId}>
                  {LOOK_LIST_COPY.updateScopeNote}
                </p>
              ) : null}
              <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
            </>
          ) : null}
          {row('favorite', lookFavoriteMenuLabel(favorite), Star)}
          {saved ? row('rename', LOOK_LIST_COPY.rename, Pencil) : null}
          {row('duplicate', LOOK_LIST_COPY.duplicate, Copy)}
          {saved ? (
            <>
              <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
              {row('delete', LOOK_LIST_COPY.delete, Trash2, `${MENU_ROW_DANGER_CLASS} ${MENU_ROW_ICON_CLASS}`)}
            </>
          ) : null}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
