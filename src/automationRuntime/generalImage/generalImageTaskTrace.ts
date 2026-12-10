import {
  GENERAL_IMAGE_VIEW_LIMITS,
  type GeneralImageActivityEvent, type GeneralImageJournalEntry, type GeneralImageMeasurement, type GeneralImageTaskPhase, type GeneralImageTaskView,
} from '@/lib/automation/generalImage/types';
import type { GeneralImageTaskLifecycle } from './generalImageTaskKeep';

interface TaskTracePorts {
  readonly view: () => GeneralImageTaskView;
  readonly set: (next: Partial<GeneralImageTaskView>) => void;
  readonly now: () => number;
  readonly lifecycle: GeneralImageTaskLifecycle;
  readonly endDeadline: () => void;
}

export function createGeneralImageTaskTrace(ports: TaskTracePorts) {
  let requestSequence = 0;

  const beginRequest = (
    kind: GeneralImageTaskView['activeRequest'] extends infer T ? (T extends Readonly<{ kind: infer K }> ? K : never) : never,
    extra: Readonly<{ candidateId?: string; reservedMicros?: number }> = {},
  ) => {
    const token = ++requestSequence;
    ports.set({ activeRequest: Object.freeze({ kind, startedAt: ports.now(), ...extra }) });
    return Object.freeze({ token, epoch: ports.lifecycle.epoch, taskId: ports.view().taskId, assignmentId: ports.view().assignmentId });
  };
  const noteLateResult = (request: Readonly<{ epoch: number; taskId: string | null; assignmentId: string | null }>) => {
    if (request.taskId === null || request.assignmentId !== ports.view().assignmentId) return;
    const summary = ports.view().tasks.find(task => task.taskId === request.taskId);
    if (summary === undefined) return;
    ports.set({
      tasks: Object.freeze(
        ports.view().tasks.map(task =>
          task.taskId === request.taskId ? Object.freeze({ ...task, lateResultsIgnored: task.lateResultsIgnored + 1 }) : task,
        ),
      ),
    });
  };
  const endRequest = (
    request: Readonly<{ token: number; epoch: number; taskId: string | null; assignmentId: string | null }>,
    trackLate = true,
  ) => {
    const ownsActiveRequest =
      request.token === requestSequence && request.taskId === ports.view().taskId && request.assignmentId === ports.view().assignmentId;
    if (ownsActiveRequest) {
      ports.set({ activeRequest: null, partialPreview: null, imageEditDispatch: null });
    }
    if (trackLate && (request.epoch !== ports.lifecycle.epoch || request.taskId !== ports.view().taskId || request.assignmentId !== ports.view().assignmentId)) {
      noteLateResult(request);
    }
  };

  const recordTask = (outcome: GeneralImageTaskPhase, keptStep: number | null = null) => {
    if (!ports.lifecycle.running) ports.endDeadline();
    const view = ports.view();
    if (view.taskId === null || view.startedAt === null) return;
    const previous = view.tasks.find(task => task.taskId === view.taskId);
    if (
      (previous?.keptStep !== undefined && previous.keptStep !== null)
      || (keptStep === null && (previous?.outcome === 'stopped' || previous?.outcome === 'expired'))
    ) {
      return;
    }
    const summary = Object.freeze({
      criteriaRevisions: Object.freeze([]),
      taskId: view.taskId,
      step: view.step,
      outcome,
      terminalReason: view.terminalReason ?? null,
      delivery: view.delivery ?? null,
      startedAt: view.startedAt,
      endedAt: ports.now(),
      modelCalls: view.modelCalls,
      experiments: view.experiments,
      inspections: view.inspections,
      candidates: view.candidates.length,
      keptStep,
      lateResultsIgnored: previous?.lateResultsIgnored ?? 0,
    });
    ports.set({
      tasks: Object.freeze(
        [...view.tasks.filter(task => task.taskId !== summary.taskId), summary].slice(-GENERAL_IMAGE_VIEW_LIMITS.maxTaskSummaries),
      ),
    });
  };

  const journal = (
    stage: GeneralImageJournalEntry['stage'],
    summary: string,
    candidateId?: string,
    measurement?: GeneralImageMeasurement,
    explicitEvent?: GeneralImageActivityEvent,
  ) => {
    const event: GeneralImageActivityEvent =
      explicitEvent
      ?? (stage === 'experiment'
        ? 'experiment-started'
        : stage === 'review'
          ? 'verdict'
          : stage === 'question'
            ? 'question'
            : stage === 'failure'
              ? 'failure'
              : stage);
    const entry = {
      sequence: ports.view().journal.length === 0 ? 1 : ports.view().journal[ports.view().journal.length - 1]!.sequence + 1,
      stage,
      summary,
      at: ports.now(),
      event,
      taskId: ports.view().taskId ?? '',
      step: ports.view().step,
      ...(candidateId === undefined ? {} : { candidateId }),
      ...(measurement === undefined ? {} : { measurement }),
    };
    ports.set({ journal: Object.freeze([...ports.view().journal, entry].slice(-GENERAL_IMAGE_VIEW_LIMITS.maxActivityEntries)) });
  };

  return { beginRequest, endRequest, recordTask, journal };
}
