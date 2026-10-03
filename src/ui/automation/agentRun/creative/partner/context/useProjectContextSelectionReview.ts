import { useLayoutEffect, useRef, useState } from 'react';
import type { ContextDependencyV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { ProjectContextController, ProjectContextControllerSnapshot } from './projectContextController';
import { canReviewContextSelection, contextSelectionBriefIsCurrent, contextSelectionChanges, contextSelectionChangedChoices, contextSelectionManifestMatches, contextSelectionRequest,
  contextSelectionReviewIsCurrent, reviewContextSelection, type ContextSelectionBasis } from './projectContextSelectionReviewModel';

type SelectionLifetime = Readonly<{ controller: ProjectContextController; sessionOwner: object }>;
type SelectionOutcome = 'included' | 'unchanged' | 'failed' | null;
type SelectionDraft = Readonly<{ lifetime: SelectionLifetime; basis: ContextSelectionBasis; pending: boolean; outcome: SelectionOutcome }>;

/** Draft gestures never reach native admission; one owned Apply confirms both return and installation. */
export function useProjectContextSelectionReview(controller: ProjectContextController, state: ProjectContextControllerSnapshot,
  competingForm: boolean, sessionOwner: object = controller) {
  const [draft, setDraft] = useState<SelectionDraft | null>(null);
  const lifetimeRef = useRef<SelectionLifetime | null>(null);
  const draftRef = useRef<SelectionDraft | null>(null);
  useLayoutEffect(() => {
    const lifetime: SelectionLifetime = { controller, sessionOwner };
    lifetimeRef.current = lifetime;
    draftRef.current = null;
    setDraft(null);
    return () => {
      if (lifetimeRef.current === lifetime) lifetimeRef.current = null;
      if (draftRef.current?.lifetime === lifetime) draftRef.current = null;
    };
  }, [controller, sessionOwner]);
  const owned = draft?.lifetime === lifetimeRef.current && draft?.lifetime.controller === controller
    && draft?.lifetime.sessionOwner === sessionOwner ? draft : null;
  const current = owned !== null && contextSelectionReviewIsCurrent(owned.basis, state);
  const needsReview = owned !== null && (!current || owned.outcome === 'failed');
  const editable = current && !needsReview && !state.busy && owned?.pending === false;
  const changes = owned ? contextSelectionChanges(owned.basis) : null;
  const publish = (value: SelectionDraft | null) => { draftRef.current = value; setDraft(value); };
  const liveDraft = () => {
    const value = draftRef.current;
    return value !== null && value.lifetime === lifetimeRef.current && value.lifetime.controller === controller
      && value.lifetime.sessionOwner === sessionOwner ? value : null;
  };
  const canChange = (value: SelectionDraft) => !value.pending && value.outcome !== 'failed'
    && !controller.getSnapshot().busy && contextSelectionReviewIsCurrent(value.basis, controller.getSnapshot());

  function begin() {
    const lifetime = lifetimeRef.current;
    if (!lifetime || lifetime.controller !== controller || lifetime.sessionOwner !== sessionOwner || draftRef.current !== null || competingForm) return;
    const basis = reviewContextSelection(controller.getSnapshot());
    if (basis) publish({ lifetime, basis, pending: false, outcome: null });
  }
  function cancel() {
    // Closing presentation does not cancel or replace an already admitted native operation.
    const value = liveDraft();
    if (value && !value.pending) publish(null);
  }
  function setRecord(dependency: ContextDependencyV1, selected: boolean) {
    const value = liveDraft();
    if (!value || !canChange(value)) return;
    const row = value.basis.rows.find(item => item.id === dependency.id && item.kind === dependency.kind
      && item.revision === dependency.revision && item.digest === dependency.digest);
    if (!row || !row.eligible || row.selected === selected) return;
    publish({ ...value, outcome: null, basis: { ...value.basis,
      rows: value.basis.rows.map(item => item === row ? { ...item, selected } : item) } });
  }
  function setBrief(selected: boolean) {
    const value = liveDraft();
    if (!value || !canChange(value) || value.basis.briefRevision === null || value.basis.briefSelected === selected) return;
    publish({ ...value, outcome: null, basis: { ...value.basis, briefSelected: selected } });
  }
  function reviewUpdated() {
    const value = liveDraft();
    if (!value || value.pending) return;
    const basis = reviewContextSelection(controller.getSnapshot(), value.basis);
    if (basis) publish({ ...value, basis, outcome: null });
  }
  function apply() {
    const value = liveDraft();
    if (!value || value.outcome === 'included' || value.outcome === 'unchanged' || !canChange(value)) return;
    const snapshot = controller.getSnapshot();
    if (contextSelectionManifestMatches(value.basis, snapshot)) {
      publish({ ...value, outcome: 'unchanged' });
      return;
    }
    const selection = contextSelectionRequest(value.basis);
    if (selection.records.length === 0 && selection.briefRevision === null) return;
    const request: SelectionDraft = { ...value, pending: true, outcome: null };
    publish(request);
    const finish = (accepted: boolean) => {
      if (lifetimeRef.current !== request.lifetime || draftRef.current !== request) return;
      const installed = controller.getSnapshot();
      const confirmed = accepted && installed.includedManifest !== null && contextSelectionManifestMatches(request.basis, installed);
      publish({ ...request, pending: false, outcome: confirmed ? 'included' : 'failed',
        basis: confirmed ? { ...request.basis, manifest: installed.includedManifest } : request.basis });
    };
    try { void controller.includeReviewed(selection).then(finish, () => finish(false)); }
    catch { finish(false); }
  }

  return {
    active: owned !== null, pending: owned?.pending === true, outcome: owned?.outcome ?? null, needsReview, editable,
    canBegin: !competingForm && canReviewContextSelection(state),
    canReview: owned !== null && !owned.pending && canReviewContextSelection(state),
    canApply: owned !== null && owned.outcome !== 'included' && owned.outcome !== 'unchanged' && editable
      && changes !== null && (changes.selected > 0 || contextSelectionManifestMatches(owned.basis, state)),
    basis: owned?.basis ?? null, changes,
    changedChoices: owned ? contextSelectionChangedChoices(owned.basis, state) : [],
    briefChanged: owned !== null && owned.basis.briefSelected && !contextSelectionBriefIsCurrent(owned.basis, state),
    begin, cancel, setRecord, setBrief, reviewUpdated, apply,
  };
}

export type ProjectContextSelectionReview = ReturnType<typeof useProjectContextSelectionReview>;
