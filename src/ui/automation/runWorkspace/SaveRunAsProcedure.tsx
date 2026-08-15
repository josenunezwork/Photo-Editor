import { useEffect, useMemo, useRef, useState } from "react";
import type { StoreApi, UseBoundStore } from "zustand";

import {
  createProcedureSkillHandoffV1,
  dispatchProcedureSkillHandoffV1,
} from "@/app/procedureSkillHandoff";
import {
  AGENT_RUN_PROCEDURE_FILENAME,
  AGENT_RUN_PROCEDURE_RECORDER_REFUSAL_COPY,
  recordAgentRunProcedureV1,
  type AgentAcceptedMutationLedgerV1,
} from "@/lib/automation/agent/agentRunProcedureRecorder";
import {
  clipboardErrorMessage,
  copyTextToClipboard,
} from "@/lib/clipboardText";
import { downloadBlob } from "@/lib/export/encode";
import {
  parseProcedureSkillIdV1,
  type ProcedureSkillVersionV1,
} from "@/lib/automation/project/memory";
import {
  defaultProcedureSkillParameterAssignmentsV1,
  suggestProcedureSkillParameterSlotsV1,
} from "@/lib/automation/project/memory/procedureSkillInstantiation";
import {
  useAutomationMemoryStore,
  type AutomationMemoryState,
} from "@/state/automationMemoryStore";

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
  const skillNameRef = useRef("");
  const recording = useMemo(
    () => recordAgentRunProcedureV1(ledger, { mutationsUsed }),
    [ledger, mutationsUsed],
  );
  const recordingKey =
    recording.status === "recorded"
      ? recording.canonicalJson
      : `refused:${recording.reason}`;
  const recordingKeyRef = useRef(recordingKey);
  const [skillName, setSkillName] = useState("");
  const parameterCount = useMemo(
    () =>
      recording.status === "recorded"
        ? suggestProcedureSkillParameterSlotsV1(recording.document).length
        : 0,
    [recording],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    recordingKeyRef.current = recordingKey;
    saveBusyRef.current = false;
    reviewBusyRef.current = false;
    setSaveBusy(false);
    setSavedSkill(null);
    setNameError(null);
    setFeedback(null);
    skillNameRef.current = "";
    setSkillName("");
  }, [recordingKey, recording]);
  useEffect(() => {
    if (visible && allowLocalSkillSave && recording.status === "recorded")
      void hydrate();
  }, [allowLocalSkillSave, hydrate, recording.status, visible]);

  if (!visible) return null;

  const normalizedSkillId = parseProcedureSkillIdV1(skillName.trim());

  const copyProcedure = async () => {
    if (recording.status !== "recorded" || copyBusy) return;
    setCopyBusy(true);
    setFeedback(null);
    try {
      await copyTextToClipboard(recording.canonicalJson);
      setFeedback(
        "Procedure JSON copied locally. Nothing was imported or run.",
      );
    } catch (error) {
      setFeedback(
        clipboardErrorMessage(
          error,
          "Could not copy the procedure JSON. You can download it instead.",
        ),
      );
    } finally {
      setCopyBusy(false);
    }
  };
  const downloadProcedure = () => {
    if (recording.status !== "recorded") return;
    try {
      downloadBlob(
        new Blob([recording.canonicalJson], { type: "application/json" }),
        AGENT_RUN_PROCEDURE_FILENAME,
      );
      setFeedback(
        "Procedure download requested. Confirm it saved; nothing was imported or run.",
      );
    } catch {
      setFeedback("Could not download the procedure JSON.");
    }
  };
  const saveLocalSkill = async () => {
    if (
      recording.status !== "recorded" ||
      !allowLocalSkillSave ||
      saveBusyRef.current
    )
      return;
    const skillId = parseProcedureSkillIdV1(skillName.trim());
    if (!skillId) {
      setNameError(
        "Use lowercase letters, numbers, and hyphens. Identity-like prefixes such as run-, layer-, or user- are reserved.",
      );
      return;
    }
    const operationKey = recordingKey;
    const operationSkillId = skillId;
    saveBusyRef.current = true;
    setSaveBusy(true);
    setNameError(null);
    setFeedback(null);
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
      if (result.status === "created") {
        setSavedSkill(result.skill);
        skillNameRef.current = result.skill.skillId;
        setSkillName(result.skill.skillId);
        setFeedback(
          `Saved “${result.skill.skillId}” version ${result.skill.version} locally. Nothing was bound, previewed, or run.`,
        );
      } else if (result.status === "existing") {
        setSavedSkill(result.skill);
        skillNameRef.current = result.skill.skillId;
        setSkillName(result.skill.skillId);
        setFeedback(
          `This exact edit is already saved as “${result.skill.skillId}” version ${result.skill.version}.`,
        );
      } else if (result.status === "quota-exceeded") {
        setFeedback(
          "The local skill library is full. No version was overwritten; Copy and Download remain available.",
        );
      } else if (result.status === "conflict") {
        setFeedback(
          "A corrupt local version blocks saving. Existing data was not overwritten.",
        );
      } else {
        setFeedback(
          "The skill could not be saved locally. No review authority was retained.",
        );
      }
    } catch {
      if (mountedRef.current && recordingKeyRef.current === operationKey)
        setFeedback(
          "Local skill storage is unavailable. Nothing was saved; Copy and Download remain available.",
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
        "The saved skill could not reach Reviewed Procedure. It remains in the local Skill Library and nothing was loaded or run.",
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
      {recording.status === "recorded" ? (
        <>
          <p className="mt-2 text-[12px] text-secondary">
            This run’s {recording.stepCount} accepted layer{" "}
            {recording.stepCount === 1 ? "edit" : "edits"} can become one
            source-only Procedure V3 document with {recording.roleCount}{" "}
            symbolic layer {recording.roleCount === 1 ? "role" : "roles"} and{" "}
            {parameterCount} adjustable {parameterCount === 1 ? "value" : "values"}.
            No layer identity, goal text, pixels, or run authority is included.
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
                  aria-describedby={`agent-run-local-skill-name-help${nameError ? " agent-run-local-skill-name-error" : ""}`}
                  aria-errormessage={nameError ? "agent-run-local-skill-name-error" : undefined}
                  aria-invalid={nameError ? "true" : undefined}
                  className="focus-ring min-h-11 min-w-0 rounded border border-control-border bg-input px-2 text-[12px] text-primary"
                  disabled={saveBusy}
                  id="agent-run-local-skill-name"
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    skillNameRef.current = value;
                    setSkillName(value);
                    setNameError(null);
                    setSavedSkill(null);
                    setFeedback(null);
                  }}
                  onBlur={() => {
                    if (skillName.trim() && !normalizedSkillId)
                      setNameError(
                        "Use lowercase letters, numbers, and hyphens. Identity-like prefixes such as run-, layer-, or user- are reserved.",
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
                  {saveBusy ? "Saving Locally…" : "Save to Skill Library"}
                </button>
              </div>
              <p
                className="mt-1 text-[11px] leading-4 text-muted"
                id="agent-run-local-skill-name-help"
              >
                Choose a meaningful lineage name using lowercase letters,
                numbers, and hyphens. Saving never binds a target or runs the
                procedure.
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
              Skill Library saving unlocks only for a fully finished, settled
              run. This proven partial procedure can still be copied or
              downloaded without loading or running it.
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
              Portable JSON is source only. Importing it later still requires
              admission, role binding, an exact preview, and review of every
              mutation.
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
                  ? "Copying Procedure JSON…"
                  : "Copy Procedure JSON"}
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
