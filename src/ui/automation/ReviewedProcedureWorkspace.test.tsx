import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  joinReviewedProcedureArray,
  mapReviewedProcedureArray,
} from "./ReviewedProcedureWorkspace";

const source = readFileSync(
  resolve(process.cwd(), "src/ui/automation/ReviewedProcedureWorkspace.tsx"),
  "utf8",
);
const v3Source = readFileSync(
  resolve(process.cwd(), "src/ui/automation/ReviewedProcedureWorkspaceV3.tsx"),
  "utf8",
);

describe("ReviewedProcedureWorkspace source contract", () => {
  it("routes literal V3 imports to the mounted provider-free local interpreter", () => {
    expect(source).toContain("AGENT_PROCEDURE_V3_VERSION");
    expect(source).toContain("admitted.version === AGENT_PROCEDURE_V3_VERSION");
    expect(source).toMatch(
      /<ReviewedProcedureWorkspaceV3[\s\S]*executionAvailable=\{executionAvailable\}[\s\S]*acquireExecutionLease=\{acquireExecutionLease\}/,
    );
    expect(v3Source).toContain("runAgentProcedureInterpreterV3");
    expect(v3Source).toContain("executeAgentProcedureRoleMutationV3");
    expect(v3Source).toContain("Prepare Exact Preview");
    expect(v3Source).toContain("Run Until Next Review");
    expect(v3Source).toContain("Keep Result & Continue");
    expect(v3Source).toContain("Revert Native Edit");
    expect(v3Source).not.toMatch(
      /runAgentProcedureRoleExecutionV2|AgentProcedureV2|primitiveTemplates|requestAgentCompanionTurn|automationJobsStore|useLibraryStore|localStorage|sessionStorage|\bfetch\s*\(/,
    );
  });

  it("retains and consumes the exact one-use trusted preview witness", () => {
    expect(v3Source).toContain("const trusted:");
    expect(v3Source).toContain("trusted,");
    expect(v3Source).toContain("record.trusted");
    expect(v3Source).toMatch(
      /consumeAgentProcedureMilestoneExecutionPermitV3\(\s*record\.capability,\s*activationOwnerRef\.current,\s*record\.trusted/,
    );
    expect(v3Source).not.toMatch(
      /currentCapability as unknown|\.trusted \?\?|humanApprovedReviewPlanDigest: ""/,
    );
    expect(v3Source).toContain("activationRef.current = null;");
    expect(v3Source).toContain("validateAgentProcedureInterpreterStateV3");
    expect(v3Source).toContain("checkpointDigest");
    expect(v3Source).toContain("cursorDigest");
    expect(v3Source).toContain("documentGeneration: bound.generation");
  });

  it("persists structured state and makes runnable presentation match capability fences", () => {
    expect(v3Source).toContain("interpreterStateRef.current = nextState");
    expect(v3Source).toContain("nextState.checkpoint.cursor.revision");
    expect(v3Source).toContain("interpreterState?.checkpoint.receipts");
    expect(v3Source).toContain(
      "presentationActivation.state === interpreterState",
    );
    expect(v3Source).toContain(
      "snapshot.epoch === presentationActivation.epoch",
    );
    expect(v3Source).toContain("disabled={!canRun}");
    expect(v3Source).toContain("allowInitialCursor: allowInitial");
  });

  it("uses exact native History Undo for Revert and settles Stop cooperatively", () => {
    expect(v3Source).toContain("commandPublishedForDocument(after.document)");
    expect(v3Source).toContain("command !== topCommand");
    expect(v3Source).toContain("store.history !== witness.afterHistory");
    expect(v3Source).toContain("useEditorStore.getState().undo()");
    expect(v3Source).toContain(
      "sameCommands(historyAfter.redoStack, nextRedo)",
    );
    expect(v3Source).toContain("interpreterStateRef.current = null");
    expect(v3Source).toContain(
      "Stop requested. Any possible native publication",
    );
    expect(v3Source).toContain("Stop settled after a proven native edit");
    expect(v3Source).toMatch(
      /status === "review-required"[\s\S]{0,120}status === "attention-required"[\s\S]{0,120}status === "preview-ready"/,
    );
    expect(v3Source).toContain("Bind roles again before retrying");
    expect(v3Source).toMatch(
      /result\.status === "complete"[\s\S]{0,900}authorityIsCurrent\(currentAuthority, current\)/,
    );
    expect(v3Source).toMatch(
      /const current = tracker\.snapshot\(\);[\s\S]{0,400}authorityIsCurrent\(expectedAuthority, current\)/,
    );
    expect(v3Source).toContain(
      "Document or History changed while the native command settled",
    );
    expect(v3Source).toContain("pendingRevertRef.current !== null");
    expect(v3Source).not.toMatch(
      /onClick=\{stop\}[\s\S]{0,600}setBusyState\(false\)/,
    );
  });
  it("projects V2 UI arrays without invoking poisoned numeric array setters", () => {
    let setterCalls = 0;
    Object.defineProperty(Array.prototype, "0", {
      configurable: true,
      set: () => {
        setterCalls += 1;
      },
    });
    try {
      const projected = mapReviewedProcedureArray(["source-art"], (role) => ({
        role,
      }));
      expect(setterCalls).toBe(0);
      expect(projected.length).toBe(1);
      expect(projected[0]?.role).toBe("source-art");
      expect(Object.isFrozen(projected)).toBe(true);
    } finally {
      delete (Array.prototype as unknown as Record<string, unknown>)["0"];
    }
  });
  it("renders detached V3 audit arrays without requiring Array.prototype", () => {
    const detached = ["subject", "reference"];
    Object.setPrototypeOf(detached, null);
    Object.freeze(detached);
    expect(joinReviewedProcedureArray(detached, ", ")).toBe(
      "subject, reference",
    );
  });
  it("uses only the closed local admission, kernel, and shared executor seams", () => {
    expect(source).toContain("admitAgentProcedureWorkspacePolicyV1");
    expect(source).toContain("runAgentProcedureV1");
    expect(source).toContain("executeAgentLocalToolV1");
    expect(source).not.toMatch(
      /requestAgentCompanionTurn|localStorage|sessionStorage|automationJobsStore|useLibraryStore/,
    );
  });

  it("prepares and visibly renders an exact local preview before a run may start", () => {
    expect(source).toContain('setRawJson("")');
    expect(source).toContain("file.size > MAX_IMPORT_BYTES");
    expect(source).toContain("const prepareInitialPreview");
    expect(source).toContain(
      "Prepare an exact local preview before running this procedure.",
    );
    expect(source).toContain("includeDataUrl: true");
    expect(source).toContain('alt="Exact local procedure preview"');
    expect(source).toMatch(
      /disabled=\{\s*!audit \|\|\s*!acknowledged \|\|\s*!executionAvailable \|\|\s*!preview/,
    );
  });

  it("restores a runnable ready state when a retry captures the initial preview", () => {
    const initialPreview = source.slice(
      source.indexOf("const prepareInitialPreview"),
      source.indexOf("const run = useCallback"),
    );
    expect(initialPreview).toContain('setState("ready")');
    expect(initialPreview).toContain("setResult(null)");
    expect(initialPreview).toContain('setReceipt("")');
    expect(initialPreview).toContain(
      "Exact local preview ready. You can run until the next review.",
    );
  });

  it("provides busy and polite status semantics with deterministic workflow targets", () => {
    expect(source).toContain("aria-busy={");
    expect(source).toContain('state === "running" ||');
    expect(source).toContain('state === "stopping" ||');
    expect(source).toContain("previewCaptureBusy}");
    expect(source).toContain('aria-live="polite"');
    expect(source).toContain("data-agent-procedure-live-status");
    expect(source).toContain("data-agent-procedure-preview-status");
    expect(source).toContain("data-agent-procedure-review-status");
    expect(source).toContain("acknowledgementRef.current?.focus");
    expect(source).toContain("previewStatusRef.current?.focus");
    expect(source).toContain("reviewStatusRef.current?.focus");
    expect(source).toContain("messageRef.current?.focus");
    expect(source).toContain('state === "running" || state === "stopping"');
  });

  it("uses a full-width contained file affordance and explains unavailable execution", () => {
    expect(source).toContain('id="reviewed-procedure-file"');
    expect(source).toContain('htmlFor="reviewed-procedure-file"');
    expect(source).toContain("min-h-11 w-full max-w-full");
    expect(source).toContain("Choose Reviewed Procedure JSON File…");
    expect(source).toContain("reviewed-procedure-execution-disabled-reason");
    expect(source).toContain(
      "Execution is unavailable until the editor enables local automation.",
    );
  });

  it("keeps the file input's keyboard target full-size and visibly focused", () => {
    expect(source).toContain(
      "relative min-h-11 w-full max-w-full rounded focus-within:ring-2",
    );
    expect(source).toContain("focus-within:ring-[var(--accent)]");
    expect(source).toContain(
      'className="absolute inset-0 h-full w-full cursor-pointer opacity-0"',
    );
    expect(source).not.toContain('className="sr-only"');
  });

  it("returns focus to the persistent status when a focused preview is revoked", () => {
    expect(source).toContain("restoreFocusAfterPreviewRevocationRef");
    expect(source).toContain(
      "globalThis.document.activeElement === previewStatusRef.current",
    );
    expect(source).toContain(
      "messageRef.current?.focus({ preventScroll: true })",
    );
  });

  it("uses contrast-safe primary action classes at fourteen pixels", () => {
    const primaryActions =
      source.match(/bg-\[var\(--accent-muted\)\][^\n]*/g) ?? [];
    expect(primaryActions.length).toBeGreaterThanOrEqual(2);
    expect(source).toContain(
      "text-[14px] font-semibold text-[var(--text-primary)]",
    );
    expect(source).not.toContain("bg-[var(--accent)] px-3 text-sm text-white");
  });

  it("keeps checkpoints synchronous and preview review separate from kernel persistence", () => {
    const checkpoint = source.slice(
      source.indexOf("checkpoint: async"),
      source.indexOf("const next = await runAgentProcedureV1"),
    );
    expect(checkpoint).toContain("checkpointRef.current = checkpoint");
    expect(checkpoint).not.toContain("captureExactLocalPreview");
    expect(source).toMatch(
      /await captureExactLocalPreview\(\s*committed,\s*next\.checkpoint\.revision,\s*runIdentity,\s*\)/,
    );
  });

  it("revokes old preview authority for both a proven immutable commit and a pending capture", () => {
    expect(source).toContain(
      "// A proven immutable commit intentionally replaces the Document object.",
    );
    expect(source).toMatch(
      /previewFenceRef\.current = null;\s*witnessRef\.current = null;\s*setPreview\(null\);\s*previewGenerationRef\.current \+= 1;/,
    );
    expect(source).toMatch(
      /captureBusyRef\.current = true;\s*setPreviewCaptureBusy\(true\);/,
    );
    expect(source).toContain('state === "running"');
    expect(source).toContain("if (captureBusyRef.current) return false");
    expect(source).toContain("finally {");
    expect(source).toContain(
      'AGENT_PROCEDURE_REGISTRY[tool].sideEffect === "mutation"',
    );
    const executionAdapter = source.slice(
      source.indexOf("execute: async"),
      source.indexOf("// The kernel adapter is typed async"),
    );
    expect(executionAdapter.indexOf("revokeReview();")).toBeLessThan(
      executionAdapter.indexOf(
        "const graph = await buildAgentDocumentGraphV1(observed)",
      ),
    );
  });

  it("keeps a committed renderer recovery checkpoint resumable but makes Stop cooperative", () => {
    expect(source).toContain('"review-recovery-required"');
    expect(source).toContain("Prepare Recovery Preview");
    expect(source).toContain("retainedLease?.isActive() === true");
    expect(source).toContain('"stopping"');
    expect(source).toContain("Stopping after the active local action settles.");
    expect(source).toContain("Stop completed after step");
    expect(source).toContain("releaseRun(recoveryRun, true)");
    expect(source).toContain(
      "Keep the exact checkpoint/document witness: retrying recovery is safe.",
    );
  });

  it("makes an unobservable mutation outcome terminal and gives the required recovery guidance", () => {
    expect(source).toContain('result.code === "mutation-outcome-unavailable"');
    expect(source).toContain(
      "The action may have committed, but the document could not be rechecked. Inspect History and document state before further automation.",
    );
    const attention = source.slice(
      source.indexOf('} else if (next.status === "attention-required")'),
      source.indexOf(
        "} else {",
        source.indexOf('} else if (next.status === "attention-required")'),
      ),
    );
    expect(attention).toContain("checkpointRef.current = null;");
    expect(attention).toContain("witnessRef.current = null;");
    expect(attention).toContain("releaseRun(runIdentity);");
  });

  it("keeps normalized imports, exact fences, witnesses, and stable test selectors visible", () => {
    expect(source).toContain("useEditorStore.getState().document === expected");
    expect(source).toContain("witnessRef.current = Object.freeze");
    expect(source).toContain("expectedDocumentRef.current = current");
    expect(source).toContain("expectedDocumentRef.current = published");
    expect(source).toContain("data-agent-procedure-status");
    expect(source).toContain("data-agent-procedure-primary-action");
    expect(source).toMatch(
      /No data is sent to Gemini and nothing is saved to\s*Jobs\./,
    );
  });

  it("does not bypass the shared executor with a workspace tool switch", () => {
    expect(source).not.toMatch(/if \(tool ===|switch \(tool\)/);
    expect(source).toMatch(/executeAgentLocalToolV1\(\{\s*tool,\s*args,/);
    expect(source).toMatch(
      /continueAfterReview\s*\?\s*leaseRef\.current\s*:\s*acquireExecutionLease\(\)/,
    );
    expect(source).toContain("releaseRun(runIdentity)");
    expect(source).not.toContain("isActive: () => true");
    expect(source).not.toContain("localStatus() ?? status");
    expect(source).toContain("controllerRef.current === run.controller");
  });

  it("binds every async run and recovery attempt to its exact controller and lease", () => {
    expect(source).toContain(
      "const activeRunRef = useRef<ProcedureRun | null>(null)",
    );
    expect(source).toContain("const isCurrentRun = useCallback");
    expect(source).toContain("activeRunRef.current === run");
    expect(source).toContain("leaseRef.current === run.lease");
    expect(source).toContain("if (!isCurrentRun(runIdentity)) return;");
    expect(source).toContain("if (!isCurrentRun(recoveryRun)) return;");
    expect(source).toContain("procedureGenerationRef.current += 1;");
    expect(source).toContain(
      'disabled={state === "running" || state === "stopping"}',
    );
  });

  it("releases only the captured retained run before failing an unrecoverable stale review", () => {
    const reviewWitness = source.slice(
      source.indexOf("if (continueAfterReview)"),
      source.indexOf("const lease = continueAfterReview"),
    );
    expect(source).toContain(
      "const retainedRun = continueAfterReview ? activeRunRef.current : null",
    );
    expect(reviewWitness).toContain(
      "if (retainedRun) releaseRun(retainedRun);",
    );
    expect(reviewWitness.indexOf("releaseRun(retainedRun)")).toBeLessThan(
      reviewWitness.indexOf('setState("failed")'),
    );

    const recovery = source.slice(
      source.indexOf("const prepareRecoveryPreview"),
      source.indexOf("const keepAndContinue"),
    );
    expect(recovery).toContain("const retainedRun = activeRunRef.current;");
    expect(recovery).toContain("if (retainedRun) releaseRun(retainedRun);");
    expect(recovery.indexOf("releaseRun(retainedRun)")).toBeLessThan(
      recovery.indexOf('setState("failed")'),
    );
    expect(source).toContain(
      "run.lease.release();\n        leaseRef.current = null;",
    );
    expect(recovery).toContain(
      'setState("failed");\n      setMessage("Another reviewed automation run is active.");',
    );
  });

  it("fences file reads and policy admissions to their latest explicit import attempt", () => {
    expect(source).toContain("const admissionGenerationRef = useRef(0)");
    expect(source).toContain("const beginAdmissionAttempt = useCallback");
    expect(source).toContain("const isCurrentAdmissionAttempt = useCallback");
    expect(source).toContain("async (text: string, attempt: number) =>");
    expect(source).toContain(
      "if (!isCurrentAdmissionAttempt(attempt)) return;",
    );
    expect(source).toContain("const attempt = beginAdmissionAttempt();");
    expect(source).toContain(".then((text) => admit(text, attempt))");
    expect(source).toContain("admissionGenerationRef.current += 1;");
    expect(source).toContain(
      "admissionGenerationRef.current += 1;\n      releaseCurrentRun();",
    );
    expect(source).toContain("procedureGenerationRef.current += 1;");
  });

  it("routes V2 through versioned admission and keeps symbolic role binding local", () => {
    expect(source).toContain("admitAgentProcedureVersionedWorkspacePolicy");
    expect(source).toContain("AGENT_PROCEDURE_V2_VERSION");
    expect(source).toContain("ProcedureRoleBindingsV2");
    expect(source).toContain("createAgentProcedureDocumentEpochTracker");
    expect(source).toContain("confirmAgentProcedureRoleBindingV2");
    expect(source).toContain("runAgentProcedureRoleExecutionV2");
    expect(source).toContain("data-agent-procedure-v2-audit");
    expect(source).toContain("local mutation");
    expect(source).toContain("Rebind Layer Roles");
    expect(source).toContain("I reviewed this exact local checkpoint.");
    expect(source).not.toContain("requestAgentCompanionTurn(");
  });

  it("keeps V2 preview and continuation fenced to the exact authority generation", () => {
    const v2 = source.slice(
      source.indexOf("function ReviewedProcedureWorkspaceV2"),
    );
    expect(v2).toContain("previousPreview.generation !== bound.generation");
    expect(v2).toContain("previousPreview.epoch !== current.epoch");
    expect(v2).toContain("persistReviewBoundary");
    expect(v2).toContain("checkpointRef.current = boundary.checkpoint");
    expect(v2).toContain("setReviewed(false)");
    expect(v2).toContain("revokeAgentProcedureRoleAuthorityV2");
    expect(v2).toContain("revokeAgentProcedureRoleCandidateSessionV2");
    expect(v2).toContain("sessionRef.current !== currentSession");
    expect(v2).toContain("const operationGenerationRef = useRef(0)");
    expect(v2).toContain("const invalidateV2Operation = useCallback");
    expect(v2).toContain("operationGenerationRef.current !== operation");
    expect(v2).toContain(
      "const abortRef = useRef<AbortController | null>(null)",
    );
    expect(v2).toContain("signal: controller.signal");
    expect(v2).toContain("lease.release();");
    expect(v2).toContain("invalidateV2Operation();");
    expect(v2).toContain("setBusy(false);");
    expect(v2).toContain("setStale(true);");
    expect(v2).toContain("const stopPendingSettlementRef = useRef(false)");
    expect(v2).toContain("Stop completed after step ${result.receipt.step}");
    expect(v2).toContain("Stop settled after an uncertain local action");
    expect(v2).toContain("const captureStoppedRecoveryPreview");
    expect(v2).toContain("Exact local recovery preview ready");
    expect(v2).toContain("mapReviewedProcedureArray(procedure.roles");
    expect(v2).toContain("mapReviewedProcedureArray(procedure.steps");
    expect(v2).not.toContain("procedure.roles.map(");
    expect(v2).not.toContain("procedure.steps.map(");
    expect(v2).not.toContain("procedure.steps.filter(");
    expect(v2).toContain("ownedMutationFenceRef");
    expect(v2).toContain("owned.revision + 1");
    expect(v2).toContain(
      "const [trackerReady, setTrackerReady] = useState(false)",
    );
    expect(v2).toContain(
      "useEffect(() => {\n    const next = createAgentProcedureDocumentEpochTracker",
    );
    expect(v2).toContain("Initializing local role binding…");
    expect(v2).toContain("setSession(null)");
    expect(v2).toContain("Prepare Recovery Preview");
    expect(v2).toContain(
      "liveReviewCheckpoint={checkpointRef.current !== null}",
    );
    expect(v2).toContain("Stopped. No local edit was proven");
    expect(v2).toContain("Stop Procedure");
    expect(v2).toContain("const stopCheckpoint = useCallback");
    expect(v2).toContain("statusRef.current?.focus");
    expect(v2).toContain("reviewRef.current?.focus");
    expect(v2).toContain("aria-describedby={");
    expect(v2).toContain('"reviewed-procedure-v2-disabled-reason"');
    expect(v2).toContain("const checkpointIdentity = result.checkpoint");
    expect(v2).toContain("checkpointRef.current === checkpointIdentity");
    expect(v2).toContain(
      "Stopped after a proven local edit. The receipt remains available for review.",
    );
    expect(v2).toContain("authorityRef.current && !stale");
    expect(v2).toContain("else statusRef.current?.focus");
    expect(v2).toContain("Procedure complete. All local steps finished.");
    expect(v2).toContain(
      "Attention required. The local edit may need History review",
    );
    const v2ReviewRequired = v2.slice(
      v2.indexOf('if (result.status === "review-required")'),
      v2.indexOf('if (result.status === "complete")'),
    );
    expect(v2ReviewRequired).not.toContain("setAcknowledged(false)");
    expect(v2).toContain("(checkpointRef.current !== null && !reviewed)");
  });

  it("keeps reviewed-procedure fault injection local, DEV-only, and one-use", () => {
    expect(v3Source).toContain("__gimpshopReviewedProcedureV3Fault");
    expect(v3Source).toContain("import.meta.env.DEV");
    expect(v3Source).toContain("delete window.__gimpshopReviewedProcedureV3Fault");
    expect(v3Source).toContain('"no-successor" | "bad-digest"');
    expect(v3Source).toContain('persist?: "fail"');
  });

  it("replaces a stale milestone preview with a fenced partial-revert preview", () => {
    expect(v3Source).toContain("setPreview(null);");
    expect(v3Source).toContain("await captureFinalPreview(");
    expect(v3Source).toContain("partialSnapshot.epoch");
  });

  it("labels an Undo that published before throwing as potentially partial", () => {
    expect(v3Source).toContain("const partialChanged =");
    expect(v3Source).toContain("fully verified inverse edits; rollback may be partial");
  });

  it("labels a terminal milestone as a mandatory final human review", () => {
    expect(v3Source).toContain('result.code === "final-review-required"');
    expect(v3Source).toContain("Final human review required");
    expect(v3Source).toContain("Accept Final Result");
    expect(v3Source).toContain("data-agent-procedure-v3-final-review");
  });

  it("gates a read-only tail behind a fresh final acceptance", () => {
    expect(v3Source).toContain("if (!acceptingFinalReview) {");
    expect(v3Source).toContain('await prepareExactPreview("final")');
    expect(v3Source).toContain("the subsequent one-use read-only resume may mark completion");
    expect(v3Source).toContain('record.preview.kind === "final" && finalReviewRequired');
  });

  it("requires an exact terminal History witness before offering span recovery", () => {
    expect(v3Source).toContain("const terminalRecoveryWitness");
    expect(v3Source).toContain("recoveryHistory === terminalRecoveryWitness.afterHistory");
    expect(v3Source).toContain("no exact recovery witness remains");
  });
});
