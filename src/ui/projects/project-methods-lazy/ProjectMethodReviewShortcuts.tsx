import type { ReactNode } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Keyboard } from '@/ui/icons/moreIcons';
import { Tooltip } from '@/ui/primitives';
import { PROJECT_HEADER_GHOST_ICON } from '@/ui/projects/projectToolbarStyles';
import { PROJECT_METHOD_REVIEW_KEYS_COPY as KEYS_COPY } from './projectMethodReviewKeysCopy';

/**
 * Review's keyboard sheet: a keyboard icon at the right of the header and the "?" key open the same small panel,
 * the keys in chips and what each does beside them. Escape closes it and focus returns to the button.
 */
export function ProjectMethodReviewShortcuts({ open, onOpenChange }: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}): ReactNode {
  const group = (heading: string, rows: readonly (readonly [string, string])[]) => <section aria-label={heading} className="grid content-start gap-1.5">
    <h5 className="text-[11px] font-semibold text-secondary">{heading}</h5>
    <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5">
      {rows.map(([key, action]) => <div className="contents" key={key}>
        <dt><kbd className="inline-flex min-w-6 justify-center rounded bg-control-fill px-1.5 py-0.5 font-sans text-[11px] font-medium tabular-nums text-primary">{key}</kbd></dt>
        <dd className="text-[12px] text-primary">{action}</dd>
      </div>)}
    </dl>
  </section>;
  return <Popover.Root onOpenChange={onOpenChange} open={open}>
    <Tooltip content={KEYS_COPY.sheetTip} side="bottom">
      <Popover.Trigger asChild>
        <button aria-label={KEYS_COPY.sheetLabel} className={PROJECT_HEADER_GHOST_ICON} data-project-method-review-shortcuts="true" type="button">
          <Keyboard aria-hidden="true" className="h-4 w-4" />
        </button>
      </Popover.Trigger>
    </Tooltip>
    <Popover.Portal>
      <Popover.Content align="end" aria-label={KEYS_COPY.sheetLabel} data-project-method-review-shortcuts-sheet="true" sideOffset={6}
        collisionPadding={8}
        className="z-40 grid max-h-[var(--radix-popover-content-available-height)] overflow-y-auto grid-cols-2 gap-x-8 gap-y-3 rounded-floating border border-border bg-elevated p-4 [box-shadow:var(--shadow-dialog)]">
        {group(KEYS_COPY.sheetPhotos, KEYS_COPY.sheetPhotoKeys)}
        {group(KEYS_COPY.sheetInspector, KEYS_COPY.sheetInspectorKeys)}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
