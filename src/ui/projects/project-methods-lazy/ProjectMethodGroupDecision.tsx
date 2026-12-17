import * as Dialog from '@radix-ui/react-dialog';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import {
  dialogSurfaceClass,
  DIALOG_BODY_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_HEADER_CLASS,
  DIALOG_PINNED_FOOTER_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_TITLE_CLASS,
} from '@/ui/primitives/dialogLayout';
import type { GroupDecisionSnapshot } from './projectMethodGroupDecisions';
import { PROJECT_METHOD_GROUP_DECISION_COPY as COPY } from './projectMethodGroupDecisionCopy';

interface Props {
  readonly snapshot: GroupDecisionSnapshot;
  readonly busy: boolean;
  readonly onConfirm: (snapshot: GroupDecisionSnapshot) => Promise<'stale' | 'storage' | null>;
  readonly onClose: () => void;
  readonly returnFocus: () => void;
}

export function ProjectMethodGroupDecision({ snapshot, busy, onConfirm, onClose, returnFocus }: Props) {
  const waitingId = useId();
  const pending = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<'stale' | 'storage' | null>(null);
  useLayoutEffect(() => {
    if (error && !working) cancel.current?.focus();
  }, [error, working]);
  const count = snapshot.rows.length;
  const label = COPY[snapshot.kind](count);
  const confirm = async () => {
    if (pending.current || busy) return;
    pending.current = true;
    setWorking(true);
    setError(null);
    try {
      const result = await onConfirm(snapshot);
      if (result) setError(result);
      else onClose();
    } catch {
      setError('storage');
    } finally {
      pending.current = false;
      setWorking(false);
    }
  };

  return <Dialog.Root open>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55" />
      <Dialog.Content className={dialogSurfaceClass({})}
        data-gimpshop-focus-layer="true"
        onCloseAutoFocus={event => { event.preventDefault(); returnFocus(); }}
        onEscapeKeyDown={event => {
          event.preventDefault();
          event.stopPropagation();
          if (!pending.current) onClose();
        }}
        onInteractOutside={event => event.preventDefault()}
        onOpenAutoFocus={event => { event.preventDefault(); cancel.current?.focus(); }}
        role="alertdialog"
      >
        <div className={DIALOG_HEADER_CLASS}>
          <Dialog.Title className={DIALOG_TITLE_CLASS}>{label}</Dialog.Title>
        </div>
        <div className={DIALOG_BODY_CLASS}>
          <Dialog.Description className="text-[12px] leading-5 text-secondary">
            {snapshot.kind === 'original' ? COPY.originalEffect(count) : COPY.omitEffect(count)}
          </Dialog.Description>
          {working && !error ? <p className="mt-2 text-[12px] text-secondary" data-group-decision-saving="" role="status">{COPY.savingStatus(count)}</p> : null}
          {busy && !working && !error ? <p className="mt-2 text-[12px] text-secondary" data-group-decision-waiting="" id={waitingId}>{COPY.waitingBusy}</p> : null}
          {error ? <p className="mt-2 text-[12px] text-primary" role="alert">{COPY[error]}</p> : null}
        </div>
        <div aria-busy={working} className={`${DIALOG_PINNED_FOOTER_CLASS} flex-wrap`}>
          <button aria-disabled={working || undefined} className={`${DIALOG_CANCEL_BUTTON_CLASS} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`} onClick={() => { if (!working) onClose(); }} ref={cancel} type="button">
            {COPY.cancel}
          </button>
          <button aria-describedby={busy && !working && !error ? waitingId : undefined} aria-disabled={working || busy || error === 'stale' || undefined} className={`${DIALOG_SUBMIT_BUTTON_CLASS} aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-action aria-disabled:hover:ring-0`} onClick={() => { if (!working && !busy && error !== 'stale') void confirm(); }} style={{ minWidth: `${label.length + 2}ch` }} type="button">
            {working ? COPY.saving : label}
          </button>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
