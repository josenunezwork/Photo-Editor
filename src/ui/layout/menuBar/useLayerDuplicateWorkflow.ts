import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { LAYER_DUPLICATE_REQUEST, type LayerDuplicateRequest } from '@/lib/layer/layerDuplicateRequest';
import { undoableNotificationPolicy } from '@/lib/platform/notifications';
import { isLayerCountHistoryLabel } from '@/state/layerStateHelpers';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { undoNotificationAction } from '@/ui/canvas/documentEditNotifications';
import { LAYER_DUPLICATE_COPY } from '@/ui/dialogs/layerDuplicateCopy';
import { duplicateLayerNameDraft } from '@/lib/layer/layerNames';
import type { Document } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import { badgeCopies, chosenBadges, loadBadgeCopies } from '@/state/copiedBadges';
import { commandPublishedForDocument, documentsSharePublishedLineage, useEditorStore } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import type { LayerDuplicateOutcome, LayerDuplicateSettlementInspector } from '@/ui/dialogs/layerDuplicateReviewModel';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';

/** The History label of a Layer via Copy (see `duplicateActiveLayer` with `fromSelection`). */
const LAYER_VIA_COPY_LABEL = 'Layer via copy';

export type LayerDuplicateLiveState = ReturnType<typeof useEditorStore.getState>;

export interface LayerDuplicateAdmission {
  readonly visit: object;
  readonly document: WeakRef<Document>;
  readonly history: WeakRef<HistoryState>;
  readonly layer: WeakRef<Layer>;
  readonly bridge: WeakRef<NonNullable<LayerDuplicateLiveState['resourceBridge']>> | null;
  readonly documentName: string;
  readonly sourceName: string;
  readonly sourceId: string;
  readonly epoch: number;
  readonly revision: number;
  readonly selectedIds: readonly string[];
  readonly editTarget: { readonly kind: string; readonly layerId: string } | null;
  readonly includeSelection: boolean;
  readonly undoCount: number;
  readonly redoCount: number;
}

export interface LayerDuplicateVisit {
  readonly admission: LayerDuplicateAdmission;
  readonly name: string;
  readonly phase: 'ready' | 'retired' | 'pending' | 'settled' | 'load-failed';
  readonly outcome: LayerDuplicateOutcome | null;
  readonly refreshIssue?: 'no-source' | 'busy';
}

export interface LayerDuplicateObservation {
  departed: boolean;
  diverged: boolean;
  document: WeakRef<Document> | null;
  history: WeakRef<HistoryState> | null;
  activeId: string | null;
  selectedIds: readonly string[] | null;
  warningId: number;
  warning: string | null;
}

interface DuplicateOwner {
  view: LayerDuplicateVisit;
  opener: WeakRef<HTMLElement> | null;
  consumed: boolean;
  dispatching: boolean;
  focusRetired: boolean;
  closing: boolean;
  closingSurface: WeakRef<HTMLElement> | null;
  observation: LayerDuplicateObservation;
  unsubscribe: () => void;
}

function sameIds(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((id, index) => id === second[index]);
}

function sameEditTarget(admission: LayerDuplicateAdmission, state: LayerDuplicateLiveState): boolean {
  return admission.editTarget?.kind === state.activeEditTarget?.kind
    && admission.editTarget?.layerId === state.activeEditTarget?.layerId;
}

function ambientOwnerMatches(admission: LayerDuplicateAdmission, state: LayerDuplicateLiveState): boolean {
  const source = admission.document.deref();
  const bridge = admission.bridge?.deref();
  return !!source && !state.hubOpen && state.documentReplacementEpoch === admission.epoch
    && state.document?.id === source.id
    && (admission.bridge ? !!bridge && state.resourceBridge === bridge : state.resourceBridge === null)
    && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine
    && !state.studioPublicationTransitionQuarantine && !state.effectDraft && !state.opacityDraft;
}

function exactOwnerMatches(admission: LayerDuplicateAdmission, state: LayerDuplicateLiveState): boolean {
  return ambientOwnerMatches(admission, state) && state.document === admission.document.deref()
    && state.document?.revision === admission.revision && activeLayerOf(state.document) === admission.layer.deref()
    && state.activeLayerId === admission.sourceId && state.document?.activeLayerId === admission.sourceId
    && state.history === admission.history.deref() && state.history.undoStack.length === admission.undoCount
    && state.history.redoStack.length === admission.redoCount && sameEditTarget(admission, state)
    && sameIds(admission.selectedIds, state.selectedLayerIds);
}

function stopObserving(owner: DuplicateOwner): void {
  owner.unsubscribe();
  owner.unsubscribe = () => undefined;
}

function settledOwnerMatches(owner: DuplicateOwner, state: LayerDuplicateLiveState): boolean {
  const { admission, outcome } = owner.view;
  const published = outcome?.kind === 'published' || outcome?.kind === 'published-failure';
  return ambientOwnerMatches(admission, state)
    && state.document === (owner.observation.document?.deref() ?? admission.document.deref())
    && state.history === (owner.observation.history?.deref() ?? admission.history.deref())
    && state.activeLayerId === (published ? outcome.copyId : admission.sourceId)
    && (published
      ? state.activeEditTarget?.kind === (admission.editTarget?.kind ?? 'layer') && state.activeEditTarget.layerId === outcome.copyId
      : sameEditTarget(admission, state))
    && sameIds(published ? outcome.selectedIds : admission.selectedIds, state.selectedLayerIds);
}

function observeDispatch(owner: DuplicateOwner, samples: readonly LayerDuplicateLiveState[], live: LayerDuplicateLiveState): void {
  const { admission } = owner.view;
  const observation = owner.observation;
  for (const sample of samples) {
    if (!ambientOwnerMatches(admission, sample)) observation.departed = true;
    if (sample.document && sample.document !== admission.document.deref()) {
      if (observation.document && observation.document.deref() !== sample.document) observation.diverged = true;
      observation.document ??= new WeakRef(sample.document);
      if (observation.selectedIds && (observation.activeId !== sample.activeLayerId
        || !sameIds(observation.selectedIds, sample.selectedLayerIds))) observation.diverged = true;
      observation.activeId ??= sample.activeLayerId;
      observation.selectedIds ??= [...sample.selectedLayerIds];
    } else if (!sameIds(admission.selectedIds, sample.selectedLayerIds)
      || sample.activeLayerId !== admission.sourceId || !sameEditTarget(admission, sample)) {
      observation.diverged = true;
    }
    if (sample.history !== admission.history.deref()) {
      if (observation.history && observation.history.deref() !== sample.history) observation.diverged = true;
      observation.history ??= new WeakRef(sample.history);
    }
    const warning = sample.documentByteAdmissionWarning;
    if (warning && warning.id > observation.warningId) {
      observation.warningId = warning.id;
      observation.warning = warning.message;
    }
  }
  if ((observation.document && live.document === admission.document.deref())
    || (observation.history && live.history === admission.history.deref())) observation.diverged = true;
}

/** The visit consumes one native dispatch; every ownership departure survives away/back. */
export function useLayerDuplicateWorkflow() {
  const focusId = useId();
  const actions = useCanvasActions();
  const ownerRef = useRef<DuplicateOwner | null>(null);
  const mountedRef = useRef(false);
  const [review, setReview] = useState<LayerDuplicateVisit | null>(null);

  const publish = useCallback((owner: DuplicateOwner, view: LayerDuplicateVisit) => {
    if (!mountedRef.current || ownerRef.current !== owner || owner.closing) return;
    owner.view = view;
    setReview(view);
  }, []);

  const retire = useCallback((owner: DuplicateOwner) => {
    owner.consumed = true;
    owner.focusRetired = true;
    owner.observation.departed = true;
    publish(owner, { ...owner.view, phase: 'retired' });
    stopObserving(owner);
  }, [publish]);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (ownerRef.current) stopObserving(ownerRef.current);
      ownerRef.current = null;
    };
  }, []);

  const capture = useCallback((opener: WeakRef<HTMLElement> | null, retainedName?: string, includeSelection = false): 'no-source' | 'busy' | null => {
    const state = useEditorStore.getState();
    const layer = activeLayerOf(state.document);
    if (!mountedRef.current) return 'busy';
    if (!state.document || !layer || state.hubOpen || state.activeLayerId !== layer.id) return 'no-source';
    if (state.automationDocumentIsolationActive || state.automationIsolationQuarantine
      || state.studioPublicationTransitionQuarantine || state.effectDraft || state.opacityDraft) return 'busy';
    if (ownerRef.current) stopObserving(ownerRef.current);
    const admission: LayerDuplicateAdmission = {
      visit: {}, document: new WeakRef(state.document), history: new WeakRef(state.history), layer: new WeakRef(layer),
      bridge: state.resourceBridge ? new WeakRef(state.resourceBridge) : null,
      documentName: state.document.name, sourceName: layer.name, sourceId: layer.id,
      epoch: state.documentReplacementEpoch, revision: state.document.revision,
      selectedIds: [...state.selectedLayerIds],
      editTarget: state.activeEditTarget ? { kind: state.activeEditTarget.kind, layerId: state.activeEditTarget.layerId } : null,
      includeSelection, undoCount: state.history.undoStack.length, redoCount: state.history.redoStack.length,
    };
    const view: LayerDuplicateVisit = {
      admission, name: retainedName ?? duplicateLayerNameDraft(state.document.layers, layer), phase: 'ready', outcome: null,
    };
    const owner: DuplicateOwner = {
      view, opener, consumed: false, dispatching: false, focusRetired: false, closing: false, closingSurface: null,
      observation: { departed: false, diverged: false, document: null, history: null, activeId: null, selectedIds: null, warningId: 0, warning: null },
      unsubscribe: () => undefined,
    };
    ownerRef.current = owner;
    owner.unsubscribe = useEditorStore.subscribe((notified, previous) => {
      if (ownerRef.current !== owner) return;
      const live = useEditorStore.getState();
      const samples = [previous, notified, live];
      if (owner.closing) {
        if (samples.some((sample) => !(owner.view.phase === 'settled' ? settledOwnerMatches(owner, sample)
          : exactOwnerMatches(admission, sample)))) owner.focusRetired = true;
        return;
      }
      if (owner.dispatching) {
        observeDispatch(owner, samples, live);
        return;
      }
      if (owner.view.phase === 'settled') {
        if (samples.some((sample) => !settledOwnerMatches(owner, sample))) {
          owner.focusRetired = true;
          stopObserving(owner);
        }
        return;
      }
      if (samples.some((sample) => !exactOwnerMatches(admission, sample))) retire(owner);
    });
    setReview(view);
    return null;
  }, [retire]);

  const changeName = useCallback((visit: object, name: string) => {
    const owner = ownerRef.current;
    if (!owner || owner.view.admission.visit !== visit || owner.view.phase !== 'ready' || owner.consumed) return;
    publish(owner, { ...owner.view, name });
  }, [publish]);

  const refresh = useCallback((visit: object) => {
    const owner = ownerRef.current;
    if (!owner || owner.view.admission.visit !== visit || owner.dispatching || owner.closing
      || !(owner.view.phase === 'retired' || owner.view.outcome?.kind === 'unchanged')) return;
    const issue = capture(owner.opener, owner.view.name, owner.view.admission.includeSelection);
    if (issue) publish(owner, { ...owner.view, refreshIssue: issue });
  }, [capture, publish]);

  const close = useCallback((visit: object) => {
    const owner = ownerRef.current;
    if (!owner || owner.view.admission.visit !== visit || owner.dispatching || owner.closing) return;
    owner.consumed = true;
    owner.closing = true;
    const surface = globalThis.document.getElementById(`${focusId}-surface`);
    owner.closingSurface = surface ? new WeakRef(surface) : null;
    setReview(null);
  }, [focusId]);

  // Radix emits this after content unmount releases hideOthers; a frame can precede that release.
  const finishClose = useCallback((surface: EventTarget | null) => {
    const owner = ownerRef.current;
    if (!owner || !owner.closing || !(surface instanceof HTMLElement) || surface.isConnected
      || owner.closingSurface?.deref() !== surface) return;
    try {
      if (!mountedRef.current || owner.focusRetired
        || !(owner.view.phase === 'settled' ? settledOwnerMatches(owner, useEditorStore.getState())
          : exactOwnerMatches(owner.view.admission, useEditorStore.getState()))) return;
      const active = globalThis.document.activeElement;
      const claimed = active instanceof HTMLElement && active.isConnected
        && active !== globalThis.document.body && active !== globalThis.document.documentElement;
      const remembered = owner.opener?.deref();
      const opener = owner.view.outcome?.kind === 'published' || !remembered?.isConnected
        ? globalThis.document.getElementById('canvas-workspace') : remembered;
      if (claimed || !opener?.isConnected || opener.getClientRects().length === 0 || opener.matches(':disabled')
        || opener.closest('[hidden], [inert], [aria-hidden="true"]')) return;
      opener.focus({ preventScroll: true });
    } finally {
      stopObserving(owner);
      if (ownerRef.current === owner) ownerRef.current = null;
    }
  }, []);

  const failLoad = useCallback((visit: object) => {
    const owner = ownerRef.current;
    if (!owner || owner.view.admission.visit !== visit || owner.dispatching || owner.closing) return;
    owner.consumed = true;
    publish(owner, { ...owner.view, phase: 'load-failed' });
  }, [publish]);

  const announceCopy = useCallback((before: LayerDuplicateLiveState, after: LayerDuplicateLiveState) => {
    const command = after.history.undoStack.at(-1);
    const copy = activeLayerOf(after.document);
    if (!copy || !command || !before.document || !after.document || before.document === after.document
      || before.document.id !== after.document.id || before.documentReplacementEpoch !== after.documentReplacementEpoch
      || before.history.undoStack.includes(command) || before.history.redoStack.includes(command)
      || !(isLayerCountHistoryLabel(command.label, 'Duplicate') || command.label === LAYER_VIA_COPY_LABEL)
      || commandPublishedForDocument(after.document) !== command
      || !documentsSharePublishedLineage(before.document, after.document)
      || before.document.layers.some((layer) => layer.id === copy.id)) return;
    const document = after.document;
    const epoch = after.documentReplacementEpoch;
    actions?.showToast(LAYER_DUPLICATE_COPY.created(copy.name, after.selectedLayerIds.length), 'success',
      undoNotificationAction(document, epoch, command, LAYER_DUPLICATE_COPY.undo), undefined, undoableNotificationPolicy(document.id, command));
  }, [actions]);

  const confirm = useCallback((visit: object, inspect: LayerDuplicateSettlementInspector) => {
    const owner = ownerRef.current;
    if (!mountedRef.current || !owner || owner.view.admission.visit !== visit
      || owner.view.phase !== 'ready' || owner.consumed || !owner.view.name.trim()) return;
    const before = useEditorStore.getState();
    if (!exactOwnerMatches(owner.view.admission, before)) { retire(owner); return; }
    const undo = [...before.history.undoStack];
    const redo = [...before.history.redoStack];
    owner.consumed = true;
    owner.dispatching = true;
    owner.observation.warningId = before.documentByteAdmissionWarning?.id ?? 0;
    owner.observation.warning = null;
    publish(owner, { ...owner.view, phase: 'pending' });
    let threw = false;
    try { before.duplicateActiveLayer({ name: owner.view.name }, owner.view.admission.includeSelection); }
    catch { threw = true; }
    finally { owner.dispatching = false; }
    const after = useEditorStore.getState();
    owner.observation.departed ||= !ambientOwnerMatches(owner.view.admission, after);
    let outcome: LayerDuplicateOutcome;
    try { outcome = inspect(before, after, undo, redo, owner.view.admission, owner.observation, owner.view.name, threw); }
    catch { outcome = { kind: 'uncertain' }; }
    owner.focusRetired ||= owner.observation.departed || owner.observation.diverged || outcome.kind === 'uncertain';
    publish(owner, { ...owner.view, phase: 'settled', outcome });
    if (outcome.kind === 'published') {
      announceCopy(before, after);
      close(visit);
    }
    if (owner.focusRetired) stopObserving(owner);
  }, [publish, retire, close, announceCopy]);

  /** `wholeLayer` is Layer ▸ Duplicate Layer and the Layers panel's Duplicate: never Layer via Copy, even with a selection. */
  const begin = useCallback((options: { options?: boolean; includeSelection?: boolean; wholeLayer?: boolean } = {}) => {
    rememberDialogOpener(null);
    if (ownerRef.current && !ownerRef.current.closing) return;
    const before = useEditorStore.getState();
    const document = before.document;
    const layer = activeLayerOf(document);
    if (!document || !layer || before.hubOpen || before.effectDraft || before.opacityDraft
      || before.automationDocumentIsolationActive || before.automationIsolationQuarantine
      || before.studioPublicationTransitionQuarantine) return;
    const blocked = fullResolutionBlockReason(document.id);
    if (blocked) {
      actions?.showToast(blocked, 'info');
      return;
    }
    // Layer via Copy: a pixel selection on one raster layer copies just those pixels.
    if (!options.options && !options.wholeLayer && document.selection?.bounds && layer.type === 'raster' && before.selectedLayerIds.length <= 1) {
      const warningId = before.documentByteAdmissionWarning?.id ?? 0;
      before.duplicateActiveLayer({ fromSelection: true }, false);
      const after = useEditorStore.getState();
      if (after.document === document && (after.documentByteAdmissionWarning?.id ?? 0) === warningId) {
        actions?.showToast(LAYER_DUPLICATE_COPY.selectionMissesLayer, 'info');
        return;
      }
      announceCopy(before, after);
      return;
    }
    const includeSelection = options.includeSelection ?? false;
    // The copy lands above the source's whole clipping stack, so no other layer changes its base: nothing to ask, Undo takes it back.
    if (!options.options) {
      const copy = () => {
        const now = useEditorStore.getState();
        if (now.document?.id !== document.id || now.hubOpen) return;
        const badges = chosenBadges(now, includeSelection), code = badgeCopies();
        if (badges && code) code.duplicateBadges(badges); else now.duplicateActiveLayer({}, includeSelection);
        announceCopy(now, useEditorStore.getState());
      };
      // A second press while this loads waits behind the first, and copies the copy.
      if (chosenBadges(before, includeSelection) && !badgeCopies()) void loadBadgeCopies().then(copy); else copy();
      return;
    }
    const trigger = globalThis.document.querySelector('[aria-expanded="true"][aria-haspopup]');
    const active = globalThis.document.activeElement;
    const opener = trigger instanceof HTMLElement ? trigger
      : active instanceof HTMLElement && active !== globalThis.document.body
        && !active.closest('[role="menu"], [role="dialog"]') ? active : null;
    capture(opener ? new WeakRef(opener) : null, undefined, includeSelection);
  }, [actions, announceCopy, capture]);

  useEffect(() => {
    const request = (event: Event) => {
      event.preventDefault();
      const detail = event instanceof CustomEvent ? event.detail as Partial<LayerDuplicateRequest> | null : null;
      begin({ includeSelection: detail?.includeSelection === true, wholeLayer: detail?.wholeLayer === true });
    };
    window.addEventListener(LAYER_DUPLICATE_REQUEST, request);
    return () => window.removeEventListener(LAYER_DUPLICATE_REQUEST, request);
  }, [begin]);

  const canFocus = useCallback((visit: object) => {
    const owner = ownerRef.current;
    return !!owner && owner.view.admission.visit === visit && !owner.closing && !owner.focusRetired
      && owner.view.phase === 'ready' && exactOwnerMatches(owner.view.admission, useEditorStore.getState());
  }, []);

  return { review, focusId, begin, changeName, refresh, close, finishClose, failLoad, confirm, canFocus };
}

export type LayerDuplicateWorkflow = ReturnType<typeof useLayerDuplicateWorkflow>;
