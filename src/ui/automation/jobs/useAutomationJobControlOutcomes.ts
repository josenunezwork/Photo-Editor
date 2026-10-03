import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { useAutomationJobCoordinator } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';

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
  readonly jobId: string;
  readonly jobName: string;
  readonly kind: AutomationJobControlKind;
  readonly visit: object;
  readonly session: object;
  readonly intent: number;
  readonly outcome: AutomationJobControlOutcomeRecord;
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
  announce: (text: string) => void,
) {
  const { requestJobControl, setJobNotBefore, setJobPinned } = useAutomationJobCoordinator();
  const mountedRef = useRef(false);
  const sessionRef = useRef<object | null>(null);
  const requestsRef = useRef(new Map<string, ControlRequest>());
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
    latestRef.current = null;
    if (mountedRef.current) setLatest(null);
    update();
  }, [update]);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; sessionRef.current = null; };
  }, []);
  useLayoutEffect(() => {
    retireVisit();
    const session = open ? {} : null;
    sessionRef.current = session;
    return () => { if (sessionRef.current === session) sessionRef.current = null; };
  }, [open, retireVisit]);

  const isCurrent = useCallback((request: ControlRequest) => mountedRef.current
    && requestsRef.current.get(request.jobId) === request
    && sessionRef.current === request.session && getVisit() === request.visit, [getVisit]);

  const begin = useCallback((jobId: string, jobName: string, command: AutomationJobControlCommand | null) => {
    const session = sessionRef.current;
    const visit = getVisit();
    if (!session || !visit || requestsRef.current.has(jobId)) return null;
    onGesture();
    const sequence = ++sequenceRef.current;
    // The latest summary can outlive its bounded per-job cache entry.
    const prior = latestRef.current?.jobId === jobId
      ? latestRef.current : completedRef.current.get(jobId);
    const outcome: AutomationJobControlOutcomeRecord = {
      sequence, jobId, jobName,
      acknowledgement: command ? automationJobPendingControl(command) : prior?.acknowledgement ?? null,
      inspection: command ? null : { phase: 'pending', state: null, text: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.checkPending },
    };
    const request: ControlRequest = { jobId, jobName, kind: command?.kind ?? 'check',
      visit, session, intent: ++intentRef.current, outcome };
    requestsRef.current.set(jobId, request);
    latestRef.current = outcome;
    setLatest(outcome);
    update();
    return request;
  }, [getVisit, onGesture, update]);

  const settle = useCallback((request: ControlRequest, outcome: AutomationJobControlOutcomeRecord) => {
    if (isCurrent(request)) {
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
      if (intentRef.current === request.intent) {
        const text = request.kind === 'check' ? outcome.inspection?.text : outcome.acknowledgement?.text;
        if (text) announce(automationJobControlAnnouncement(request.jobName, text));
      }
    }
    if (requestsRef.current.get(request.jobId) === request) requestsRef.current.delete(request.jobId);
    update();
  }, [announce, isCurrent, update]);

  const runControl = useCallback(async (jobId: string, jobName: string, input: AutomationJobControlCommand) => {
    const command: AutomationJobControlCommand = Object.freeze({ ...input });
    const request = begin(jobId, jobName, command);
    if (!request) return;
    let acknowledgement: AutomationJobControlAcknowledgement;
    try {
      const result = command.kind === 'pause' ? await requestJobControl(jobId, 'pause')
        : command.kind === 'start-now' ? await setJobNotBefore(jobId, null)
          : await setJobPinned(jobId, command.requested);
      acknowledgement = automationJobReturnedControl(command, jobId, result);
    } catch {
      acknowledgement = { command, phase: 'unconfirmed' as const, text: AUTOMATION_JOB_CONTROL_OUTCOME_COPY.unconfirmed };
    }
    settle(request, { ...request.outcome, acknowledgement });
  }, [begin, requestJobControl, setJobNotBefore, setJobPinned, settle]);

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
    const request = requestsRef.current.get(jobId);
    return request && sessionRef.current === request.session && getVisit() === request.visit
      ? request.outcome : completedRef.current.get(jobId) ?? null;
  }, [getVisit]);

  return { latest: open ? latest : null, pendingFor, outcomeFor, runControl, checkSavedState,
    retirePresentation, retireVisit };
}
