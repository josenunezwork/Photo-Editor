import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { ProjectContextController, ProjectContextControllerSnapshot, SavedContextWordsAcknowledgementV1,
  SavedContextWordsBasisV1 } from './projectContextController';
import { savedContextWordsBasisIsCurrent } from './projectContextController';

type Lifetime = Readonly<{ controller: ProjectContextController; sessionOwner: object }>;
type Outcome = 'unchanged' | 'saved' | 'refused' | 'unconfirmed' | 'read-failed' | 'drift' | null;
type Review = Readonly<{
  lifetime: Lifetime;
  basis: SavedContextWordsBasisV1;
  proposedText: string;
  opener: WeakRef<HTMLButtonElement>;
  request: Readonly<{ kind: 'save' | 'review' }> | null;
  acknowledgement: SavedContextWordsAcknowledgementV1 | null;
  outcome: Outcome;
  refreshed: boolean;
}>;
interface Options {
  readonly controller: ProjectContextController;
  readonly state: ProjectContextControllerSnapshot;
  readonly inspectedRecordId: string | null;
  readonly foreground: boolean;
  readonly competingOperation: boolean;
  readonly sessionOwner: object;
  readonly competingForm: () => boolean;
  readonly root: RefObject<HTMLDivElement>;
  readonly fallback: RefObject<HTMLButtonElement>;
}

function captureBasis(controller: ProjectContextController, id: string | null): SavedContextWordsBasisV1 | null {
  const state = controller.getSnapshot(), inventory = state.inventory, project = state.project;
  const record = inventory?.code === 'ready' ? inventory.records.find(item => item.id === id) : null;
  const dependency = record ? state.dependencies[record.id] : null;
  if (state.busy || !project || inventory?.code !== 'ready' || !record || !dependency
    || !(record.payload.kind === 'unresolved-choice' || record.payload.kind === 'veto' && record.payload.origin === 'written')) return null;
  const payload = record.payload;
  const basis: SavedContextWordsBasisV1 = {
    projectId: controller.getProjectId(), projectCreatedAt: project.createdAt, projectRevision: inventory.projectRevision,
    fenceEpoch: inventory.fence?.epoch ?? null, fenceRevision: inventory.fence?.revision ?? null,
    id: record.id, assignmentId: record.assignmentId, createdAt: record.createdAt, revision: record.revision,
    digest: dependency.digest, kind: payload.kind, status: payload.kind === 'unresolved-choice' ? payload.status : null,
    referenceId: payload.reference?.exampleId ?? null, referenceDigest: payload.reference?.previewDigest ?? null, originalText: payload.text,
  };
  return payload.text.length <= 240 && savedContextWordsBasisIsCurrent(basis, state) ? basis : null;
}

function visible(element: HTMLElement | null, modalBackground = false): element is HTMLElement {
  if (!element || !element.isConnected || element.ownerDocument.hidden
    || element.closest(modalBackground ? '[hidden], [inert]' : '[hidden], [inert], [aria-hidden="true"]')
    || element.getClientRects().length === 0) return false;
  const visibility = element.ownerDocument.defaultView?.getComputedStyle(element).visibility;
  return visibility !== undefined && visibility !== 'hidden' && visibility !== 'collapse';
}

/** One scalar preimage and one authored proposal. Re-review replaces the preimage without merging words. */
export function useSavedContextWordsReview(options: Options) {
  const { controller, state, sessionOwner, foreground, competingOperation, inspectedRecordId, competingForm, root, fallback } = options;
  const view = useMemo(() => ({ controller, sessionOwner, foreground, inspectedRecordId, competingForm, root, fallback }),
    [controller, sessionOwner, foreground, inspectedRecordId, competingForm, root, fallback]);
  const [draft, setDraft] = useState<Review | null>(null);
  const draftRef = useRef<Review | null>(null);
  const ownerRef = useRef<{ lifetime: Lifetime; view: typeof view | null } | null>(null);
  const retire = useCallback(() => { draftRef.current = null; setDraft(null); }, []);
  useLayoutEffect(() => {
    const owner = { lifetime: { controller, sessionOwner }, view: null as typeof view | null };
    ownerRef.current = owner;
    retire();
    return () => {
      if (ownerRef.current === owner) ownerRef.current = null;
      if (draftRef.current?.lifetime === owner.lifetime) draftRef.current = null;
    };
  }, [controller, sessionOwner, retire]);
  useLayoutEffect(() => {
    const owner = ownerRef.current;
    if (!owner) return;
    owner.view = view;
    if (!foreground) retire();
    else {
      const value = draftRef.current;
      if (value?.lifetime === owner.lifetime && value.request === null && value.outcome === null
        && (competingOperation || inspectedRecordId !== value.basis.id || !savedContextWordsBasisIsCurrent(value.basis, state))) {
        const drift: Review = { ...value, outcome: 'drift' };
        draftRef.current = drift;
        setDraft(drift);
      }
    }
    return () => { if (owner.view === view) owner.view = null; };
  }, [view, foreground, retire, competingOperation, inspectedRecordId, state]);

  const owned = foreground && draft?.lifetime === ownerRef.current?.lifetime
    && draft?.lifetime.controller === controller && draft?.lifetime.sessionOwner === sessionOwner ? draft : null;
  const pending = owned?.request !== null && owned !== null;
  const saved = owned?.outcome === 'saved' || owned?.outcome === 'unchanged';
  const current = owned !== null && inspectedRecordId === owned.basis.id && savedContextWordsBasisIsCurrent(owned.basis, state);
  const needsReview = owned !== null && !saved && (!current || owned.outcome !== null);
  const valid = owned !== null && owned.proposedText.trim().length > 0 && owned.proposedText.length <= 240;

  const publish = (value: Review | null) => { draftRef.current = value; setDraft(value); };
  const live = () => {
    const owner = ownerRef.current, value = draftRef.current;
    return owner?.view === view && foreground && visible(root.current, true)
      && owner.lifetime.controller === controller && owner.lifetime.sessionOwner === sessionOwner
      && value?.lifetime === owner.lifetime ? value : null;
  };
  const requestCurrent = (request: object, lifetime: Lifetime) => {
    const owner = ownerRef.current, value = draftRef.current;
    return owner?.lifetime === lifetime && owner.view?.foreground === true && visible(owner.view.root.current, true)
      && value?.lifetime === lifetime && value.request === request ? value : null;
  };
  function begin(button: HTMLButtonElement) {
    const owner = ownerRef.current;
    if (owner?.view !== view || !foreground || draftRef.current !== null || competingForm()
      || !visible(root.current, true) || !visible(button) || button.disabled || !root.current.contains(button)) return;
    const basis = captureBasis(controller, inspectedRecordId);
    if (basis) publish({ lifetime: owner.lifetime, basis, proposedText: basis.originalText, opener: new WeakRef(button),
      request: null, acknowledgement: null, outcome: null, refreshed: false });
  }
  function cancel() {
    const value = live();
    if (value && value.request === null) publish(null);
  }
  function change(text: string) {
    const value = live();
    if (!value || value.request !== null || value.outcome === 'saved' || value.outcome === 'unchanged' || text.length > 240) return;
    publish({ ...value, proposedText: text });
  }
  function reviewUpdated() {
    const value = live();
    if (!value || value.request !== null || competingForm() || controller.getSnapshot().busy
      || inspectedRecordId !== value.basis.id || saved) return;
    const inventory = controller.getSnapshot().inventory;
    const previous = inventory?.code === 'ready' ? new WeakRef(inventory) : null;
    const request = { kind: 'review' as const };
    publish({ ...value, request });
    const finish = () => {
      const latest = requestCurrent(request, value.lifetime);
      if (!latest) return;
      const snapshot = controller.getSnapshot();
      const basis = snapshot.inventory !== previous?.deref() ? captureBasis(controller, value.basis.id) : null;
      const sameOwner = basis !== null && basis.projectId === value.basis.projectId && basis.projectCreatedAt === value.basis.projectCreatedAt
        && basis.id === value.basis.id && basis.createdAt === value.basis.createdAt && basis.assignmentId === value.basis.assignmentId
        && basis.kind === value.basis.kind && basis.fenceEpoch === value.basis.fenceEpoch;
      publish(sameOwner && basis ? { ...latest, basis, request: null, acknowledgement: null, outcome: null, refreshed: true }
        : { ...latest, request: null, outcome: 'read-failed' });
    };
    try { void controller.refresh().then(finish, finish); }
    catch { finish(); }
  }
  function save() {
    const value = live();
    if (!value || value.request !== null || value.outcome !== null || competingForm() || controller.getSnapshot().busy
      || inspectedRecordId !== value.basis.id) return;
    if (!savedContextWordsBasisIsCurrent(value.basis, controller.getSnapshot())) {
      publish({ ...value, outcome: 'refused' }); return;
    }
    if (!value.proposedText.trim() || value.proposedText.length > 240) return;
    if (value.proposedText === value.basis.originalText) { publish({ ...value, outcome: 'unchanged' }); return; }
    const request = { kind: 'save' as const };
    publish({ ...value, request, acknowledgement: null, refreshed: false });
    const acknowledge = (acknowledgement: SavedContextWordsAcknowledgementV1) => {
      const latest = requestCurrent(request, value.lifetime);
      if (!latest) return;
      const outcome = acknowledgement.outcome;
      publish({ ...latest, acknowledgement,
        outcome: outcome?.code === 'saved' || outcome?.code === 'unchanged' ? 'saved'
          : (outcome?.code === 'refused' && outcome.reason !== 'storage-unavailable' || !acknowledgement.dispatched) ? 'refused' : 'unconfirmed' });
    };
    const finish = () => {
      const latest = requestCurrent(request, value.lifetime);
      if (!latest) return;
      const acknowledgement = latest.acknowledgement, outcome = acknowledgement?.outcome;
      const snapshot = controller.getSnapshot();
      const refreshed = (outcome?.code === 'saved' || outcome?.code === 'unchanged')
        && savedContextWordsBasisIsCurrent({ ...value.basis, originalText: value.proposedText,
          revision: outcome.revision, projectRevision: outcome.projectRevision, digest: snapshot.dependencies[value.basis.id]?.digest ?? '' }, snapshot);
      publish({ ...latest, request: null, refreshed, outcome: latest.outcome ?? 'unconfirmed' });
    };
    try {
      const stillOwned = () => {
        const owner = ownerRef.current;
        return requestCurrent(request, value.lifetime) !== null && owner?.view?.inspectedRecordId === value.basis.id
          && !owner.view.competingForm();
      };
      const submitted = controller.updateSavedWords(value.basis, value.proposedText, stillOwned);
      void submitted.acknowledgement.then(acknowledge, () => acknowledge({ dispatched: false, contextWithdrawn: false, outcome: null }));
      void submitted.settled.then(finish, finish);
    } catch { acknowledge({ dispatched: false, contextWithdrawn: false, outcome: null }); finish(); }
  }
  function restoreFocus(review: Review, layer: HTMLElement | null) {
    const owner = ownerRef.current;
    if (draftRef.current !== null || owner?.lifetime !== review.lifetime || owner.view?.foreground !== true || !visible(owner.view.root.current, true)) return;
    const document = owner.view.root.current.ownerDocument, active = document.activeElement;
    if (!document.hasFocus() || active instanceof HTMLElement && active.isConnected && active !== document.body
      && active !== document.documentElement && !layer?.contains(active)) return;
    const opener = review.opener.deref(), fallback = owner.view.fallback.current;
    const target = visible(opener ?? null, true) && !opener?.disabled ? opener : fallback;
    if (visible(target ?? null, true) && target && !target.disabled && !target.closest('fieldset[disabled]')) target.focus({ preventScroll: true });
  }
  return { active: owned !== null, review: owned, pending, needsReview, valid,
    canSave: owned !== null && !pending && !saved && !needsReview && valid && !state.busy && !competingOperation,
    canReview: owned !== null && !pending && !saved && !state.busy && !competingOperation && inspectedRecordId === owned.basis.id,
    begin, cancel, change, reviewUpdated, save, retire, restoreFocus };
}

export type SavedContextWordsReviewWorkflow = ReturnType<typeof useSavedContextWordsReview>;
