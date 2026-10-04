import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ProcedureSkillVersionV1 } from '@/lib/automation/project/memory';
import {
  instantiateProcedureSkillV1,
  type ProcedureSkillParameterAssignmentV1,
} from '@/lib/automation/project/memory/procedureSkillInstantiation';
import {
  createProcedureSkillDraft,
  procedureSkillDraftIsDirty,
  procedureSkillDraftRows,
  procedureSkillIdentity,
  PROCEDURE_SKILL_PERCENT_TEXT_LIMIT,
  type ProcedureSkillDraft,
} from './procedureSkillDraftModel';
import {
  PROCEDURE_SKILL_DRAFT_COPY as copy,
  PROCEDURE_SKILL_LOCAL_BOUNDARY_COPY,
  procedureSkillPercentDraftError,
} from './procedureSkillLibraryCopy';

interface ProcedureSkillDraftOptions {
  readonly skills: readonly ProcedureSkillVersionV1[];
  readonly getSkills: () => readonly ProcedureSkillVersionV1[];
  readonly invalidatePendingSave: () => void;
  readonly onBeginLoadForReview?: (trigger: HTMLButtonElement) => void;
  readonly onLoadForReview: (source: string) => void;
  readonly setMessage: (message: string) => void;
}

/**
 * Draft retirement suppresses publication without releasing an issued preparation.
 * Only settlement frees that latch; native source admission remains in the instantiator.
 */
export function useProcedureSkillDraft(options: ProcedureSkillDraftOptions) {
  const [draft, setDraft] = useState<ProcedureSkillDraft | null>(null);
  const [switchIdentity, setSwitchIdentity] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const live = useRef(options);
  const owner = useRef({
    mounted: true,
    draft: null as ProcedureSkillDraft | null,
    switchIdentity: null as string | null,
    generation: 0,
    issued: false,
  });

  const retirePreparation = useCallback(() => { owner.current.generation += 1; }, []);
  const replaceDraft = useCallback((next: ProcedureSkillDraft | null) => {
    retirePreparation();
    live.current.invalidatePendingSave();
    owner.current.draft = next;
    owner.current.switchIdentity = null;
    setDraft(next);
    setSwitchIdentity(null);
  }, [retirePreparation]);

  useLayoutEffect(() => {
    if (live.current.getSkills !== options.getSkills || live.current.onLoadForReview !== options.onLoadForReview) retirePreparation();
    live.current = options;
  });
  useLayoutEffect(() => {
    const control = owner.current;
    control.mounted = true;
    return () => {
      control.mounted = false;
      retirePreparation();
    };
  }, [retirePreparation]);
  useLayoutEffect(() => {
    const active = owner.current.draft;
    if (!active || options.skills.some((skill) => procedureSkillIdentity(skill) === active.identity)) return;
    replaceDraft(null);
    live.current.setMessage(copy.retired);
  }, [options.skills, replaceDraft]);

  const requestSwitch = useCallback((identity: string | null) => {
    const current = owner.current.draft;
    if (identity === (current?.identity ?? null)) return;
    const target = identity === null ? null : live.current.getSkills().find((skill) => procedureSkillIdentity(skill) === identity);
    if (identity !== null && !target) {
      live.current.setMessage(copy.unavailable);
      return;
    }
    retirePreparation();
    live.current.invalidatePendingSave();
    if (current && procedureSkillDraftIsDirty(current)) {
      // The empty picker option is a prompt, not an implicit discard operation.
      if (!identity) return;
      owner.current.switchIdentity = identity;
      setSwitchIdentity(identity);
      return;
    }
    const next = target ? createProcedureSkillDraft(target) : null;
    if (target && !next) {
      live.current.setMessage(copy.defaultsFailed);
      return;
    }
    replaceDraft(next);
    live.current.setMessage(PROCEDURE_SKILL_LOCAL_BOUNDARY_COPY);
  }, [replaceDraft, retirePreparation]);

  const keepEditing = useCallback(() => {
    owner.current.switchIdentity = null;
    setSwitchIdentity(null);
    live.current.setMessage(copy.keepDone);
  }, []);

  const confirmSwitch = useCallback(() => {
    const identity = owner.current.switchIdentity;
    if (!identity) return;
    const target = live.current.getSkills().find((skill) => procedureSkillIdentity(skill) === identity);
    if (!target) {
      keepEditing();
      live.current.setMessage(copy.unavailable);
      return;
    }
    const next = createProcedureSkillDraft(target);
    if (!next) {
      keepEditing();
      live.current.setMessage(copy.defaultsFailed);
      return;
    }
    replaceDraft(next);
    live.current.setMessage(PROCEDURE_SKILL_LOCAL_BOUNDARY_COPY);
  }, [keepEditing, replaceDraft]);

  const update = useCallback((key: string, value: ProcedureSkillParameterAssignmentV1['value'], percentage = false) => {
    const current = owner.current.draft;
    if (!current || !current.defaults.some((entry) => entry.key === key)) return;
    if (percentage && (typeof value !== 'string' || value.length > PROCEDURE_SKILL_PERCENT_TEXT_LIMIT)) return;
    retirePreparation();
    live.current.invalidatePendingSave();
    const next = percentage
      ? { ...current, percentages: { ...current.percentages, [key]: String(value) } }
      : { ...current, values: current.values.map((entry) => entry.key === key ? { key, value } : entry) };
    owner.current.draft = next;
    setDraft(next);
    live.current.setMessage(PROCEDURE_SKILL_LOCAL_BOUNDARY_COPY);
  }, [retirePreparation]);

  const reset = useCallback((key?: string) => {
    const current = owner.current.draft;
    if (!current) return;
    const percentages = { ...current.percentages };
    if (key !== undefined) delete percentages[key];
    const next = {
      ...current,
      values: key === undefined ? current.defaults : current.values.map((entry) => entry.key === key
        ? current.defaults.find((saved) => saved.key === key)! : entry),
      percentages: key === undefined ? {} : percentages,
    };
    retirePreparation();
    live.current.invalidatePendingSave();
    owner.current.draft = next;
    setDraft(next);
    live.current.setMessage(copy.resetDone);
  }, [retirePreparation]);

  const load = useCallback(async (trigger: HTMLButtonElement) => {
    const control = owner.current;
    if (!control.mounted || control.issued || control.switchIdentity) return;
    const current = control.draft;
    const selected = current && live.current.getSkills().find((skill) => procedureSkillIdentity(skill) === current.identity);
    if (!current || !selected) {
      live.current.setMessage(copy.unavailable);
      return;
    }
    live.current.invalidatePendingSave();
    const rows = procedureSkillDraftRows(selected, current);
    const invalid = rows.find((row) => row.invalid);
    if (invalid) {
      live.current.setMessage(procedureSkillPercentDraftError(invalid.slot.label));
      return;
    }
    const generation = ++control.generation;
    control.issued = true;
    setPreparing(true);
    const { getSkills, onBeginLoadForReview, onLoadForReview } = live.current;
    const isCurrent = () => control.mounted && control.generation === generation
      && control.draft?.identity === current.identity
      && live.current.getSkills === getSkills && live.current.onLoadForReview === onLoadForReview
      && getSkills().some((skill) => procedureSkillIdentity(skill) === current.identity);
    let handingOff = false;
    try {
      // Capture host focus intent at the gesture, before native asynchronous preparation.
      onBeginLoadForReview?.(trigger);
      const result = await instantiateProcedureSkillV1(selected, rows.map((row) => ({ key: row.slot.key, value: row.value })));
      if (!isCurrent()) return;
      if (result.status !== 'admitted') {
        live.current.setMessage(copy.rejected);
        return;
      }
      handingOff = true;
      live.current.setMessage(copy.handedOff);
      onLoadForReview(result.source);
    } catch {
      if (isCurrent()) live.current.setMessage(handingOff ? copy.handoffFailed : copy.failed);
    } finally {
      control.issued = false;
      if (control.mounted) setPreparing(false);
    }
  }, []);

  const forgetDeleted = useCallback((identity: string) => {
    if (owner.current.draft?.identity === identity) replaceDraft(null);
    else if (owner.current.switchIdentity === identity) keepEditing();
  }, [keepEditing, replaceDraft]);

  const selected = draft ? options.skills.find((skill) => procedureSkillIdentity(skill) === draft.identity) ?? null : null;
  const switchTarget = switchIdentity ? options.skills.find((skill) => procedureSkillIdentity(skill) === switchIdentity) ?? null : null;
  return { draft, selected, switchIdentity, switchTarget, preparing, requestSwitch, keepEditing, confirmSwitch, update, reset, load, retirePreparation, forgetDeleted };
}
