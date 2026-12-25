import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR, RADIX_FOCUS_GUARD_SELECTOR } from '@/lib/shell/focusLayer';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import { commandPublishedForDocument, useEditorStore, type EditorState } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import {
  CANVAS_PREVIEW_ATTRIBUTES, captureLayerEditOwner, historyGainedOneStep, isInUse, isOnScreen, layerEditOwnerIsCurrent,
  sameLayersChosen, sameSurroundings, type LayerEditOwner,
} from './layerEditOwner';

export type LayerReviewPhase = 'loading' | 'ready' | 'running' | 'unchanged' | 'refused' | 'retired' | 'uncertain';

/** One opening of a review, from the press on its button until it closes. It never comes back to life. */
export interface LayerReviewVisit<Module, Review, Extra> {
  readonly token: number;
  readonly opener: WeakRef<HTMLButtonElement>;
  readonly extra: Extra;
  owner: LayerEditOwner | null;
  module: Module | null;
  review: Review | null;
  phase: LayerReviewPhase;
  /** Something else moved: the review may be read and closed, no more. */
  departed: boolean;
  /** Its one answer has been given. */
  consumed: boolean;
  presented: boolean;
  content: WeakRef<HTMLElement> | null;
  /** The edit has begun, so a departure from here on can no longer say that nothing happened. */
  begun: boolean;
  /** The edit is in the document; the panel's own answer to it is no departure. */
  landed: boolean;
  /** Which store changes the running edit may make. Without one, any change that touches the owner ends the visit. */
  allows: ((next: EditorState, previous: EditorState, live: EditorState) => boolean) | null;
  drain: () => void;
  dispose: () => void;
}
export interface LayerReviewPresentation<Review, Workspace> {
  readonly token: number;
  readonly phase: LayerReviewPhase;
  readonly message: string;
  readonly documentName: string;
  readonly review: Review | null;
  readonly workspace: Workspace | null;
  readonly loadFailed: boolean;
}
interface LayerReviewCopy {
  readonly retired: string;
  readonly refused: string;
  readonly uncertain: string;
  /** Another window came to the front before the review was shown. */
  readonly lostFocus?: string;
  readonly refreshUnavailable?: string;
}
interface LayerReviewOptions<Module, Review, Workspace, Extra> {
  readonly panelRef: RefObject<HTMLDivElement>;
  readonly notify: ShowNotification | undefined;
  readonly copy: LayerReviewCopy;
  /** The store actions the edit calls. */
  readonly methods: readonly (keyof EditorState)[];
  readonly load: () => Promise<Module>;
  readonly project: (module: Module, document: Document, state: EditorState) => Review;
  readonly workspace: (module: Module) => Workspace;
  /** A changed layer filter ends the visit, also when it changes back. */
  readonly filterKey?: string;
  /** Two functions of the canvas the review depends on; either one replaced ends the visit. */
  readonly ports?: readonly [unknown, unknown];
  /** False: pressing the button does nothing. */
  readonly available?: boolean;
  /** Open with the refusal in place of staying shut. */
  readonly showsRefusal?: boolean;
  /** What only this review remembers about its visit; null refuses. */
  readonly begin?: (state: EditorState) => Extra | null;
  readonly holds?: (visit: LayerReviewVisit<Module, Review, Extra>, state: EditorState) => boolean;
  readonly release?: (visit: LayerReviewVisit<Module, Review, Extra>) => void;
  /** A lost graphics context ends the visit. */
  readonly needsCanvas?: boolean;
}
export interface LayerReviewEdit {
  /** Its name in History. */
  readonly label: string;
  readonly run: (before: EditorState) => void;
  /** The new document is the old one with this edit and nothing else. */
  readonly matches: (next: Document) => boolean;
  readonly message: string | ((after: EditorState) => string);
  /** The layers chosen afterwards are the ones this edit leaves chosen; by default the same as before. */
  readonly chooses?: (next: EditorState) => boolean;
  readonly gainedStep?: (owner: LayerEditOwner, history: HistoryState, label: string) => boolean;
}

/**
 * The one owner behind the reviews of the Layers panel: align, rename, style, group, clip and photographic merge.
 * A visit opens on exactly what is selected, ends for good at the first foreign change, and gives its edit once:
 * success is said only when the document and then History moved the way that edit moves them.
 */
export function useLayerReview<Module, Review, Workspace, Extra = undefined>(options: LayerReviewOptions<Module, Review, Workspace, Extra>) {
  type Visit = LayerReviewVisit<Module, Review, Extra>;
  const { panelRef, copy, filterKey } = options;
  const [presentation, setPresentation] = useState<LayerReviewPresentation<Review, Workspace> | null>(null);
  const visitRef = useRef<Visit | null>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const sequenceRef = useRef(0);
  const frameRef = useRef<{ id: number; dispose: () => void } | null>(null);

  const holds = (visit: Visit, state: EditorState) => layerEditOwnerIsCurrent(visit.owner, state) && (options.holds?.(visit, state) ?? true);
  const isOpen = (visit: Visit) => visitRef.current === visit && !visit.departed && !visit.consumed;
  /** The visit this render shows, so a handler left over from an earlier render cannot act on a later visit. */
  const shown = () => {
    const visit = visitRef.current;
    return visit && visit.token === presentation?.token ? visit : null;
  };
  const publish = (visit: Visit, message = '', more?: Partial<LayerReviewPresentation<Review, Workspace>>) => {
    if (visitRef.current !== visit) return;
    setPresentation((old) => old?.token === visit.token ? { ...old, phase: visit.phase, message, review: visit.review, ...more } : old);
  };
  const letGo = (visit: Visit) => {
    visit.owner = null;
    options.release?.(visit);
    visit.dispose();
  };
  /** `away` marks another window in front or a hidden tab: nothing in the document changed. */
  const retire = (visit: Visit, away = false) => {
    if (!isOpen(visit)) return;
    visit.departed = true;
    visit.phase = visit.begun ? 'uncertain' : 'retired';
    letGo(visit);
    publish(visit, visit.begun ? copy.uncertain : away && copy.lostFocus || copy.retired);
  };
  const finish = (visit: Visit, phase: LayerReviewPhase, message: string, loadFailed = false) => {
    visit.consumed = true;
    visit.phase = phase;
    letGo(visit);
    publish(visit, message, { loadFailed });
  };
  const closeVisit = (reopen: boolean) => {
    const visit = shown();
    if (!visit) return;
    visit.drain();
    const panel = panelRef.current;
    const dom = panel?.ownerDocument;
    const content = visit.content?.deref();
    const active = dom?.activeElement;
    const returnOwned = Boolean(dom && (active === visit.opener.deref()
      || (!visit.departed && active === dom.body) || (active instanceof Node && content?.contains(active))));
    visit.departed = true; letGo(visit);
    visitRef.current = null; setPresentation(null);
    frameRef.current?.dispose();
    if (!returnOwned || !dom || !panel) return;
    const opener = visit.opener;
    let valid = true;
    const cancel = () => { valid = false; };
    const unsubscribe = useEditorStore.subscribe(cancel);
    const unlisten = listen(dom, [['pointerdown', cancel], ['keydown', cancel], ['focusin', cancel]], [['visibilitychange', cancel]], [['blur', cancel], ['pagehide', cancel]]);
    const dispose = () => {
      if (frameRef.current) dom.defaultView?.cancelAnimationFrame(frameRef.current.id);
      unsubscribe(); unlisten();
      frameRef.current = null;
    };
    const id = dom.defaultView?.requestAnimationFrame(() => {
      dispose();
      const focused = dom.activeElement;
      if (!valid || visitRef.current || dom.visibilityState !== 'visible' || !dom.hasFocus() || !isOnScreen(panel)
        || (focused instanceof HTMLElement && focused !== dom.body && focused.isConnected
          && !focused.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]'))
        || (filterKey !== undefined && panel.getAttribute('data-layer-filter-key') !== filterKey)
        || dom.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)) return;
      const target = opener.deref();
      if (!target || !isOnScreen(target) || target.disabled) return;
      target.focus({ preventScroll: true });
      if (reopen && dom.activeElement === target) open();
    });
    if (id === undefined) dispose();
    else frameRef.current = { id, dispose };
  };
  const close = () => closeVisit(false);

  const firstPort = options.ports?.[0], secondPort = options.ports?.[1];
  useLayoutEffect(() => {
    const visit = visitRef.current;
    if (visit) retire(visit);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Only another filter or port ends the visit, also away and back; render callbacks are no reason.
  }, [filterKey, firstPort, secondPort]);

  useLayoutEffect(() => () => {
    const visit = visitRef.current;
    if (visit) { visit.departed = true; letGo(visit); }
    visitRef.current = null;
    frameRef.current?.dispose();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Runs once, when the panel goes; what it lets go hangs on the visit.
  }, []);

  /** The work is seen in Layers: the box goes, and the notice carries Undo. */
  const settle = (visit: Visit, before: EditorState, message: string) => {
    visit.consumed = true;
    showDocumentEditSuccess(options.notify, message, before);
    close();
  };

  const observe = (visit: Visit, panel: HTMLDivElement) => {
    const dom = panel.ownerDocument;
    const canvas = dom.getElementById('canvas-workspace');
    const ancestors: HTMLElement[] = [];
    for (let node: HTMLElement | null = panel; node && node !== dom.body; node = node.parentElement) ancestors.push(node);
    const isOwn = (surface: Element) => surface.contains(visit.content?.deref() ?? panel) || surface.contains(panel);
    const isForeign = (node: Element) => node.matches(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR) && !isOwn(node);
    const isLive = () => (visit.presented || dom.visibilityState === 'visible' && dom.hasFocus()) && isInUse(panel)
      && !CANVAS_PREVIEW_ATTRIBUTES.some((name) => canvas?.getAttribute(name) === 'true')
      && [...dom.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)].every(isOwn);
    const departs = ({ type, target, attributeName, oldValue, addedNodes, removedNodes }: MutationRecord) => {
      if (type === 'attributes') {
        if (target === canvas && oldValue === 'true' && CANVAS_PREVIEW_ATTRIBUTES.includes(attributeName ?? '')) return true;
        // Radix hides background accessibility trees for the owned modal; layout departures still retire the visit.
        if (ancestors.includes(target as HTMLElement)) return attributeName !== 'aria-hidden';
        return attributeName === 'data-state' && target instanceof Element
          && target.getAttribute('data-gimpshop-focus-layer') === 'true' && !isOwn(target);
      }
      return [...removedNodes].some((node) => node.contains(panel) || node.contains(visit.content?.deref() ?? null))
        || [...addedNodes].some((node) => node instanceof Element
          && [node, ...node.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)].some(isForeign));
    };
    const process = (records: MutationRecord[]) => {
      if (!visit.departed && !visit.consumed && !visit.landed && (!isLive() || records.some(departs))) retire(visit);
    };
    const observer = new MutationObserver(process);
    const watch = (node: Node, attributeFilter: string[], tree = false) => observer.observe(node, {
      attributes: true, attributeOldValue: true, attributeFilter, subtree: tree, childList: tree });
    for (const node of ancestors) watch(node, ['hidden', 'inert', 'style', 'class', 'data-state', 'data-narrow-panel-sheet', 'aria-hidden']);
    if (canvas) watch(canvas, CANVAS_PREVIEW_ATTRIBUTES);
    watch(dom.body, ['data-state', 'data-gimpshop-focus-layer'], true);
    visit.drain = () => process(observer.takeRecords());
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      if (visit.departed || visit.consumed) return;
      const live = useEditorStore.getState();
      if (!(visit.allows ? visit.allows(next, previous, live) : [previous, next, live].every((state) => holds(visit, state)))) retire(visit);
    });
    const isInside = (target: EventTarget | null) => target instanceof Node
      && (target === visit.opener.deref() || Boolean(visit.content?.deref()?.contains(target)));
    const gesture = (event: Event) => { visit.drain(); if (!isInside(event.target)) retire(visit); };
    const focus = ({ target }: Event) => {
      visit.drain();
      if (!isInside(target) && !(target instanceof Element && (target === dom.body || target === dom.documentElement
        || target.matches(RADIX_FOCUS_GUARD_SELECTOR)))) retire(visit);
    };
    // Once shown, another window leaves it as it is; the observers above still close it when the photo moves on.
    const visibility = () => { if (!visit.presented && dom.visibilityState !== 'visible') retire(visit, true); };
    const leave = () => { if (!visit.presented) retire(visit, true); };
    const gone = () => retire(visit);
    const pixels = options.needsCanvas ? canvas?.querySelector('canvas') : null;
    pixels?.addEventListener('webglcontextlost', gone);
    const unlisten = listen(dom, [['pointerdown', gesture], ['keydown', gesture], ['focusin', focus]], [['visibilitychange', visibility]], [['blur', leave], ['pagehide', gone]]);
    visit.dispose = () => {
      unsubscribe(); observer.disconnect(); unlisten();
      pixels?.removeEventListener('webglcontextlost', gone);
      visit.dispose = () => undefined; visit.drain = () => undefined;
    };
    if (!isLive()) retire(visit);
  };

  /** `reuse` looks again with the review already loaded, in the box already open. False: nothing opened. */
  const start = (reuse: Module | null = null) => {
    frameRef.current?.dispose();
    const panel = panelRef.current, opener = launcherRef.current, state = useEditorStore.getState();
    if (!panel || !opener || options.available === false || !isOnScreen(panel)) return false;
    const owner = captureLayerEditOwner(state, options.methods);
    const admit = () => {
      if (!owner) return null;
      try { state.assertDocumentTransitionIdle(); state.assertDocumentMutationAuthority(); } catch { return null; }
      if (!layerEditOwnerIsCurrent(owner, useEditorStore.getState())) return null;
      try { return options.begin ? options.begin(state) : undefined; } catch { return null; }
    };
    const extra = admit(), refused = extra === null;
    if (refused && !options.showsRefusal) return false;
    const preceding = visitRef.current;
    if (preceding) { preceding.departed = true; letGo(preceding); }
    const visit: Visit = {
      token: ++sequenceRef.current, opener: new WeakRef(opener), extra: extra as Extra, owner: refused ? null : owner, module: reuse, review: null,
      phase: refused ? 'refused' : reuse ? 'ready' : 'loading', departed: false, consumed: refused,
      presented: Boolean(reuse && preceding?.presented), content: reuse ? preceding?.content ?? null : null,
      begun: false, landed: false, allows: null, drain: () => undefined, dispose: () => undefined,
    };
    visitRef.current = visit;
    if (!reuse && !refused) opener.focus({ preventScroll: true });
    if (reuse && state.document) visit.review = options.project(reuse, state.document, state);
    setPresentation({ token: visit.token, phase: visit.phase, message: refused ? copy.refused : '', documentName: state.document?.name ?? '',
      review: visit.review, workspace: reuse && options.workspace(reuse), loadFailed: false });
    if (refused) return true;
    observe(visit, panel);
    if (visit.departed) return true;
    if (!holds(visit, useEditorStore.getState())) { retire(visit); return true; }
    if (reuse) return true;
    void options.load().then((module) => {
      visit.drain();
      const live = useEditorStore.getState();
      if (!isOpen(visit)) return;
      if (!holds(visit, live) || !live.document) { retire(visit); return; }
      visit.module = module;
      try { visit.review = options.project(module, live.document, live); }
      catch { finish(visit, 'refused', copy.refused); return; }
      visit.phase = 'ready';
      publish(visit, '', { workspace: options.workspace(module) });
    }, () => { if (isOpen(visit)) finish(visit, 'refused', '', true); });
    return true;
  };
  /** False: nothing is open afterwards. */
  const open = (): boolean => visitRef.current !== null || start();
  /** Look again at what is selected now, without closing. */
  const refresh = () => {
    const visit = shown(), panel = panelRef.current, content = visit?.content?.deref();
    if (!visit?.module || visit.allows || !panel || !isOnScreen(panel) || !content?.isConnected
      || !content.contains(panel.ownerDocument.activeElement)) return;
    if (!start(visit.module) && copy.refreshUnavailable) publish(visit, copy.refreshUnavailable);
  };
  const bindContent = (node: HTMLElement | null) => {
    const visit = shown();
    if (visit && node) visit.content = new WeakRef(node);
  };
  const onPresent = () => {
    const visit = shown(), content = visit?.content?.deref();
    if (!visit || visit.departed || visit.consumed || !content) return false;
    visit.drain();
    const dom = panelRef.current?.ownerDocument, focused = dom?.activeElement;
    if (visit.departed || !holds(visit, useEditorStore.getState())
      || !(focused === visit.opener.deref() || focused === dom?.body || (focused instanceof Node && content.contains(focused)))) {
      retire(visit); return false;
    }
    visit.presented = true;
    return true;
  };
  /** The visit, when the person may act on it: shown, ready, and showing the review it holds. */
  const admitted = () => {
    const visit = shown();
    if (!visit || visit.departed || visit.consumed || !visit.presented || visit.phase !== 'ready' || visit.review !== presentation?.review) return null;
    visit.drain();
    const state = useEditorStore.getState();
    if (visit.departed || !holds(visit, state)) { retire(visit); return null; }
    return visit.module && visit.review && state.document ? { visit, module: visit.module, review: visit.review, document: state.document } : null;
  };
  const choose = (visit: Visit, review: Review) => { visit.review = review; publish(visit); };

  /** Give the edit once. The document and then History must each move the way it moves them, and nothing else may move. */
  const commit = (visit: Visit, edit: LayerReviewEdit) => {
    const before = useEditorStore.getState(), { owner } = visit, { document } = before;
    if (!owner || !document) return;
    try { before.assertDocumentTransitionIdle(); before.assertDocumentMutationAuthority(); }
    catch { finish(visit, 'refused', copy.refused); return; }
    visit.drain();
    if (visit.departed || !holds(visit, useEditorStore.getState())) { retire(visit); return; }
    const previousStep = commandPublishedForDocument(document);
    const chooses = (next: EditorState) => sameSurroundings(owner, next) && (edit.chooses ?? ((state) => sameLayersChosen(owner, state)))(next);
    const gainedStep = (history: HistoryState) => (edit.gainedStep ?? historyGainedOneStep)(owner, history, edit.label);
    let step = 0, last = before, published: Document | null = null;
    visit.phase = 'uncertain'; visit.begun = true;
    visit.allows = (next, previous, live) => {
      if (previous !== last || live !== next || !sameSurroundings(owner, next) || !(options.holds?.(visit, next) ?? true)) return false;
      if (step === 0 && next.document !== document) {
        if (!next.document || next.history !== before.history || !chooses(next) || !edit.matches(next.document)) return false;
        published = next.document; step = 1;
      } else if (next.document !== last.document) return false;
      else if (step === 0) { if (!layerEditOwnerIsCurrent(owner, next)) return false; }
      else {
        if (!chooses(next) || next.selectedLayerIds !== last.selectedLayerIds) return false;
        if (next.history !== last.history) {
          if (step !== 1 || !gainedStep(next.history)) return false;
          step = 2;
        }
      }
      last = next;
      return true;
    };
    try { edit.run(before); }
    catch { /* Exact publication evidence settles notification failures without retry. */ }
    visit.drain();
    const after = useEditorStore.getState(), newest = after.history.undoStack.at(-1);
    const proven = !visit.departed && step === 2 && last === after && published === after.document
      && newest !== undefined && newest !== previousStep && commandPublishedForDocument(after.document) === newest
      && chooses(after) && gainedStep(after.history);
    const unchanged = !visit.departed && layerEditOwnerIsCurrent(owner, after);
    visit.allows = null;
    if (proven) settle(visit, before, typeof edit.message === 'string' ? edit.message : edit.message(after));
    else if (!visit.departed) finish(visit, unchanged ? 'refused' : 'uncertain', unchanged ? copy.refused : copy.uncertain);
  };

  return { presentation, launcherRef, open, close, closeVisit, refresh, bindContent, onPresent,
    admitted, choose, commit, finish, publish, settle, isOpen };
}

type Listener = readonly [type: string, run: (event: Event) => void];
/** Gestures are heard on the way down, before the thing pressed can stop them. */
function listen(dom: globalThis.Document, gestures: readonly Listener[], page: readonly Listener[], view: readonly Listener[]): () => void {
  const all = [
    ...gestures.map(([type, run]) => [dom, type, run, true] as const),
    ...page.map(([type, run]) => [dom, type, run, false] as const),
    ...view.map(([type, run]) => [dom.defaultView, type, run, false] as const),
  ];
  for (const [target, type, run, capture] of all) target?.addEventListener(type, run, capture);
  return () => { for (const [target, type, run, capture] of all) target?.removeEventListener(type, run, capture); };
}
