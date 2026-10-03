import { useRef } from 'react';
import { Dialog } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import type { ProjectDuplicateView } from './useProjectDuplicateWorkflow';

export function ProjectDuplicateDialog({ view, close, openCopy }: {
  view: ProjectDuplicateView;
  close: (view: ProjectDuplicateView, focused: Element | null) => void;
  openCopy: (view: ProjectDuplicateView) => void;
}) {
  const status = useRef<HTMLParagraphElement>(null);
  const pending = view.phase === 'pending';
  const text = pending ? COPY.duplicatePending(view.source.name)
    : view.phase === 'created' ? COPY.duplicateCreated(view.source.name, view.copy.name, view.copy.count)
    : view.phase === 'unavailable' ? COPY.duplicateUnavailable(view.source.name) : COPY.duplicateUnconfirmed;
  return <Dialog description={COPY.duplicateSemantics} dismissable={false} initialFocusRef={status}
    onOpenChange={() => {}} open role="alertdialog" showCloseButton={false} title={COPY.duplicateTitle}>
    <p className="mt-2 text-[11px] leading-5 text-secondary">{COPY.duplicateSourceTiming}</p>
    <p aria-live="polite" aria-atomic="true" className="focus-ring mt-3 rounded text-[12px] leading-5 text-primary" ref={status} tabIndex={-1}>{text}</p>
    {pending ? <p className="mt-2 text-[11px] leading-5 text-secondary">{COPY.duplicatePendingNotice}</p> : null}
    {view.phase === 'unconfirmed' && view.reason ? <p className="mt-2 break-words rounded border border-danger bg-danger-surface p-2 text-[12px] text-primary" role="alert">{view.reason}</p> : null}
    {view.phase === 'created' ? <div data-project-duplicate-copy={view.copy.id}>
      {view.openUnavailable ? <p className="mt-2 text-[12px] text-secondary" role="alert">{COPY.duplicateCopyUnavailable}</p> : null}
    </div> : null}
    <div aria-busy={pending} className={DIALOG_FOOTER_CLASS + ' mt-4'}>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={pending} onClick={event => close(view, event.currentTarget)} type="button">{COPY.duplicateClose}</button>
      {!pending ? <button className={'focus-ring rounded border border-action-border bg-action px-3 text-[12px] text-white hover:bg-action-hover ' + DIALOG_ACTION_HEIGHT_CLASS}
        onClick={event => { if (view.phase === 'created') openCopy(view); else close(view, event.currentTarget); }} type="button">
        {view.phase === 'created' ? COPY.duplicateOpen : COPY.duplicateViewProjects}
      </button> : null}
    </div>
  </Dialog>;
}
