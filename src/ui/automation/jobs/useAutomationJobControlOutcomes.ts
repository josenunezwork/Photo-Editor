import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { useAutomationJobCoordinator } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { automationJobsDatabase, type AutomationJobMutationResult } from '@/lib/automation/project/jobs/database';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';

import {
  AUTOMATION_JOB_CONTROL_OUTCOME_LIMIT,
  automationJobPendingControl,
  automationJobReturnedControl,
  automationJobSavedControlState,
  type AutomationJobControlAcknowledgement,
  type AutomationJobSavedStateInspection,
  type AutomationJobControlCommand,
  type AutomationJobControlKind,
  type AutomationJobControlOutcomeRecord,
} from './automationJobControlOutcomes';
import {
  AUTOMATION_JOB_CONTROL_OUTCOME_COPY,
  automationJobControlAnnouncement,
} from './automationJobControlOutcomeCopy';

interface ControlRequest {
  superseded: boolean;
  readonly jobId: string;
  readonly jobName: string;
  readonly kind: AutomationJobControlKind;
  readonly visit: object;
  readonly session: object;
  readonly intent: number;
  readonly outcome: AutomationJobControlOutcomeRecord;
}

interface ControlPresentation {
  /** Focus is replaceable; true claims successful alert speech in the dialog channel. */
  readonly handoff: (job: Pick<AutomationJobRecord, 'id' | 'status'>) => boolean | void;
  readonly settle: () => void;
}

/**
 * Jobs controls keep their exact identity until native settlement, including
 * across section moves and closed visits. Presentation requires the admitting
 * visit; a rejected call cannot establish whether persistence completed.
 * See AutomationJobControlOutcomeRecord for the retained scalar boundary.
 */
export function useAutomationJobControlOutcomes(
  open: boolean,
  getVisit: () => object | null,
  onGesture: () => void,
  announce: (text: string, resumeSaved?: boolean, alertAcknowledged?: boolean) => void,
) {
  const { requestJobControl, setJobNotBefore, setJobPinned, markJobReviewed } = useAutomationJobCoordinator();
  const mountedRef = useRef(false);
  const sessionRef = useRef<object | null>(null);
  const requestsRef = useRef(new Map<string, ControlRequest>());
  const cancellationsRef = useRef(new Map<string, ControlRequest>());
  const completedRef = useRef(new Map<string, AutomationJobControlOutcomeRecord>());
  const latestRef = useRef<AutomationJobControlOutcomeRecord | null>(null);
  const sequenceRef = useRef(0);
  const intentRef = useRef(0);
  const [, setVersion] = useState(0);
  const [latest, setLatest] = useState<AutomationJobControlOutcomeRecord | null>(null);

  const update = useCallback(() => {
    if (mountedRef.current) setVersion((version) => version + 1);
  }, []);
  const retirePresentation = useCallback(() => { intentRef.current += 1; }, []);
  const retireVisit = useCallback(() => {
    sessionRef.current = null;
    intentRef.current += 1;
    completedRef.current.clear();
    cancellationsRef.current.clear();
    latestRef.current = null;
    if (mountedRef.current) setLatest(null);
    update();
  }, [update]);

  useLayoutEffect(() => {
    const cancellations = cancellationsRef.current;
    mountedRef.current = true;
    return () => { mountedRef.current = false; sessionRef.current = null; cancellations.clear(); };
  }, []);
  useLayoutEffect(() => {
    retireVisit();
    const session = open ? {} : null;
    sessionRef.current = session;
    return () => { if (sessionRef.current === session) sessionRef.current = null; };
  }, [open, retireVisit]);

  const isCurrent = useCallback((request: ControlRequest, includeSuperseded = false) => mountedRef.current
    && (includeSuperseded || !request.superseded)
    && (request.kind === 'cancel' ? cancellationsRef.current : requestsRef.current).get(request.jobId) === request
    && sessionRef.current === request.session && getVisit() === request.visit, [getVisit]);

  const begin = useCallback((jobId: string, jobName: string, command: AutomationJobControlCommand | null) => {
    const session = sessionRef.current;
    const visit = getVisit();
    if (!session || !visit || requestsRef.current.has(jobId)) return null;
    onGesture();
    const sequence = ++sequenceRef.current;
    const cancellation = cancellationsRef.current.get(jobId);
    // The latest summary can outlive its bounded per-job cache entry.
    const prior = latestRef.current?.jobId === jobId
      ? latestRef.current : cancellation && !cancellation.superseded
        ? cancellation.outcome : completedRef.current.get(jobId);
    const priorAcknowledgement = prior?.acknowledgement;
    const outcome: AutomationJobControlOutcomeRecord = {
      sequence, jobId, jobName,
      acknowledgement: command ? automationJobPendingControl(command)
        : priorAcknowledgement?.phase === 'pending' && priorAcknowledgement.command.kind === 'cancel'
          ? { ...priorAcknowledgement, phase: 'unconfirmed', text: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.cancelPendingAtRead }
          : priorAcknowledgement ?? null,
      inspection: command ? null : { phase: 'pending', state: null, text: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.checkPending },
    };
    const request: ControlRequest = { superseded: false, jobId, jobName, kind: command?.kind ?? 'check',
      visit, session, intent: ++intentRef.current, outcome };
    if (cancellation) cancellation.superseded = true;
    requestsRef.current.set(jobId, request);
    latestRef.current = outcome;
    setLatest(outcome);
    update();
    return request;
  }, [getVisit, onGesture, update]);

  const beginCancellation = useCallback((jobId: string, jobName: string, command: AutomationJobControlCommand) => {
    const session = sessionRef.current;
    const visit = getVisit();
    if (!session || !visit) return null;
    try { onGesture(); } catch {
      // Optional presentation retirement cannot veto a confirmed cancellation.
    }
    const outcome: AutomationJobControlOutcomeRecord = { sequence: ++sequenceRef.current, jobId, jobName,
      acknowledgement: automationJobPendingControl(command), inspection: null };
    const request: ControlRequest = { superseded: false, jobId, jobName, kind: 'cancel',
      visit, session, intent: ++intentRef.current, outcome };
    const ordinary = requestsRef.current.get(jobId);
    if (ordinary) ordinary.superseded = true;
    // Replacing observation identity never replaces or limits an outstanding native call.
    cancellationsRef.current.set(jobId, request);
    latestRef.current = outcome;
    try { setLatest(outcome); update(); } catch {
      // The observation token still returns to its native settlement owner.
    }
    return request;
  }, [getVisit, onGesture, update]);

  const settle = useCallback((request: ControlRequest, outcome: AutomationJobControlOutcomeRecord, presentationAnnounced = false) => {
    let announcement: string | null = null;
    let resumeSaved = false;
    let alertAcknowledged = false;
    if (isCurrent(request, true)) {
      if (!request.superseded) {
        completedRef.current.delete(request.jobId);
        completedRef.current.set(request.jobId, outcome);
        while (completedRef.current.size > AUTOMATION_JOB_CONTROL_OUTCOME_LIMIT) {
          const oldest = completedRef.current.keys().next().value;
          if (oldest === undefined) break;
          completedRef.current.delete(oldest);
        }
        if (latestRef.current?.sequence === request.outcome.sequence) {
          latestRef.current = outcome;
          setLatest(outcome);
        }
      }
      // Confirmed Resume and alert acknowledgement remain historical facts after a newer Cancel.
      resumeSaved = request.kind === 'resume' && outcome.acknowledgement?.phase === 'acknowledged';
      alertAcknowledged = request.kind === 'acknowledge' && outcome.acknowledgement?.phase === 'acknowledged';
      if ((intentRef.current === request.intent || resumeSaved || alertAcknowledged) && !presentationAnnounced) {
        const text = request.kind === 'check' ? outcome.inspection?.text : outcome.acknowledgement?.text;
        if (text) announcement = resumeSaved ? text : automationJobControlAnnouncement(request.jobName, text);
      }
    }
    const requests = request.kind === 'cancel' ? cancellationsRef.current : requestsRef.current;
    if (requests.get(request.jobId) === request) requests.delete(request.jobId);
    update();
    if (announcement) {
      try {
        if (resumeSaved) announce(announcement, true);
        else if (alertAcknowledged) announce(announcement, false, true);
        else announce(announcement);
      } catch {
        // Optional speech cannot retain pending ownership or change the saved result.
      }
    }
  }, [announce, isCurrent, update]);

  const runCancel = useCallback(async (jobId: string, jobName: string) => {
    const command: AutomationJobControlCommand = Object.freeze({ kind: 'cancel', requested: 'cancel' });
    let request: ControlRequest | null = null;
    try { request = beginCancellation(jobId, jobName, command); } catch {
      // Observation is optional; the confirmed native dispatch remains independent.
    }
    if (request) {
      try { announce(automationJobControlAnnouncement(jobName, AUTOMATION_JOB_CONTROL_OUTCOME_COPY.cancelPending)); } catch {
        // The dialog's speech channel cannot suppress cancellation.
      }
    }
    let result: AutomationJobMutationResult | null = null;
    try { result = await requestJobControl(jobId, 'cancel'); } catch {
      // A rejected native call leaves persistence uncertain, including after a write.
    }
    if (!request) return;
    try {
      const acknowledgement: AutomationJobControlAcknowledgement = result
        ? automationJobReturnedControl(command, jobId, result)
        : { command, phase: 'unconfirmed', text: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.unconfirmed };
      settle(request, { ...request.outcome, acknowledgement });
    } catch {
      // Presentation failures never reinterpret a returned native result as rejection.
    } finally {
      if (cancellationsRef.current.get(jobId) === request) {
        cancellationsRef.current.delete(jobId);
        try { update(); } catch {
          // Pending observation ownership ends even when presentation is unavailable.
        }
      }
    }
  }, [announce, beginCancellation, requestJobControl, settle, update]);

  const runControl = useCallback(async (
    jobId: string,
    jobName: string,
    input: AutomationJobControlCommand,
    capturePresentation?: () => ControlPresentation,
  ) => {
    if (input.kind === 'cancel') return runCancel(jobId, jobName);
    const command: AutomationJobControlCommand = Object.freeze({ ...input });
    const request = begin(jobId, jobName, command);
    if (!request) return;
    let presentation: ControlPresentation | null = null;
    if ((command.kind === 'resume' || command.kind === 'acknowledge') && capturePresentation) {
      try { presentation = capturePresentation(); } catch {
        // Focus capture follows gesture retirement and never gates the native request.
      }
    }
    let acknowledgement: AutomationJobControlAcknowledgement;
    let settledJob: Pick<AutomationJobRecord, 'id' | 'status'> | null = null;
    try {
      const result = command.kind === 'pause' || command.kind === 'resume' ? await requestJobControl(jobId, command.kind)
        : command.kind === 'start-now' ? await setJobNotBefore(jobId, null)
          : command.kind === 'earliest-start' ? await setJobNotBefore(jobId, command.requested)
          : command.kind === 'acknowledge' ? await markJobReviewed(jobId)
            : await setJobPinned(jobId, command.requested);
      acknowledgement = automationJobReturnedControl(command, jobId, result);
      if ((command.kind === 'resume' || command.kind === 'acknowledge') && result.status === 'updated' && acknowledgement.phase === 'acknowledged') {
        settledJob = { id: result.job.id, status: result.job.status };
      }
    } catch {
      acknowledgement = { command, phase: 'unconfirmed' as const, text: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.unconfirmed };
    }
    let presentationAnnounced = false;
    if (settledJob && presentation && isCurrent(request)) {
      try { presentationAnnounced = presentation.handoff(settledJob) === true && command.kind === 'acknowledge'; } catch {
        // The retained result still records the confirmed native return.
      }
    }
    settle(request, { ...request.outcome, acknowledgement }, presentationAnnounced);
    try { presentation?.settle(); } catch {
      // Presentation cleanup has no authority over the settled control result.
    }
  }, [begin, isCurrent, markJobReviewed, requestJobControl, runCancel, setJobNotBefore, setJobPinned, settle]);

  const checkSavedState = useCallback(async (jobId: string, jobName: string) => {
    const request = begin(jobId, jobName, null);
    if (!request) return;
    let inspection: AutomationJobSavedStateInspection;
    try {
      const result = await automationJobsDatabase.load(jobId);
      inspection = result.corrupt || (result.job && result.job.id !== jobId)
        ? { phase: 'corrupt' as const, state: null, text: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.corrupt }
        : result.job ? { phase: 'captured' as const, state: automationJobSavedControlState(result.job), text: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.captured }
          : { phase: 'missing' as const, state: null, text: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.missing };
    } catch {
      inspection = { phase: 'unavailable' as const, state: null, text: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.readUnavailable };
    }
    settle(request, { ...request.outcome, inspection });
  }, [begin, settle]);

  const pendingFor = useCallback((jobId: string): AutomationJobControlKind | null => requestsRef.current.get(jobId)?.kind ?? null, []);
  const outcomeFor = useCallback((jobId: string) => {
    const cancellation = cancellationsRef.current.get(jobId);
    const request = cancellation && !cancellation.superseded ? cancellation : requestsRef.current.get(jobId);
    return request && !request.superseded && sessionRef.current === request.session && getVisit() === request.visit
      ? request.outcome : completedRef.current.get(jobId) ?? null;
  }, [getVisit]);

  return { latest: open ? latest : null, pendingFor, outcomeFor, runControl, runCancel, checkSavedState,
    retirePresentation, retireVisit };
}
