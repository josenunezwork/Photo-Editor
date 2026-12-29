import { useId, useRef, type RefObject } from 'react';
import { Pencil } from '@/ui/icons/toolIcons';
import { MAX_PROJECT_NAME_CHARS, projectNameLimitNote } from '@/lib/library/projectNames';
import { useLibraryStore } from '@/state/libraryStore';
import { Dialog } from '@/ui/primitives';
import { TextField } from '@/ui/primitives/TextField';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogDetails, type DialogTone } from '@/ui/primitives/dialogParts';
import { DRAFT_ACTIVE_ATTRIBUTE } from '@/ui/primitives/draftInput';
import { PROJECT_RENAME_COPY as COPY } from './projectRenameCopy';
import type { ProjectRenameWorkflow } from './useProjectRenameWorkflow';

const RECOVERY_BUTTON_CLASS =
  'btn btn-quiet focus-ring mo-press inline-flex min-h-7 shrink-0 items-center justify-center rounded border-0 bg-button-fill px-3 '
  + 'text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover '
  + '[@media(pointer:coarse)]:min-h-11';

/**
 * Rename recovery buttons unmount when they act. When focus was inside `from`, hand it to `target` on the next
 * frame, unless the user has already put it somewhere else.
 */
export function handRenameFocus(from: Element | null, target: RefObject<HTMLElement | null> | undefined): void {
  if (!target || !from || !from.contains(document.activeElement)) return;
  window.requestAnimationFrame(() => {
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    target.current?.focus({ preventScroll: true });
  });
}

export function ProjectRenameOutcome({ workflow, id, returnFocusRef, titleShowsName = false }: {
  workflow: ProjectRenameWorkflow; id: string; returnFocusRef?: RefObject<HTMLElement | null>;
  /** The host shows the name itself, so a rename that is saving or saved is only spoken; a card would push the page down. */
  titleShowsName?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const shown = workflow.view;
  if (!shown || shown.phase === 'draft') return null;
  if (titleShowsName && (shown.phase === 'pending' || shown.phase === 'saved')) {
    return <p className="sr-only" data-project-rename-outcome={shown.phase} id={id} role="status">
      {shown.phase === 'pending' ? COPY.pending : shown.storedName === shown.name ? COPY.saved(shown.name) : null}
    </p>;
  }
  const uncertain = shown.phase !== 'pending' && shown.phase !== 'saved' && shown.phase !== 'checking';
  const matched = shown.phase === 'matched';
  // `matched` keeps both of its buttons: on the project page Close only drops the view, so the title would fall back to a
  // cache that can still hold the old name, while Use Current Name puts the stored name there.
  const checkable = shown.phase === 'unconfirmed' || shown.phase === 'checking' || shown.phase === 'missing'
    || shown.phase === 'unreadable' || matched;
  const run = (action: () => void) => () => {
    if (workflow.busy) return;
    handRenameFocus(container.current, returnFocusRef);
    action();
  };
  const statusClass = matched
    ? 'space-y-1.5 rounded-floating bg-success-surface p-3 text-[12px] leading-5 text-primary'
    : uncertain
      ? 'space-y-1.5 rounded-floating bg-warn-surface p-3 text-[12px] leading-5 text-primary shadow-[inset_0_0_0_1px_var(--warn-border)]'
      : 'space-y-1.5 rounded-floating bg-control-fill px-3 py-2.5 text-[12px] leading-5 text-secondary';

  return (
    <div aria-busy={workflow.busy} className="space-y-2.5" data-project-rename-outcome={shown.phase} id={id} ref={container}>
      <div aria-atomic="true" aria-live="polite" className={statusClass} role="status">
        {shown.phase === 'pending' ? (
          <>
            <p className="font-medium text-primary">{COPY.pending}</p>
            <DialogDetails summary={COPY.details}>
              <p className="leading-5">{COPY.pendingNotice}</p>
            </DialogDetails>
          </>
        ) : shown.phase === 'checking' ? (
          <p>{COPY.checking}</p>
        ) : shown.phase === 'saved' ? (
          <>
            <p className="text-primary">{COPY.saved(shown.storedName ?? shown.name)}</p>
            {shown.storedName !== shown.name ? <p>{COPY.current(shown.name)}</p> : null}
          </>
        ) : shown.phase === 'unconfirmed' ? (
          <>
            <p className="font-medium">{COPY.unconfirmed}</p>
            <p>{COPY.unconfirmedBody}</p>
          </>
        ) : shown.phase === 'matched' ? (
          <>
            <p className="font-medium">{COPY.matched}</p>
            <DialogDetails summary={COPY.details}>
              <p className="leading-5">{COPY.matchedNotice}</p>
            </DialogDetails>
          </>
        ) : shown.phase === 'different' ? (
          <>
            <p className="font-medium">{shown.reason ?? COPY.different}</p>
            <DialogDetails summary={COPY.details}>
              <p className="leading-5">{COPY.differentNotice}</p>
            </DialogDetails>
          </>
        ) : shown.phase === 'missing' ? (
          <>
            <p className="font-medium">{COPY.missing}</p>
            <DialogDetails summary={COPY.details}>
              <p className="leading-5">{COPY.missingNotice}</p>
            </DialogDetails>
          </>
        ) : (
          <>
            <p className="font-medium">{COPY.unreadable}</p>
            <DialogDetails summary={COPY.details}>
              <p className="leading-5">{COPY.unreadableNotice}</p>
            </DialogDetails>
          </>
        )}
        {shown.requestedName && shown.phase !== 'saved' ? (
          <p className="break-words text-secondary">{COPY.requested(shown.requestedName)}</p>
        ) : null}
        {shown.storedName !== null && shown.phase !== 'saved' ? (
          <p className="break-words text-secondary">{COPY.stored(shown.storedName)}</p>
        ) : null}
      </div>
      {/* Once a check has read a different name there is nothing left to check: `different` offers only its two answers. */}
      {checkable ? (
        <div className="flex flex-wrap gap-2">
          <button
            aria-busy={workflow.busy || undefined}
            aria-disabled={workflow.busy || undefined}
            className={RECOVERY_BUTTON_CLASS}
            onClick={workflow.checkStoredName}
            type="button"
          >
            {COPY.checkStoredName}
          </button>
          {matched ? (
            <button
              aria-disabled={workflow.busy || undefined}
              className={RECOVERY_BUTTON_CLASS}
              onClick={run(workflow.useStoredName)}
              type="button"
            >
              {COPY.useStoredName}
            </button>
          ) : null}
        </div>
      ) : shown.phase === 'different' ? (
        <div className="flex flex-wrap gap-2">
          <button
            aria-busy={workflow.busy || undefined}
            aria-disabled={workflow.busy || undefined}
            className={RECOVERY_BUTTON_CLASS}
            onClick={run(workflow.renameAgain)}
            type="button"
          >
            {COPY.renameAgain}
          </button>
          <button
            aria-disabled={workflow.busy || undefined}
            className={RECOVERY_BUTTON_CLASS}
            onClick={run(workflow.useStoredName)}
            type="button"
          >
            {COPY.useStoredName}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function ProjectRenameDialog({ workflow }: { workflow: ProjectRenameWorkflow }) {
  const formId = useId();
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const shown = workflow.view;
  const projectId = shown?.projectId ?? null;
  const project = useLibraryStore((state) => (
    projectId ? state.projects.find((candidate) => candidate.id === projectId) ?? null : null
  ));
  if (!shown) return null;
  const editable = shown.phase === 'draft' || shown.phase === 'saved';
  const subtitle = project ? COPY.subtitle(project.name, project.documents.length) : COPY.description;
  const tone: DialogTone = shown.phase === 'matched'
    ? 'success'
    : shown.phase === 'unconfirmed' || shown.phase === 'different' || shown.phase === 'missing' || shown.phase === 'unreadable'
      ? 'warn'
      : 'tool';

  const footer = (
    <>
      <button
        className={DIALOG_CANCEL_BUTTON_CLASS}
        onClick={workflow.close}
        type="button"
      >
        {editable ? COPY.cancel : COPY.close}
      </button>
      {editable ? (
        <button
          className={DIALOG_SUBMIT_BUTTON_CLASS}
          disabled={!workflow.canSubmit}
          form={formId}
          type="submit"
        >
          {COPY.rename}
        </button>
      ) : null}
    </>
  );

  return (
    <Dialog
      footer={footer}
      icon={Pencil}
      initialFocusRef={input}
      onOpenChange={open => { if (!open) workflow.close(); }}
      open
      subtitle={subtitle}
      title={COPY.title}
      tone={tone}
    >
      <form
        aria-busy={workflow.busy}
        className="space-y-4"
        id={formId}
        onKeyDownCapture={event => {
          if (event.key === 'Escape' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) {
            event.stopPropagation();
          }
        }}
        onSubmit={event => {
          event.preventDefault();
          if (!composing.current) workflow.submit();
        }}
      >
        <TextField
          aria-describedby={editable ? undefined : 'project-panel-rename-outcome'}
          data-project-rename-name="true"
          id="project-panel-rename-name"
          inputRef={input}
          label={COPY.name}
          onChange={event => workflow.changeName(shown.projectId, shown.name, event.currentTarget.value)}
          onCompositionEnd={event => {
            composing.current = false;
            event.currentTarget.removeAttribute(DRAFT_ACTIVE_ATTRIBUTE);
          }}
          onCompositionStart={event => {
            composing.current = true;
            // Dialog reads this marker before the input's Escape handlers run.
            event.currentTarget.setAttribute(DRAFT_ACTIVE_ATTRIBUTE, 'true');
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) {
              if (event.key === 'Enter') event.preventDefault();
              if (event.key === 'Escape') event.stopPropagation();
            }
          }}
          maxLength={MAX_PROJECT_NAME_CHARS}
          note={editable ? projectNameLimitNote(shown.name) : undefined}
          readOnly={workflow.readOnly}
          value={shown.name}
        />
        <ProjectRenameOutcome id="project-panel-rename-outcome" returnFocusRef={input} workflow={workflow} />
      </form>
    </Dialog>
  );
}
