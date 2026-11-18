import { useId, useRef, type RefObject } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronRight, MoreHorizontal } from 'lucide-react';

import type { ProjectColorTag } from '@/lib/library/types';

import { ProjectColorSubmenu } from './ProjectColorSubmenu';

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
  onSelect: () => void;
}

interface ProjectOptionsMenuProps {
  actions: readonly ProjectOptionsAction[];
  colorTag: ProjectColorTag | null | undefined;
  onColor: (colorTag: ProjectColorTag | null) => void;
  onRename: () => void;
  onDelete: () => void;
  onOpenChange?: (open: boolean) => void;
  /** Focus returns here after a dialog an action opened (the archive dialog reads it). */
  triggerRef: RefObject<HTMLButtonElement>;
}

const ITEM = 'focus-ring flex min-h-8 cursor-default select-none items-center rounded px-2 py-1.5 text-secondary outline-none data-[highlighted]:bg-hover data-[highlighted]:text-primary aria-disabled:opacity-60 [@media(pointer:coarse)]:min-h-11';

/**
 * The project page's one **Project options** menu: secondary actions (archive, add the open
 * document, add files or a folder, export) alongside rename, the colour label and deletion while
 * primary photo import remains visible on the project header. Every action keeps the accessible
 * name and `data-*` hook it had as a button. A refused action stays focusable with `aria-disabled`,
 * so its name (which states the reason) is still reachable by keyboard; choosing it does nothing.
 * Rename hands focus to the title field once the menu has closed.
 */
export function ProjectOptionsMenu({ actions, colorTag, onColor, onRename, onDelete, onOpenChange, triggerRef }: ProjectOptionsMenuProps) {
  const renameRequestedRef = useRef(false);
  const detailIdPrefix = useId();

  return (
    <DropdownMenu.Root modal={false} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>
        <button
          aria-label="Project options"
          className="focus-ring inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded border border-border bg-input px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:min-h-11"
          data-project-options-trigger="true"
          ref={triggerRef}
          type="button"
        >
          <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
          Options
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          className="z-50 min-w-[240px] max-w-[320px] rounded border border-border bg-panel-raised p-1 text-[12px] shadow-xl shadow-black/30"
          onCloseAutoFocus={(event) => {
            if (!renameRequestedRef.current) return;
            renameRequestedRef.current = false;
            event.preventDefault();
            onRename();
          }}
          sideOffset={4}
        >
          {actions.map((action) => (
            <DropdownMenu.Item
              aria-disabled={action.refused ? true : undefined}
              // The name is the label alone, as it was on the button; the detail line is the description.
              aria-describedby={action.detail ? detailIdPrefix + action.key : undefined}
              aria-label={action.ariaLabel ?? action.label}
              className={ITEM}
              key={action.key}
              onSelect={(event) => {
                if (action.refused) {
                  event.preventDefault();
                  return;
                }
                action.onSelect();
              }}
              {...{ [action.dataAttribute]: 'true' }}
            >
              <span>
                <span className="block text-primary">{action.label}</span>
                {action.detail ? <span className="block text-[11px] text-secondary" id={detailIdPrefix + action.key}>{action.detail}</span> : null}
              </span>
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item className={ITEM} onSelect={() => { renameRequestedRef.current = true; }}>
            Rename Project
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
              Color Label
              <ChevronRight aria-hidden="true" className="ml-auto h-3.5 w-3.5" />
            </>}
            triggerClassName={ITEM}
          />
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item
            // The name the delete control has always had; the label adds the ellipsis for its confirmation.
            aria-label="Delete project"
            className={ITEM}
            data-project-detail-delete="true"
            onSelect={onDelete}
          >
            Delete Project…
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
