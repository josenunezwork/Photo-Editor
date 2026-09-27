import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { StoreApi, UseBoundStore } from 'zustand';

import { downloadBlob } from '@/lib/export/encode';
import { AGENT_LAYER_BLEND_MODE_IDS } from '@/lib/automation/agent/agentDocumentGraph';
import type { AgentProcedureV3 } from '@/lib/automation/procedure/agentProcedureV3';
import {
  parseProcedureSkillIdV1,
  type ProcedureSkillVersionV1,
} from '@/lib/automation/project/memory';
import {
  defaultProcedureSkillParameterAssignmentsV1,
  instantiateProcedureSkillV1,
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
  procedureSkillPercentDraftError,
} from './procedureSkillLibraryCopy';

export interface ProcedureSkillLibraryPanelProps {
  /** An admitted V3 source may be saved, never execution authority. */
  readonly procedure?: AgentProcedureV3 | null;
  readonly onBeginLoadForReview?: (trigger: HTMLButtonElement) => void;
  readonly onLoadForReview: (source: string) => void;
  readonly memoryStore?: UseBoundStore<StoreApi<AutomationMemoryState>>;
}

function skillKey(skill: ProcedureSkillVersionV1): string {
  return `${skill.skillId}:${skill.version}`;
}

function labelForValue(slot: ProcedureSkillVersionV1['parameters'][number]): string {
  const unit = slot.field === 'opacityBps'
    ? 'Opacity %'
    : slot.field === 'blendMode'
      ? 'Blend Mode'
      : 'Visibility';
  return `${slot.label} — ${unit}`;
}

function percentDraftBasisPoints(draft: string): number | null {
  const text = draft.trim();
  if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/u.test(text)) return null;
  const percent = Number(text);
  return Number.isFinite(percent) && percent >= 0 && percent <= 100
    ? Math.round(percent * 100)
    : null;
}

function scalarInput(
  slot: ProcedureSkillVersionV1['parameters'][number],
  value: ProcedureSkillParameterAssignmentV1['value'],
  onChange: (value: ProcedureSkillParameterAssignmentV1['value']) => void,
  percentDraft: string | undefined,
  onPercentDraftChange: (draft: string) => void,
) {
  if (slot.valueType === 'boolean') {
    return <input aria-label={labelForValue(slot)} type="checkbox" checked={value === true} onChange={(event) => onChange(event.currentTarget.checked)} />;
  }
  if (slot.valueType === 'basis-points') {
    const percent = typeof value === 'number' ? value / 100 : 0;
    return (
      <span className="flex items-center gap-1">
        <input
          aria-label={labelForValue(slot)}
          aria-invalid={percentDraft !== undefined && percentDraftBasisPoints(percentDraft) === null ? true : undefined}
          className="min-h-11 w-24 rounded border border-[var(--border)] bg-[var(--bg-input)] px-2 py-1 text-xs"
          max={100}
          min={0}
          onChange={(event) => onPercentDraftChange(event.currentTarget.value)}
          step={0.01}
          type="number"
          value={percentDraft ?? percent}
        />
        <span aria-hidden="true">%</span>
      </span>
    );
  }
  return (
    <select aria-label={labelForValue(slot)} className="min-h-11 rounded border border-[var(--border)] bg-[var(--bg-input)] px-2 py-1 text-xs" value={typeof value === 'string' ? value : 'normal'} onChange={(event) => onChange(event.currentTarget.value)}>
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
  const [selectedKey, setSelectedKey] = useState('');
  const [values, setValues] = useState<readonly ProcedureSkillParameterAssignmentV1[]>(Object.freeze([]));
  const [percentDrafts, setPercentDrafts] = useState<Readonly<{
    versionKey: string;
    entries: Readonly<Record<string, string>>;
  }>>({ versionKey: '', entries: {} });
  const [message, setMessage] = useState(PROCEDURE_SKILL_LOCAL_BOUNDARY_COPY);
  const [deleteCandidate, setDeleteCandidate] = useState<ProcedureSkillVersionV1 | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  const retryFocusPending = useRef(false);
  const versionSelectRef = useRef<HTMLSelectElement>(null);
  const loadGenerationRef = useRef(0);
  const saveGenerationRef = useRef(0);
  const procedureRef = useRef(procedure);
  procedureRef.current = procedure;
  const selected = useMemo(() => skills.find((skill) => skillKey(skill) === selectedKey) ?? null, [selectedKey, skills]);
  // Hydration replaces objects for the same immutable version; only changed content resets drafts.
  const selectedIdentity = selected ? `${skillKey(selected)}:${selected.artifactDigest}` : '';
  const selectedIdentityRef = useRef(selectedIdentity);
  selectedIdentityRef.current = selectedIdentity;
  const committedSelectionRef = useRef(selectedIdentity);
  const committedProcedureRef = useRef(procedure);
  const invalidatePendingLoad = useCallback(() => {
    loadGenerationRef.current += 1;
  }, []);
  const invalidatePendingSave = useCallback(() => {
    saveGenerationRef.current += 1;
  }, []);

  useEffect(() => { void hydrate(); }, [hydrate]);
  useEffect(() => () => {
    invalidatePendingLoad();
    invalidatePendingSave();
  }, [invalidatePendingLoad, invalidatePendingSave]);
  useLayoutEffect(() => {
    if (committedSelectionRef.current === selectedIdentity) return;
    committedSelectionRef.current = selectedIdentity;
    invalidatePendingLoad();
    invalidatePendingSave();
    setValues(selected
      ? defaultProcedureSkillParameterAssignmentsV1(selected) ?? Object.freeze([])
      : Object.freeze([]));
  }, [invalidatePendingLoad, invalidatePendingSave, selected, selectedIdentity]);
  useLayoutEffect(() => {
    if (committedProcedureRef.current === procedure) return;
    committedProcedureRef.current = procedure;
    invalidatePendingSave();
  }, [invalidatePendingSave, procedure]);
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
      setMessage('Use a local skill name with lowercase letters, numbers, and hyphens. Identity-like prefixes such as run-, layer-, or user- are reserved.');
      return;
    }
    const selectionAtStart = selectedIdentity;
    const result = await saveNextSkill({ skillId, procedure, parameters: suggestProcedureSkillParameterSlotsV1(procedure) });
    if (saveGenerationRef.current !== saveGeneration || procedureRef.current !== procedure || selectedIdentityRef.current !== selectionAtStart) return;
    if (result.status === 'created') {
      invalidatePendingLoad();
      setSelectedKey(skillKey(result.skill));
      setMessage(`Saved “${result.skill.skillId}” version ${result.skill.version} locally.`);
    } else if (result.status === 'existing') {
      invalidatePendingLoad();
      setSelectedKey(skillKey(result.skill));
      setMessage(`That exact procedure is already saved as “${result.skill.skillId}” version ${result.skill.version}.`);
    } else if (result.status === 'conflict') setMessage('A corrupt local version blocks saving. Existing data was not overwritten.');
    else setMessage('The skill could not be saved locally. No review authority was retained.');
  }, [invalidatePendingLoad, procedure, saveNextSkill, selectedIdentity, slug]);

  const update = useCallback((key: string, value: ProcedureSkillParameterAssignmentV1['value']) => {
    invalidatePendingLoad();
    invalidatePendingSave();
    setValues((current) => current.map((entry) => entry.key === key ? Object.freeze({ key, value }) : entry));
    setMessage(PROCEDURE_SKILL_LOCAL_BOUNDARY_COPY);
  }, [invalidatePendingLoad, invalidatePendingSave]);

  const updatePercentDraft = useCallback((key: string, draft: string) => {
    invalidatePendingLoad();
    invalidatePendingSave();
    setPercentDrafts((current) => ({
      versionKey: selectedIdentity,
      entries: {
        ...(current.versionKey === selectedIdentity ? current.entries : {}),
        [key]: draft,
      },
    }));
    setMessage(PROCEDURE_SKILL_LOCAL_BOUNDARY_COPY);
  }, [invalidatePendingLoad, invalidatePendingSave, selectedIdentity]);

  const load = useCallback(async () => {
    invalidatePendingSave();
    const loadGeneration = ++loadGenerationRef.current;
    if (!selected) return;
    const drafts: Readonly<Record<string, string>> =
      percentDrafts.versionKey === selectedIdentity ? percentDrafts.entries : {};
    let assignments = values;
    for (const slot of selected.parameters) {
      if (slot.valueType !== 'basis-points') continue;
      const draft = Object.hasOwn(drafts, slot.key) ? drafts[slot.key] : undefined;
      if (draft === undefined) continue;
      const basisPoints = percentDraftBasisPoints(draft);
      if (basisPoints === null) {
        setMessage(procedureSkillPercentDraftError(slot.label));
        return;
      }
      assignments = assignments.map((entry) => entry.key === slot.key
        ? Object.freeze({ key: entry.key, value: basisPoints })
        : entry);
    }
    const result = await instantiateProcedureSkillV1(selected, assignments);
    if (loadGenerationRef.current !== loadGeneration) return;
    if (result.status !== 'admitted') {
      setMessage('This saved version is stale, corrupt, or has invalid parameters. It was not loaded.');
      return;
    }
    setMessage('Fresh source admitted. Continue with role binding, review schedule acknowledgement, and an exact preview.');
    onLoadForReview(result.source);
  }, [invalidatePendingSave, onLoadForReview, percentDrafts, selected, selectedIdentity, values]);

  const exportSkill = useCallback((skill: ProcedureSkillVersionV1) => {
    const text = JSON.stringify(skill.procedure, null, 2);
    downloadBlob(new Blob([text], { type: 'application/json' }), `${skill.skillId}-v${skill.version}.procedure.json`);
    setMessage('Exported authored procedure source. It can contain your local role labels; no run authority was exported.');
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
      setMessage('This saved version could not be re-admitted for a provenance export. No file was produced.');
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
    setMessage(`Exported with a provenance manifest and source digest. This file can still contain your own procedure title, role labels, target-set labels, and step titles (${manifest.humanAuthoredText.length} string${manifest.humanAuthoredText.length === 1 ? '' : 's'}); no signature, verified author, or run authority was exported.`);
  }, []);
  const confirmDelete = useCallback(async () => {
    if (!deleteCandidate) return;
    invalidatePendingLoad();
    invalidatePendingSave();
    const result = await deleteSkill(deleteCandidate.skillId, deleteCandidate.version);
    if (result.status !== 'deleted') throw new Error('The local skill version could not be deleted. It remains available.');
    setSelectedKey('');
    setDeleteCandidate(null);
    setMessage(`Deleted “${deleteCandidate.skillId}” version ${deleteCandidate.version} and its derived local outcomes.`);
    window.requestAnimationFrame(() => versionSelectRef.current?.focus({ preventScroll: true }));
  }, [deleteCandidate, deleteSkill, invalidatePendingLoad, invalidatePendingSave]);

  return (
    <section aria-label="Procedure Skill Library" className="space-y-3 border-t border-[var(--border)] p-3" data-procedure-skill-library>
      <div>
        <h3 ref={headingRef} tabIndex={-1} className="focus-ring text-sm font-semibold text-[var(--text-primary)]">Procedure Skill Library</h3>
        <p className="text-xs text-[var(--text-secondary)]">Versioned local V3 sources with bounded scalar parameters. No cloud, Jobs, provider, binding, preview, or execution authority is saved.</p>
      </div>
      {procedure ? <div className="flex flex-wrap items-end gap-2 rounded border border-[var(--border)] bg-[var(--bg-panel-raised)] p-2">
        <label className="grid gap-1 text-xs text-[var(--text-secondary)]">Save reviewed procedure as skill
          <input aria-label="Procedure skill slug" className="min-h-11 rounded border border-[var(--border)] bg-[var(--bg-input)] px-2 text-sm" value={slug} placeholder="portrait-polish" onChange={(event) => {
            invalidatePendingSave();
            setSlug(event.currentTarget.value);
          }} />
        </label>
        <button type="button" className="focus-ring min-h-11 rounded border border-[var(--border)] px-3 text-sm" onClick={() => void save()}>Save New Version</button>
      </div> : <p className="rounded border border-dashed border-[var(--border)] p-2 text-xs text-[var(--text-secondary)]">Load a saved procedure to begin a fresh review, or import and admit a V3 procedure before saving a new skill.</p>}
      {hydrationState === 'loading' && <p className="text-xs text-[var(--text-secondary)]">Loading local skills…</p>}
      {storageError && hydrationState !== 'loading' && <div className="grid gap-2 rounded border-l-2 border-[var(--danger)] bg-[var(--bg-panel-raised)] p-2">
        <p role="status" className="text-xs text-[var(--text-primary)]">{storageError}</p>
        <button ref={retryButtonRef} type="button" className="focus-ring min-h-11 w-fit rounded border border-[var(--border)] px-3 text-sm" onClick={event => {
          retryFocusPending.current = event.detail === 0 && document.activeElement === event.currentTarget;
          void hydrate();
        }}>{PROCEDURE_SKILL_RETRY_LOADING_COPY}</button>
      </div>}
      {skills.length > 0 && <div className="space-y-2">
        <label className="grid gap-1 text-xs text-[var(--text-secondary)]">Saved local version
          <select aria-label="Saved procedure skill version" className="min-h-11 rounded border border-[var(--border)] bg-[var(--bg-input)] px-2 text-sm" ref={versionSelectRef} value={selectedKey} onChange={(event) => {
            invalidatePendingLoad();
            invalidatePendingSave();
            setSelectedKey(event.currentTarget.value);
            setMessage(PROCEDURE_SKILL_LOCAL_BOUNDARY_COPY);
          }}>
            <option value="">Select a version…</option>
            {skills.map((skill) => <option key={skillKey(skill)} value={skillKey(skill)}>{`${skill.skillId} · v${skill.version}`}</option>)}
          </select>
        </label>
        {selected && <div className="space-y-2 rounded border border-[var(--border)] bg-[var(--bg-input)] p-2">
          <p className="text-xs text-[var(--text-secondary)]">{selected.parameters.length} bounded parameter{selected.parameters.length === 1 ? '' : 's'}.</p>
          <details className="rounded border border-[var(--border)] p-2 text-xs text-[var(--text-secondary)]"><summary className="focus-ring min-h-11 cursor-pointer py-2">Advanced artifact details</summary><p>Immutable digest <code>{selected.artifactDigest.slice(0, 12)}</code></p><ul className="mt-1">{selected.parameters.map((slot) => <li key={slot.key}>Internal slot <code>{slot.key}</code></li>)}</ul></details>
          {selected.parameters.map((slot) => {
            const assignment = values.find((entry) => entry.key === slot.key);
            const percentDraft = percentDrafts.versionKey === selectedIdentity &&
              Object.hasOwn(percentDrafts.entries, slot.key)
              ? percentDrafts.entries[slot.key]
              : undefined;
            return (
              <label key={slot.key} className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span>{labelForValue(slot)}</span>
                {scalarInput(
                  slot,
                  assignment?.value ?? (slot.valueType === 'boolean' ? false : slot.valueType === 'basis-points' ? 0 : 'normal'),
                  (value) => update(slot.key, value),
                  percentDraft,
                  (draft) => updatePercentDraft(slot.key, draft),
                )}
              </label>
            );
          })}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="focus-ring min-h-11 rounded bg-[var(--accent-muted)] px-3 text-sm" onClick={(event) => {
              onBeginLoadForReview?.(event.currentTarget);
              void load();
            }}>Load for Review</button>
            <button type="button" className="focus-ring min-h-11 rounded border border-[var(--border)] px-3 text-sm" onClick={() => exportSkill(selected)}>Export Source</button>
            <button type="button" className="focus-ring min-h-11 rounded border border-[var(--border)] px-3 text-sm" onClick={() => void exportWithProvenance(selected)}>Export with Provenance</button>
            <button type="button" className="focus-ring min-h-11 rounded border border-[var(--danger)] px-3 text-sm text-[var(--danger)]" onClick={() => {
              invalidatePendingLoad();
              invalidatePendingSave();
              setDeleteCandidate(selected);
            }}>Delete Local Version</button>
          </div>
        </div>}
      </div>}
      <p role="status" aria-live="polite" className="text-xs text-[var(--text-secondary)]">{message}</p>
      <ConfirmDialog body={deleteCandidate ? `Delete local skill “${deleteCandidate.skillId}” version ${deleteCandidate.version}? Its derived local outcome memory records will also be deleted. This cannot be undone.` : ''} cancelLabel="Keep Local Version" confirmLabel="Delete Local Version" onConfirm={confirmDelete} onOpenChange={(open) => { if (!open) setDeleteCandidate(null); }} open={deleteCandidate !== null} title="Delete Local Skill Version?" />
    </section>
  );
}
