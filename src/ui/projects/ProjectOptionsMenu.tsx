import { Fragment, useId, useRef, type RefObject } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Archive, ArrowRight, ChevronRight, Copy, Download, FilePlus2, FolderOpen, FolderPlus, History, ImagePlus, LayoutGrid, ListChecks, MoreHorizontal, Workflow, Palette, Play, Repeat, ScanSearch, SwatchBook, Terminal, type LucideIcon, Send } from 'lucide-react';
import { ShopReady } from '@/ui/icons/glyphs/place';
import { CalendarClock } from '@/ui/icons/moreIcons';
import { Trash2 } from '@/ui/icons/startupIcons';
import { Pencil } from '@/ui/icons/toolIcons';

import type { ProjectColorTag } from '@/lib/library/types';

import { Tooltip } from '@/ui/primitives';
import {
  MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DANGER_CLASS, MENU_ROW_DIM_ALL_CLASS, MENU_ROW_ICON_CLASS, MENU_SEPARATOR_CLASS,
  MENU_SURFACE_CLASS, REFUSED_ROW_PROPS,
} from '@/ui/primitives/menuStyles';

import { PROJECT_CARD_COPY } from './projectCardCopy';
import { ProjectColorSubmenu } from './ProjectColorSubmenu';
import { PROJECT_LIFECYCLE_COPY } from './projectLifecycleCopy';
import { PROJECT_HEADER_GHOST_ICON } from './projectToolbarStyles';

/** One secondary project action. A `refusal` keeps it focusable and names why it cannot run. */
export interface ProjectOptionsAction {
  key: string;
  label: string;
  /** The accessible name when it differs from the label (for example, a refused action's reason). */
  ariaLabel?: string;
  /** One line under the label: what it does, or why it cannot run now. */
  detail?: string;
  refused?: boolean;
  dataAttribute: string;
  /** A hairline above this item starts a group. */
  separatorBefore?: boolean;
  /** Runs once the menu has closed and given focus back to ⋯, so a popover it opens keeps focus (as Rename does). */
  runsAfterClose?: boolean;
  onSelect: () => void;
}

interface ProjectOptionsMenuProps {
  actions: readonly ProjectOptionsAction[];
  /** Archive Project, shown in the last group beside Delete: the two ways to put a project away. */
  archive?: ProjectOptionsAction;
  colorTag: ProjectColorTag | null | undefined;
  onColor: (colorTag: ProjectColorTag | null) => void;
  onRename: () => void;
  onDelete: () => void;
  onOpenChange?: (open: boolean) => void;
  /** Focus returns here after a dialog an action opened (the archive dialog reads it). */
  triggerRef: RefObject<HTMLButtonElement>;
}

/** 28 px rows, as on the hub card's menu. */
const ITEM = `${MENU_ROW_CLASS} ${MENU_ROW_ICON_CLASS} ${MENU_ROW_DIM_ALL_CLASS}`;
const DANGER_ITEM = `${MENU_ROW_DANGER_CLASS} ${MENU_ROW_ICON_CLASS}`;
const ICON = 'h-3.5 w-3.5 shrink-0';

/** The 14 px icon column: every action the project page offers has a glyph; any other keeps the column empty so labels align. */
const ACTION_ICONS: Record<string, LucideIcon> = {
  'continue-project': ArrowRight, 'archive-project': Archive, 'add-current': ImagePlus, 'add-files': FilePlus2,
  'add-folder': FolderPlus, export: Download, 'export-photos': Download, 'saved-context': History,
  'match-product-list': ListChecks, 'find-duplicates': Copy, 'check-consistency': ScanSearch, 'shop-ready': ShopReady, destinations: Send, 'run-recipe': Play, 'run-automation': Workflow, 'recipe-history': Repeat, 'brand-kits': SwatchBook,
  // The same glyphs their dialogs lead with.
  'save-template': LayoutGrid, 'duplicate-setup': Copy,
  'command-line-copy': Terminal, 'command-line-results': FolderOpen, 'watch-folder': FolderOpen, 'schedule-run': CalendarClock,
};

function IconSlot({ icon: Icon }: { icon?: LucideIcon }) {
  return Icon ? <Icon aria-hidden="true" className={ICON} /> : <span aria-hidden="true" className={ICON} />;
}

/**
 * The project page's one **Project options** menu: secondary actions (archive, add the open
 * document, add files or a folder, export) alongside rename, the colour label and deletion while
 * primary photo import remains visible on the project header. Every action keeps the accessible
 * name and `data-*` hook it had as a button. A refused action stays focusable with `aria-disabled`,
 * so its name (which states the reason) is still reachable by keyboard; choosing it does nothing.
 * Rename hands focus to the title field once the menu has closed.
 */
export function ProjectOptionsMenu({ actions, archive, colorTag, onColor, onRename, onDelete, onOpenChange, triggerRef }: ProjectOptionsMenuProps) {
  const renameRequestedRef = useRef(false);
  const afterCloseRef = useRef<ProjectOptionsAction | null>(null);
  const detailIdPrefix = useId();

  const renderAction = (action: ProjectOptionsAction) => {
    const item = (
      <DropdownMenu.Item
        // The name is the label alone, as it was on the button; the description is announced after it.
        aria-describedby={action.detail ? detailIdPrefix + action.key : undefined}
        aria-label={action.ariaLabel ?? action.label}
        className={ITEM}
        key={action.key}
        onSelect={(event) => {
          if (action.refused) {
            event.preventDefault();
            return;
          }
          if (action.runsAfterClose) afterCloseRef.current = action;
          else action.onSelect();
        }}
        {...(action.refused ? REFUSED_ROW_PROPS : {})}
        {...{ [action.dataAttribute]: 'true' }}
      >
        <IconSlot icon={ACTION_ICONS[action.key]} />
        <span className="min-w-0 truncate">{action.label}</span>
        {action.detail ? <span className="sr-only" id={detailIdPrefix + action.key}>{action.detail}</span> : null}
      </DropdownMenu.Item>
    );
    // The description shows as a tooltip, so every row is one line and the list keeps its rhythm. It sits round the row:
    // on the row itself it would take the focus event from the menu, which then marks no row under the pointer.
    const row = action.detail ? <Tooltip content={action.detail} key={action.key} side="left"><div role="none">{item}</div></Tooltip> : item;
    return action.separatorBefore
      ? <Fragment key={action.key}><DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />{row}</Fragment>
      : row;
  };

  return (
    <DropdownMenu.Root modal={false} onOpenChange={onOpenChange}>
      <Tooltip content="Project options" side="bottom">
        <DropdownMenu.Trigger asChild>
          <button
            aria-label="Project options"
            className={PROJECT_HEADER_GHOST_ICON}
            data-project-options-trigger="true"
            ref={triggerRef}
            type="button"
          >
            <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
          </button>
        </DropdownMenu.Trigger>
      </Tooltip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          {...MENU_PLACEMENT}
          className={'min-w-[240px] ' + MENU_SURFACE_CLASS}
          onCloseAutoFocus={(event) => {
            const afterClose = afterCloseRef.current;
            afterCloseRef.current = null;
            if (afterClose) { afterClose.onSelect(); return; }
            if (!renameRequestedRef.current) return;
            renameRequestedRef.current = false;
            event.preventDefault();
            onRename();
          }}
          sideOffset={4}
        >
          {actions.map(renderAction)}
          <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
          <DropdownMenu.Item className={ITEM} onSelect={() => { renameRequestedRef.current = true; }}>
            <IconSlot icon={Pencil} />
            {PROJECT_CARD_COPY.renameAction}
          </DropdownMenu.Item>
          <ProjectColorSubmenu
            colorTag={colorTag}
            // The names and hooks the page's swatch row had: "Set project color red" … "Set project color none".
            itemAttributes={(tag) => tag
              ? { 'aria-label': `Set project color ${tag}`, 'data-project-color': tag }
              : { 'aria-label': 'Set project color none', 'data-project-color-none': 'true' }}
            itemClassName={ITEM}
            onColor={onColor}
            trigger={<>
              <IconSlot icon={Palette} />
              {PROJECT_CARD_COPY.colorLabel}
              <ChevronRight aria-hidden="true" className="ml-auto h-3.5 w-3.5" />
            </>}
            triggerClassName={ITEM}
          />
          <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
          {archive ? renderAction(archive) : null}
          <DropdownMenu.Item
            className={DANGER_ITEM}
            data-project-detail-delete="true"
            onSelect={onDelete}
          >
            <IconSlot icon={Trash2} />
            {PROJECT_LIFECYCLE_COPY.deleteProject}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
