import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { writeContextForget } from '@/lib/automation/project/context/contextForgetStore';
import { reasonPhrase } from '@/lib/automation/project/context/contextWhyCopy';
import type { ContextHoldReason } from '@/lib/automation/project/context/contextTypes';
import { buildProjectContext, type ProjectContextEvent } from '@/lib/automation/project/context/projectContext';
import { inferProjectAdjustments } from '@/lib/automation/project/context/projectInference';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectContextSourceDeps } from './projectContextSources';
import { PROJECT_CONTEXT_LEARNED_COPY as COPY } from './projectContextLearnedCopy';
import { GHOST } from './projectMethodsStyles';

/**
 * What It Has Learned: one collapsed disclosure under the saved Looks. Opened, it reads each Look's earlier choices
 * (`readProjectContextEvents`, at most `MAX_LEARNED_LOOKS` Looks, newest first), lists every adjustment those choices
 * support as its own sentence, and offers Forget per line. Forget writes one entry to the project's forget store; the
 * person's decisions, fixes, ledger and notes are never changed. Nothing is read while the disclosure is closed, and
 * closing it aborts a read in flight.
 */

export const MAX_LEARNED_LOOKS = 10;

export interface ProjectContextLearnedLook {
  readonly lookId: string;
  readonly name: string;
  /** The Look's newest save time; newest Looks are read first. */
  readonly savedAt?: number;
}

type Project = Pick<LibraryProject, 'id' | 'createdAt' | 'documents'>;

export interface ProjectContextLearnedPanelProps {
  readonly project: Project;
  readonly looks: readonly ProjectContextLearnedLook[];
  /** Where events are read from; defaults to the jobs database and the stored decisions, fixes and ledger. */
  readonly sources?: Omit<ProjectContextSourceDeps, 'signal'>;
  readonly now?: () => number;
}

interface LearnedLine {
  readonly key: string;
  readonly order: number;
  readonly lookId: string;
  readonly lookName: string;
  readonly reason: ContextHoldReason;
  readonly sentence: string;
}

const lineKey = (lookId: string, reason: string) => JSON.stringify([lookId, reason]);

export function ProjectContextLearnedPanel({ project, looks, sources, now = Date.now }: ProjectContextLearnedPanelProps): ReactNode {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState(null as readonly LearnedLine[] | null);
  const [failed, setFailed] = useState(false);
  const [notices, setNotices] = useState([] as readonly { readonly key: string; readonly phrase: string }[]);
  const [forgetFailed, setForgetFailed] = useState(false);
  const bodyId = useId();
  const controller = useRef(null as AbortController | null);

  const shown = useMemo(() => [...looks]
    .sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0))
    .slice(0, MAX_LEARNED_LOOKS), [looks]);
  // The dialog passes a fresh array each render; reading keys on the Looks themselves, not the array.
  const shownKey = JSON.stringify(shown.map(look => [look.lookId, look.name]));
  const latest = useRef({ shown, project, sources, now });
  latest.current = { shown, project, sources, now };

  const readLook = useCallback(async (look: ProjectContextLearnedLook, order: number, signal: AbortSignal): Promise<LearnedLine[]> => {
    const { project: current, sources: deps, now: clock } = latest.current;
    const { readProjectContextEvents } = await import('./projectContextSources');
    signal.throwIfAborted();
    const events: readonly ProjectContextEvent[] = await readProjectContextEvents(current, look.lookId,
      { database: automationJobsDatabase, ...deps, signal });
    signal.throwIfAborted();
    return inferProjectAdjustments(buildProjectContext(events, clock())).map(adjustment => ({
      key: `${lineKey(look.lookId, adjustment.reason)}:${adjustment.kind}:${adjustment.override ?? ''}`,
      order, lookId: look.lookId, lookName: look.name, reason: adjustment.reason, sentence: adjustment.why.sentence,
    }));
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const ctrl = new AbortController();
    controller.current = ctrl;
    setLines(null);
    setFailed(false);
    setNotices([]);
    setForgetFailed(false);
    void (async () => {
      const all: LearnedLine[] = [];
      const looksNow = latest.current.shown;
      for (let index = 0; index < looksNow.length; index++) all.push(...await readLook(looksNow[index]!, index, ctrl.signal));
      if (!ctrl.signal.aborted) setLines(all);
    })().catch(() => { if (!ctrl.signal.aborted) setFailed(true); });
    return () => { ctrl.abort(); if (controller.current === ctrl) controller.current = null; };
  }, [open, readLook, shownKey]);

  const forget = useCallback((line: LearnedLine) => {
    const ctrl = controller.current;
    if (!ctrl) return;
    const { project: current, shown: looksNow, now: clock } = latest.current;
    if (!writeContextForget(current.id, { lookId: line.lookId, reason: line.reason, at: clock() })) {
      setForgetFailed(true);
      return;
    }
    setForgetFailed(false);
    const key = lineKey(line.lookId, line.reason);
    const phrase = reasonPhrase(line.reason);
    setNotices(previous => [...previous.filter(notice => notice.key !== key), { key, phrase }]);
    setLines(previous => previous?.filter(entry => lineKey(entry.lookId, entry.reason) !== key) ?? previous);
    const index = looksNow.findIndex(look => look.lookId === line.lookId);
    if (index < 0) return;
    readLook(looksNow[index]!, index, ctrl.signal).then(fresh => {
      if (ctrl.signal.aborted) return;
      setLines(previous => previous
        ? [...previous.filter(entry => entry.lookId !== line.lookId), ...fresh].sort((a, b) => a.order - b.order)
        : previous);
    }, () => { if (!ctrl.signal.aborted) setFailed(true); });
  }, [readLook]);

  if (!shown.length) return null;
  return <section className="grid gap-2" data-project-context-learned={open ? 'open' : 'closed'}>
    <button aria-controls={bodyId} aria-expanded={open} className={`${GHOST} justify-self-start`}
      onClick={() => setOpen(value => !value)} type="button">
      <ChevronRight aria-hidden="true" className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-90' : ''}`} />
      {COPY.title}
    </button>
    {open ? <div className="grid gap-2 pl-1" id={bodyId}>
      {notices.map(notice => <p className="text-[12px] text-secondary" data-project-context-learned-forgotten="true"
        key={notice.key} role="status">{COPY.forgotten(notice.phrase)}</p>)}
      {forgetFailed ? <p className="text-[12px] text-primary" role="alert">{COPY.forgetFailed}</p> : null}
      {failed ? <p className="text-[12px] text-primary" data-project-context-learned-failed="true" role="status">{COPY.failed}</p>
        : lines === null ? <p className="text-[12px] text-secondary" role="status">{COPY.reading}</p>
          : lines.length === 0 ? notices.length ? null : <p className="text-[12px] text-secondary" data-project-context-learned-empty="true">{COPY.empty}</p>
            : <ul className="grid gap-1.5">
              {lines.map(line => <li className="flex items-start gap-3" data-project-context-learned-line={line.reason} key={line.key}>
                <p className="min-w-0 flex-1 text-[12px] tabular-nums text-primary">
                  <span className="font-medium">{line.lookName}</span>{' · '}{line.sentence}
                </p>
                <button aria-label={COPY.forgetLabel(line.lookName, reasonPhrase(line.reason))} className={GHOST}
                  onClick={() => forget(line)} type="button">{COPY.forget}</button>
              </li>)}
            </ul>}
    </div> : null}
  </section>;
}

export default ProjectContextLearnedPanel;
