import { useRef } from 'react';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DRAFT_ACTIVE_ATTRIBUTE } from '@/ui/primitives/draftInput';
import { PROJECT_RENAME_COPY as COPY } from './projectRenameCopy';
import type { ProjectRenameWorkflow } from './useProjectRenameWorkflow';

const RECOVERY_BUTTON_CLASS = 'focus-ring inline-flex min-h-[32px] items-center justify-center rounded border border-border bg-panel-raised px-3 py-1.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:min-h-[44px]';

export function ProjectRenameOutcome({ workflow, id }: { workflow: ProjectRenameWorkflow; id: string }) {
  const shown = workflow.view;
  if (!shown || shown.phase === 'draft') return null;
  const uncertain = shown.phase !== 'pending' && shown.phase !== 'saved' && shown.phase !== 'checking';
  return <div aria-busy={workflow.busy} className="space-y-2" data-project-rename-outcome={shown.phase} id={id}>
    <div aria-atomic="true" aria-live="polite" className={uncertain
      ? 'rounded border border-warn-border bg-warn-surface p-3 text-[12px] leading-5 text-primary'
      : 'text-[12px] leading-5 text-secondary'} role="status">
      {shown.phase === 'pending' ? <><p className="font-medium text-primary">{COPY.pending}</p><details><summary className="focus-ring cursor-pointer">{COPY.details}</summary><p>{COPY.pendingNotice}</p></details></>
        : shown.phase === 'checking' ? <p>{COPY.checking}</p>
        : shown.phase === 'saved' ? <><p>{COPY.saved(shown.storedName ?? shown.name)}</p>
          {shown.storedName !== shown.name ? <p>{COPY.current(shown.name)}</p> : null}</>
        : shown.phase === 'unconfirmed' ? <><p className="font-medium">{COPY.unconfirmed}</p><p>{COPY.unconfirmedBody}</p></>
        : shown.phase === 'matched' ? <><p className="font-medium">{COPY.matched}</p><details><summary className="focus-ring cursor-pointer">{COPY.details}</summary><p>{COPY.matchedNotice}</p></details></>
        : shown.phase === 'different' ? <><p className="font-medium">{COPY.different}</p><details><summary className="focus-ring cursor-pointer">{COPY.details}</summary><p>{COPY.differentNotice}</p></details></>
        : shown.phase === 'missing' ? <><p className="font-medium">{COPY.missing}</p><details><summary className="focus-ring cursor-pointer">{COPY.details}</summary><p>{COPY.missingNotice}</p></details></>
        : <><p className="font-medium">{COPY.unreadable}</p><details><summary className="focus-ring cursor-pointer">{COPY.details}</summary><p>{COPY.unreadableNotice}</p></details></>}
      {shown.requestedName && shown.phase !== 'saved' ? <p className="mt-2 break-words">{COPY.requested(shown.requestedName)}</p> : null}
      {shown.storedName !== null && shown.phase !== 'saved' ? <p className="break-words">{COPY.stored(shown.storedName)}</p> : null}
    </div>
    {uncertain || shown.phase === 'checking' ? <div className="flex flex-wrap gap-2">
      <button aria-busy={workflow.busy || undefined} aria-disabled={workflow.busy || undefined}
        className={RECOVERY_BUTTON_CLASS + ' aria-disabled:cursor-wait aria-disabled:opacity-60'}
        onClick={workflow.checkStoredName} type="button">{COPY.checkStoredName}</button>
      {shown.phase === 'different' ? <button className={RECOVERY_BUTTON_CLASS} disabled={workflow.busy}
        onClick={workflow.renameAgain} type="button">{COPY.renameAgain}</button> : null}
      {shown.phase === 'matched' || shown.phase === 'different' ? <button className={RECOVERY_BUTTON_CLASS} disabled={workflow.busy}
        onClick={workflow.useStoredName} type="button">{COPY.useStoredName}</button> : null}
    </div> : null}
  </div>;
}

export function ProjectRenameDialog({ workflow }: { workflow: ProjectRenameWorkflow }) {
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const shown = workflow.view;
  if (!shown) return null;
  const editable = shown.phase === 'draft' || shown.phase === 'saved';
  return <Dialog description={COPY.description} initialFocusRef={input}
    onOpenChange={open => { if (!open) workflow.close(); }} open title={COPY.title}>
    <form aria-busy={workflow.busy} className="mt-4 space-y-4"
      onKeyDownCapture={event => {
        if (event.key === 'Escape' && (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) {
          event.stopPropagation();
        }
      }} onSubmit={event => {
      event.preventDefault();
      if (!composing.current) workflow.submit();
    }}>
      <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-2">
        <label className="text-[11px] text-muted" htmlFor="project-panel-rename-name">{COPY.name}</label>
        <input aria-describedby={editable ? undefined : 'project-panel-rename-outcome'}
          className="focus-ring h-8 min-w-0 rounded border border-border bg-input px-2 text-[12px] text-primary [@media(pointer:coarse)]:h-11"
          data-project-rename-name="true" id="project-panel-rename-name" ref={input}
          onChange={event => workflow.changeName(shown.projectId, shown.name, event.currentTarget.value)}
          onCompositionStart={event => {
            composing.current = true;
            // Dialog reads this marker before the input's Escape handlers run.
            event.currentTarget.setAttribute(DRAFT_ACTIVE_ATTRIBUTE, 'true');
          }}
          onCompositionEnd={event => {
            composing.current = false;
            event.currentTarget.removeAttribute(DRAFT_ACTIVE_ATTRIBUTE);
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing.current) {
              if (event.key === 'Enter') event.preventDefault();
              if (event.key === 'Escape') event.stopPropagation();
            }
          }}
          readOnly={workflow.readOnly} value={shown.name} />
      </div>
      <ProjectRenameOutcome id="project-panel-rename-outcome" workflow={workflow} />
      <div className={DIALOG_FOOTER_CLASS}>
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={workflow.close} type="button">{editable ? COPY.cancel : COPY.close}</button>
        {editable ? <button className={DIALOG_SUBMIT_BUTTON_CLASS}
          disabled={!workflow.canSubmit} type="submit">{COPY.rename}</button> : null}
      </div>
    </form>
  </Dialog>;
}
