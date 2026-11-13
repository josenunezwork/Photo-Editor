import { useEffect, useMemo, useRef, useState } from 'react';
import type { StoreApi, UseBoundStore } from 'zustand';

import {
  createProcedureSkillHandoffV1,
  dispatchProcedureSkillHandoffV1,
} from '@/automationRuntime/procedureSkillHandoff';
import {
  AGENT_RUN_PROCEDURE_FILENAME,
  AGENT_RUN_PROCEDURE_RECORDER_REFUSAL_COPY,
  recordAgentRunProcedureV1,
  type AgentAcceptedMutationLedgerV1,
} from '@/lib/automation/agent/run/agentRunProcedureRecorder';
import {
  clipboardErrorMessage,
  copyTextToClipboard,
} from '@/lib/clipboard/clipboardText';
import { downloadBlob } from '@/lib/export/encode';
import {
  parseProcedureSkillIdV1,
  type ProcedureSkillVersionV1,
} from '@/lib/automation/project/memory/index';
import {
  defaultProcedureSkillParameterAssignmentsV1,
  suggestProcedureSkillParameterSlotsV1,
} from '@/lib/automation/project/memory/procedureSkillInstantiation';
import {
  useAutomationMemoryStore,
  type AutomationMemoryState,
} from '@/state/automationMemoryStore';
import {
  AGENT_PROCEDURE_DOWNLOAD_REQUESTED_COPY,
  AGENT_PROCEDURE_JSON_COPIED_COPY,
  AGENT_PROCEDURE_JSON_COPY_FAILED_COPY,
  AGENT_PROCEDURE_LINEAGE_AUTHORITY_COPY,
  AGENT_PROCEDURE_PARTIAL_REUSE_AUTHORITY_COPY,
  AGENT_PROCEDURE_PORTABLE_SOURCE_AUTHORITY_COPY,
  agentRunProcedureSourceSentenceV1,
} from '@/ui/automation/agentRun/workspace/copy';
import { PROCEDURE_SKILL_LIBRARY_COPY } from './procedureSkillLibraryCopy';

/**
 * Terminal-row control for reusing one exact, proven run.
 *
 * Copy and Download preserve the original source-only IMP15 behavior. Durable
 * saving is stricter: the parent enables it only for a fully finished and
 * settled run. Persistence receives only the recorder's parser-admitted V3
 * document — never its ledger, goal, local identities, preview, consent, or
 * execution authority. Review is a separate human gesture and crosses only
 * the existing one-use, digest-checked local skill handoff.
 */
export function SaveRunAsProcedure({
  allowLocalSkillSave,
  ledger,
  memoryStore = useAutomationMemoryStore,
  mutationsUsed,
  onOpenProcedureWorkspace,
  visible,
}: {
  /** True only for a fully finished, accepted, non-reverted run. */
  readonly allowLocalSkillSave: boolean;
  readonly ledger: AgentAcceptedMutationLedgerV1;
  readonly memoryStore?: UseBoundStore<StoreApi<AutomationMemoryState>>;
  /** The run's consumed mutation-authority count (the workspace counter). */
  readonly mutationsUsed: number;
  readonly onOpenProcedureWorkspace?: () => void;
  readonly visible: boolean;
}) {
  const hydrate = memoryStore((state) => state.hydrate);
  const saveNextSkill = memoryStore((state) => state.saveNextSkill);
  const [copyBusy, setCopyBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [saveBusy, setSaveBusy] = useState(false);
  const [savedSkill, setSavedSkill] = useState<ProcedureSkillVersionV1 | null>(
    null,
  );
  const saveBusyRef = useRef(false);
  const reviewBusyRef = useRef(false);
  const mountedRef = useRef(true);
  const latestFeedbackOwnerRef = useRef<object | null>(null);
  const skillNameRef = useRef('');
  const recording = useMemo(
    () => recordAgentRunProcedureV1(ledger, { mutationsUsed }),
    [ledger, mutationsUsed],
  );
  const recordingKey =
    recording.status === 'recorded'
      ? recording.canonicalJson
      : `refused:${recording.reason}`;
  const recordingKeyRef = useRef(recordingKey);
  const [skillName, setSkillName] = useState('');
  const parameterCount = useMemo(
    () =>
      recording.status === 'recorded'
        ? suggestProcedureSkillParameterSlotsV1(recording.document).length
        : 0,
    [recording],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      latestFeedbackOwnerRef.current = null;
    };
  }, []);
  useEffect(() => {
    recordingKeyRef.current = recordingKey;
    latestFeedbackOwnerRef.current = null;
    saveBusyRef.current = false;
    reviewBusyRef.current = false;
    setSaveBusy(false);
    setSavedSkill(null);
    setNameError(null);
    setFeedback(null);
    skillNameRef.current = '';
    setSkillName('');
  }, [recordingKey, recording]);
  useEffect(() => {
    if (visible && allowLocalSkillSave && recording.status === 'recorded')
      void hydrate();
  }, [allowLocalSkillSave, hydrate, recording.status, visible]);

  if (!visible) return null;

  const normalizedSkillId = parseProcedureSkillIdV1(skillName.trim());

  const claimFeedback = () => {
    const owner = {};
    latestFeedbackOwnerRef.current = owner;
    setFeedback(null);
    return owner;
  };
  const publishFeedback = (owner: object, operationKey: string, text: string) => {
    if (
      mountedRef.current &&
      recordingKeyRef.current === operationKey &&
      latestFeedbackOwnerRef.current === owner
    )
      setFeedback(text);
  };

  const copyProcedure = async () => {
    if (recording.status !== 'recorded' || copyBusy) return;
    const feedbackOwner = claimFeedback();
    const operationKey = recordingKey;
    setCopyBusy(true);
    try {
      await copyTextToClipboard(recording.canonicalJson);
      publishFeedback(
        feedbackOwner,
        operationKey,
        AGENT_PROCEDURE_JSON_COPIED_COPY,
      );
    } catch (error) {
      publishFeedback(
        feedbackOwner,
        operationKey,
        clipboardErrorMessage(
          error,
          AGENT_PROCEDURE_JSON_COPY_FAILED_COPY,
        ),
      );
    } finally {
      if (mountedRef.current) setCopyBusy(false);
    }
  };
  const downloadProcedure = () => {
    if (recording.status !== 'recorded') return;
    claimFeedback();
    try {
      downloadBlob(
        new Blob([recording.canonicalJson], { type: 'application/json' }),
        AGENT_RUN_PROCEDURE_FILENAME,
      );
      setFeedback(AGENT_PROCEDURE_DOWNLOAD_REQUESTED_COPY);
    } catch {
      setFeedback('Could not download the procedure JSON.');
    }
  };
  const saveLocalSkill = async () => {
    if (
      recording.status !== 'recorded' ||
      !allowLocalSkillSave ||
      saveBusyRef.current
    )
      return;
    const feedbackOwner = claimFeedback();
    const skillId = parseProcedureSkillIdV1(skillName.trim());
    if (!skillId) {
      setNameError(
        'Use lowercase letters, numbers, and hyphens. Identity-like prefixes such as run-, layer-, or user- are reserved.',
      );
      return;
    }
    const operationKey = recordingKey;
    const operationSkillId = skillId;
    saveBusyRef.current = true;
    setSaveBusy(true);
    setNameError(null);
    try {
      await hydrate();
      const result = await saveNextSkill({
        skillId,
        procedure: recording.document,
        parameters: suggestProcedureSkillParameterSlotsV1(recording.document),
      });
      if (
        !mountedRef.current ||
        recordingKeyRef.current !== operationKey ||
        parseProcedureSkillIdV1(skillNameRef.current.trim()) !== operationSkillId
      )
        return;
      if (result.status === 'created') {
        setSavedSkill(result.skill);
        skillNameRef.current = result.skill.skillId;
        setSkillName(result.skill.skillId);
        publishFeedback(
          feedbackOwner,
          operationKey,
          `Saved “${result.skill.skillId}” version ${result.skill.version} locally. Nothing was bound, previewed, or run.`,
        );
      } else if (result.status === 'existing') {
        setSavedSkill(result.skill);
        skillNameRef.current = result.skill.skillId;
        setSkillName(result.skill.skillId);
        publishFeedback(
          feedbackOwner,
          operationKey,
          `This exact edit is already saved as “${result.skill.skillId}” version ${result.skill.version}.`,
        );
      } else if (result.status === 'quota-exceeded') {
        publishFeedback(
          feedbackOwner,
          operationKey,
          'The local skill library is full. No version was overwritten; Copy and Download remain available.',
        );
      } else if (result.status === 'conflict') {
        publishFeedback(
          feedbackOwner,
          operationKey,
          PROCEDURE_SKILL_LIBRARY_COPY.saveConflict,
        );
      } else {
        publishFeedback(
          feedbackOwner,
          operationKey,
          PROCEDURE_SKILL_LIBRARY_COPY.saveFailed,
        );
      }
    } catch {
      publishFeedback(
        feedbackOwner,
        operationKey,
        'Local skill storage is unavailable. Nothing was saved; Copy and Download remain available.',
      );
    } finally {
      if (mountedRef.current && recordingKeyRef.current === operationKey) {
        saveBusyRef.current = false;
        setSaveBusy(false);
      }
    }
  };
  const reviewSavedSkill = () => {
    if (
      !savedSkill ||
      !onOpenProcedureWorkspace ||
      reviewBusyRef.current
    )
      return;
    claimFeedback();
    reviewBusyRef.current = true;
    const assignments = defaultProcedureSkillParameterAssignmentsV1(savedSkill);
    const handoffId = assignments
      ? createProcedureSkillHandoffV1({
          skillId: savedSkill.skillId,
          version: savedSkill.version,
          artifactDigest: savedSkill.artifactDigest,
          assignments,
        })
      : null;
    if (!handoffId || !dispatchProcedureSkillHandoffV1(handoffId)) {
      reviewBusyRef.current = false;
      setFeedback(
        'The saved skill could not reach Reviewed Procedure. It remains in the local Skill Library and nothing was loaded or run.',
      );
      return;
    }
    // The always-mounted Reviewed Procedure receiver claimed the one-use
    // locator synchronously. It owns durable reload, digest verification, and
    // fresh admission; switching tabs grants it no binding or run authority.
    onOpenProcedureWorkspace();
  };

  return (
    <section
      aria-labelledby="agent-run-reuse-run-heading"
      className="mt-2 rounded border border-border bg-panel p-3"
    >
      <h3
        className="text-[13px] font-medium text-primary"
        id="agent-run-reuse-run-heading"
      >
        Reuse This Run
      </h3>
      {recording.status === 'recorded' ? (
        <>
          <p className="mt-2 text-[12px] text-secondary">
            {agentRunProcedureSourceSentenceV1({
              parameterCount,
              roleCount: recording.roleCount,
              stepCount: recording.stepCount,
            })}
          </p>
          {allowLocalSkillSave ? (
            <div
              aria-labelledby="agent-run-save-skill-heading"
              className="mt-3 rounded border border-accent-muted bg-accent-surface p-2"
              role="group"
            >
              <h4
                className="text-[12px] font-medium text-primary"
                id="agent-run-save-skill-heading"
              >
                Save to Skill Library
              </h4>
              <label
                className="mt-2 grid gap-1 text-[11px] text-secondary"
                htmlFor="agent-run-local-skill-name"
              >
                Local skill name
              </label>
              <div className="mt-1 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                <input
                  aria-describedby={`agent-run-local-skill-name-help${nameError ? ' agent-run-local-skill-name-error' : ''}`}
                  aria-errormessage={nameError ? 'agent-run-local-skill-name-error' : undefined}
                  aria-invalid={nameError ? 'true' : undefined}
                  className="focus-ring min-h-11 min-w-0 rounded border border-control bg-input px-2 text-[12px] text-primary"
                  disabled={saveBusy}
                  id="agent-run-local-skill-name"
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    latestFeedbackOwnerRef.current = null;
                    skillNameRef.current = value;
                    setSkillName(value);
                    setNameError(null);
                    setSavedSkill(null);
                    setFeedback(null);
                  }}
                  onBlur={() => {
                    if (skillName.trim() && !normalizedSkillId)
                      setNameError(
                        'Use lowercase letters, numbers, and hyphens. Identity-like prefixes such as run-, layer-, or user- are reserved.',
                      );
                  }}
                  placeholder="portrait-polish"
                  spellCheck={false}
                  value={skillName}
                />
                <button
                  className="focus-ring min-h-11 rounded bg-action px-3 text-[12px] font-medium text-white ring-1 ring-inset ring-action-border hover:bg-action-hover disabled:opacity-45"
                  disabled={saveBusy || normalizedSkillId === null}
                  onClick={() => void saveLocalSkill()}
                  type="button"
                >
                  {saveBusy ? 'Saving Locally…' : 'Save to Skill Library'}
                </button>
              </div>
              <p
                className="mt-1 text-[11px] leading-4 text-muted"
                id="agent-run-local-skill-name-help"
              >
                {AGENT_PROCEDURE_LINEAGE_AUTHORITY_COPY}
              </p>
              {nameError ? (
                <p
                  className="mt-1 text-[11px] text-primary"
                  id="agent-run-local-skill-name-error"
                  role="alert"
                >
                  {nameError}
                </p>
              ) : null}
              {savedSkill && onOpenProcedureWorkspace ? (
                <div
                  className="mt-2 rounded border border-accent-muted bg-input p-2"
                  data-testid="agent-run-saved-skill"
                >
                  <p className="text-[11px] leading-4 text-secondary">
                    Ready to review: “{savedSkill.skillId}” version {savedSkill.version}.
                  </p>
                  <button
                    className="focus-ring mt-2 min-h-11 w-full rounded border border-accent-muted bg-panel px-3 text-[12px] text-primary hover:bg-hover"
                    onClick={reviewSavedSkill}
                    type="button"
                  >
                    Review Saved Skill
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <p
              className="mt-2 rounded border border-border bg-input p-2 text-[11px] leading-4 text-secondary"
              data-testid="agent-run-local-skill-ineligible"
            >
              {AGENT_PROCEDURE_PARTIAL_REUSE_AUTHORITY_COPY}
            </p>
          )}
          <div
            aria-labelledby="agent-run-portable-procedure-heading"
            className="mt-3"
            role="group"
          >
            <h4
              className="text-[12px] font-medium text-primary"
              id="agent-run-portable-procedure-heading"
            >
              Portable Procedure JSON
            </h4>
            <p className="mt-1 text-[11px] leading-5 text-muted">
              {AGENT_PROCEDURE_PORTABLE_SOURCE_AUTHORITY_COPY}
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover"
                onClick={downloadProcedure}
                type="button"
              >
                Download Procedure JSON
              </button>
              <button
                className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
                disabled={copyBusy}
                onClick={() => void copyProcedure()}
                type="button"
              >
                {copyBusy
                  ? 'Copying Procedure JSON…'
                  : 'Copy Procedure JSON'}
              </button>
            </div>
          </div>
        </>
      ) : (
        <p className="mt-2 text-[12px] text-secondary">
          {AGENT_RUN_PROCEDURE_RECORDER_REFUSAL_COPY[recording.reason]}
        </p>
      )}
      {feedback ? (
        <p
          aria-live="polite"
          className="mt-2 text-[11px] text-secondary"
          role="status"
        >
          {feedback}
        </p>
      ) : null}
    </section>
  );
}
