import { useId, useLayoutEffect, useRef } from 'react';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import type { ProjectSubsetWorkflow } from '@/ui/projects/useProjectSubsetWorkflow';
import { PROJECT_SUBSET_COPY as COPY } from '@/ui/projects/projectSubsetCopy';

export interface ProjectSubsetDialogProps { workflow: ProjectSubsetWorkflow; }
export function ProjectSubsetDialog({ workflow }: ProjectSubsetDialogProps) {
  const nameId = useId();
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const primary = useRef<HTMLButtonElement>(null);
  const submittedWithPrimaryFocus = useRef(false);
  const shown = workflow.view;
  useLayoutEffect(() => {
    if (shown?.phase !== 'settled' || !submittedWithPrimaryFocus.current) return;
    submittedWithPrimaryFocus.current = false;
    const button = primary.current;
    if (button && (button.ownerDocument.activeElement === button || button.ownerDocument.activeElement === button.ownerDocument.body)) button.focus();
  }, [shown?.phase]);
  if (!shown) return null;
  const pending = shown.phase === 'pending';
  return <Dialog open title={COPY.title} description={COPY.description} initialFocusRef={input}
    dismissable={!pending} showCloseButton={!pending} onOpenChange={open => { if (!open) workflow.close(shown); }}>
    <form className="mt-3 space-y-3" aria-busy={pending} onSubmit={event => {
      event.preventDefault();
      if (!composing.current && shown.phase === 'draft') {
        submittedWithPrimaryFocus.current = primary.current?.ownerDocument.activeElement === primary.current;
        void workflow.submit(shown);
      }
    }}>
      <p className="text-[12px] text-secondary">{COPY.scope(shown.count, shown.hidden)}</p>
      <label className="block text-[12px] text-secondary" htmlFor={nameId}>{COPY.name}</label>
      <input id={nameId} ref={input} maxLength={256} value={shown.name} readOnly={shown.phase !== 'draft'}
        className="focus-ring h-9 w-full rounded border border-border bg-input px-2 text-[12px] text-primary"
        onChange={event => workflow.changeName(shown, event.currentTarget.value)}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={event => { if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }} />
      <div role="status" aria-live="polite" aria-atomic="true" className="[overflow-wrap:anywhere] text-[12px] leading-5 text-primary">
        {shown.message}
        {shown.outcome?.status === 'created' && !shown.outcome.cached ? <p>{COPY.cacheFailed}</p> : null}
      </div>
      <div className={DIALOG_FOOTER_CLASS}>
        <button type="button" disabled={pending} className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => workflow.close(shown)}>
          {COPY.close}</button>
        <button ref={primary} className={DIALOG_SUBMIT_BUTTON_CLASS}
          type={shown.phase === 'draft' ? 'submit' : 'button'}
          disabled={pending || shown.phase === 'loading' || (shown.phase === 'draft' && !shown.name.trim())}
          onClick={() => {
            if (shown.phase !== 'settled') return;
            if (shown.outcome?.status === 'created') workflow.openProject(shown);
            else workflow.close(shown);
          }}>{shown.outcome?.status === 'created' ? COPY.open : shown.phase === 'settled' ? COPY.return : COPY.create}</button>
      </div>
    </form>
  </Dialog>;
}
