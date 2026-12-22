import { useEffect, useRef } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { MoreHorizontal, Undo2 } from 'lucide-react';
import { BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { CONFIRM_ACTION_BUTTON_CLASS, CONFIRM_CANCEL_BUTTON_CLASS } from '@/ui/primitives/ConfirmDialog';
import { Dialog } from '@/ui/primitives/Dialog';
import { CLOSING_ROW_PROPS, MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DANGER_CLASS, MENU_ROW_DIM_ALL_CLASS, MENU_SURFACE_CLASS } from '@/ui/primitives/menuStyles';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON } from './projectMethodsStyles';

/** One secondary action in a More menu. */
export interface ProjectMethodReviewMenuItem {
  readonly key: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly dataAttribute: string;
  readonly opensDialog?: boolean;
  /** Draws the row in the danger hue, for an action that deletes. */
  readonly danger?: boolean;
  readonly onSelect: () => void;
}

const ITEM = `${MENU_ROW_CLASS} ${MENU_ROW_DIM_ALL_CLASS}`;
const DANGER_ITEM = `${MENU_ROW_DANGER_CLASS} ${MENU_ROW_DIM_ALL_CLASS}`;

/** Secondary actions menu; absent whenever no items apply. */
export function ProjectMethodReviewMenu({
  items,
  disabled,
  side = 'top',
  triggerDataAttribute = 'data-project-method-review-menu',
  ariaDescribedBy,
  triggerClassName,
  triggerLabel,
}: {
  readonly items: readonly ProjectMethodReviewMenuItem[];
  readonly disabled?: boolean;
  readonly side?: 'top' | 'bottom';
  readonly triggerDataAttribute?: string;
  readonly ariaDescribedBy?: string;
  /** Replaces the secondary-button look of the trigger (a Saved Look row uses the quiet ghost). */
  readonly triggerClassName?: string;
  /** Names the trigger something other than More; the three-dot icon then goes, since the label says what is inside. */
  readonly triggerLabel?: string;
}) {
  // An item that opens a dialog keeps the focus that dialog placed instead of handing it back to the trigger.
  const opensDialog = useRef(false);
  if (!items.length) return null;
  return <DropdownMenu.Root modal={false}>
    <DropdownMenu.Trigger asChild>
      <button aria-describedby={ariaDescribedBy} className={`${triggerClassName ?? BUTTON} gap-1.5`} disabled={disabled} type="button" {...{ [triggerDataAttribute]: 'true' }}>
        {triggerLabel ?? <><MoreHorizontal aria-hidden="true" className="h-3.5 w-3.5" />{COPY.reviewMore}</>}
      </button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content align="end" {...MENU_PLACEMENT} className={'min-w-[220px] ' + MENU_SURFACE_CLASS}
        onCloseAutoFocus={event => { if (opensDialog.current) { opensDialog.current = false; event.preventDefault(); } }} side={side} sideOffset={4}>
        {items.map(item => <DropdownMenu.Item {...CLOSING_ROW_PROPS} className={item.danger ? DANGER_ITEM : ITEM} disabled={item.disabled} key={item.key} title={item.title}
          onSelect={() => { opensDialog.current = item.opensDialog !== false; item.onSelect(); }} {...{ [item.dataAttribute]: 'true' }}>{item.label}</DropdownMenu.Item>)}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

export type ProjectMethodUndoAllPhase = { readonly kind: 'confirm'; readonly count: number }
  | { readonly kind: 'running'; readonly done: number; readonly total: number; readonly stopping: boolean };

interface UndoAllDialogProps {
  readonly phase: ProjectMethodUndoAllPhase;
  readonly onConfirm: () => void;
  readonly onStop: () => void;
  /** Closing while photos are being put back is a Stop: the photo under way finishes, the rest stay kept. */
  readonly onClose: () => void;
  readonly returnFocusFallback: () => HTMLElement | null;
}

export function ProjectMethodUndoAllDialog({ phase, onConfirm, onStop, onClose, returnFocusFallback }: UndoAllDialogProps) {
  const safeChoice = useRef<HTMLButtonElement>(null);
  const progress = useRef<HTMLParagraphElement>(null);
  const running = phase.kind === 'running';
  // Confirming replaces Cancel with Stop; focus follows so a keyboard can stop at once.
  useEffect(() => { if (running) safeChoice.current?.focus(); }, [running]);
  return <Dialog description={running ? undefined : COPY.undoAllBody(phase.count)} initialFocusRef={safeChoice}
    onOpenChange={open => { if (!open) onClose(); }} open returnFocusFallback={returnFocusFallback} role="alertdialog" showCloseButton={false} title={COPY.undoAllTitle} icon={Undo2} tone="warn">
    <div className="grid gap-3 pt-3" data-project-method-undo-all={phase.kind}>
      {running ? <p aria-live="polite" className="focus-ring rounded text-[12px] tabular-nums text-primary" ref={progress} role="status" tabIndex={-1}>
        {phase.stopping ? COPY.undoAllStopping : COPY.undoAllProgress(phase.done, phase.total)}</p> : null}
      <div className="flex justify-end gap-2">
        {running
          ? <button className={BUTTON_SECONDARY_LARGE} disabled={phase.stopping} onClick={event => {
            if (event.currentTarget.ownerDocument.activeElement === event.currentTarget) progress.current?.focus();
            onStop();
          }} ref={safeChoice} type="button">{COPY.undoAllStop}</button>
          : <>
            <button className={CONFIRM_CANCEL_BUTTON_CLASS} onClick={onClose} ref={safeChoice} type="button">{COPY.cancel}</button>
            <button className={CONFIRM_ACTION_BUTTON_CLASS} onClick={onConfirm} type="button">{COPY.undoAllConfirm}</button>
          </>}
      </div>
    </div>
  </Dialog>;
}
