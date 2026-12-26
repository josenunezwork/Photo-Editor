import { useId, useRef } from 'react';
import { FolderPlus } from 'lucide-react';
import { MAX_PROJECT_NAME_CHARS, projectNameLimitNote } from '@/lib/library/projectNames';
import { Dialog } from '@/ui/primitives';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { TextField } from '@/ui/primitives/TextField';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { DialogDetails, type DialogTone } from '@/ui/primitives/dialogParts';
import { PROJECT_CREATE_COPY as COPY } from './projectCreateCopy';
import type { ProjectCreationWorkflow } from './useProjectCreationWorkflow';
import { useProjectsHome } from './useProjectsHome';

export function ProjectCreateDialog({ workflow, nameId, onImportFolder, onManageTemplates }: {
  workflow: ProjectCreationWorkflow;
  nameId: string;
  /** The Hub's own folder import, offered beside the templates. */
  onImportFolder?: () => void;
  onManageTemplates?: () => void;
}) {
  const formId = useId();
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const shown = workflow.view;
  const { home, failed } = useProjectsHome(shown?.phase === 'draft');
  if (!shown) return null;
  const pending = shown.phase === 'pending';
  const outcome = shown.phase === 'unconfirmed' || shown.phase === 'created';
  const name = shown.phase === 'created' ? shown.project.name : shown.name;
  const tone: DialogTone = outcome ? 'warn' : 'tool';
  const limit = shown.phase === 'draft' ? projectNameLimitNote(name) : undefined;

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
          <SteadyLabel busy={pending} rest={COPY.create} working={COPY.creating} />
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
        <TextField
          data-project-create-name="true"
          id={nameId}
          inputRef={input}
          label={COPY.name}
          onChange={event => workflow.changeName(shown, event.currentTarget.value)}
          onCompositionEnd={() => { composing.current = false; }}
          onCompositionStart={() => { composing.current = true; }}
          onKeyDown={event => {
            if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) {
              event.preventDefault();
            }
          }}
          maxLength={MAX_PROJECT_NAME_CHARS}
          note={limit}
          placeholder={COPY.placeholder}
          readOnly={shown.phase !== 'draft'}
          value={name}
        />
        {shown.phase === 'draft' && !limit ? (
          <p className="!mt-1.5 pl-[80px] text-[12px] leading-4 text-secondary">{COPY.startsEmpty}</p>
        ) : null}
        {shown.phase === 'draft' && !failed ? (
          // Holds the list's height while it loads, so the buttons do not move under the pointer.
          <div className="min-h-[290px]">
            {home ? <home.StartFromPicker
              onImportFolder={onImportFolder ? () => { workflow.close(shown); onImportFolder(); } : undefined}
              onManage={onManageTemplates ? () => { workflow.close(shown); onManageTemplates(); } : undefined}
              onStart={start => workflow.changeStart(shown, start)}
              start={shown.start ?? null}
            /> : null}
          </div>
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
              <p className="font-medium">{COPY.unconfirmed(name)}</p>
              <p>{COPY.unconfirmedBody}</p>
            </div>
          ) : shown.phase === 'created' ? (
            <div
              className="space-y-1 rounded-floating bg-warn-surface p-3 text-[12px] leading-5 text-primary shadow-[inset_0_0_0_1px_var(--warn-border)]"
              data-project-created-id={shown.project.id}
            >
              <p className="font-medium">{COPY.created(name)}</p>
              {shown.canOpen ? null : <p>{COPY.openUnavailable}</p>}
            </div>
          ) : null}
        </div>
      </form>
    </Dialog>
  );
}
