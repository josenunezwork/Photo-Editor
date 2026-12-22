import type { ReactNode } from 'react';
import * as ContextMenu from '@radix-ui/react-context-menu';
import { ChevronRight } from 'lucide-react';
import { MenuCheck, MenuKeys, MenuReasonTip } from '@/ui/primitives/menuParts';
import {
  MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DANGER_CLASS, MENU_ROW_DIM_ALL_CLASS, MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS,
  REFUSED_ROW_PROPS, SUBMENU_PLACEMENT,
} from '@/ui/primitives/menuStyles';
import { useSubmenu } from '@/ui/primitives/useSubmenu';
import { PROJECT_PLACEHOLDER_REFUSAL } from './refusedProjectControlCopy';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

const ITEM = `${MENU_ROW_CLASS} ${MENU_ROW_DIM_ALL_CLASS}`;
const CONTENT = 'min-w-40 ' + MENU_SURFACE_CLASS;

function Label({ marked, children }: { marked?: boolean; children: ReactNode }) {
  return <span className="flex min-w-0 items-center gap-2"><MenuCheck on={marked === true} />{children}{marked === true ? <span className="sr-only">, {COPY.menu.current}</span> : null}</span>;
}

/**
 * A photo's right-click menu. Each review action appears only when its handler is given, so a grid that backs
 * only Rename (the product families grid) keeps a one-item menu. Hints name keys the grid already handles.
 */
export function ProjectPhotoContextMenu({ children, disabled, many = false, canOpen = true, flag, rating, onRename, onInfo, onOpen, onFlag, onRate, onRemove, onOpenChange }: {
  children: ReactNode; disabled: boolean;
  /** The menu acts on a multi-photo selection, so Rename and Remove say Photos. */
  many?: boolean;
  /** False for a photo whose source is unavailable, which cannot open. */
  canOpen?: boolean;
  /** What the photo has now (null = none). Left out when unknown, such as a multi-photo selection: no marks, all enabled. */
  flag?: 'pick' | 'reject' | null;
  rating?: number | null;
  onRename: () => void;
  /** Facts about one photo, so a multi-photo selection has no such row. */
  onInfo?: () => void;
  onOpen?: () => void;
  onFlag?: (value: 'pick' | 'reject' | null) => void;
  /** Null clears the rating. */
  onRate?: (value: number | null) => void;
  onRemove?: () => void;
  onOpenChange?: (open: boolean) => void;
}) {
  const submenu = useSubmenu();
  // Every row starts at one edge: rows without a tick keep its column while the menu has rows that can carry one.
  const ticks = Boolean(onFlag || onRate);
  const name = (label: string) => ticks ? <Label>{label}</Label> : label;
  const openRefusal = canOpen ? null : PROJECT_PLACEHOLDER_REFUSAL;
  const clearRefusal = flag === null ? COPY.menu.noFlag : null;
  return <ContextMenu.Root onOpenChange={onOpenChange}>
    <ContextMenu.Trigger asChild disabled={disabled}>{children}</ContextMenu.Trigger>
    <ContextMenu.Portal>
      <ContextMenu.Content {...MENU_PLACEMENT} className={CONTENT} data-project-photo-menu="">
        {onOpen ? <>
          <MenuReasonTip reason={openRefusal}><ContextMenu.Item disabled={disabled} className={ITEM}
            aria-label={openRefusal ? `${COPY.menu.open}, unavailable: ${openRefusal}` : undefined}
            onSelect={event => { if (openRefusal) event.preventDefault(); else onOpen(); }}
            {...(openRefusal ? REFUSED_ROW_PROPS : {})}>{name(COPY.menu.open)}<MenuKeys keys="Enter" /></ContextMenu.Item></MenuReasonTip>
          <ContextMenu.Separator className={MENU_SEPARATOR_CLASS} />
        </> : null}
        {onFlag ? <>
          <ContextMenu.Item disabled={disabled} onSelect={() => onFlag('pick')} className={ITEM}><Label marked={flag === 'pick'}>{COPY.menu.pick}</Label><MenuKeys keys="P" /></ContextMenu.Item>
          <ContextMenu.Item disabled={disabled} onSelect={() => onFlag('reject')} className={ITEM}><Label marked={flag === 'reject'}>{COPY.menu.reject}</Label><MenuKeys keys="X" /></ContextMenu.Item>
          <MenuReasonTip reason={clearRefusal}><ContextMenu.Item disabled={disabled} className={ITEM}
            aria-label={clearRefusal ? `${COPY.menu.clearFlag}, unavailable: ${clearRefusal}` : undefined}
            onSelect={event => { if (clearRefusal) event.preventDefault(); else onFlag(null); }}
            {...(clearRefusal ? REFUSED_ROW_PROPS : {})}>{name(COPY.menu.clearFlag)}<MenuKeys keys="U" /></ContextMenu.Item></MenuReasonTip>
        </> : null}
        {onRate ? <ContextMenu.Sub {...submenu.rootProps}>
          <ContextMenu.SubTrigger disabled={disabled} className={ITEM}>
            {name(COPY.menu.rating + (typeof rating === 'number' && rating > 0 ? COPY.menu.ratingNow(rating) : ''))}<ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
          </ContextMenu.SubTrigger>
          <ContextMenu.Portal>
            <ContextMenu.SubContent {...SUBMENU_PLACEMENT} {...submenu.contentProps} className={CONTENT}>
              <ContextMenu.Item disabled={disabled} onSelect={() => onRate(null)} className={ITEM}><Label marked={rating === null || rating === 0}>{COPY.menu.noRating}</Label><MenuKeys keys="0" /></ContextMenu.Item>
              {[1, 2, 3, 4, 5].map(value => <ContextMenu.Item key={value} disabled={disabled} onSelect={() => onRate(value)} className={ITEM}>
                <Label marked={rating === value}>{COPY.menu.stars(value)}</Label><MenuKeys keys={value.toString()} />
              </ContextMenu.Item>)}
            </ContextMenu.SubContent>
          </ContextMenu.Portal>
        </ContextMenu.Sub> : null}
        {onFlag || onRate ? <ContextMenu.Separator className={MENU_SEPARATOR_CLASS} /> : null}
        <ContextMenu.Item disabled={disabled} onSelect={() => onRename()} className={ITEM}>
          {name(many ? COPY.renameMenu : COPY.renameMenuOne)}<MenuKeys keys="F2" />
        </ContextMenu.Item>
        {onInfo && !many ? <ContextMenu.Item disabled={disabled} onSelect={() => onInfo()} className={ITEM}>{name(COPY.menu.info)}<MenuKeys keys="I" /></ContextMenu.Item> : null}
        {onRemove ? <>
          <ContextMenu.Separator className={MENU_SEPARATOR_CLASS} />
          <ContextMenu.Item disabled={disabled} onSelect={() => onRemove()} className={`${MENU_ROW_DANGER_CLASS} ${MENU_ROW_DIM_ALL_CLASS}`} data-tone="danger">{name(COPY.menu.remove)}</ContextMenu.Item>
        </> : null}
      </ContextMenu.Content>
    </ContextMenu.Portal>
  </ContextMenu.Root>;
}
