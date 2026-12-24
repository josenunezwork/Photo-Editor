import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import type { DocumentTabTransitionObserver, DocumentTabTransitionOutcome, DocumentTabTransitionOwner } from '@/lib/document/documentTabTransitionOutcome';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import type { DocumentTabsState } from '@/state/documentTabsStore';
import type { OpenDocumentCloseVisit } from '@/ui/canvas/hooks/useOpenDocumentCloseLauncher';

import { DOCUMENT_CLOSE_REVIEW_COPY as COPY } from './documentCloseReviewCopy';
import * as MODEL from './documentCloseReviewModel';
import type { CloseDocumentTab, CloseEditorState, CloseReviewRecord, CloseReviewSource, CloseTabFact, CloseTabWitness } from './documentCloseReviewModel';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

interface ReviewState {
  readonly phase: 'choose' | 'review' | 'retired' | 'receipt';
  readonly inventory: readonly CloseTabFact[];
  readonly chosen: readonly string[];
  readonly records: readonly CloseReviewRecord[];
  readonly inspectedId: string | null;
  readonly query: string;
  readonly unsavedOnly: boolean;
  readonly pending: boolean;
  readonly composing: boolean;
  readonly notice: string;
  readonly terminal: boolean;
  readonly uncertain: boolean;
  readonly attempts: number;
}

interface Attempt {
  source: CloseReviewSource;
  readonly target: CloseTabWitness;
  publication: DocumentTabTransitionOwner | null;
  outcome: DocumentTabTransitionOutcome | null;
  compromised: boolean;
  dialog: WeakRef<HTMLElement> | null;
  readonly opener: WeakRef<HTMLElement> | null;
}

interface Controller {
  mounted: boolean;
  source: CloseReviewSource | null;
  targets: readonly CloseTabWitness[];
  attempt: Attempt | null;
  observer: MutationObserver | null;
  stop: (() => void) | null;
  composing: boolean;
}

interface Ports {
  visit: OpenDocumentCloseVisit;
  currentMethod: () => CloseDocumentTab;
  editIsActive: () => boolean;
  nativeCloseDialogOpen: () => boolean;
  adopt: (visit: OpenDocumentCloseVisit) => boolean;
  container: RefObject<HTMLElement>;
}

/** Only the announced native destination bridges separate Editor/Tabs notifications. */
function attemptMatches(attempt: Attempt, editor: CloseEditorState, tabs: DocumentTabsState): boolean {
  const source = attempt.source;
  const publication = attempt.publication;
  if (!MODEL.closeContextSettled(editor, tabs, true) || !MODEL.closeForegroundMatches(source, editor)
    || (editor.hubOpen !== source.hubOpen && !MODEL.closeFinalHub(attempt, editor))) return false;
  const oldEditor = editor.documentReplacementEpoch === source.owner.epoch
    && MODEL.sameCloseDocument(source.owner.document, editor.document) && source.history.deref() === editor.history;
  const destination = publication && editor.documentReplacementEpoch === publication.epoch
    && MODEL.sameCloseDocument(publication.document, editor.document);
  if (!oldEditor && !destination) return false;
  if (tabs.activeTabId !== source.owner.tabId && tabs.activeTabId !== publication?.tabId) return false;
  if (destination) {
    const expected = source.tabs.find((target) => target.id === publication?.tabId);
    if (expected ? expected.history.deref() !== editor.history
      : publication?.document !== null || editor.history.undoStack.length > 0 || editor.history.redoStack.length > 0) return false;
  }
  const order = tabs.tabs.map((tab) => tab.id);
  const originalOrder = source.order.length === order.length && source.order.every((id, index) => order[index] === id);
  const remainingOrder = source.order.filter((id) => id !== attempt.target.id);
  const closedOrder = !!publication && (remainingOrder.length > 0
    ? order.length === remainingOrder.length && remainingOrder.every((id, index) => order[index] === id)
    : order.length === 1 && order[0] === publication.tabId);
  if (!originalOrder && !closedOrder) return false;
  if (tabs.tabs.some((tab) => tab.kind === 'document' && !source.tabs.some((target) => target.id === tab.id))) return false;
  return source.tabs.every((target) => {
    if (target.id === attempt.target.id && publication) {
      const tab = tabs.tabs.find((candidate) => candidate.id === target.id);
      if (!tab) return true;
      if (target.id === source.owner.tabId && !oldEditor) return true;
    }
    // An announced destination may precede its tab-store publication.
    if (destination && target.id === source.owner.tabId && target.id !== publication?.tabId) {
      return target.document.deref() === tabs.tabs.find((tab) => tab.id === target.id)?.session?.document
        && target.history.deref() === tabs.tabs.find((tab) => tab.id === target.id)?.session?.history;
    }
    if (oldEditor && target.id === publication?.tabId && target.id !== source.owner.tabId) {
      const tab = tabs.tabs.find((candidate) => candidate.id === target.id);
      return target.document.deref() === tab?.session?.document && target.history.deref() === tab?.session?.history;
    }
    return MODEL.closeTargetMatches(target, editor, tabs);
  });
}

export function useOpenDocumentCloseReview({ visit, currentMethod, editIsActive, nativeCloseDialogOpen, adopt, container }: Ports) {
  const [state, setState] = useState<ReviewState>(() => {
    const source = MODEL.captureCloseReviewSource(currentMethod());
    return { phase: 'choose', inventory: source?.tabs.map(MODEL.detachedCloseFact) ?? [], chosen: [], records: [],
      inspectedId: null, query: '', unsavedOnly: false, pending: false, composing: false,
      notice: COPY.explanation, terminal: false, uncertain: false, attempts: 0 };
  });
  const controllerRef = useRef<Controller>({ mounted: false, source: null, targets: [], attempt: null,
    observer: null, stop: null, composing: false });
  const stateRef = useRef(state);
  stateRef.current = state;
  const focusFrameRef = useRef<number | null>(null);
  const settlingDialogRef = useRef<WeakRef<HTMLElement> | null>(null);
  const stopFocusRef = useRef<(() => void) | null>(null);

  const focusAfter = useCallback((dialog?: WeakRef<HTMLElement> | null, opener?: WeakRef<HTMLElement> | null) => {
    stopFocusRef.current?.();
    if (focusFrameRef.current !== null) cancelAnimationFrame(focusFrameRef.current);
    const active = globalThis.document.activeElement;
    const origin = active instanceof HTMLElement ? new WeakRef(active) : null;
    const fromNativeDialog = !!dialog?.deref()?.contains(active);
    let observer: MutationObserver | null = null;
    let removeGestureKey = () => {};
    const stop = () => {
      observer?.disconnect();
      globalThis.document.removeEventListener('pointerdown', gesture, true);
      removeGestureKey();
      globalThis.document.removeEventListener('focusin', focus, true);
      if (focusFrameRef.current !== null) cancelAnimationFrame(focusFrameRef.current);
      focusFrameRef.current = null;
      settlingDialogRef.current = null;
      stopFocusRef.current = null;
    };
    const gesture = (event: PointerEvent | KeyboardEvent) => {
      if (!(event.target instanceof Node) || !dialog?.deref()?.contains(event.target)) stop();
    };
    const focus = (event: FocusEvent) => {
      if (event.target !== opener?.deref() && (!(event.target instanceof Node) || !dialog?.deref()?.contains(event.target))) stop();
    };
    const schedule = () => {
      if (dialog?.deref()?.isConnected || focusFrameRef.current !== null) return;
      focusFrameRef.current = requestAnimationFrame(restore);
    };
    const restore = () => {
      focusFrameRef.current = null;
      const current = globalThis.document.activeElement;
      const prior = origin?.deref();
      // Native restore may reach its exact opener before this settlement frame.
      const nativeRestore = fromNativeDialog && current === opener?.deref();
      stop();
      if (!controllerRef.current.mounted || globalThis.document.visibilityState !== 'visible'
        || globalThis.document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)
        || (current !== prior && current !== globalThis.document.body && current !== globalThis.document.documentElement && !nativeRestore)
        || (prior?.isConnected && !container.current?.contains(prior) && !nativeRestore
          && !prior.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]'))) return;
      const own = container.current;
      const target = own?.querySelector<HTMLElement>('[data-close-review-inspected="true"]')
        ?? own?.querySelector<HTMLElement>('input') ?? own?.querySelector<HTMLElement>('[data-close-review-primary="true"]');
      if (target && !target.matches(':disabled')) target.focus({ preventScroll: true });
    };
    stopFocusRef.current = stop;
    if (dialog?.deref()?.isConnected) {
      // The exact native portal owns focus and hidden ancestors until its exit cleanup.
      settlingDialogRef.current = dialog;
      observer = new MutationObserver(schedule);
      observer.observe(globalThis.document.body, { childList: true, subtree: true });
      globalThis.document.addEventListener('pointerdown', gesture, true);
      removeGestureKey = addCanvasKeyListener(globalThis.document, 'keydown', gesture, {
        capture: true, runsBehindHub: 'notes a user gesture so focus is not restored; changes nothing',
      });
      globalThis.document.addEventListener('focusin', focus, true);
      schedule();
    } else focusFrameRef.current = requestAnimationFrame(restore);
  }, [container]);

  const retire = useCallback((notice = COPY.retired) => {
    stopFocusRef.current?.();
    const controller = controllerRef.current;
    controller.source = null;
    controller.targets = [];
    controller.composing = false;
    if (controller.mounted) setState((previous) => previous.phase === 'receipt'
      ? { ...previous, composing: false } : { ...previous, phase: 'retired', composing: false, notice });
  }, []);

  const nativeSurface = useCallback((element: Element): boolean => {
    const attempt = controllerRef.current.attempt;
    const surface = element.closest<HTMLElement>('[role="alertdialog"][data-gimpshop-focus-layer="true"]');
    if (surface && settlingDialogRef.current?.deref() === surface && surface.getAttribute('data-state') === 'closed') return true;
    if (!attempt || !surface) return false;
    if (attempt.dialog?.deref() === surface) return true;
    if (!nativeCloseDialogOpen() || surface.getAttribute('data-state') !== 'open') return false;
    const label = surface.getAttribute('aria-labelledby');
    if (!label || globalThis.document.getElementById(label)?.textContent !== COPY.nativeCloseTitle) return false;
    attempt.dialog = new WeakRef(surface);
    return true;
  }, [nativeCloseDialogOpen]);

  const presented = useCallback((records: readonly MutationRecord[] = [], nativePending = false): boolean => {
    const canvas = visit.canvas.deref();
    const own = container.current;
    if (!visit.active || !canvas?.isConnected || !own?.isConnected || globalThis.document.visibilityState !== 'visible'
      || records.some((record) => (record.type === 'childList' && [...record.removedNodes].some((node) => node === canvas || node.contains(canvas)))
        || (record.type === 'attributes' && MODEL.CLOSE_REVIEW_PREVIEW_ATTRIBUTES.some((name) => name === record.attributeName)
          && record.oldValue === 'true') || (record.attributeName === 'hidden' && record.oldValue !== null)
        || (record.attributeName === 'style' && /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(record.oldValue ?? '')))) return false;
    if (MODEL.CLOSE_REVIEW_PREVIEW_ATTRIBUTES.some((name) => canvas.getAttribute(name) === 'true')) return false;
    for (let element: HTMLElement | null = canvas; element; element = element.parentElement) {
      if (element.hidden || element.style.display === 'none' || element.style.visibility === 'hidden') return false;
      if (!nativePending && (element.hasAttribute('inert') || element.getAttribute('aria-hidden') === 'true')) return false;
    }
    return [...globalThis.document.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)]
      .every((surface) => surface.contains(own) || (nativePending && nativeSurface(surface)));
  }, [container, nativeSurface, visit]);

  const validate = useCallback((editor = MODEL.closeReviewStores.editor.getState(), tabs = MODEL.closeReviewStores.tabs.getState()) => {
    const controller = controllerRef.current;
    const source = controller.source;
    if (!source) return false;
    const attempt = controller.attempt;
    const holds = attempt ? attempt.source.method.deref() === currentMethod() && attemptMatches(attempt, editor, tabs)
      : !editIsActive() && MODEL.closeSourceMatches(source, currentMethod(), editor, tabs);
    if (!holds) {
      if (attempt) attempt.compromised = true;
      retire();
      return false;
    }
    return true;
  }, [currentMethod, editIsActive, retire]);

  const fresh = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller.mounted || controller.attempt || settlingDialogRef.current || controller.composing || stateRef.current.uncertain
      || stateRef.current.attempts >= MODEL.MAX_CLOSE_REVIEW_ATTEMPTS
      || !container.current?.contains(globalThis.document.activeElement)
      || !presented(controller.observer?.takeRecords()) || editIsActive()) return;
    const source = MODEL.captureCloseReviewSource(currentMethod());
    if (!source) { retire(); return; }
    controller.source = source;
    controller.targets = [];
    setState((previous) => {
      const completed = new Set(previous.records.filter((record) => record.result === 'completed'
        || record.result === 'completed-with-cleanup').map((record) => record.id));
      const chosen = previous.chosen.filter((id) => !completed.has(id) && source.tabs.some((target) => target.id === id));
      return { ...previous, phase: 'choose', inventory: source.tabs.filter((target) => previous.inventory.some((fact) => fact.id === target.id))
        .map(MODEL.detachedCloseFact), chosen,
        inspectedId: null, query: '', unsavedOnly: false, notice: COPY.explanation, terminal: false };
    });
    focusAfter();
  }, [container, currentMethod, editIsActive, focusAfter, presented, retire]);

  const review = useCallback(() => {
    const controller = controllerRef.current;
    if (settlingDialogRef.current) return;
    if (controller.composing || controller.attempt || !presented(controller.observer?.takeRecords()) || !validate()) { retire(); return; }
    const source = controller.source;
    if (!source || stateRef.current.phase !== 'choose') return;
    const targets = source.tabs.filter((target) => stateRef.current.chosen.includes(target.id));
    if (!targets.length) return;
    controller.targets = targets;
    setState((previous) => ({ ...previous, phase: 'review', inspectedId: targets[0]?.id ?? null,
      records: [...previous.records.filter((record) => !targets.some((target) => target.id === record.id))
        .map((record) => record.result === 'ready' ? { ...record, result: 'skipped' as const } : record),
        ...targets.map((target): CloseReviewRecord => ({ ...MODEL.detachedCloseFact(target), result: 'ready', reason: '',
          outcomes: previous.records.find((record) => record.id === target.id)?.outcomes ?? [] }))],
      notice: COPY.consequence }));
    focusAfter();
  }, [focusAfter, presented, retire, validate]);

  const closeThisTab = useCallback(async () => {
    const controller = controllerRef.current;
    const view = stateRef.current;
    if (controller.attempt || settlingDialogRef.current || controller.composing || view.phase !== 'review' || view.pending
      || view.attempts >= MODEL.MAX_CLOSE_REVIEW_ATTEMPTS
      || !container.current?.contains(globalThis.document.activeElement)) return;
    if (!presented(controller.observer?.takeRecords()) || !validate()) { retire(); return; }
    const source = controller.source;
    const target = controller.targets.find((entry) => entry.id === view.inspectedId);
    if (!source || !target || view.records.find((entry) => entry.id === target.id)?.result !== 'ready') return;
    // The pending action becomes disabled; the stable review owns native return focus.
    container.current?.focus({ preventScroll: true });
    const active = globalThis.document.activeElement;
    const attempt: Attempt = { source, target, publication: null, outcome: null, compromised: false, dialog: null,
      opener: active instanceof HTMLElement ? new WeakRef(active) : null };
    controller.attempt = attempt;
    controller.targets = controller.targets.filter((entry) => entry.id !== target.id);
    setState((previous) => ({ ...previous, pending: true, notice: COPY.pending, attempts: previous.attempts + 1,
      records: previous.records.map((record) => record.id === target.id ? { ...record, result: 'pending' } : record) }));
    const observe: DocumentTabTransitionObserver = (observation) => {
      if (controllerRef.current.attempt !== attempt) return;
      if (observation.phase === 'publication') {
        if (!attemptMatches(attempt, MODEL.closeReviewStores.editor.getState(), MODEL.closeReviewStores.tabs.getState())) attempt.compromised = true;
        attempt.publication = observation.owner;
        return;
      }
      if (observation.phase === 'switch-to-save') {
        const owner = observation.outcome.owner;
        const publication = attempt.publication;
        const editor = MODEL.closeReviewStores.editor.getState();
        const tabs = MODEL.closeReviewStores.tabs.getState();
        if (owner && publication && (observation.outcome.disposition === 'completed' || observation.outcome.disposition === 'completed-with-cleanup')
          && owner.tabId === target.id && owner.tabId === publication.tabId && owner.epoch === publication.epoch
          && MODEL.sameCloseDocument(publication.document, owner.document?.deref() ?? null)
          && target.document.deref() === editor.document && target.history.deref() === editor.history
          && MODEL.closeOwnerMatches(owner, editor, tabs) && attemptMatches(attempt, editor, tabs)) {
          const switched = MODEL.captureCloseReviewSource(currentMethod());
          if (switched) {
            attempt.source = switched;
            if (controller.source) controller.source = switched;
          } else attempt.compromised = true;
        } else attempt.compromised = true;
        attempt.publication = null;
        return;
      }
      const outcome = observation.outcome;
      const editor = MODEL.closeReviewStores.editor.getState();
      const tabs = MODEL.closeReviewStores.tabs.getState();
      const completed = outcome.disposition === 'completed' || outcome.disposition === 'completed-with-cleanup';
      const publication = attempt.publication;
      const owner = outcome.owner;
      const proof = completed && publication && owner && owner.tabId === publication.tabId && owner.epoch === publication.epoch
        && MODEL.sameCloseDocument(publication.document, owner.document?.deref() ?? null)
        && MODEL.closeOwnerMatches(owner, editor, tabs) && !tabs.tabs.some((tab) => tab.id === target.id)
        && attemptMatches(attempt, editor, tabs);
      const cancelledOpen = outcome.disposition !== 'cancelled'
        || (MODEL.closeTargetMatches(target, editor, tabs) && attemptMatches(attempt, editor, tabs));
      attempt.outcome = completed && !proof || !cancelledOpen ? { disposition: 'unconfirmed', code: 'failure' }
        : { disposition: outcome.disposition, code: outcome.code, reason: outcome.reason?.slice(0, 2048) };
    };
    try {
      if (source.method.deref() !== currentMethod() || !attemptMatches(attempt, MODEL.closeReviewStores.editor.getState(), MODEL.closeReviewStores.tabs.getState())) {
        attempt.outcome = { disposition: 'refused', code: 'changed' };
      } else await currentMethod()(target.id, observe);
    } catch { /* The native observer, not promise fulfillment, supplies the result. */ }
    if (controllerRef.current.attempt !== attempt) return;
    controller.attempt = null;
    const outcome: DocumentTabTransitionOutcome = attempt.outcome ?? { disposition: 'unconfirmed', code: 'failure' };
    const uncertain = outcome.disposition === 'unconfirmed';
    const completed = outcome.disposition === 'completed' || outcome.disposition === 'completed-with-cleanup';
    const editor = MODEL.closeReviewStores.editor.getState();
    const terminal = completed && MODEL.closeFinalHub(attempt, editor) && editor.hubOpen;
    const nextSource = completed && !terminal && !attempt.compromised && controller.source
      ? MODEL.captureCloseReviewSource(currentMethod()) : controller.source;
    controller.source = nextSource;
    if (controller.mounted) setState((previous) => {
      const records = previous.records.map((record) => record.id === target.id
        ? { ...record, result: outcome.disposition, reason: COPY.reason(outcome),
          outcomes: [...record.outcomes, { ...MODEL.detachedCloseFact(target), disposition: outcome.disposition, reason: COPY.reason(outcome) }] } : record);
      const next = records.find((record) => record.result === 'ready');
      const retired = previous.phase === 'retired' || attempt.compromised || outcome.disposition === 'refused' || uncertain
        || (completed && !terminal && !nextSource);
      return { ...previous, records, pending: false, uncertain: previous.uncertain || uncertain, terminal,
        inspectedId: completed ? next?.id ?? target.id : target.id,
        phase: terminal || previous.phase === 'receipt' || previous.attempts >= MODEL.MAX_CLOSE_REVIEW_ATTEMPTS ? 'receipt' : retired ? 'retired' : next ? 'review' : 'receipt',
        notice: uncertain ? COPY.uncertain : terminal ? COPY.terminal : previous.attempts >= MODEL.MAX_CLOSE_REVIEW_ATTEMPTS
          ? COPY.attemptLimit(previous.attempts) : retired ? COPY.retired
          : previous.phase === 'receipt' || !next ? COPY.finished : COPY.outcome(outcome) };
    });
    if (terminal || uncertain || outcome.disposition === 'refused' || attempt.compromised || !nextSource) {
      controller.source = null;
      controller.targets = [];
    }
    if (container.current?.contains(globalThis.document.activeElement)
      || attempt.dialog?.deref()?.contains(globalThis.document.activeElement)
      || globalThis.document.activeElement === globalThis.document.body) focusAfter(attempt.dialog, attempt.opener);
  }, [container, currentMethod, focusAfter, presented, retire, validate]);

  const finish = useCallback(() => {
    const controller = controllerRef.current;
    if (controller.composing) return;
    controller.source = null;
    controller.targets = [];
    setState((previous) => ({ ...previous, phase: 'receipt', notice: previous.pending ? COPY.stopPending : COPY.finished }));
    focusAfter();
  }, [focusAfter]);

  useLayoutEffect(() => {
    const controller = controllerRef.current;
    controller.mounted = true;
    const source = MODEL.captureCloseReviewSource(currentMethod());
    const initial = source && source.owner.tabId === visit.tabId && source.owner.epoch === visit.epoch
      && source.owner.document?.deref() === visit.document.deref() && source.history.deref() === visit.history.deref()
      && source.hubOpen === visit.hubOpen && visit.method.deref() === currentMethod();
    controller.source = initial ? source : null;
    if (!initial) retire();
    const check = () => {
      if (controller.source && (!presented(controller.observer?.takeRecords(), !!controller.attempt || !!settlingDialogRef.current) || !validate())) retire();
    };
    const stopEditor = MODEL.closeReviewStores.editor.subscribe((next, previous) => {
      if (controller.source) { validate(previous); validate(next); check(); }
    });
    const stopTabs = MODEL.closeReviewStores.tabs.subscribe((next, previous) => {
      if (controller.source) { validate(MODEL.closeReviewStores.editor.getState(), previous); validate(MODEL.closeReviewStores.editor.getState(), next); check(); }
    });
    const stopStudio = MODEL.closeReviewStores.studio.subscribe((next, previous) => { if (next.open || previous.open) retire(); });
    const stopAgent = MODEL.closeReviewStores.agent.subscribe((next, previous) => {
      const bound = controller.source;
      if (bound && [next, previous].some((agent) => agent.open !== bound.agentOpen || agent.surface !== bound.agentSurface
        || agent.editorPanelsVisible !== bound.agentPanels)) retire();
    });
    const leave = () => retire();
    const visibility = () => { if (globalThis.document.visibilityState !== 'visible') retire(); };
    const focus = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof Element && (container.current?.contains(target) || target.hasAttribute('data-radix-focus-guard')
        || ((controller.attempt || settlingDialogRef.current) && nativeSurface(target)))) return;
      retire();
    };
    const observer = new MutationObserver((records) => {
      if (controller.source && !presented(records, !!controller.attempt || !!settlingDialogRef.current)) retire();
    });
    controller.observer = observer;
    const canvas = visit.canvas.deref();
    for (let element: HTMLElement | null = canvas ?? null; element; element = element.parentElement) {
      observer.observe(element, { attributes: true, attributeOldValue: true, childList: true });
    }
    window.addEventListener('blur', leave); window.addEventListener('pagehide', leave);
    globalThis.document.addEventListener('visibilitychange', visibility);
    globalThis.document.addEventListener('focusin', focus, true);
    controller.stop = () => {
      stopEditor(); stopTabs(); stopStudio(); stopAgent(); observer.disconnect();
      window.removeEventListener('blur', leave); window.removeEventListener('pagehide', leave);
      globalThis.document.removeEventListener('visibilitychange', visibility);
      globalThis.document.removeEventListener('focusin', focus, true);
    };
    if (!adopt(visit)) retire();
    // The body replaces the loading control in the same stable portaled host.
    const active = globalThis.document.activeElement;
    if (active === globalThis.document.body || active === visit.opener?.deref()
      || (active instanceof HTMLElement && (active.closest('[data-document-close-review="' + visit.token + '"]')
        || active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]')))) {
      container.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
    }
    check();
    return () => {
      controller.mounted = false;
      controller.source = null;
      controller.targets = [];
      controller.stop?.(); controller.stop = null; controller.observer = null;
      stopFocusRef.current?.();
      if (focusFrameRef.current !== null) cancelAnimationFrame(focusFrameRef.current);
      focusFrameRef.current = null;
    };
  }, [adopt, container, currentMethod, nativeSurface, presented, retire, validate, visit]);

  useLayoutEffect(() => { if (controllerRef.current.source) validate(); });

  const choose = (id: string) => {
    if (controllerRef.current.composing || stateRef.current.phase !== 'choose' || !validate()) return;
    setState((previous) => ({ ...previous, chosen: previous.chosen.includes(id)
      ? previous.chosen.filter((entry) => entry !== id) : previous.inventory.some((entry) => entry.id === id)
        ? [...previous.chosen, id] : previous.chosen }));
  };
  const inspect = (id: string) => {
    if (controllerRef.current.composing || controllerRef.current.attempt) return;
    setState((previous) => ({ ...previous, inspectedId: id }));
  };
  const skip = () => {
    if (controllerRef.current.composing || controllerRef.current.attempt || stateRef.current.phase !== 'review' || !validate()) return;
    const id = stateRef.current.inspectedId;
    controllerRef.current.targets = controllerRef.current.targets.filter((target) => target.id !== id);
    setState((previous) => {
      const records = previous.records.map((record) => record.id === id && record.result === 'ready'
        ? { ...record, result: 'skipped' as const } : record);
      const next = records.find((record) => record.result === 'ready');
      return { ...previous, records, inspectedId: next?.id ?? id, phase: next ? 'review' : 'receipt', notice: next ? COPY.skipped : COPY.finished };
    });
    focusAfter();
  };
  const composition = (composing: boolean) => {
    controllerRef.current.composing = composing;
    setState((previous) => ({ ...previous, composing }));
  };
  const filters = (query: string, unsavedOnly: boolean) => setState((previous) => ({ ...previous, query: query.slice(0, 1024), unsavedOnly }));
  const clearSearch = () => {
    if (controllerRef.current.composing) return false;
    setState((previous) => ({ ...previous, query: '' }));
    return true;
  };

  return { state, choose, inspect, skip, review, fresh, closeThisTab, finish, composition, filters, clearSearch };
}
