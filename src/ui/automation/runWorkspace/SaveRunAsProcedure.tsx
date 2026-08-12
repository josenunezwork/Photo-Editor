import { useMemo, useState } from "react";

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

/**
 * Terminal-row control that offers one accepted run as a reviewable,
 * re-runnable `agent-procedure-v3` document, or renders the recorder's closed
 * refusal copy when the run cannot be expressed exactly.
 *
 * Downloading or copying is the end of this control's authority: the emitted
 * document is never auto-imported and never auto-run, and importing it later
 * goes through the Reviewed Procedure tab's own admission, audit, role
 * binding, exact preview, and per-mutation review. All copy is local and
 * enum-driven; nothing here reaches a provider, Jobs, or storage.
 */
export function SaveRunAsProcedure({
  ledger,
  mutationsUsed,
  visible,
}: {
  readonly ledger: AgentAcceptedMutationLedgerV1;
  /** The run's consumed mutation-authority count (the workspace counter). */
  readonly mutationsUsed: number;
  readonly visible: boolean;
}) {
  const [copyBusy, setCopyBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const recording = useMemo(
    () => recordAgentRunProcedureV1(ledger, { mutationsUsed }),
    [ledger, mutationsUsed],
  );
  if (!visible) return null;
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
  return (
    <section
      aria-label="Save run as procedure"
      className="mt-2 rounded border border-border bg-panel p-3"
    >
      <h3 className="text-[13px] font-medium text-primary">
        Save Run as Procedure
      </h3>
      {recording.status === "recorded" ? (
        <>
          <p className="mt-2 text-[12px] text-secondary">
            This run’s {recording.stepCount} accepted layer{" "}
            {recording.stepCount === 1 ? "edit" : "edits"} can be saved as one
            literal agent-procedure-v3 document with {recording.roleCount}{" "}
            symbolic layer {recording.roleCount === 1 ? "role" : "roles"}. No
            layer identity or goal text is included.
          </p>
          <p className="mt-2 text-[11px] leading-5 text-muted">
            Downloading or copying ends here: nothing is imported or run. The
            Reviewed Procedure tab still requires its own import, audit, role
            binding, exact preview, and review of every mutation.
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
              {copyBusy ? "Copying Procedure JSON…" : "Copy Procedure JSON"}
            </button>
          </div>
        </>
      ) : (
        <p className="mt-2 text-[12px] text-secondary">
          {AGENT_RUN_PROCEDURE_RECORDER_REFUSAL_COPY[recording.reason]}
        </p>
      )}
      {feedback ? (
        <p className="mt-2 text-[11px] text-muted" role="status">
          {feedback}
        </p>
      ) : null}
    </section>
  );
}
