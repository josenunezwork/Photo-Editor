import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

function normalizeSource(source: string): string {
  return source.replace(/"/g, "'").replace(/\s+/g, " ");
}

const workspace = normalizeSource(
  readFileSync(new URL("./AgentRunWorkspace.tsx", import.meta.url), "utf8"),
);
const executor = normalizeSource(
  readFileSync(
    new URL("../../lib/automation/agentLocalToolExecution.ts", import.meta.url),
    "utf8",
  ),
);

describe("AgentRunWorkspace safety contract", () => {
  const cases: readonly (readonly [string, string, string, boolean?])[] = [
    [
      "uses the real local dispatcher",
      workspace,
      "import { executeAgentLocalToolV1 } from '@/lib/automation/agentLocalToolExecution';",
    ],
    [
      "passes all observed local witnesses",
      workspace,
      "getStatus: api.getStatus, observation, observedDocument, observedStatus, runtime, signal, takePriorCheckpoint, tool: proposal.tool",
    ],
    [
      "keeps provider policy local",
      workspace,
      "classifyAgentExecutionCall(call, {",
    ],
    ["fences stale observations", workspace, "agentObservationFenceStaleness("],
    [
      "stops before local execution",
      workspace,
      "if (stoppedBeforeExecution()) return 'stop';",
    ],
    [
      "uses an active-run assertion",
      workspace,
      "const assertRunStillActive = () => !signal.aborted",
    ],
    [
      "atomically takes checkpoints",
      workspace,
      "const takePriorCheckpoint = (): AgentMutationCheckpoint | null => {",
    ],
    [
      "clears checkpoint before revert",
      workspace,
      "mutationCheckpointRef.current = null;",
    ],
    [
      "records bounded inspection reads",
      workspace,
      "readResultsRef.current = Object.freeze(",
    ],
    [
      "clears reads after a commit",
      workspace,
      "readResultsRef.current = Object.freeze([]);",
    ],
    [
      "records a successful mutation once",
      workspace,
      "recordOneMutation(); mutationCounted = true;",
    ],
    [
      "installs returned checkpoints only for non-reverts",
      workspace,
      "if (!result.priorCheckpointConsumed) mutationCheckpointRef.current = result.checkpoint;",
    ],
    [
      "keeps preview invalidation in the workspace",
      workspace,
      "setPreviewTransferState('sent-or-may-have-been-sent');",
    ],
    [
      "pauses renderer recovery",
      workspace,
      "'renderer-unavailable-after-commit'",
    ],
    [
      "routes uncertain commits to local recovery",
      workspace,
      "if (result.kind === 'uncertain') {",
    ],
    [
      "routes partial publication to recovery",
      workspace,
      "'partial-mutation-needs-attention'",
    ],
    [
      "exhausts authority for reentrant publication",
      workspace,
      "consumeRemainingMutationAuthority();",
    ],
    [
      "stops stale documents",
      workspace,
      "if (result.kind === 'stale' || result.kind === 'cancelled')",
    ],
    [
      "does not retry unverified pixel actions",
      workspace,
      "'pixel-action-unverified'",
    ],
    [
      "preserves rejected-tool stop policy",
      workspace,
      "const stopForRejectedTool = proposal.tool === 'gimpshop.apply_recipe'",
    ],
    [
      "requires visual review between mutations",
      workspace,
      "agentJournalHasPostMutationVisualEvidenceV1(journalRef.current)",
    ],
    [
      "keeps visual review consent explicit",
      workspace,
      "I approve Interactive S sending this exact preview",
    ],
    ["offers all authority profiles", workspace, "Project L opens durable Batch Treatment in Jobs"],
    ["binds consent to Interactive S", workspace, "consentProfileRef.current !== 'interactive-s'"],
    ["keeps the current consent contract testable", workspace, "data-testid='agent-run-interactive-s-consent'"],
    ["names the visible Interactive S authority boundary", workspace, "turns and {BUDGET.maxMutations} edits. Review is required after every edit."],
    ["invalidates consent when the profile changes", workspace, "const selectAuthorityProfile = (next: AgentAuthorityProfileId)"],
    ["routes Project L to Jobs with a one-use focus identity", workspace, "detail: { opener: 'project-l', token }"],
    ["only restores Project L focus for its matching close identity", workspace, "detail as { token?: unknown }).token !== projectLJobsOpenerTokenRef.current"],
    ["disables profile changes while an executor owns the lease", workspace, "disabled={executionOwner !== null || Boolean(controllerRef.current)}"],
    ["fences generations before changing profiles", workspace, "providerExecutionGenerationRef.current += 1;"],
    ["keeps Procedure M draft inert off-profile", workspace, "hidden={workspaceMode !== 'procedure' || authorityProfile !== 'procedure-m'}"],
    ["labels the Procedure M tabpanel from its tab", workspace, "aria-labelledby='agent-run-procedure-tab'"],
    ["enables Procedure M only through the shared local execution fence", workspace, "executionAvailable={executionAvailable && executionOwner !== 'gemini'}"],
    ["announces tab-driven profile revocation", workspace, "addTimeline('profile-changed-recapture-required', 'ok');"],
    ["explains temporarily disabled profiles", workspace, "agent-authority-profile-unavailable"],
    ["unmounts Interactive S before Project L", workspace, "workspaceMode === 'gemini' && authorityProfile === 'interactive-s' ? <div"],
    ["keeps profile recapture status above non-Interactive destination panels", workspace, "statusCode === 'profile-changed-recapture-required' && authorityProfile !== 'interactive-s' ? ("],
    [
      "keeps edit acknowledgement explicit",
      workspace,
      "I understand this click may allow at most one locally validated reversible edit",
    ],
    [
      "does not expose raw provider output",
      workspace,
      "does not persist raw provider output locally",
    ],
    [
      "keeps spatial goals local",
      workspace,
      "agentGoalRequiresLocalRegionReview(runGoal)",
    ],
    [
      "announces local region ownership",
      workspace,
      "nothing was sent to Gemini",
    ],
    ["limits mutation authority", workspace, "MAX_AGENT_MUTATIONS"],
    ["limits turns", workspace, "MAX_AGENT_TURNS"],
    ["limits visual observations", workspace, "MAX_AGENT_VISUAL_OBSERVATIONS"],
    ["keeps receipt handoff local", workspace, "Copy Run Receipt"],
    ["supports receipt download", workspace, "Download Run Receipt"],
    [
      "mounts the reviewed local procedure lane",
      workspace,
      "<ReviewedProcedureWorkspace acquireExecutionLease={acquireProcedureExecutionLease}",
    ],
    [
      "claims procedure authority synchronously",
      workspace,
      "executionOwnerRef.current = 'procedure'; setExecutionOwner('procedure');",
    ],
    [
      "claims Gemini authority before its controller starts",
      workspace,
      "executionOwnerRef.current = 'gemini'; setExecutionOwner('gemini'); const releaseProviderExecution",
    ],
    [
      "includes the shared owner in queued executor liveness",
      workspace,
      "executionOwnerRef.current === 'gemini'",
    ],
    [
      "keeps capability browsing accessible",
      workspace,
      "aria-haspopup='dialog'",
    ],
    ["keeps run stage visible", workspace, "data-agent-run-stage={stage}"],
    [
      "bounds exact preview capture purposes",
      workspace,
      "'provider-review' | 'post-commit-review' | 'local-recovery'",
    ],
    [
      "retains only a proven post-commit capture on stop",
      workspace,
      "const retainedPostCommitCapture =",
    ],
    [
      "publishes stopped recovery previews locally",
      workspace,
      "purpose === 'local-recovery' || stopRequestedRef.current",
    ],
    [
      "keeps recovery evidence exact-object fenced",
      workspace,
      "localReviewRecoveryRef.current = Object.freeze({",
    ],
    [
      "uses roving accessible mode tabs",
      workspace,
      "const onWorkspaceTabKeyDown =",
    ],
    [
      "wraps leftward tab navigation",
      workspace,
      "workspaceMode === 'gemini' ? 'procedure' : 'gemini'",
    ],
    [
      "wraps rightward tab navigation",
      workspace,
      "workspaceMode === 'procedure' ? 'gemini' : 'procedure'",
    ],
    [
      "keeps non-stop renderer recovery consent-gated",
      workspace,
      "stoppedRecovery ? 'local-recovery' : 'post-commit-review'",
    ],
    [
      "witnesses renderer-unavailable commits",
      workspace,
      "const confirmedMutation = latestConfirmedMutation(journalRef.current);",
    ],
    [
      "explains mutually exclusive mode lease",
      workspace,
      "agent-run-mode-lease-reason",
    ],
    [
      "removes the interim wrapper",
      workspace,
      "executeReviewedToolCallV1",
      true,
    ],
    [
      "moves native layer execution out of the workspace",
      workspace,
      "executeAgentSetLayerPropertiesV1",
      true,
    ],
    [
      "moves native raster execution out of the workspace",
      workspace,
      "executeAgentRasterTransform",
      true,
    ],
    [
      "keeps the dispatcher closed",
      executor,
      "export async function executeAgentLocalToolV1",
    ],
    [
      "dispatches inspection in the executor",
      executor,
      "input.tool === 'gimpshop.inspect_image'",
    ],
    [
      "takes the prior checkpoint in the executor",
      executor,
      "const checkpoint = input.takePriorCheckpoint?.() ?? null;",
    ],
    [
      "captures mutation checkpoints in the executor",
      executor,
      "captureAgentMutationCheckpoint({",
    ],
    [
      "classifies uncertain commits in the executor",
      executor,
      "kind: 'uncertain'",
    ],
    [
      "classifies reentrant changes in the executor",
      executor,
      "'reentrant-revision-change'",
    ],
  ];

  it.each(cases)("%s", (_name, source, needle, absent = false) => {
    if (absent) expect(source).not.toContain(needle);
    else expect(source).toContain(needle);
  });
});
