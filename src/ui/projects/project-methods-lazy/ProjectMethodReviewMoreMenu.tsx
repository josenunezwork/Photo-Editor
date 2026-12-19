import { useState, type ReactNode } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, ChevronDown } from 'lucide-react';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import { GHOST } from '@/ui/projects/projectButtonStyles';

/** Review chrome recipes (W1-1): ghost actions for toolbars and the footer, and a segmented strip of section links. */
export const REVIEW_SEGMENTS = 'control-segmented inline-flex gap-0.5 rounded bg-control-fill p-0.5';
export const REVIEW_SEGMENT = 'focus-ring control-segment inline-flex h-6 items-center whitespace-nowrap rounded-[6px] px-2.5 text-[12px] font-medium tabular-nums text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary aria-[current=location]:bg-elevated aria-[current=location]:text-primary aria-[current=location]:shadow-[0_1px_2px_rgba(0,0,0,0.2),0_0_0_0.5px_rgba(0,0,0,0.1)]';

const ITEM = 'focus-ring flex min-h-8 cursor-default select-none flex-col items-start justify-center rounded px-2 py-1.5 text-primary outline-none transition-colors duration-150 ease-pro data-[disabled]:opacity-50 data-[highlighted]:bg-hover';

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
  return <DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
    <DropdownMenu.Trigger asChild>
      <button aria-label={REVIEW_COPY.moreLabel} className={GHOST} data-project-method-review-more="true" type="button">{REVIEW_COPY.more}<ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-muted" /></button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content align="end" className="z-50 min-w-[220px] max-w-[320px] rounded-floating border border-border bg-elevated p-1 text-[12px] [box-shadow:var(--shadow-dialog)]" side="top" sideOffset={6}>
        {items.map(item => {
          const line = item.disabled && item.disabledReason ? item.disabledReason : item.help;
          const helpId = line ? `method-review-more-${item.key}-help` : undefined;
          const help = line ? <span className="text-[11px] text-secondary" id={helpId}>{line}</span> : null;
          if (item.checked !== undefined) {
            return <DropdownMenu.CheckboxItem {...item.hook} aria-describedby={helpId} aria-label={line ? item.label : undefined} checked={item.checked}
              className={ITEM} disabled={item.disabled} key={item.key} onSelect={item.onSelect}>
              <span className="flex items-center gap-1.5">{item.label}{item.checked ? <Check aria-hidden="true" className="h-3.5 w-3.5 text-accent" /> : null}</span>
              {help}
            </DropdownMenu.CheckboxItem>;
          }
          return <DropdownMenu.Item {...item.hook} aria-describedby={helpId} aria-label={line ? item.label : undefined} className={ITEM}
            disabled={item.disabled} key={item.key} onSelect={item.onSelect}>
            <span>{item.label}</span>
            {help}
          </DropdownMenu.Item>;
        })}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
