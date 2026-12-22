import { useState, type ReactNode } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown } from 'lucide-react';
import { MenuCheck } from '@/ui/primitives/menuParts';
import { MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DIM_CLASS, MENU_ROW_STACKED_CLASS, MENU_SURFACE_CLASS, REFUSED_ROW_PROPS } from '@/ui/primitives/menuStyles';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import { GHOST } from '@/ui/projects/projectButtonStyles';

/** Review chrome recipes (W1-1): ghost actions for toolbars and the footer, and a segmented strip of section links. */
export const REVIEW_SEGMENTS = 'control-segmented inline-flex gap-0.5 rounded bg-control-fill p-0.5';
export const REVIEW_SEGMENT = 'focus-ring control-segment inline-flex h-6 items-center whitespace-nowrap rounded-[6px] px-2.5 text-[12px] font-medium tabular-nums text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary aria-[current=location]:bg-elevated aria-[current=location]:text-primary aria-[current=location]:shadow-[0_1px_2px_rgba(0,0,0,0.2),0_0_0_0.5px_rgba(0,0,0,0.1)]';

const ITEM = `${MENU_ROW_CLASS} ${MENU_ROW_STACKED_CLASS}`;

export interface ProjectMethodReviewMoreItem {
  readonly key: string;
  readonly label: string;
  /** A Meta line under the label; it also describes the item. */
  readonly help?: string;
  readonly disabled?: boolean;
  /** Why the item is disabled: replaces `help` as the Meta line (and the description) while `disabled` is true. */
  readonly disabledReason?: string;
  /** Present for an on/off item: renders as a checkbox item with a check mark when on. */
  readonly checked?: boolean;
  readonly hook: Readonly<Record<`data-${string}`, string>>;
  readonly onSelect: () => void;
}

/** The footer's one overflow menu: the occasional Review actions, so the footer stays one row. */
export function ProjectMethodReviewMoreMenu({ items }: { readonly items: readonly ProjectMethodReviewMoreItem[] }): ReactNode {
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  const ticks = items.some(item => item.checked !== undefined);
  return <DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
    <DropdownMenu.Trigger asChild>
      <button aria-label={REVIEW_COPY.moreLabel} className={GHOST} data-project-method-review-more="true" type="button">{REVIEW_COPY.more}<ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-muted" /></button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content align="end" {...MENU_PLACEMENT} className={'min-w-[220px] ' + MENU_SURFACE_CLASS} side="top" sideOffset={6}>
        {items.map(item => {
          const line = item.disabled && item.disabledReason ? item.disabledReason : item.help;
          const helpId = line ? `method-review-more-${item.key}-help` : undefined;
          const help = line ? <span className={`text-[11px] text-secondary${ticks ? ' pl-[22px]' : ''}`} id={helpId}>{line}</span> : null;
          const label = <span className={`flex items-center gap-2 ${MENU_ROW_DIM_CLASS}`}>{ticks ? <MenuCheck on={item.checked === true} /> : null}{item.label}</span>;
          // A disabled row that says why stays in the arrow keys, so the reason is read there too.
          const refused = Boolean(item.disabled && item.disabledReason);
          const row = {
            ...item.hook, 'aria-describedby': helpId, 'aria-label': line ? item.label : undefined, className: ITEM, disabled: item.disabled && !refused,
            onSelect: (event: Event) => { if (refused) event.preventDefault(); else item.onSelect(); },
            ...(refused ? REFUSED_ROW_PROPS : {}),
          };
          if (item.checked !== undefined) {
            return <DropdownMenu.CheckboxItem {...row} checked={item.checked} key={item.key}>
              {label}
              {help}
            </DropdownMenu.CheckboxItem>;
          }
          return <DropdownMenu.Item {...row} key={item.key}>
            {label}
            {help}
          </DropdownMenu.Item>;
        })}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
