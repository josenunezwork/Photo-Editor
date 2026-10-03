import { useRef } from 'react';
import { Dialog } from '@/ui/primitives';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_FOOTER_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { PROJECT_CREATE_COPY as COPY } from './projectCreateCopy';
import type { ProjectCreationWorkflow } from './useProjectCreationWorkflow';

export function ProjectCreateDialog({ workflow, nameId }: {
  workflow: ProjectCreationWorkflow;
  nameId: string;
}) {
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const shown = workflow.view;
  if (!shown) return null;
  const pending = shown.phase === 'pending';
  const outcome = shown.phase === 'unconfirmed' || shown.phase === 'created';
  const name = shown.phase === 'created' ? shown.project.name : shown.name;

  return <Dialog description={COPY.description} dismissable={!pending} initialFocusRef={input}
    onOpenChange={open => { if (!open) workflow.close(shown); }} open
    showCloseButton={!pending} title={COPY.title}>
    <form aria-busy={pending} className="mt-4 space-y-4"
      onSubmit={event => {
        event.preventDefault();
        if (!composing.current) void workflow.submit(shown);
      }}>
      <div className="grid grid-cols-[72px_1fr] items-center gap-2">
        <label className="text-[11px] text-muted" htmlFor={nameId}>{COPY.name}</label>
        <input className="focus-ring h-8 min-w-0 rounded border border-border bg-input px-2 text-[12px] text-primary [@media(pointer:coarse)]:h-11"
          data-project-create-name="true" id={nameId} ref={input}
          onChange={event => workflow.changeName(shown, event.currentTarget.value)}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }}
          onKeyDown={event => {
            if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) {
              event.preventDefault();
            }
          }}
          placeholder={COPY.placeholder} readOnly={shown.phase !== 'draft'} value={name} />
      </div>
      <div aria-atomic="true" aria-live="polite" role="status">
        {pending ? <>
          <p className="text-[12px] font-medium text-primary">{COPY.pending(name)}</p>
          <p className="mt-2 text-[12px] leading-5 text-secondary">{COPY.pendingNotice}</p>
        </> : shown.phase === 'unconfirmed' ? <div className="rounded border border-warn-border bg-warn-surface p-3 text-[12px] leading-5 text-primary">
          <p className="font-medium">{COPY.unconfirmed}</p>
          <p className="mt-1">{COPY.unconfirmedBody(name)}</p>
          <p className="mt-2 text-secondary">{COPY.listNotice}</p>
        </div> : shown.phase === 'created' ? <div className="rounded border border-warn-border bg-warn-surface p-3 text-[12px] leading-5 text-primary"
          data-project-created-id={shown.project.id}>
          <p className="font-medium">{COPY.created(name)}</p>
          <p className="mt-1">{shown.canOpen ? COPY.openFailed : COPY.openUnavailable}</p>
        </div> : null}
      </div>
      <div className={DIALOG_FOOTER_CLASS}>
        <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={pending}
          onClick={() => workflow.close(shown)} type="button">{outcome ? COPY.close : COPY.cancel}</button>
        {outcome ? <button className={DIALOG_SUBMIT_BUTTON_CLASS}
          onClick={() => {
            if (shown.phase === 'created' && shown.canOpen) workflow.openProject(shown);
            else workflow.viewProjects(shown);
          }} type="button">{shown.phase === 'created' && shown.canOpen ? COPY.openProject : COPY.viewProjects}</button>
          : <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={pending || !name.trim()} type="submit">
            {pending ? COPY.creating : COPY.create}
          </button>}
      </div>
    </form>
  </Dialog>;
}
