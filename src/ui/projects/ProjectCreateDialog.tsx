import { useId, useRef } from 'react';
import { FolderPlus } from 'lucide-react';
import { Dialog } from '@/ui/primitives';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { DialogDetails, type DialogTone } from '@/ui/primitives/dialogParts';
import { PROJECT_CREATE_COPY as COPY } from './projectCreateCopy';
import type { ProjectCreationWorkflow } from './useProjectCreationWorkflow';

const TEXT_FIELD_CLASS =
  'focus-ring h-8 w-full min-w-0 rounded border-0 bg-control-fill px-2.5 text-[13px] text-primary '
  + 'transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover '
  + 'read-only:opacity-70 [@media(pointer:coarse)]:min-h-11';

export function ProjectCreateDialog({ workflow, nameId }: {
  workflow: ProjectCreationWorkflow;
  nameId: string;
}) {
  const formId = useId();
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const shown = workflow.view;
  if (!shown) return null;
  const pending = shown.phase === 'pending';
  const outcome = shown.phase === 'unconfirmed' || shown.phase === 'created';
  const name = shown.phase === 'created' ? shown.project.name : shown.name;
  const tone: DialogTone = outcome ? 'warn' : 'tool';

  const footer = (
    <>
      <button
        className={DIALOG_CANCEL_BUTTON_CLASS}
        disabled={pending}
        onClick={() => workflow.close(shown)}
        type="button"
      >
        {outcome ? COPY.close : COPY.cancel}
      </button>
      {outcome ? (
        <button
          className={DIALOG_SUBMIT_BUTTON_CLASS}
          onClick={() => {
            if (shown.phase === 'created' && shown.canOpen) workflow.openProject(shown);
            else workflow.viewProjects(shown);
          }}
          type="button"
        >
          {shown.phase === 'created' && shown.canOpen ? COPY.openProject : COPY.viewProjects}
        </button>
      ) : (
        <button
          className={DIALOG_SUBMIT_BUTTON_CLASS}
          disabled={pending || !name.trim()}
          form={formId}
          type="submit"
        >
          {pending ? COPY.creating : COPY.create}
        </button>
      )}
    </>
  );

  return (
    <Dialog
      dismissable={!pending}
      footer={footer}
      icon={FolderPlus}
      initialFocusRef={input}
      onOpenChange={open => { if (!open) workflow.close(shown); }}
      open
      showCloseButton={!pending}
      subtitle={COPY.subtitle}
      title={COPY.title}
      tone={tone}
    >
      <form
        aria-busy={pending}
        className="space-y-4"
        id={formId}
        onSubmit={event => {
          event.preventDefault();
          if (!composing.current) void workflow.submit(shown);
        }}
      >
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <label className="text-[12px] text-secondary" htmlFor={nameId}>{COPY.name}</label>
          <input
            className={TEXT_FIELD_CLASS}
            data-project-create-name="true"
            id={nameId}
            onChange={event => workflow.changeName(shown, event.currentTarget.value)}
            onCompositionEnd={() => { composing.current = false; }}
            onCompositionStart={() => { composing.current = true; }}
            onKeyDown={event => {
              if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) {
                event.preventDefault();
              }
            }}
            placeholder={COPY.placeholder}
            readOnly={shown.phase !== 'draft'}
            ref={input}
            value={name}
          />
        </div>
        {shown.phase === 'draft' ? (
          <p className="!mt-1.5 pl-[80px] text-[12px] leading-4 text-secondary" data-project-create-starts-empty="true">{COPY.startsEmpty}</p>
        ) : null}
        <div
          aria-atomic="true"
          aria-live="polite"
          className={shown.phase === 'draft' ? '!mt-0' : undefined}
          role="status"
        >
          {pending ? (
            <div className="space-y-1.5 rounded-floating bg-control-fill px-3 py-2.5 text-[12px] leading-5 text-primary">
              <p className="font-medium">{COPY.pending(name)}</p>
              <DialogDetails summary={COPY.details}>
                <p className="leading-5 text-secondary">{COPY.pendingNotice}</p>
              </DialogDetails>
            </div>
          ) : shown.phase === 'unconfirmed' ? (
            <div className="space-y-1.5 rounded-floating bg-warn-surface p-3 text-[12px] leading-5 text-primary shadow-[inset_0_0_0_1px_var(--warn-border)]">
              <p className="font-medium">{COPY.unconfirmed}</p>
              <p>{COPY.unconfirmedBody(name)}</p>
              <DialogDetails summary={COPY.details}>
                <p className="leading-5 text-secondary">{COPY.listNotice}</p>
              </DialogDetails>
            </div>
          ) : shown.phase === 'created' ? (
            <div
              className="space-y-1 rounded-floating bg-warn-surface p-3 text-[12px] leading-5 text-primary shadow-[inset_0_0_0_1px_var(--warn-border)]"
              data-project-created-id={shown.project.id}
            >
              <p className="font-medium">{COPY.created(name)}</p>
              <p>{shown.canOpen ? COPY.openFailed : COPY.openUnavailable}</p>
            </div>
          ) : null}
        </div>
      </form>
    </Dialog>
  );
}
