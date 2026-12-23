import { useCallback, useRef } from 'react';
import { answerRunEnded, answerRunOf, type PersonAnswer } from '@/lib/automation/project/decide';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { recordDeliveryStep } from '@/ui/projects/catalogue-flow/deliveryStep';
import { useProjectMethodFixes } from '@/ui/projects/project-methods-lazy/ProjectMethodFixMenu';
import type { ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { useProjectMethodGroupDecisions } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { clearNotedAnswer, decideAnswers, noteAnswer, type AnswersGiven, type AnswersRefused } from './answers';

/** One run's answers on this screen: what is saved, and the one way to give an answer (`answers.ts` writes it). */
export function useDecide(project: LibraryProject, jobId: string, job: AutomationJobRecord | null) {
  const { store, read } = useProjectMethodGroupDecisions(project, jobId);
  const fixes = useProjectMethodFixes(project, jobId, job, read);
  const run = job ? answerRunOf(job) : null;
  const seen = useRef({ project, run, fixes });
  seen.current = { project, run, fixes };

  /** One press on held photos of the ended run, all or nothing. It joins the project's undo order. `as` is the run the person read, when that was earlier. */
  const decide = useCallback((rows: readonly ProjectMethodResultRow[], kind: PersonAnswer, as = seen.current.run): AnswersGiven | AnswersRefused => {
    if (!as) return { ok: false, reason: 'stale' };
    const { id, createdAt } = seen.current.project;
    const press = { project: { id, createdAt }, run: as, store };
    const made = decideAnswers({ ...press, rows, kind });
    if (!made.ok) return made;
    seen.current.fixes.forget(rows);
    recordDeliveryStep({ ...press, answers: made.answers });
    return made;
  }, [store]);

  /** One card's own answer. A Ready card, and a photo held by a run still going, take no delivery decision, so the ledger alone keeps it. */
  const answer = useCallback((row: ProjectMethodResultRow, kind: PersonAnswer): boolean => {
    const { run: as, project: own, fixes: { forget, setFailedOrdinal } } = seen.current;
    const held = row.state === 'needs-check' || row.state === 'uncertain';
    const ok = held && as !== null && answerRunEnded(as) && !row.staleLook ? decide([row], kind).ok : noteAnswer(own, jobId, row, kind);
    if (ok) forget([row]);
    setFailedOrdinal(ok ? null : row.ordinal);
    return ok;
  }, [decide, jobId]);
  const clear = useCallback((row: ProjectMethodResultRow) => {
    const { project: own, fixes: { forget, setFailedOrdinal } } = seen.current;
    forget([row]);
    setFailedOrdinal(clearNotedAnswer(own, jobId, row.ordinal) ? null : row.ordinal);
  }, [jobId]);
  const { forget: _forget, setFailedOrdinal: _setFailedOrdinal, ...saved } = fixes;
  return { store, read, run, decide, fixes: { ...saved, answer, clear } };
}
