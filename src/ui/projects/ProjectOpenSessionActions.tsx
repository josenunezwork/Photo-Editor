import type { KeyboardEvent } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { ChevronDown } from 'lucide-react';
import { PROJECT_OPEN_SESSION_COPY as COPY, projectOpenSessionChoice, projectOpenSessionState, projectOpenSessionSummary, projectOpenSessionContinueLabel } from './projectOpenSessionCopy';
import type { ProjectOpenSessionTarget } from './projectOpenSessionModel';
import type { ProjectOpenSessionStatusValue, useProjectOpenSessionWorkflow } from './useProjectOpenSessionWorkflow';

type Workflow = ReturnType<typeof useProjectOpenSessionWorkflow>;

function preserveComposition(event: KeyboardEvent<HTMLButtonElement>) {
  if ((event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
    && (event.key === 'Enter' || event.key === ' ' || event.key === 'Escape')) {
    event.preventDefault(); event.stopPropagation();
  }
}

export function ProjectOpenSessionActions({ refId, title, sessions, blocked, workflow }: {
  refId: string;
  title: string;
  sessions: readonly ProjectOpenSessionTarget[];
  blocked: boolean;
  workflow: Workflow;
}) {
  const chooser = workflow.chooser?.refId === refId ? workflow.chooser : null;
  if (sessions.length === 0 && !chooser) return null;
  const multiple = sessions.length > 1;
  const continueButton = (
    <button
      aria-disabled={blocked}
      aria-label={projectOpenSessionContinueLabel(title, sessions, blocked)}
      className="btn btn-quiet focus-ring mo-press flex min-h-7 w-full items-center justify-between gap-2 rounded border border-transparent bg-button-fill px-2.5 text-left text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
      data-project-doc-continue={refId}
      onClick={event => { if (!chooser) workflow.begin(sessions, event.currentTarget); }}
      onKeyDown={preserveComposition}
      title={blocked ? COPY.busy : undefined}
      type="button"
    >
      <span>{COPY.continue}</span>
      {multiple ? <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> : null}
    </button>
  );
  return (
    <div className="mt-2 min-w-0 border-t border-border pt-2" data-project-open-session={refId}>
      {multiple || chooser ? <Popover.Root open={chooser !== null} onOpenChange={open => { if (!open) workflow.closeChooser(chooser?.visit); }}>
        <Popover.Trigger asChild>{continueButton}</Popover.Trigger>
        {chooser ? (
          <Popover.Portal>
            <Popover.Content
              aria-label={COPY.choose}
              className="z-dialog flex max-h-[var(--radix-popover-content-available-height)] w-[min(360px,calc(100vw-24px))] flex-col overflow-hidden rounded-floating border border-hairline bg-elevated p-2 text-[12px] text-primary shadow-floating"
              collisionPadding={12}
              data-project-open-session-chooser={refId}
              onCloseAutoFocus={event => { event.preventDefault(); workflow.restoreChooserFocus(chooser.visit); }}
              onEscapeKeyDown={event => {
                if (event.isComposing || event.keyCode === 229) { event.preventDefault(); event.stopPropagation(); }
              }}
              sideOffset={4}
            >
              <p className="mb-2 shrink-0 font-medium">{COPY.choose}</p>
              <p className="mb-2 shrink-0 text-[11px] text-secondary">{COPY.origin}</p>
              <div className="min-h-0 flex-1 max-h-64 space-y-1 overflow-y-auto overscroll-contain">
                {chooser.targets.map(target => (
                  <button
                    aria-current={target.current ? 'page' : undefined}
                    aria-label={projectOpenSessionChoice(target)}
                    className="focus-ring block min-h-11 w-full rounded px-2 py-2 text-left transition-colors duration-150 ease-pro hover:bg-hover"
                    key={target.tabId}
                    onClick={event => workflow.choose(target, event.currentTarget)}
                    onKeyDown={preserveComposition}
                    type="button"
                  >
                    <span className="block break-words">{COPY.tabPosition(target.position)} · {target.title}</span>
                    <span className="block text-[11px] text-secondary">{projectOpenSessionState(target)}</span>
                  </button>
                ))}
              </div>
            </Popover.Content>
          </Popover.Portal>
        ) : null}
      </Popover.Root> : continueButton}
      <p className="mt-1 text-[11px] text-secondary">{sessions.length > 0 ? projectOpenSessionSummary(sessions) : COPY.unavailable}</p>
    </div>
  );
}

export function ProjectOpenSessionStatus({ status, onDismiss }: {
  status: ProjectOpenSessionStatusValue | null;
  onDismiss: (gesture: HTMLButtonElement) => void;
}) {
  if (!status) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-floating bg-panel px-3 py-2 text-[12px] text-primary"
      data-project-open-session-status={status.pending ? 'pending' : 'refused'} role="status">
      <p className="min-w-0 flex-1 break-words">{status.pending ? COPY.pending(status.title) : status.reason}</p>
      {!status.pending ? (
        <button className="btn btn-quiet focus-ring mo-press min-h-8 rounded border border-transparent bg-button-fill px-2 font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
          onClick={event => onDismiss(event.currentTarget)} onKeyDown={preserveComposition} type="button">{COPY.dismiss}</button>
      ) : null}
    </div>
  );
}
