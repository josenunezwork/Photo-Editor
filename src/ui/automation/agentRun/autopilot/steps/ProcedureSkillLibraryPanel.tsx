import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { StoreApi, UseBoundStore } from 'zustand';

import { mapReviewedProcedureArray } from './reviewedProcedureArrays';
import { downloadBlob } from '@/lib/export/encode';
import { AGENT_LAYER_BLEND_MODE_IDS } from '@/lib/automation/agent/agentDocumentGraph';
import type { AgentProcedureV3 } from '@/lib/automation/procedure/agentProcedureV3';
import {
  parseProcedureSkillIdV1,
  type ProcedureSkillVersionV1,
} from '@/lib/automation/project/memory';
import {
  suggestProcedureSkillParameterSlotsV1,
  type ProcedureSkillParameterAssignmentV1,
} from '@/lib/automation/project/memory/procedureSkillInstantiation';
import {
  useAutomationMemoryStore,
  type AutomationMemoryState,
} from '@/state/automationMemoryStore';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import {
  PROCEDURE_SKILL_LOCAL_BOUNDARY_COPY,
  PROCEDURE_SKILL_RETRY_LOADING_COPY,
  PROCEDURE_SKILL_DRAFT_COPY as draftCopy,
  PROCEDURE_SKILL_LIBRARY_COPY as libraryCopy,
  procedureSkillSavedCopy,
  procedureSkillDeletedCopy,
  procedureSkillDeleteConfirmation,
  procedureSkillProvenanceExportCopy,
  procedureSkillMatchesCopy,
  procedureSkillParameterCount,
  procedureSkillParameterLabel as labelForValue,
  procedureSkillVersionLabel,
} from './procedureSkillLibraryCopy';
import {
  filterProcedureSkills,
  percentDraftBasisPoints,
  procedureSkillDraftRows,
  procedureSkillIdentity,
  procedureSkillKey as skillKey,
  PROCEDURE_SKILL_PERCENT_TEXT_LIMIT,
  PROCEDURE_SKILL_QUERY_LIMIT,
} from './procedureSkillDraftModel';
import { useProcedureSkillDraft } from './useProcedureSkillDraft';
import { ProcedureSkillDraftReview, ProcedureSkillSwitchReview } from './ProcedureSkillDraftReview';

export interface ProcedureSkillLibraryPanelProps {
  /** An admitted V3 source may be saved, never execution authority. */
  readonly procedure?: AgentProcedureV3 | null;
  readonly onBeginLoadForReview?: (trigger: HTMLButtonElement) => void;
  readonly onLoadForReview: (source: string) => void;
  readonly memoryStore?: UseBoundStore<StoreApi<AutomationMemoryState>>;
}

function scalarInput(
  slot: ProcedureSkillVersionV1['parameters'][number],
  value: ProcedureSkillParameterAssignmentV1['value'],
  onChange: (value: ProcedureSkillParameterAssignmentV1['value']) => void,
  percentDraft: string | undefined,
  onPercentDraftChange: (draft: string) => void,
) {
  if (slot.valueType === 'boolean') {
    return <input aria-label={labelForValue(slot)} className="focus-ring h-4 w-4 shrink-0" type="checkbox" checked={value === true} onChange={(event) => onChange(event.currentTarget.checked)} />;
  }
  if (slot.valueType === 'basis-points') {
    const percent = typeof value === 'number' ? value / 100 : 0;
    return (
      <span className="flex items-center gap-1">
        <input
          aria-label={labelForValue(slot)}
          aria-invalid={percentDraft !== undefined && percentDraftBasisPoints(percentDraft) === null ? true : undefined}
          className="focus-ring min-h-11 w-24 rounded border border-[var(--border-control)] bg-[var(--bg-input)] px-2 py-1 text-xs"
          inputMode="decimal"
          maxLength={PROCEDURE_SKILL_PERCENT_TEXT_LIMIT}
          onChange={(event) => onPercentDraftChange(event.currentTarget.value)}
          type="text"
          value={percentDraft ?? percent}
        />
        <span aria-hidden="true">%</span>
      </span>
    );
  }
  return (
    <select aria-label={labelForValue(slot)} className="focus-ring min-h-11 max-w-full rounded border border-[var(--border-control)] bg-[var(--bg-input)] px-2 py-1 text-xs" value={typeof value === 'string' ? value : 'normal'} onChange={(event) => onChange(event.currentTarget.value)}>
      {AGENT_LAYER_BLEND_MODE_IDS.map((blendMode) => <option key={blendMode} value={blendMode}>{blendMode}</option>)}
    </select>
  );
}

/**
 * A local artifact picker. It never returns a role binding, preview, lease, or
 * execution permit: Load only supplies freshly re-admitted source to its host.
 */
export function ProcedureSkillLibraryPanel({
  procedure = null,
  onBeginLoadForReview,
  onLoadForReview,
  memoryStore = useAutomationMemoryStore,
}: ProcedureSkillLibraryPanelProps) {
  const hydrationState = memoryStore((state) => state.hydrationState);
  const skills = memoryStore((state) => state.skills);
  const storageError = memoryStore((state) => state.error);
  const hydrate = memoryStore((state) => state.hydrate);
  const saveNextSkill = memoryStore((state) => state.saveNextSkill);
  const deleteSkill = memoryStore((state) => state.deleteSkill);
  const [slug, setSlug] = useState('');
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState(PROCEDURE_SKILL_LOCAL_BOUNDARY_COPY);
  const [deleteCandidate, setDeleteCandidate] = useState<ProcedureSkillVersionV1 | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  const retryFocusPending = useRef(false);
  const versionSelectRef = useRef<HTMLSelectElement>(null);
  const draftFocusRef = useRef<{
    identity: string;
    element: HTMLElement;
    region: HTMLDivElement;
    composing: boolean;
  } | null>(null);
  const saveGenerationRef = useRef(0);
  const procedureRef = useRef(procedure);
  procedureRef.current = procedure;
  const committedProcedureRef = useRef(procedure);
  const invalidatePendingSave = useCallback(() => {
    saveGenerationRef.current += 1;
  }, []);
  const getSkills = useCallback(() => memoryStore.getState().skills, [memoryStore]);
  const workflow = useProcedureSkillDraft({
    skills, getSkills, invalidatePendingSave, onBeginLoadForReview, onLoadForReview, setMessage,
  });
  const { selected, draft, requestSwitch, forgetDeleted, retirePreparation: invalidatePendingLoad } = workflow;
  const selectedKey = selected ? skillKey(selected) : '';
  const selectedIdentity = selected ? procedureSkillIdentity(selected) : '';
  const selectedIdentityRef = useRef(selectedIdentity);
  selectedIdentityRef.current = selectedIdentity;
  const matches = useMemo(() => filterProcedureSkills(skills, query), [skills, query]);
  const selectionOutsideSearch = selected !== null && !matches.some((skill) => procedureSkillIdentity(skill) === selectedIdentity);
  const rows = selected && draft ? procedureSkillDraftRows(selected, draft) : [];

  useEffect(() => { void hydrate(); }, [hydrate]);
  useEffect(() => () => { invalidatePendingSave(); }, [invalidatePendingSave]);
  useLayoutEffect(() => {
    if (committedProcedureRef.current === procedure) return;
    committedProcedureRef.current = procedure;
    invalidatePendingSave();
  }, [invalidatePendingSave, procedure]);
  useLayoutEffect(() => {
    const owned = draftFocusRef.current;
    if (!owned || owned.identity === selectedIdentity) return;
    // React can preserve the active control across selections without another focus event.
    if (selectedIdentity && document.activeElement === owned.element
      && owned.region.isConnected && owned.region.contains(owned.element)) {
      owned.identity = selectedIdentity;
      return;
    }
    draftFocusRef.current = null;
    if (selectedIdentity || owned.composing || owned.element.isConnected) return;
    const target = versionSelectRef.current ?? headingRef.current;
    const active = document.activeElement;
    if (!document.hasFocus() || !target?.isConnected || target.closest('[hidden], [inert]')) return;
    if (active && active !== document.body && active !== document.documentElement && active.isConnected
      && !active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]')) return;
    target.focus({ preventScroll: true });
  }, [selectedIdentity]);
  useLayoutEffect(() => {
    if (!retryFocusPending.current || hydrationState === 'idle' || hydrationState === 'loading') return;
    const focusIsUnclaimed = document.activeElement === document.body
      || document.activeElement === document.documentElement
      || document.activeElement === retryButtonRef.current;
    retryFocusPending.current = false;
    if (!focusIsUnclaimed) return;
    const target = storageError ? retryButtonRef.current : skills.length ? versionSelectRef.current : headingRef.current;
    target?.focus({ preventScroll: true });
  }, [hydrationState, skills.length, storageError]);
  useEffect(() => {
    if (!retryFocusPending.current) return;
    const abandon = () => { retryFocusPending.current = false; };
    const onFocusIn = (event: FocusEvent) => {
      if (event.target !== document.body && event.target !== document.documentElement
        && event.target !== retryButtonRef.current) abandon();
    };
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('pointerdown', abandon, true);
    document.addEventListener('keydown', abandon, true);
    document.addEventListener('wheel', abandon, true);
    window.addEventListener('blur', abandon);
    return () => {
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('pointerdown', abandon, true);
      document.removeEventListener('keydown', abandon, true);
      document.removeEventListener('wheel', abandon, true);
      window.removeEventListener('blur', abandon);
    };
  }, [hydrationState, storageError]);
  const save = useCallback(async () => {
    const saveGeneration = ++saveGenerationRef.current;
    if (!procedure) return;
    const skillId = parseProcedureSkillIdV1(slug.trim());
    if (!skillId) {
      setMessage(libraryCopy.invalidName);
      return;
    }
    const selectionAtStart = selectedIdentity;
    const result = await saveNextSkill({ skillId, procedure, parameters: suggestProcedureSkillParameterSlotsV1(procedure) });
    if (saveGenerationRef.current !== saveGeneration || procedureRef.current !== procedure || selectedIdentityRef.current !== selectionAtStart) return;
    if (result.status === 'created') {
      invalidatePendingLoad();
      requestSwitch(procedureSkillIdentity(result.skill));
      setMessage(procedureSkillSavedCopy(result.skill, false));
    } else if (result.status === 'existing') {
      invalidatePendingLoad();
      requestSwitch(procedureSkillIdentity(result.skill));
      setMessage(procedureSkillSavedCopy(result.skill, true));
    } else if (result.status === 'conflict') setMessage(libraryCopy.saveConflict);
    else setMessage(libraryCopy.saveFailed);
  }, [invalidatePendingLoad, procedure, requestSwitch, saveNextSkill, selectedIdentity, slug]);

  const exportSkill = useCallback((skill: ProcedureSkillVersionV1) => {
    const text = JSON.stringify(skill.procedure, null, 2);
    downloadBlob(new Blob([text], { type: 'application/json' }), `${skill.skillId}-v${skill.version}.procedure.json`);
    setMessage(libraryCopy.exported);
  }, []);
  /**
   * A second, additive export: the same admitted source plus a provenance
   * manifest (tools, capability classes, parameter ranges, worst-case
   * bounds) and the source digest, wrapped in an envelope a colleague's
   * importer can diff against their own operation policy. `Export Source`
   * above is untouched — this does not replace it, and carries no signature
   * or authorship claim, only a digest an out-of-band message can confirm.
   * The provenance modules are dynamically imported here, at the export
   * gesture, rather than statically, so they do not load with this panel.
   */
  const exportWithProvenance = useCallback(async (skill: ProcedureSkillVersionV1) => {
    const [
      { admitAgentProcedureWorkspacePolicyV3 },
      { buildAgentProcedureProvenanceManifestV1 },
      { AGENT_PROCEDURE_ENVELOPE_VERSION },
    ] = await Promise.all([
      import('@/lib/automation/procedure/agentProcedureWorkspacePolicyV3'),
      import('@/lib/automation/procedure/agentProcedureProvenanceV1'),
      import('@/lib/automation/procedure/agentProcedureEnvelopeV1'),
    ]);
    const result = await admitAgentProcedureWorkspacePolicyV3(skill.procedure);
    if (result.status !== 'admitted') {
      setMessage(libraryCopy.provenanceFailed);
      return;
    }
    const manifest = buildAgentProcedureProvenanceManifestV1(result.procedure, result.audit);
    const envelope = {
      version: AGENT_PROCEDURE_ENVELOPE_VERSION,
      sourceDigest: result.audit.sourceDigest,
      manifest,
      procedure: result.procedure,
    };
    const text = JSON.stringify(envelope, null, 2);
    downloadBlob(new Blob([text], { type: 'application/json' }), `${skill.skillId}-v${skill.version}.procedure-envelope.json`);
    setMessage(procedureSkillProvenanceExportCopy(manifest.humanAuthoredText.length));
  }, []);
  const confirmDelete = useCallback(async () => {
    if (!deleteCandidate) return;
    invalidatePendingLoad();
    invalidatePendingSave();
    const result = await deleteSkill(deleteCandidate.skillId, deleteCandidate.version);
    if (result.status !== 'deleted') throw new Error(libraryCopy.deleteFailed);
    forgetDeleted(procedureSkillIdentity(deleteCandidate));
    setDeleteCandidate(null);
    setMessage(procedureSkillDeletedCopy(deleteCandidate));
    window.requestAnimationFrame(() => {
      const target = versionSelectRef.current ?? headingRef.current;
      const active = document.activeElement;
      if (!document.hasFocus() || !target?.isConnected || target.closest('[hidden], [inert]')) return;
      if (active && active !== document.body && active !== document.documentElement && active.isConnected
        && !active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]')) return;
      target.focus({ preventScroll: true });
    });
  }, [deleteCandidate, deleteSkill, forgetDeleted, invalidatePendingLoad, invalidatePendingSave]);

  return (
    <section aria-label={libraryCopy.title} className="space-y-3 border-t border-[var(--border)] p-3" data-procedure-skill-library>
      <div>
        <h3 ref={headingRef} tabIndex={-1} className="focus-ring text-sm font-semibold text-[var(--text-primary)]">{libraryCopy.title}</h3>
        <p className="text-xs text-[var(--text-secondary)]">{libraryCopy.introduction}</p>
      </div>
      {procedure ? <div className="flex flex-wrap items-end gap-2 rounded border border-[var(--border)] bg-[var(--bg-panel-raised)] p-2">
        <label className="grid gap-1 text-xs text-[var(--text-secondary)]">{libraryCopy.saveLabel}
          <input aria-label={libraryCopy.slugLabel} className="min-h-11 rounded border border-[var(--border)] bg-[var(--bg-input)] px-2 text-sm" value={slug} placeholder={libraryCopy.slugPlaceholder} onChange={(event) => {
            invalidatePendingSave();
            setSlug(event.currentTarget.value);
          }} />
        </label>
        <button type="button" className="focus-ring min-h-11 rounded border border-[var(--border)] px-3 text-sm" onClick={() => void save()}>{libraryCopy.save}</button>
      </div> : <p className="rounded border border-dashed border-[var(--border)] p-2 text-xs text-[var(--text-secondary)]">{libraryCopy.begin}</p>}
      {hydrationState === 'loading' && <p className="text-xs text-[var(--text-secondary)]">{libraryCopy.loading}</p>}
      {storageError && hydrationState !== 'loading' && <div className="grid gap-2 rounded border-l-2 border-[var(--danger)] bg-[var(--bg-panel-raised)] p-2">
        <p role="status" className="text-xs text-[var(--text-primary)]">{storageError}</p>
        <button ref={retryButtonRef} type="button" className="focus-ring min-h-11 w-fit rounded border border-[var(--border)] px-3 text-sm" onClick={event => {
          retryFocusPending.current = event.detail === 0 && document.activeElement === event.currentTarget;
          void hydrate();
        }}>{PROCEDURE_SKILL_RETRY_LOADING_COPY}</button>
      </div>}
      {skills.length === 0 && hydrationState === 'ready' && !storageError && <p className="text-xs text-[var(--text-secondary)]">{draftCopy.empty}</p>}
      {skills.length > 0 && <div className="space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid min-w-0 flex-1 gap-1 text-xs text-[var(--text-secondary)]">{draftCopy.search}
            <input type="search" className="focus-ring min-h-11 w-full rounded border border-[var(--border-control)] bg-[var(--bg-input)] px-2 text-sm" maxLength={PROCEDURE_SKILL_QUERY_LIMIT} placeholder={draftCopy.searchPlaceholder} value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
          </label>
          <button type="button" className="focus-ring min-h-11 rounded border border-[var(--border-control)] px-3 text-xs hover:bg-[var(--bg-hover)]" aria-disabled={!query} onClick={() => setQuery('')}>{draftCopy.clearSearch}</button>
        </div>
        <p role="status" className="text-xs text-[var(--text-secondary)]">{procedureSkillMatchesCopy(matches.length, skills.length)}</p>
        {matches.length === 0 && <p className="text-xs text-[var(--text-secondary)]">{draftCopy.noMatches}</p>}
        <label className="grid gap-1 text-xs text-[var(--text-secondary)]">{libraryCopy.version}
          <select aria-label={libraryCopy.versionLabel} className="focus-ring min-h-11 w-full min-w-0 rounded border border-[var(--border-control)] bg-[var(--bg-input)] px-2 text-sm" ref={versionSelectRef} value={selectedKey} onChange={(event) => {
            const target = skills.find((skill) => skillKey(skill) === event.currentTarget.value);
            if (target) requestSwitch(procedureSkillIdentity(target));
          }}>
            <option value="" disabled>{libraryCopy.selectVersion}</option>
            {selectionOutsideSearch && selected && <option value={selectedKey}>{procedureSkillVersionLabel(selected)}</option>}
            {matches.map((skill) => <option key={skillKey(skill)} value={skillKey(skill)}>{procedureSkillVersionLabel(skill)}</option>)}
          </select>
        </label>
        {selectionOutsideSearch && <p className="text-xs text-[var(--text-secondary)]">{draftCopy.retainedSelection}</p>}
        {workflow.switchIdentity && <ProcedureSkillSwitchReview target={workflow.switchTarget} onKeep={(event) => {
          if (document.activeElement === event.currentTarget) versionSelectRef.current?.focus({ preventScroll: true });
          workflow.keepEditing();
        }} onSwitch={(event) => {
          if (document.activeElement === event.currentTarget) versionSelectRef.current?.focus({ preventScroll: true });
          workflow.confirmSwitch();
        }} />}
        {selected && <div className="min-w-0 space-y-3 rounded border border-[var(--border)] bg-[var(--bg-input)] p-3"
          onFocusCapture={(event) => {
            if (event.target instanceof HTMLElement) {
              draftFocusRef.current = { identity: selectedIdentity, element: event.target, region: event.currentTarget, composing: false };
            }
          }}
          onBlurCapture={() => { draftFocusRef.current = null; }}
          onCompositionStartCapture={(event) => {
            const owned = draftFocusRef.current;
            if (owned?.element === event.target) owned.composing = true;
          }}
          onCompositionEndCapture={(event) => {
            const owned = draftFocusRef.current;
            if (owned?.element === event.target) owned.composing = false;
          }}
        >
          <div className="space-y-1 text-xs text-[var(--text-secondary)]">
            <h4 className="font-semibold text-[var(--text-primary)]">{draftCopy.title}</h4>
            <p className="break-words text-sm text-[var(--text-primary)]">{selected.procedure.title}</p>
            <p>{procedureSkillParameterCount(selected.parameters.length)}</p>
            <p>{draftCopy.roles}</p>
            {selected.procedure.roles.length ? <ul className="list-inside list-disc break-words">{mapReviewedProcedureArray(selected.procedure.roles, (role) => <li key={role.key}>{role.label}</li>)}</ul> : <p>{draftCopy.noRoles}</p>}
            <p>{draftCopy.roleBoundary}</p>
          </div>
          {rows.map((row) => <label key={row.slot.key} className="flex min-h-11 flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
            <span className="min-w-0 flex-1 break-words">{labelForValue(row.slot)}</span>
            {scalarInput(row.slot, row.value, (value) => workflow.update(row.slot.key, value), row.text, (text) => workflow.update(row.slot.key, text, true))}
          </label>)}
          <ProcedureSkillDraftReview rows={rows} onReset={workflow.reset} />
          <div className="space-y-2">
            <button type="button" aria-disabled={workflow.preparing || workflow.switchIdentity !== null} className="focus-ring min-h-11 rounded border border-[var(--action-border)] bg-[var(--action)] px-3 text-sm text-white hover:bg-[var(--action-hover)] aria-disabled:opacity-60" onClick={(event) => { void workflow.load(event.currentTarget); }}>{workflow.preparing ? draftCopy.preparing : draftCopy.load}</button>
            {workflow.preparing && <p role="status" className="text-xs text-[var(--text-secondary)]">{draftCopy.waiting}</p>}
          </div>
          <details className="rounded border border-[var(--border)] p-2 text-xs text-[var(--text-secondary)]"><summary className="focus-ring min-h-11 cursor-pointer py-2">{libraryCopy.artifactDetails}</summary><p>{libraryCopy.digest} <code>{selected.artifactDigest.slice(0, 12)}</code></p><ul className="mt-1">{selected.parameters.map((slot) => <li key={slot.key}>{libraryCopy.slot} <code>{slot.key}</code></li>)}</ul></details>
          <p className="text-xs text-[var(--text-secondary)]">{draftCopy.exportBoundary}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="focus-ring min-h-11 rounded border border-[var(--border-control)] px-3 text-sm hover:bg-[var(--bg-hover)]" onClick={() => exportSkill(selected)}>{libraryCopy.export}</button>
            <button type="button" className="focus-ring min-h-11 rounded border border-[var(--border-control)] px-3 text-sm hover:bg-[var(--bg-hover)]" onClick={() => void exportWithProvenance(selected)}>{libraryCopy.exportProvenance}</button>
            <button type="button" className="focus-ring min-h-11 rounded border border-[var(--danger)] px-3 text-sm text-[var(--text-primary)] hover:bg-[var(--danger-surface)]" onClick={() => {
              invalidatePendingLoad();
              invalidatePendingSave();
              setDeleteCandidate(selected);
            }}>{libraryCopy.delete}</button>
          </div>
        </div>}
      </div>}
      <p role="status" aria-live="polite" className="text-xs text-[var(--text-secondary)]">{message}</p>
      <ConfirmDialog body={deleteCandidate ? procedureSkillDeleteConfirmation(deleteCandidate) : ''} cancelLabel={libraryCopy.keep} confirmLabel={libraryCopy.delete} onConfirm={confirmDelete} onOpenChange={(open) => { if (!open) setDeleteCandidate(null); }} open={deleteCandidate !== null} title={libraryCopy.deleteTitle} />
    </section>
  );
}
