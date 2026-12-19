import { useState } from 'react';

import * as Dialog from '@radix-ui/react-dialog';
import { RefreshCw, X } from 'lucide-react';

import { BusyMark } from '@/ui/primitives/BusyMark';
import type { AutomationJobHistoryOwner } from '@/ui/automation/jobs/useAutomationJobHistoryReview';

import {
  JOB_HISTORY_COPY, jobHistoryAttempt, jobHistoryCapture, jobHistoryEvent, jobHistoryEventLabel,
  jobHistoryOmitted, jobHistoryPage, jobHistoryPhase, jobHistoryStatus, jobHistoryTime, jobHistoryUnreadable,
} from './jobHistoryCopy';
import { jobHistoryRowsPage, type JobHistoryPhase, type JobHistoryAttempt, type JobHistoryEvent } from './jobHistoryModel';
import { useJobHistorySnapshot } from './useJobHistorySnapshot';

export interface JobHistoryReviewProps {
  readonly owner: AutomationJobHistoryOwner;
  readonly liveUpdatedAt: number | null;
  readonly onRestoreFocus: () => void;
}

const CONTROL_CLASS = 'btn btn-quiet focus-ring mo-press inline-flex min-h-11 items-center justify-center gap-2 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover';
type Section = 'attempts' | 'phases' | 'events';

/** Recorded attempts, current phases and sampled events remain separate evidence, never an inferred timeline. */
export function JobHistoryReview({ owner, liveUpdatedAt, onRestoreFocus }: JobHistoryReviewProps) {
  const copy = JOB_HISTORY_COPY;
  const { snapshot, refresh, loadEvents } = useJobHistorySnapshot(owner);
  const [position, setPosition] = useState<{ section: Section; page: number }>({ section: 'attempts', page: 0 });
  const { job, events, busy } = snapshot;
  const section = position.section;
  const rows: readonly (JobHistoryAttempt | JobHistoryPhase | JobHistoryEvent)[] = section === 'attempts'
    ? job?.attempts ?? [] : section === 'phases' ? job?.phases ?? [] : events?.rows ?? [];
  const page = jobHistoryRowsPage(rows, position.page);
  const hasCapture = section === 'events' ? events !== null : job !== null;
  const omitted = section === 'attempts' ? job?.omittedAttempts ?? 0
    : section === 'phases' ? job?.omittedPhases ?? 0 : events?.omitted ?? 0;

  return <Dialog.Root open onOpenChange={(open) => { if (!open) owner.close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
      <Dialog.Content
        className="fixed inset-0 z-50 flex max-h-[100dvh] flex-col overflow-hidden bg-elevated text-primary [box-shadow:var(--shadow-dialog)] outline-none data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out sm:inset-auto sm:left-1/2 sm:top-1/2 sm:max-h-[calc(100dvh-48px)] sm:w-[min(800px,calc(100vw-48px))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-dialog"
        data-gimpshop-focus-layer="true"
        data-automation-workspace-host="true"
        data-automation-job-history="true"
        ref={owner.bindContent}
        onOpenAutoFocus={(event) => { if (!owner.mayFocus()) event.preventDefault(); }}
        onCloseAutoFocus={(event) => { event.preventDefault(); onRestoreFocus(); }}
        onEscapeKeyDown={(event) => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline bg-elevated px-4 py-3">
          <Dialog.Title className="text-[15px] font-semibold leading-5">{copy.title}</Dialog.Title>
          <Dialog.Close asChild><button aria-label={copy.close} className={CONTROL_CLASS} type="button"><X aria-hidden="true" className="h-4 w-4" /></button></Dialog.Close>
        </header>
        <div className="min-h-0 space-y-3 overflow-y-auto p-4 text-[12px]">
          <Dialog.Description className="leading-5 text-secondary">{copy.description}</Dialog.Description>
          {job ? <p className="text-secondary">{jobHistoryCapture('job', job.capturedAt)} {job.outcomeLabel ?? jobHistoryStatus(job.status)}</p> : null}
          {events ? <p className="text-secondary">{jobHistoryCapture('events', events.capturedAt)}</p> : null}
          {job && job.updatedAt !== liveUpdatedAt ? <p className="rounded border border-warn-border bg-warn-surface p-3 text-primary" role="status">{copy.changed}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button aria-disabled={busy} aria-busy={busy} className={CONTROL_CLASS} onClick={refresh} type="button">
              {busy ? <BusyMark size={16} /> : <RefreshCw aria-hidden="true" className="h-4 w-4" />}{copy.refresh}
            </button>
          </div>
          <div aria-live="polite" aria-atomic="true" className="space-y-2">
            {busy ? <p className="text-secondary">{copy.reading}</p> : null}
            {snapshot.jobError ? <p className="rounded border border-warn-border p-3">{snapshot.jobError}</p> : null}
            {snapshot.eventsError ? <p className="rounded border border-warn-border p-3">{snapshot.eventsError}</p> : null}
          </div>
          <nav aria-label={copy.title} className="flex flex-wrap gap-2">
            {(['attempts', 'phases', 'events'] as const).map((value) => <button
              aria-pressed={section === value} className={`${CONTROL_CLASS} ${section === value ? 'border-accent bg-accent-surface' : ''}`}
              key={value} onClick={() => setPosition({ section: value, page: 0 })} type="button"
            >{copy[value]}</button>)}
          </nav>
          <section aria-label={copy[section]} className="space-y-3">
            <h2 className="font-medium">{copy[section]}</h2>
            <p className="leading-5 text-secondary">{section === 'attempts' ? copy.attemptsHelp : section === 'phases' ? copy.phasesHelp : copy.eventsHelp}</p>
            {section === 'events' ? <>
              <button aria-disabled={busy} className={CONTROL_CLASS} onClick={loadEvents} type="button">{copy.loadEvents}</button>
              {!snapshot.eventsRequested ? <p className="text-secondary">{copy.eventsNotRequested}</p> : null}
              {events && events.unreadable > 0 ? <p className="rounded border border-warn-border p-3 text-primary">{jobHistoryUnreadable(events.unreadable)}</p> : null}
            </> : null}
            {omitted > 0 ? <p className="rounded border border-warn-border p-3 text-primary">{jobHistoryOmitted(omitted, section === 'attempts' ? 'attempt' : section === 'phases' ? 'phase' : 'event')}</p> : null}
            {hasCapture ? <>
              <p aria-live="polite" className="text-secondary">{jobHistoryPage(page.page, page.pages, rows.length)}</p>
              {rows.length === 0 ? <p className="rounded-floating border border-dashed border-hairline p-3 text-secondary">{section === 'attempts' ? copy.noAttempts : section === 'phases' ? copy.noPhases : copy.noEvents}</p>
                : <ol className="space-y-2">{page.rows.map((row, index) => <li className="space-y-2 rounded-floating border border-hairline p-3" key={`${section}:${page.page}:${index}`}>
                  {'sequence' in row ? <>
                    <div className="flex flex-wrap justify-between gap-2"><h3 className="font-medium">{jobHistoryEvent(row.sequence)}</h3><span>{jobHistoryEventLabel(row.type)}</span></div>
                    <p className="text-secondary">{jobHistoryTime(row.createdAt)}</p>
                    <p className="whitespace-pre-wrap break-words text-primary">{row.message}</p>
                  </> : <>
                    <div className="flex flex-wrap justify-between gap-2"><h3 className="break-words font-medium">{'number' in row ? jobHistoryAttempt(row.number) : jobHistoryPhase(row.ordinal, row.label)}</h3><span>{jobHistoryStatus(row.status)}</span></div>
                    <dl className="grid gap-x-3 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">
                      <dt className="text-secondary">{copy.started}</dt><dd>{row.startedAt === null ? copy.noStart : jobHistoryTime(row.startedAt)}</dd>
                      <dt className="text-secondary">{copy.ended}</dt><dd>{row.endedAt === null ? copy.noEnd : jobHistoryTime(row.endedAt)}</dd>
                      <dt className="text-secondary">{copy.reason}</dt><dd className="whitespace-pre-wrap break-words">{row.reason ?? copy.noReason}</dd>
                    </dl>
                  </>}
                  {row.shortened ? <p className="text-secondary">{copy.shortened}</p> : null}
                </li>)}</ol>}
              <nav aria-label={copy[section]} className="flex flex-wrap justify-between gap-2">
                <button className={CONTROL_CLASS} disabled={page.page === 0} onClick={() => setPosition({ section, page: page.page - 1 })} type="button">{copy.previous}</button>
                <button className={CONTROL_CLASS} disabled={page.page === page.pages - 1} onClick={() => setPosition({ section, page: page.page + 1 })} type="button">{copy.next}</button>
              </nav>
            </> : null}
          </section>
        </div>
        <footer className="flex shrink-0 justify-end border-t border-hairline bg-dialog-footer px-4 py-3">
          <Dialog.Close asChild><button className={CONTROL_CLASS} type="button">{copy.returnToJobs}</button></Dialog.Close>
        </footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
