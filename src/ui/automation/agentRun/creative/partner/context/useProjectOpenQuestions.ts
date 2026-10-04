import { useCallback, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import type { AskBodyView, AskPresentation } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { EMPTY_OPEN_QUESTIONS, type AskOpenQuestion, type AskOpenQuestionsBridge, type AskOpenQuestionsView,
  type ObserveAskOpenQuestions, type OpenQuestionNavigationResult, type OpenQuestionRefusal } from '@/ui/automation/agentRun/creative/partner/activity/openQuestionTypes';
import type { ProjectContextController, ProjectContextControllerSnapshot } from './projectContextController';

function projectQuestions(controller: ProjectContextController, state: ProjectContextControllerSnapshot,
  competingForm: boolean, readUnavailable: boolean): AskOpenQuestionsView {
  const projectId = controller.getProjectId(), inventory = state.inventory;
  const project = state.project?.id === projectId ? { id: projectId, name: state.project.name } : null;
  if (readUnavailable) return { status: 'unavailable', project, questions: [], blocked: null };
  if (inventory === null) return { status: 'loading', project, questions: [], blocked: null };
  if (inventory.code !== 'ready' || inventory.projectId !== projectId || project === null) {
    return { status: 'unavailable', project, questions: [], blocked: null };
  }
  const questions: AskOpenQuestion[] = [];
  for (const record of inventory.records) {
    const dependency = state.dependencies[record.id];
    if (record.projectId !== projectId || record.payload.kind !== 'unresolved-choice' || record.payload.status !== 'unresolved'
      || record.disposition !== 'unresolved' || record.payload.text.length > 240 || !dependency
      || dependency.id !== record.id || dependency.kind !== 'unresolved-choice' || dependency.revision !== record.revision) continue;
    questions.push({ projectId, projectRevision: inventory.projectRevision, recordId: record.id,
      recordRevision: record.revision, digest: dependency.digest, text: record.payload.text });
    if (questions.length === 3) break;
  }
  return { status: 'ready', project, questions, blocked: state.busy ? 'busy' : competingForm ? 'form' : null };
}

function questionIsCurrent(controller: ProjectContextController, state: ProjectContextControllerSnapshot, question: AskOpenQuestion): boolean {
  const inventory = state.inventory, dependency = state.dependencies[question.recordId];
  if (controller.getProjectId() !== question.projectId || state.project?.id !== question.projectId
    || inventory?.code !== 'ready' || inventory.projectId !== question.projectId || inventory.projectRevision !== question.projectRevision
    || !dependency || dependency.kind !== 'unresolved-choice' || dependency.id !== question.recordId
    || dependency.revision !== question.recordRevision || dependency.digest !== question.digest) return false;
  const record = inventory.records.find(item => item.id === question.recordId);
  return record !== undefined && record.projectId === question.projectId && record.revision === question.recordRevision
    && record.disposition === 'unresolved' && record.payload.kind === 'unresolved-choice'
    && record.payload.status === 'unresolved' && record.payload.text === question.text;
}

interface QuestionLifetime {
  readonly controller: ProjectContextController;
  state: ProjectContextControllerSnapshot | null;
  competingForm: boolean;
  readUnavailable: boolean;
}
interface ProjectOpenQuestionsOptions {
  readonly controller: ProjectContextController;
  readonly state: ProjectContextControllerSnapshot;
  readonly competingForm: boolean;
  readonly getTarget: (question: AskOpenQuestion) => HTMLElement | null;
  readonly observe?: ObserveAskOpenQuestions;
}

/** Null selection navigates to the mounted chooser without selecting or loading a project. */
export function useOpenQuestionsProjectChooser(observe: ObserveAskOpenQuestions | undefined, enabled: boolean,
  target: MutableRefObject<HTMLSelectElement | null>) {
  useLayoutEffect(() => {
    if (!enabled || !observe) return;
    let live = true;
    const release = observe({ view: EMPTY_OPEN_QUESTIONS, open: question => {
      if (!live || question !== null) return { code: 'refused', reason: 'unavailable' };
      return { code: 'opened', isCurrent: () => live, getTarget: () => target.current };
    } });
    return () => { live = false; release(); };
  }, [enabled, observe, target]);
}

/** Reuses the adapter's snapshot; inspection never refreshes or installs project context. */
export function useProjectOpenQuestions({ controller, state, competingForm, getTarget, observe }: ProjectOpenQuestionsOptions) {
  const lifetimeRef = useRef<QuestionLifetime | null>(null);
  useLayoutEffect(() => {
    if (!observe) return;
    const lifetime: QuestionLifetime = { controller, state: null, competingForm: true, readUnavailable: false };
    lifetimeRef.current = lifetime;
    return () => {
      if (lifetimeRef.current === lifetime) lifetimeRef.current = null;
      lifetime.state = null;
      lifetime.competingForm = true;
      lifetime.readUnavailable = true;
    };
  }, [controller, observe]);
  useLayoutEffect(() => {
    const lifetime = lifetimeRef.current;
    if (!observe || !lifetime || lifetime.controller !== controller) return;
    const previous = lifetime.state;
    // projectContextController.refresh retains operation failure text. Only a new ready inventory
    // releases unavailable inventory; unrelated failure-text changes cannot confirm recovery.
    // Failure invalidation replaces selectedRecordIds, distinguishing another failed read.
    lifetime.readUnavailable = lifetime.readUnavailable && (state.inventory?.code !== 'ready' || state.inventory === previous?.inventory)
      || state.inventory?.code === 'refused' || state.inventory === null && state.failure !== null
      || state.inventory?.code === 'ready' && state.failure === 'storage-unavailable'
        && (!previous || state.inventory === previous.inventory && (lifetime.readUnavailable
          || state.failure !== previous.failure || state.selectedRecordIds !== previous.selectedRecordIds));
    lifetime.state = state;
    lifetime.competingForm = competingForm;
    const view = projectQuestions(controller, state, competingForm, lifetime.readUnavailable);
    const isCurrent = (question: AskOpenQuestion, inspected: boolean): boolean => {
      if (lifetimeRef.current !== lifetime) return false;
      const snapshot = controller.getSnapshot();
      return snapshot === lifetime.state && !snapshot.busy && !lifetime.competingForm && !lifetime.readUnavailable
        && questionIsCurrent(controller, snapshot, question) && (!inspected || snapshot.inspectedRecordId === question.recordId);
    };
    const bridge: AskOpenQuestionsBridge = { view, open: question => {
      if (lifetimeRef.current !== lifetime) return { code: 'refused', reason: 'unavailable' };
      const snapshot = controller.getSnapshot();
      if (snapshot.busy) return { code: 'refused', reason: 'busy' };
      if (lifetime.competingForm) return { code: 'refused', reason: 'form' };
      if (!question || !view.questions.includes(question) || !isCurrent(question, false)) return { code: 'refused', reason: 'changed' };
      controller.inspect(question.recordId);
      const inspected = controller.getSnapshot();
      if (lifetimeRef.current !== lifetime || lifetime.competingForm || lifetime.readUnavailable || inspected.busy || inspected.inspectedRecordId !== question.recordId
        || !questionIsCurrent(controller, inspected, question)) return { code: 'refused', reason: 'changed' };
      return { code: 'opened', isCurrent: () => isCurrent(question, true), getTarget: () => getTarget(question) };
    } };
    const release = observe(bridge);
    return release;
  }, [competingForm, controller, getTarget, observe, state]);
}

interface OpenQuestionsNavigationOptions {
  readonly active: boolean;
  readonly body: AskBodyView;
  readonly presentation: AskPresentation;
  readonly peekRequested: boolean;
  readonly composing: MutableRefObject<boolean>;
  readonly onNavigate: (body: AskBodyView) => void;
}
type QuestionFocusRequest = Readonly<{
  navigation: Extract<OpenQuestionNavigationResult, { code: 'opened' }>;
  owner: HTMLButtonElement;
  priorFocus: Element | null;
  presentation: AskPresentation;
}>;

function elementIsVisible(element: HTMLElement): boolean {
  const document = element.ownerDocument, window = document.defaultView;
  if (!window || !element.isConnected || document.hidden || !document.hasFocus()
    || element.closest('[hidden], [inert], [aria-hidden="true"]') || element.getClientRects().length === 0) return false;
  const visibility = window.getComputedStyle(element).visibility;
  return visibility !== 'hidden' && visibility !== 'collapse';
}

/** One synchronous Activity gesture owns navigation and its following committed focus. */
export function useAskOpenQuestionsNavigation(options: OpenQuestionsNavigationOptions) {
  const [bridge, setBridge] = useState<AskOpenQuestionsBridge | null>(null);
  const bridgeRef = useRef<AskOpenQuestionsBridge | null>(null);
  const ownerRef = useRef<{ options: OpenQuestionsNavigationOptions | null; focus: QuestionFocusRequest | null }>({ options: null, focus: null });
  useLayoutEffect(() => {
    const owner = ownerRef.current;
    owner.options = options;
    return () => { if (owner.options === options) owner.options = null; };
  }, [options]);
  const observe = useCallback<ObserveAskOpenQuestions>(next => {
    bridgeRef.current = next;
    setBridge(next);
    return () => {
      if (bridgeRef.current !== next) return;
      bridgeRef.current = null;
      setBridge(current => current === next ? null : current);
    };
  }, []);
  useLayoutEffect(() => {
    const request = ownerRef.current.focus;
    ownerRef.current.focus = null;
    if (!request || !options.active || options.body !== 'context' || options.peekRequested
      || options.presentation !== request.presentation || options.presentation === 'sheet-peek' || options.presentation === 'editor-panels'
      || options.composing.current || !request.navigation.isCurrent()) return;
    const target = request.navigation.getTarget(), document = request.owner.ownerDocument;
    if (!target || target.ownerDocument !== document || !elementIsVisible(target)) return;
    const navigationHeading = target.closest('[id$="-body-context"]')?.querySelector('h3');
    const focused = document.activeElement;
    // AskExperience focuses its body heading first; this exact destination refines that same gesture.
    if (focused !== request.owner && focused !== request.priorFocus && focused !== navigationHeading
      && !(focused === document.body && request.priorFocus === request.owner)) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  const open = (question: AskOpenQuestion | null, owner: HTMLButtonElement): OpenQuestionRefusal | null => {
    ownerRef.current.focus = null;
    if (ownerRef.current.options !== options || !options.active || options.body !== 'activity' || options.peekRequested
      || options.presentation === 'sheet-peek' || options.presentation === 'editor-panels'
      || !bridge || bridgeRef.current !== bridge || owner.disabled || !elementIsVisible(owner)) return 'unavailable';
    if (options.composing.current) return 'composing';
    const priorFocus = owner.ownerDocument.activeElement;
    const result = bridge.open(question);
    if (result.code === 'refused') return result.reason;
    if (ownerRef.current.options !== options || bridgeRef.current !== bridge) return 'unavailable';
    ownerRef.current.focus = { navigation: result, owner, priorFocus, presentation: options.presentation };
    options.onNavigate('context');
    return null;
  };
  return { view: bridge?.view ?? { ...EMPTY_OPEN_QUESTIONS, status: 'loading' as const }, observe, open };
}
