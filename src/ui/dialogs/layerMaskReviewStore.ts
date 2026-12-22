import { create } from 'zustand';

import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { layerMaskApplyDisabledReason } from '@/lib/layer/layerMaskActions';
import { commandPublishedForDocument, useEditorStore, type ActiveEditTarget, type LayerResourceBridge } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR, RADIX_FOCUS_GUARD_SELECTOR } from '@/lib/shell/focusLayer';
import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import { undoableNotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { LAYER_MASK_REVIEW_COPY as COPY } from './layerMaskReviewCopy';

type Context = ReturnType<typeof useEditorStore.getState>;
type Operation = 'apply' | 'delete';
interface Owner {
  readonly document: WeakRef<Document>;
  readonly history: WeakRef<HistoryState>;
  readonly bridge: WeakRef<LayerResourceBridge> | null;
  readonly revision: number;
  readonly epoch: number;
  readonly activeLayerId: string | null;
  readonly editTarget: ActiveEditTarget | null;
  readonly selectedIds: readonly string[];
  readonly hubOpen: boolean;
  readonly zenMode: boolean;
}
export interface MaskReviewOrigin {
  readonly opener: WeakRef<HTMLElement> | null;
  readonly panel: WeakRef<HTMLElement> | null;
  readonly query: string | null;
  readonly color: string | null;
  readonly filterKey: string | null;
}
interface MaskFacts {
  readonly layerName: string;
  readonly documentName: string;
  readonly path: string;
  readonly kind: Layer['type'];
  readonly enabled: boolean;
  readonly effects: number;
  readonly styles: number;
  readonly passThrough: boolean;
  readonly dependents: number;
  readonly base: string | null;
}
export interface LayerMaskReview {
  readonly visit: object;
  readonly documentId: string;
  readonly layerId: string;
  readonly operation: Operation;
  readonly facts: MaskFacts;
  readonly origin: MaskReviewOrigin;
  readonly phase: 'review' | 'retired' | 'dispatching' | 'published' | 'uncertain' | 'load-failed';
  readonly message: string | null;
}

/** One manual decision owns weak native context; retirement never restores its authority. */
export const useLayerMaskReviewStore = create<{ review: LayerMaskReview | null }>(() => ({ review: null }));
let owner: Owner | null = null;
let unsubscribe: (() => void) | null = null;
let dispatchGuard: ((state: Context, previous?: Context) => boolean) | null = null;
let dispatchDeparted = false;
let reviewGeneration = 0;

interface OpeningIntent {
  readonly visit: object;
  readonly sources: { node: WeakRef<Element>; closed: boolean; closeConsumed: boolean }[];
  readonly opener: WeakRef<HTMLElement> | null;
  content: WeakRef<HTMLElement> | null;
  admitted: boolean;
  focusPending: boolean;
  retired: boolean;
  drain: () => void;
  dispose: () => void;
}
let openingIntent: OpeningIntent | null = null;

function releaseOpening(intent = openingIntent): void {
  if (!intent) return;
  intent.retired = true;
  intent.dispose();
  if (openingIntent === intent) openingIntent = null;
}

/** The mask visit observes presentation only; it cannot admit or replay an editor command. */
function watchOpening(visit: object, origin: MaskReviewOrigin): void {
  const document = globalThis.document;
  const intent: OpeningIntent = {
    visit, opener: origin.opener, content: null, admitted: false, focusPending: true, retired: false,
    sources: [...document.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)]
      .filter((node) => node.getAttribute('role') === 'menu' || node.hasAttribute('data-layer-mask-review'))
      .map((node) => ({ node: new WeakRef(node), closed: false, closeConsumed: false })),
    drain: () => undefined, dispose: () => undefined,
  };
  openingIntent = intent;
  const isSource = (node: Element) => intent.sources.some((source) => source.node.deref() === node && !source.closed);
  const isForeign = (node: Element) => node !== intent.content?.deref() && !isSource(node);
  const retire = () => {
    releaseOpening(intent);
    closeLayerMaskReview(visit);
  };
  const observeLayers = (records: MutationRecord[]) => {
    if (intent.retired) return;
    // Old open state retains evidence when a newer dialog opens and closes before delivery.
    for (const record of records) {
      if (record.type === 'attributes' && record.target instanceof Element
        && record.attributeName === 'data-state' && record.oldValue === 'open'
        && record.target.getAttribute('data-gimpshop-focus-layer') === 'true') {
        if (isForeign(record.target)) { retire(); return; }
        const source = intent.sources.find((entry) => entry.node.deref() === record.target);
        if (source) source.closed = true;
      }
      for (const added of record.addedNodes) {
        if (!(added instanceof Element)) continue;
        const layers = [added, ...added.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)];
        if (layers.some((node) => node.matches(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR) && isForeign(node))) {
          retire(); return;
        }
      }
    }
    if ([...document.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)].some(isForeign)) retire();
  };
  const observer = new MutationObserver(observeLayers);
  intent.drain = () => observeLayers(observer.takeRecords());
  const observeGesture = (event: Event) => {
    intent.drain();
    if (intent.retired) return;
    if (event.target instanceof Node && intent.content?.deref()?.contains(event.target)) {
      intent.focusPending = false;
      return;
    }
    retire();
  };
  const observeFocus = (event: FocusEvent) => {
    intent.drain();
    if (intent.retired || !(event.target instanceof Element)) return;
    const target = event.target;
    if (intent.content?.deref()?.contains(target) || target === document.body || target === document.documentElement
      || target.matches(RADIX_FOCUS_GUARD_SELECTOR) || target === intent.opener?.deref()
      || intent.sources.some((source) => !source.closed && source.node.deref()?.contains(target))) return;
    retire();
  };
  const observeVisibility = () => { if (document.visibilityState !== 'visible') retire(); };
  observer.observe(document.body, { subtree: true, childList: true, attributes: true,
    attributeFilter: ['data-state', 'data-gimpshop-focus-layer'], attributeOldValue: true });
  document.addEventListener('pointerdown', observeGesture, true);
  document.addEventListener('keydown', observeGesture, true);
  document.addEventListener('focusin', observeFocus, true);
  document.addEventListener('visibilitychange', observeVisibility);
  window.addEventListener('blur', retire);
  intent.dispose = () => {
    observer.disconnect();
    document.removeEventListener('pointerdown', observeGesture, true);
    document.removeEventListener('keydown', observeGesture, true);
    document.removeEventListener('focusin', observeFocus, true);
    document.removeEventListener('visibilitychange', observeVisibility);
    window.removeEventListener('blur', retire);
  };
}

export function admitLayerMaskReviewPresentation(visit: object): boolean {
  const intent = openingIntent;
  if (!intent || intent.visit !== visit || intent.retired) return false;
  intent.drain();
  if (intent.retired || useLayerMaskReviewStore.getState().review?.visit !== visit) return false;
  if (globalThis.document.visibilityState !== 'visible' || !globalThis.document.hasFocus()) {
    closeLayerMaskReview(visit);
    return false;
  }
  intent.admitted = true;
  return true;
}

export function bindLayerMaskReviewContent(visit: object, content: HTMLElement | null): void {
  if (content && openingIntent?.visit === visit) openingIntent.content = new WeakRef(content);
}

export function focusLayerMaskReviewAction(visit: object, button: HTMLButtonElement | null): void {
  const intent = openingIntent;
  if (!intent?.admitted || !intent.focusPending || !button?.isConnected
    || !intent.content?.deref()?.contains(button) || !admitLayerMaskReviewPresentation(visit)) return;
  intent.focusPending = false;
  button.focus({ preventScroll: true });
}

export function ownsLayerMaskReviewMenuClose(target: EventTarget | null): boolean {
  const intent = openingIntent;
  if (!intent || intent.retired || !(target instanceof Element)
    || useLayerMaskReviewStore.getState().review?.visit !== intent.visit) return false;
  const source = intent.sources.find((entry) => entry.node.deref() === target);
  if (!source || source.closeConsumed) return false;
  source.closeConsumed = true;
  return true;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}
function sameTarget(a: ActiveEditTarget | null, b: ActiveEditTarget | null): boolean {
  return a?.kind === b?.kind && a?.layerId === b?.layerId;
}
function capture(state: Context): Owner | null {
  return state.document ? {
    document: new WeakRef(state.document), history: new WeakRef(state.history),
    bridge: state.resourceBridge ? new WeakRef(state.resourceBridge) : null,
    revision: state.document.revision, epoch: state.documentReplacementEpoch,
    activeLayerId: state.activeLayerId, editTarget: state.activeEditTarget ? { ...state.activeEditTarget } : null,
    selectedIds: [...state.selectedLayerIds], hubOpen: state.hubOpen, zenMode: state.zenMode,
  } : null;
}
function sameEnvironment(claim: Owner, state: Context): boolean {
  return state.documentReplacementEpoch === claim.epoch
    && state.resourceBridge === (claim.bridge ? claim.bridge.deref() : null)
    && state.activeLayerId === claim.activeLayerId && sameIds(state.selectedLayerIds, claim.selectedIds)
    && state.hubOpen === claim.hubOpen && state.zenMode === claim.zenMode;
}
function current(claim: Owner, state: Context): boolean {
  const document = claim.document.deref();
  return document !== undefined && state.document === document && document.revision === claim.revision
    && state.history === claim.history.deref() && sameEnvironment(claim, state) && sameTarget(state.activeEditTarget, claim.editTarget);
}
function stopWatching(): void {
  owner = null;
  const stop = unsubscribe;
  unsubscribe = null;
  stop?.();
}
export function closeLayerMaskReview(visit?: object, returningFocus = false): void {
  if (visit && useLayerMaskReviewStore.getState().review?.visit !== visit) return;
  reviewGeneration += 1;
  if (dispatchGuard) dispatchDeparted = true;
  stopWatching();
  if (!returningFocus) releaseOpening();
  useLayerMaskReviewStore.setState({ review: null });
}
export function retireLayerMaskReview(visit: object, loadFailed = false): void {
  const review = useLayerMaskReviewStore.getState().review;
  if (!review || review.visit !== visit) return;
  if (!loadFailed && openingIntent?.visit === visit && !openingIntent.admitted) {
    closeLayerMaskReview(visit);
    return;
  }
  if (loadFailed) releaseOpening();
  if (dispatchGuard) dispatchDeparted = true;
  stopWatching();
  const submitted = review.phase === 'dispatching' || review.phase === 'published' || review.phase === 'uncertain';
  useLayerMaskReviewStore.setState({ review: { ...review,
    phase: loadFailed ? 'load-failed' : submitted ? 'uncertain' : 'retired',
    message: loadFailed ? COPY.loadFailed : submitted ? COPY.uncertain : COPY.retired } });
}
export function retireLayerMaskReviewFromPanel(panel: HTMLElement): void {
  const review = useLayerMaskReviewStore.getState().review;
  if (review?.origin.panel?.deref() === panel) retireLayerMaskReview(review.visit);
}
function watch(claim: Owner, visit: object): void {
  owner = claim;
  unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (owner !== claim) return;
    const live = useEditorStore.getState();
    if (dispatchGuard) {
      if (!dispatchGuard(previous) || !dispatchGuard(state, previous) || !dispatchGuard(live, state)) dispatchDeparted = true;
      return;
    }
    // Previous-state evidence catches a departure that an earlier subscriber already reversed.
    if (!current(claim, previous) || !current(claim, state) || !current(claim, live)) retireLayerMaskReview(visit);
  });
}
function pathFor(document: Document, layer: Layer): string {
  const parts: string[] = [], seen = new Set<string>();
  let cursor: Layer | undefined = layer;
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    const siblings = document.layers.filter((entry) => entry.parentId === cursor?.parentId);
    parts.unshift(COPY.pathPart(cursor.name, siblings.length - siblings.findIndex((entry) => entry.id === cursor?.id)));
    cursor = document.layers.find((entry) => entry.id === cursor?.parentId);
  }
  return COPY.path(parts);
}
function factsFor(document: Document, layer: Layer): MaskFacts {
  const base = clippingBaseForLayer(document.layers, layer.id);
  const siblings = document.layers.filter((entry) => entry.parentId === layer.parentId);
  let dependents = 0;
  if (!layer.clipToBelow && layer.type !== 'adjustment') {
    for (let index = siblings.findIndex((entry) => entry.id === layer.id) + 1; siblings[index]?.clipToBelow; index += 1) dependents += 1;
  }
  return { layerName: layer.name, documentName: document.name, path: pathFor(document, layer), kind: layer.type, enabled: layer.maskEnabled,
    effects: layer.effects.filter((effect) => effect.enabled).length, styles: layer.styles.filter((style) => style.enabled).length,
    passThrough: layer.type === 'group' && layer.blendMode === 'pass-through',
    dependents,
    base: base ? pathFor(document, base) : null };
}
export function hasLayerMaskConsequences(facts: MaskFacts): boolean {
  return facts.effects > 0 || facts.styles > 0 || facts.kind === 'group' || !!facts.base || facts.dependents > 0;
}

function executeSimpleLayerMaskOperation(
  operation: Operation,
  layerId: string,
  before: Context,
  showToast?: ShowNotification,
): void {
  const source = before.document;
  if (!source) return;
  const epoch = before.documentReplacementEpoch;
  const label = operation === 'apply' ? 'Apply layer mask' : 'Delete layer mask';
  if (operation === 'apply') before.applyLayerMask(layerId);
  else before.deleteLayerMask(layerId);
  const after = useEditorStore.getState();
  const newest = after.history.undoStack.at(-1);
  const publishedDocument = after.document;
  const published = publishedDocument !== null
    && publishedDocument !== source
    && after.documentReplacementEpoch === epoch
    && maskPostimage(source, publishedDocument, layerId)
    && newest !== undefined
    && newest.label === label
    && !before.history.undoStack.includes(newest)
    && !before.history.redoStack.includes(newest)
    && commandPublishedForDocument(publishedDocument) === newest;
  if (!published) return;
  showToast?.(operation === 'apply' ? COPY.applied : COPY.deleted, 'success', {
    label: COPY.undoAction,
    // A pending stroke or slider draft refuses the press, so it never saves and undoes that later edit instead.
    run: () => {
      const live = useEditorStore.getState();
      if (live.document === publishedDocument && live.documentReplacementEpoch === epoch && !live.hubOpen
        && live.history.undoStack.at(-1) === newest
        && !live.automationDocumentIsolationActive && !live.automationIsolationQuarantine
        && !live.studioPublicationTransitionQuarantine && !openTextEditRefusesUndo()) {
        live.undoExpectedCommand(newest, { refusePendingEdits: true });
      }
    },
  }, undefined, undoableNotificationPolicy(source.id, newest));
}

export function requestLayerMaskReview(operation: Operation, layerId: string, origin?: MaskReviewOrigin, showToast?: ShowNotification): void {
  const state = useEditorStore.getState(), document = state.document;
  const matches = document?.layers.filter((layer) => layer.id === layerId);
  const layer = matches?.length === 1 ? matches[0] : null;
  if (!document || !layer?.hasMask || state.activeLayerId !== layerId || document.activeLayerId !== layerId
    || state.hubOpen || state.zenMode || (operation === 'apply' && layerMaskApplyDisabledReason(layer)) || dispatchGuard) return;
  closeLayerMaskReview();
  if (useLayerMaskReviewStore.getState().review) return;
  const facts = factsFor(document, layer);
  if (!hasLayerMaskConsequences(facts)) {
    executeSimpleLayerMaskOperation(operation, layerId, state, showToast);
    return;
  }
  const opener = globalThis.document.querySelector<HTMLElement>('[aria-expanded="true"][aria-haspopup]') ?? globalThis.document.activeElement;
  // This host owns focus return; do not leave the menu wrapper's slot for another dialog.
  rememberDialogOpener(null);
  const claim = capture(state);
  if (!claim || !current(claim, useEditorStore.getState())) return;
  const visit = {};
  const review: LayerMaskReview = { visit, documentId: document.id, layerId, operation, facts,
    origin: origin ?? { opener: opener instanceof HTMLElement && opener !== globalThis.document.body
      && opener !== globalThis.document.documentElement ? new WeakRef(opener) : null, panel: null, query: null, color: null, filterKey: null },
    phase: 'review', message: null };
  watch(claim, visit);
  watchOpening(visit, review.origin);
  useLayerMaskReviewStore.setState({ review });
}
export function reviewCurrentLayerMask(visit: object): void {
  const review = useLayerMaskReviewStore.getState().review, state = useEditorStore.getState();
  if (!review || review.visit !== visit || review.phase !== 'retired') return;
  const layer = state.document?.layers.find((entry) => entry.id === review.layerId);
  if (state.document?.id !== review.documentId || state.activeLayerId !== review.layerId || !layer?.hasMask
    || state.hubOpen || state.zenMode || (review.operation === 'apply' && layerMaskApplyDisabledReason(layer))) {
    useLayerMaskReviewStore.setState({ review: { ...review, message: COPY.unavailable } });
    return;
  }
  requestLayerMaskReview(review.operation, review.layerId, review.origin);
}

/** Metadata correspondence is deliberately narrower than proof of native pixel success. */
function maskPostimage(before: Document, after: Document, layerId: string): boolean {
  return before !== after && after.revision === before.revision + 1
    && Object.keys(before).length === Object.keys(after).length
    && (Object.keys(before) as (keyof Document)[]).every((key) => key === 'revision' || key === 'layers' || before[key] === after[key])
    && before.layers.length === after.layers.length && before.layers.every((layer, index) => {
      const next = after.layers[index];
      if (layer.id !== layerId) return next === layer;
      // Removing a mask also resets maskLinked and drops maskProperties (layerMaskSlice), so those may differ too.
      return next !== undefined && !next.hasMask && next.maskEnabled && next.maskLinked !== false && next.maskProperties === undefined
        && ([...new Set([...Object.keys(layer), ...Object.keys(next)])] as (keyof Layer)[]).every((key) => key === 'hasMask'
          || key === 'maskEnabled' || key === 'maskLinked' || key === 'maskProperties' || layer[key] === next[key]);
    });
}
export function confirmLayerMaskReview(visit: object): void {
  const review = useLayerMaskReviewStore.getState().review, claim = owner, before = useEditorStore.getState();
  if (!review || review.visit !== visit || review.phase !== 'review' || dispatchGuard) return;
  if (!claim || !before.document || !current(claim, before)) { retireLayerMaskReview(visit); return; }
  const source = before.document;
  const expectedTarget = before.activeEditTarget?.kind === 'mask' && before.activeEditTarget.layerId === review.layerId
    ? { kind: 'layer' as const, layerId: review.layerId } : before.activeEditTarget;
  const label = review.operation === 'apply' ? 'Apply layer mask' : 'Delete layer mask';
  let postDocument: Document | null = null, postHistory: HistoryState | null = null;
  const historyMatches = (history: HistoryState): boolean => {
    const newest = history.undoStack.at(-1), prefix = history.undoStack.slice(0, -1);
    return newest !== undefined && newest.label === label && !before.history.undoStack.includes(newest)
      && !before.history.redoStack.includes(newest) && history.redoStack.length === 0
      && prefix.length <= before.history.undoStack.length
      && prefix.every((command, index) => command === before.history.undoStack[before.history.undoStack.length - prefix.length + index]);
  };
  dispatchDeparted = false;
  dispatchGuard = (state, previous) => {
    if (!sameEnvironment(claim, state)) return false;
    if (previous && ((previous.document !== source && state.document === source)
      || (previous.history !== before.history && state.history === before.history))) return false;
    if (state.document === source) return current(claim, state);
    if (!state.document || !maskPostimage(source, state.document, review.layerId) || !sameTarget(state.activeEditTarget, expectedTarget)) return false;
    if (postDocument && postDocument !== state.document) return false;
    postDocument = state.document;
    if (state.history === before.history) return true;
    if (!historyMatches(state.history) || (postHistory && postHistory !== state.history)) return false;
    postHistory = state.history;
    return true;
  };
  let threw = false, dispatched = false;
  try {
    // Consume before notifying presentation subscribers or invoking the native action.
    useLayerMaskReviewStore.setState({ review: { ...review, phase: 'dispatching', message: COPY.dispatching } });
    if (!dispatchDeparted && current(claim, useEditorStore.getState())
      && useLayerMaskReviewStore.getState().review?.visit === visit && owner === claim) {
      dispatched = true;
      if (review.operation === 'apply') before.applyLayerMask(review.layerId);
      else before.deleteLayerMask(review.layerId);
    }
  } catch { threw = true; }
  const after = useEditorStore.getState();
  const corresponds = !dispatchDeparted && dispatchGuard(after);
  dispatchGuard = null;
  stopWatching();
  if (useLayerMaskReviewStore.getState().review?.visit !== visit) return;
  const newest = after.history.undoStack.at(-1);
  const published = dispatched && corresponds && after.document !== null && maskPostimage(source, after.document, review.layerId)
    && historyMatches(after.history) && newest !== undefined && commandPublishedForDocument(after.document) === newest;
  const postOwner = capture(after);
  if (postOwner) watch(postOwner, visit);
  useLayerMaskReviewStore.setState({ review: { ...review, phase: !dispatched ? 'retired' : published ? 'published' : 'uncertain',
    message: !dispatched ? COPY.notSubmitted : published ? threw ? COPY.publishedWithError : COPY.published : COPY.uncertain } });
}

export function captureLayerMaskReviewFocus(review: LayerMaskReview): { current: () => boolean; release: () => void } | null {
  const claim = owner, state = useEditorStore.getState();
  const intent = openingIntent;
  if (!intent || intent.visit !== review.visit || intent.retired || !claim || state.document?.id !== review.documentId || state.activeLayerId !== review.layerId
    || useLayerMaskReviewStore.getState().review !== review || !current(claim, state)) return null;
  const closeGeneration = reviewGeneration + 1;
  return {
    current: () => {
      intent.drain();
      return !intent.retired && openingIntent === intent && reviewGeneration === closeGeneration
        && current(claim, useEditorStore.getState()) && useLayerMaskReviewStore.getState().review === null;
    },
    release: () => releaseOpening(intent),
  };
}
