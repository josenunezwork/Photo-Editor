import { useRef, useState, type ReactNode, type RefObject } from 'react';
import * as ContextMenu from '@radix-ui/react-context-menu';
import { ChevronRight } from 'lucide-react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { MenuCheck, MenuKeys, MenuReasonTip } from '@/ui/primitives/menuParts';
import {
  MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DANGER_CLASS, MENU_ROW_DIM_ALL_CLASS, MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS,
  REFUSED_ROW_PROPS, SUBMENU_PLACEMENT,
} from '@/ui/primitives/menuStyles';
import { useSubmenu } from '@/ui/primitives/useSubmenu';
import { documentFlag, documentRating } from './browserModel';
import type { ProjectGridTileHost } from './ProjectGridTile';
import type { ProjectMenuMarks } from './projectMenuMarks';
import { PROJECT_PLACEHOLDER_REFUSAL } from './refusedProjectControlCopy';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

const ITEM = `${MENU_ROW_CLASS} ${MENU_ROW_DIM_ALL_CLASS}`;
const CONTENT = 'min-w-40 ' + MENU_SURFACE_CLASS;

/** Where the photo, or the selection it is part of, can go in By Product. */
export interface PhotoMoveMenu {
  readonly label: string;
  readonly rows: readonly {
    readonly key: string;
    readonly label: string;
    readonly keys?: string;
    /** Runs once the menu is gone, because what it opens takes focus. */
    readonly afterClose?: boolean;
    readonly run: () => void;
  }[];
}

function Label({ marked, children }: { marked?: boolean; children: ReactNode }) {
  return <span className="flex min-w-0 items-center gap-2"><MenuCheck on={marked === true} />{children}{marked === true ? <span className="sr-only">, {COPY.menu.current}</span> : null}</span>;
}

/**
 * A photo's right-click menu. Each review action appears only when its handler is given. Hints name keys the grid
 * already handles.
 */
export function ProjectPhotoContextMenu({ children, disabled, many = false, canOpen = true, flag, rating, onRename, onInfo, onOpen, onQuickLook, onFlag, onRate, onRemove, moves = null, quickLookKey = true, onOpenChange }: {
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
  onQuickLook?: () => void;
  onFlag?: (value: 'pick' | 'reject' | null) => void;
  /** Null clears the rating. */
  onRate?: (value: number | null) => void;
  onRemove?: () => void;
  moves?: PhotoMoveMenu | null;
  /** False while photos are being ticked: Space ticks one then, and opens no Quick Look. */
  quickLookKey?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const submenu = useSubmenu();
  const moveSubmenu = useSubmenu();
  const afterClose = useRef<(() => void) | null>(null);
  // Every row starts at one edge: rows without a tick keep its column while the menu has rows that can carry one.
  const ticks = Boolean(onFlag || onRate);
  const name = (label: string) => ticks ? <Label>{label}</Label> : label;
  const openRefusal = canOpen ? null : PROJECT_PLACEHOLDER_REFUSAL;
  const clearRefusal = flag === null ? COPY.menu.noFlag : null;
  return <ContextMenu.Root onOpenChange={onOpenChange}>
    <ContextMenu.Trigger asChild disabled={disabled}>{children}</ContextMenu.Trigger>
    <ContextMenu.Portal>
      <ContextMenu.Content {...MENU_PLACEMENT} className={CONTENT} data-project-photo-menu=""
        onCloseAutoFocus={event => {
          // Opened once the menu is gone: the closing menu would take focus back behind the dialog.
          const run = afterClose.current;
          if (!run) return;
          afterClose.current = null;
          event.preventDefault();
          run();
        }}>
        {onOpen ? <>
          <MenuReasonTip reason={openRefusal}><ContextMenu.Item disabled={disabled} className={ITEM}
            aria-label={openRefusal ? `${COPY.menu.open}, unavailable: ${openRefusal}` : undefined}
            onSelect={event => { if (openRefusal) event.preventDefault(); else onOpen(); }}
            {...(openRefusal ? REFUSED_ROW_PROPS : {})}>{name(COPY.menu.open)}<MenuKeys keys="Enter" /></ContextMenu.Item></MenuReasonTip>
          {onQuickLook ? <ContextMenu.Item disabled={disabled} onSelect={() => { afterClose.current = onQuickLook; }} className={ITEM}>{name(COPY.quickLook)}{quickLookKey ? <MenuKeys keys="Space" /> : null}</ContextMenu.Item> : null}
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
        {moves ? <>
          <ContextMenu.Separator className={MENU_SEPARATOR_CLASS} />
          <ContextMenu.Sub {...moveSubmenu.rootProps}>
            <ContextMenu.SubTrigger disabled={disabled} className={ITEM} data-project-photo-move="">
              {name(moves.label)}<ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
            </ContextMenu.SubTrigger>
            <ContextMenu.Portal>
              <ContextMenu.SubContent {...SUBMENU_PLACEMENT} {...moveSubmenu.contentProps} className={CONTENT}>
                {moves.rows.map(row => <ContextMenu.Item key={row.key} disabled={disabled} className={ITEM}
                  onSelect={() => { if (row.afterClose) afterClose.current = row.run; else row.run(); }}>
                  <span className="min-w-0 truncate">{row.label}</span>{row.keys ? <MenuKeys keys={row.keys} /> : null}
                </ContextMenu.Item>)}
              </ContextMenu.SubContent>
            </ContextMenu.Portal>
          </ContextMenu.Sub>
        </> : null}
        {onRemove ? <>
          <ContextMenu.Separator className={MENU_SEPARATOR_CLASS} />
          <ContextMenu.Item disabled={disabled} onSelect={() => onRemove()} className={`${MENU_ROW_DANGER_CLASS} ${MENU_ROW_DIM_ALL_CLASS}`} data-tone="danger">{name(COPY.menu.remove)}<MenuKeys keys="Backspace" /></ContextMenu.Item>
        </> : null}
      </ContextMenu.Content>
    </ContextMenu.Portal>
  </ContextMenu.Root>;
}

export type ProjectPhotoMenuHost = Pick<ProjectGridTileHost,
  'open' | 'selecting' | 'menuTargets' | 'menuMarks' | 'flagFromMenu' | 'rateFromMenu' | 'renameFromMenu' | 'info' | 'quickLook' | 'removeFromMenu'>;

/** The right-click menu of a photo on the project page, the same in the plain grid and in By Product. */
export function ProjectPhotoHostMenu({ host, photo, working, opener, moves, children }: {
  host: RefObject<ProjectPhotoMenuHost>;
  photo: LibraryDocumentRef;
  working: boolean;
  /** The photo's own button, which takes focus back from the editor or the remove question. */
  opener: () => HTMLButtonElement | null;
  /** Read as the menu opens, so a change of products redraws no tile. */
  moves?: () => PhotoMoveMenu | null;
  children: ReactNode;
}) {
  const [moveMenu, setMoveMenu] = useState<PhotoMoveMenu | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [many, setMany] = useState(false);
  // Read as the menu opens: the selection's shared marks, which the rows tick.
  const [marks, setMarks] = useState<ProjectMenuMarks>({ flag: null, rating: null });
  return <ProjectPhotoContextMenu disabled={working} many={many} canOpen={photo.source.kind !== 'placeholder'}
    flag={marks.flag} rating={marks.rating} moves={moveMenu} quickLookKey={!selecting}
    onOpenChange={open => {
      if (!open) return;
      const several = (host.current?.menuTargets(photo) ?? 1) > 1;
      setMany(several);
      setMoveMenu(moves?.() ?? null);
      setSelecting(host.current?.selecting?.() === true);
      // Without a host answer, one photo reads its own marks and a selection ticks nothing.
      setMarks(host.current?.menuMarks?.(photo)
        ?? (several ? { flag: undefined, rating: undefined } : { flag: documentFlag(photo), rating: documentRating(photo) }));
    }}
    onOpen={() => { const button = opener(); if (button) host.current?.open(photo, button, true); }}
    onQuickLook={() => host.current?.quickLook(photo)}
    onFlag={value => host.current?.flagFromMenu(photo, value)}
    onRate={value => host.current?.rateFromMenu(photo, value)}
    onRename={() => host.current?.renameFromMenu(photo)}
    onInfo={() => host.current?.info(photo)}
    onRemove={() => host.current?.removeFromMenu(photo, opener())}>
    {children}
  </ProjectPhotoContextMenu>;
}
