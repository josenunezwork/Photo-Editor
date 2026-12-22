import { useLayoutEffect, useRef, type ReactNode } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronRight, MoreHorizontal } from 'lucide-react';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROJECT_GRID_COPY } from '@/ui/projects/projectGridCopy';
import { refusedProjectControlName } from '@/ui/projects/refusedProjectControlCopy';
import { Tooltip } from '@/ui/primitives';
import { BUTTON_ICON } from '@/ui/primitives/buttonStyles';
import type { ProductFamilyGroup } from './productFamilies';
import { PRODUCT_FAMILY_COPY as COPY } from './productFamilyCopy';

export const PRODUCT_NAME_MAX_CHARS = 120;

const MENU_CONTENT = 'z-50 min-w-[200px] max-w-[280px] rounded-floating border border-border bg-elevated p-1 text-[12px] text-primary [box-shadow:var(--shadow-dialog)]';
const STATE_ORDER = ['needs-check', 'ready', 'kept', 'fixed', 'held'] as const satisfies readonly Exclude<ProjectPhotoResolvedLookState, 'none'>[];

/** "Needs you 2 · Ready 5", or an empty string before any look ran. */
export function productGroupStates(
  photos: readonly LibraryDocumentRef[],
  lookStates: ReadonlyMap<string, ProjectPhotoResolvedLookState> | undefined,
): string {
  if (!lookStates) return '';
  const counts = new Map<string, number>();
  for (const photo of photos) {
    const state = lookStates.get(photo.id) ?? 'none';
    counts.set(state, (counts.get(state) ?? 0) + 1);
  }
  return STATE_ORDER.filter(state => counts.has(state))
    .map(state => `${PROJECT_GRID_COPY.lookStates[state]} ${counts.get(state)!.toString()}`).join(' · ');
}

export function ProductGroupToggle({ label, collapsed, onToggle }: { label: string; collapsed: boolean; onToggle: () => void }) {
  return (
    <Tooltip content={collapsed ? COPY.expand : COPY.collapse} side="top">
      <button aria-expanded={!collapsed} aria-label={COPY.photosIn(label)} className={BUTTON_ICON} data-product-group-toggle="" onClick={onToggle} type="button">
        <ChevronRight aria-hidden="true"
          className={`h-3.5 w-3.5 transition-transform duration-150 ease-pro motion-reduce:transition-none ${collapsed ? '' : 'rotate-90'}`} />
      </button>
    </Tooltip>
  );
}

/** The product's name, renamed where it stands: Enter or leaving the field saves, Esc puts the old name back. */
export function ProductGroupName({ label, editing, refusal, onEdit, onRename, onDone }: {
  label: string;
  editing: boolean;
  refusal: string | null;
  onEdit: () => void;
  onRename: (name: string) => void;
  onDone: () => void;
}) {
  const input = useRef<HTMLInputElement | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const refocus = useRef(false);
  /** Removing a focused field can blur it, which must not save a second time or after Esc. */
  const settled = useRef(false);
  useLayoutEffect(() => {
    if (editing) {
      settled.current = false;
      input.current?.focus();
      input.current?.select();
    } else if (refocus.current) {
      refocus.current = false;
      button.current?.focus({ preventScroll: true });
    }
  }, [editing]);

  const finish = (save: boolean) => {
    if (settled.current) return;
    settled.current = true;
    const name = (input.current?.value ?? '').trim();
    onDone();
    if (save && name && name !== label) onRename(name);
  };

  if (editing) {
    return (
      <input
        aria-label={COPY.nameField}
        className="focus-ring h-7 w-64 min-w-0 scroll-mb-32 scroll-mt-48 rounded border border-border bg-panel px-1.5 text-[13px] font-semibold text-primary"
        data-product-group-name-field=""
        defaultValue={label}
        maxLength={Math.max(PRODUCT_NAME_MAX_CHARS, label.length)}
        onBlur={() => finish(true)}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
          event.preventDefault();
          refocus.current = true;
          finish(event.key === 'Enter');
        }}
        ref={input}
        type="text"
      />
    );
  }
  return (
    <h3 className="min-w-0 text-[13px] font-semibold text-primary">
      <Tooltip content={refusal ?? COPY.rename} side="top">
        <button
          aria-disabled={refusal !== null || undefined}
          className="focus-ring block min-h-7 max-w-full cursor-text break-words rounded px-1 text-left transition-colors duration-150 ease-pro hover:bg-hover"
          data-product-group-name=""
          onClick={() => { if (refusal === null) onEdit(); }}
          onKeyDown={event => {
            if (event.key !== 'F2' || refusal !== null) return;
            event.preventDefault();
            event.stopPropagation();
            onEdit();
          }}
          ref={button}
          type="button"
        >
          {label}
        </button>
      </Tooltip>
    </h3>
  );
}

export function ProductGroupMenu({ family, others, refusal, itemClass, offerAutomatic, onRename, onMerge, onUngroup, onAutomatic }: {
  family: ProductFamilyGroup;
  others: readonly ProductFamilyGroup[];
  refusal: string | null;
  itemClass: string;
  /** Some photos were placed by hand and the header has no Group Automatically button of its own. */
  offerAutomatic: boolean;
  onRename: () => void;
  onMerge: (target: ProductFamilyGroup) => void;
  onUngroup: () => void;
  onAutomatic: () => void;
}) {
  const renaming = useRef(false);
  const item = (text: string, onSelect: () => void): ReactNode => (
    <DropdownMenu.Item className={itemClass} onSelect={onSelect}>{text}</DropdownMenu.Item>
  );
  const trigger = (
    <button
      aria-disabled={refusal !== null || undefined}
      aria-label={refusedProjectControlName(COPY.groupActions(family.label), refusal)}
      className={BUTTON_ICON}
      data-product-group-menu={family.id}
      type="button"
    >
      <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
    </button>
  );
  // A refused trigger stays focusable to say why, so it leaves the menu root, which would open it.
  if (refusal !== null) return <Tooltip content={refusal} side="top">{trigger}</Tooltip>;
  return (
    <DropdownMenu.Root modal={false}>
      <Tooltip content={COPY.groupActions(family.label)} side="top">
        <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      </Tooltip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" className={MENU_CONTENT} sideOffset={4}
          onCloseAutoFocus={event => {
            if (!renaming.current) return;
            renaming.current = false;
            // The name field takes focus; the trigger must not take it back and save the unchanged name.
            event.preventDefault();
            onRename();
          }}>
          {item(COPY.rename, () => { renaming.current = true; })}
          {others.length > 0 ? (
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger className={itemClass}>
                <span>{COPY.mergeInto}</span>
                <ChevronRight aria-hidden="true" className="ml-auto h-3.5 w-3.5 text-secondary" />
              </DropdownMenu.SubTrigger>
              <DropdownMenu.Portal>
                <DropdownMenu.SubContent className={`${MENU_CONTENT} max-h-64 overflow-y-auto`} sideOffset={4}>
                  {others.map(target => (
                    <DropdownMenu.Item className={`${itemClass} block truncate leading-5`} key={target.id} onSelect={() => onMerge(target)}>
                      {target.label}
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.SubContent>
              </DropdownMenu.Portal>
            </DropdownMenu.Sub>
          ) : null}
          <DropdownMenu.Separator className="my-1 h-px bg-hairline" />
          {offerAutomatic ? item(COPY.groupAutomatically, onAutomatic) : null}
          {item(COPY.ungroup, onUngroup)}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
