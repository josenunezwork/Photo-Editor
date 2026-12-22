import type { ReactNode } from 'react';
import * as ContextMenu from '@radix-ui/react-context-menu';
import { Check, ChevronRight } from 'lucide-react';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

const ITEM = 'focus-ring flex cursor-default items-center justify-between gap-6 rounded px-2 py-1.5 outline-none transition-colors duration-150 ease-pro data-[highlighted]:bg-hover data-[disabled]:opacity-50';
const CONTENT = 'z-50 min-w-40 rounded-floating border border-border bg-elevated p-1 text-[12px] text-primary [box-shadow:var(--shadow-dialog)]';
const SEPARATOR = 'my-1 h-px bg-hairline';

function Hint({ keys }: { keys?: string }) {
  return keys ? <span className="ml-auto text-muted" aria-hidden="true">{keys}</span> : null;
}

/** A fixed leading slot so a marked label does not shift against an unmarked one. */
function Mark({ on }: { on: boolean }) {
  return <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center" data-menu-mark={on ? 'on' : undefined}>
    {on ? <Check aria-hidden="true" className="h-3.5 w-3.5" /> : null}
  </span>;
}

function Label({ marked, children }: { marked?: boolean; children: ReactNode }) {
  return <span className="flex min-w-0 items-center gap-2"><Mark on={marked === true} />{children}{marked === true ? <span className="sr-only">, {COPY.menu.current}</span> : null}</span>;
}

/**
 * A photo's right-click menu. Each review action appears only when its handler is given, so a grid that backs
 * only Rename (the product families grid) keeps a one-item menu. Hints name keys the grid already handles.
 */
export function ProjectPhotoContextMenu({ children, disabled, many = false, canOpen = true, flag, rating, onRename, onOpen, onFlag, onRate, onRemove, onOpenChange }: {
  children: ReactNode; disabled: boolean;
  /** The menu acts on a multi-photo selection, so Rename and Remove say Photos. */
  many?: boolean;
  /** False for a photo whose source is unavailable, which cannot open. */
  canOpen?: boolean;
  /** What the photo has now (null = none). Left out when unknown, such as a multi-photo selection: no marks, all enabled. */
  flag?: 'pick' | 'reject' | null;
  rating?: number | null;
  onRename: () => void;
  onOpen?: () => void;
  onFlag?: (value: 'pick' | 'reject' | null) => void;
  /** Null clears the rating. */
  onRate?: (value: number | null) => void;
  onRemove?: () => void;
  onOpenChange?: (open: boolean) => void;
}) {
  return <ContextMenu.Root onOpenChange={onOpenChange}>
    <ContextMenu.Trigger asChild disabled={disabled}>{children}</ContextMenu.Trigger>
    <ContextMenu.Portal>
      <ContextMenu.Content className={CONTENT} data-project-photo-menu="">
        {onOpen ? <>
          <ContextMenu.Item disabled={disabled || !canOpen} onSelect={() => onOpen()} className={ITEM}>{COPY.menu.open}<Hint keys="Enter" /></ContextMenu.Item>
          <ContextMenu.Separator className={SEPARATOR} />
        </> : null}
        {onFlag ? <>
          <ContextMenu.Item disabled={disabled} onSelect={() => onFlag('pick')} className={ITEM}><Label marked={flag === 'pick'}>{COPY.menu.pick}</Label><Hint keys="P" /></ContextMenu.Item>
          <ContextMenu.Item disabled={disabled} onSelect={() => onFlag('reject')} className={ITEM}><Label marked={flag === 'reject'}>{COPY.menu.reject}</Label><Hint keys="X" /></ContextMenu.Item>
          <ContextMenu.Item disabled={disabled || flag === null} onSelect={() => onFlag(null)} className={ITEM}>{COPY.menu.clearFlag}<Hint keys="U" /></ContextMenu.Item>
        </> : null}
        {onRate ? <ContextMenu.Sub>
          <ContextMenu.SubTrigger disabled={disabled} className={ITEM}>
            <span>{COPY.menu.rating}{typeof rating === 'number' && rating > 0 ? COPY.menu.ratingNow(rating) : ''}</span><ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
          </ContextMenu.SubTrigger>
          <ContextMenu.Portal>
            <ContextMenu.SubContent className={CONTENT} sideOffset={2} alignOffset={-4}>
              <ContextMenu.Item disabled={disabled} onSelect={() => onRate(null)} className={ITEM}><Label marked={rating === null || rating === 0}>{COPY.menu.noRating}</Label><Hint keys="0" /></ContextMenu.Item>
              {[1, 2, 3, 4, 5].map(value => <ContextMenu.Item key={value} disabled={disabled} onSelect={() => onRate(value)} className={ITEM}>
                <Label marked={rating === value}>{COPY.menu.stars(value)}</Label><Hint keys={value.toString()} />
              </ContextMenu.Item>)}
            </ContextMenu.SubContent>
          </ContextMenu.Portal>
        </ContextMenu.Sub> : null}
        {onFlag || onRate ? <ContextMenu.Separator className={SEPARATOR} /> : null}
        <ContextMenu.Item disabled={disabled} onSelect={() => onRename()} className={ITEM}>
          {many ? COPY.renameMenu : COPY.renameMenuOne}<Hint keys="F2" />
        </ContextMenu.Item>
        {onRemove ? <ContextMenu.Item disabled={disabled} onSelect={() => onRemove()} className={ITEM}>
          {many ? COPY.menu.removeMany : COPY.menu.removeOne}
        </ContextMenu.Item> : null}
      </ContextMenu.Content>
    </ContextMenu.Portal>
  </ContextMenu.Root>;
}
