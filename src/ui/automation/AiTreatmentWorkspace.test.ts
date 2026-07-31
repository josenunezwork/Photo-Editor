import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { inspectLocalSpatialTreatmentPreflight } from "@/lib/automation/localSpatialGoalPreflight";

import {
  AI_TREATMENT_DEFAULT_PLANNING_PROFILE,
  AI_TREATMENT_CHOICE_CARD_CLASS,
  AI_TREATMENT_COMPANION_IMAGE_LABELS,
  AI_TREATMENT_REMOTE_DATA_DISCLOSURE,
  AI_TREATMENT_TARGET_LIST_PAGE_SIZE,
  aiTreatmentAdvertisedPlanningProfiles,
  aiTreatmentCanApprove,
  aiTreatmentCanaryReviewBindingMatches,
  aiTreatmentComparisonFailureRecovery,
  aiTreatmentComposeExampleValidation,
  aiTreatmentReviewedPlanImportPresentation,
  aiTreatmentPlanImportOwnsBusy,
  aiTreatmentReviewedPlanImportFailureCopy,
  aiTreatmentCanaryLookPresetSnapshots,
  aiTreatmentCanaryScopeCopy,
  aiTreatmentCanTryDetailedPlan,
  aiTreatmentCapabilityGapCanTryDetailedPlan,
  aiTreatmentCapabilityGapPresentation,
  aiTreatmentCompanionPreviewRoleLabel,
  aiTreatmentCompanionPreviewDetails,
  aiTreatmentCompanionPreviewMimeType,
  aiTreatmentCapabilityGapGuidance,
  aiTreatmentConsentRequiresReconfirmation,
  aiTreatmentExampleError,
  aiTreatmentFirstScreenConnectionCopy,
  aiTreatmentFileReadOperationIsCurrent,
  aiTreatmentGenerationBlockers,
  aiTreatmentIsCapabilityGap,
  aiTreatmentPlanFilename,
  aiTreatmentPlanningProfileCopy,
  aiTreatmentPlanningQualitySummary,
  aiTreatmentPlanningProfileSelection,
  aiTreatmentProjectTeachingReviewCopy,
  aiTreatmentProjectMissionHasMaterialChange,
  aiTreatmentPlanningActivityInlineCopy,
  aiTreatmentModelActivityBudgetCopy,
  aiTreatmentGeminiRequestPreflight,
  aiTreatmentPlanningRouteDetails,
  aiTreatmentPlanningPreviewIsAvailable,
  aiTreatmentPlanningOperationIsCurrent,
  aiTreatmentCanaryOperationIsCurrent,
  aiTreatmentConsentDescribedBy,
  aiTreatmentConsentLabel,
  aiTreatmentConsentPolicyCopy,
  AI_TREATMENT_REVIEW_DECISION_BOUNDARY,
  AI_TREATMENT_REVIEW_DECISION_QUESTION,
  aiTreatmentReviewDecisionBoundary,
  aiTreatmentReviewDecisionQuestion,
  aiTreatmentProjectIntentHandoffReset,
  aiTreatmentProjectIntentHandoffHasDirtyCompose,
  AI_TREATMENT_REVISE_REQUEST_FEEDBACK,
  AI_TREATMENT_REVISE_REQUEST_BOUNDARY,
  AI_TREATMENT_PREVIOUS_ATTEMPT_ACTIVITY_COPY,
  AI_TREATMENT_GOAL_BUILDING_BLOCKS,
  AI_TREATMENT_GOAL_BUILDING_BLOCKS_BOUNDARY,
  AI_TREATMENT_GOAL_BUILDING_BLOCKS_PRESENTATION,
  AI_TREATMENT_GOAL_BUILDING_BLOCKS_TITLE,
  AI_TREATMENT_GOAL_STARTER_FEEDBACK,
  MAX_GOAL_CHARS,
  aiTreatmentAppendGoalBuildingBlock,
  aiTreatmentNextGoalStarterFeedback,
  aiTreatmentCanReviseRequest,
  aiTreatmentGoalDescribedBy,
  aiTreatmentIsReviseRequestNotice,
  aiTreatmentShouldFocusStageHeading,
  aiTreatmentPlanReadyLead,
  aiTreatmentCompanionStatusOperationIsCurrent,
  aiTreatmentPortableLookDetails,
  aiTreatmentPortableLookMutationCopy,
  aiTreatmentRecipeStepLabels,
  aiTreatmentRecipeStepReview,
  aiTreatmentReparseArtifactForAction,
  aiTreatmentRepresentativeTargetSelection,
  aiTreatmentRepresentativeTargetName,
  aiTreatmentNormalizedTeachingProjectRefs,
  aiTreatmentProjectTeachingRefIds,
  aiTreatmentRolloutTargetIds,
  aiTreatmentSelectedPhotosCopy,
  aiTreatmentToggledSelectedTargets,
  aiTreatmentStageForBuild,
  aiTreatmentPlanningFailureCopy,
  aiTreatmentRecoveryPresentation,
  aiTreatmentRecoveryScrollBehavior,
  aiTreatmentCanaryUnavailableCopy,
  aiTreatmentPreviewTransferAfterPlanningFailure,
  aiTreatmentSendChecklistCopy,
  aiTreatmentPlanningReceiptForAction,
  aiTreatmentPlanningReceiptFailureCopy,
  aiTreatmentPlanningReceiptPendingCopy,
  aiTreatmentTerminalPlanningActivity,
  aiTreatmentProjectMissionMatchSetAfterLocalEdit,
  aiTreatmentProjectMissionScopeIsFrozen,
  aiTreatmentProjectMissionScopeForHandoff,
  aiTreatmentProjectMissionTargetIds,
  aiTreatmentTargetListPage,
  aiTreatmentTargetListPageStatus,
  aiTreatmentUsesLocalCompanion,
  resetAiTreatmentImportInput,
} from "./AiTreatmentWorkspace";
import { createProjectMissionScopeV1 } from "@/lib/automation/projectMissionScope";
import { fingerprintProjectTargetCriteriaV1 } from "@/lib/automation/projectTargetCriteria";
import type { LibraryProject } from "@/lib/library/types";
import type { ProjectMissionHandoff } from "./ProjectMissionWorkspace";
import {
  localPlanningFailureErrorFromJsonWire,
  localPlanningFailure,
} from "@/lib/automation/localPlanningFailure";
import {
  createAiTreatmentPlanArtifact,
  type AiTreatmentPlanArtifact,
} from "@/lib/automation/aiTreatmentPlan";
import { getPreset } from "@/engine/ops/presets";
import { captureLookPresetSnapshotV1 } from "@/lib/automation/lookPresetSnapshots";
import { automationPlanningReceiptFilename } from "@/lib/automation/jobs";

const aiTreatmentWorkspaceSource = readFileSync(
  resolve(import.meta.dirname, "AiTreatmentWorkspace.tsx"),
  "utf8",
);

function portableLookPlan(
  presetId: "vivid" | "matte-fade" | "sepia",
): AiTreatmentPlanArtifact {
  const preset = getPreset(presetId);
  if (!preset) throw new Error(`Missing ${presetId} fixture preset.`);
  const snapshot = captureLookPresetSnapshotV1(preset);
  return createAiTreatmentPlanArtifact({
    goal: `Apply ${snapshot.label}.`,
    modelLabel: "Imported test plan",
    projectId: "project-1",
    projectUpdatedAt: 1,
    providerLabel: "Imported test plan",
    recipeSnapshot: {
      description: `Apply the captured ${snapshot.label} adjustment stack.`,
      id: `portable-${presetId}`,
      loop: "product-cleanup",
      name: `${snapshot.label} portable look`,
      steps: [
        { type: "apply-look-preset", presetId },
        {
          type: "export",
          export: { fileSuffix: "ai-treatment", format: "png" },
        },
      ],
      tags: ["ai-treatment", "portable-look"],
    },
    selectedProjectRefIds: ["document-1"],
    toolCallSummaries: [
      {
        command: "run-recipe-json",
        stepCount: 2,
        tool: "gimpshop.apply_recipe",
      },
    ],
    lookPresetSnapshots: [snapshot],
  });
}

function example(name: string, size = 1) {
  return {
    file: { name, size, lastModified: 1 } as File,
    preview: "data:image/png;base64,AA==",
  };
}

describe("AiTreatmentWorkspace input guards", () => {
  it("bounds large project target controls to one accessible page and clamps stale pages", () => {
    const targets = Array.from(
      { length: 1000 },
      (_, index) => `photo-${index}`,
    );
    const firstPage = aiTreatmentTargetListPage(targets, 0);
    const finalPage = aiTreatmentTargetListPage(targets, 99);
    const clampedPage = aiTreatmentTargetListPage(targets, 999);

    expect(AI_TREATMENT_TARGET_LIST_PAGE_SIZE).toBe(50);
    expect(firstPage.items).toHaveLength(AI_TREATMENT_TARGET_LIST_PAGE_SIZE);
    expect(firstPage.pageCount).toBe(20);
    expect(finalPage.items).toEqual(targets.slice(950));
    expect(clampedPage.page).toBe(19);
    expect(aiTreatmentTargetListPageStatus(1000, 19)).toBe(
      "Showing photos 951–1000 of 1000. Page 20 of 20.",
    );
    expect(aiTreatmentTargetListPageStatus(0, 0)).toBe(
      "No photos on this list.",
    );
  });

  it("pages both target lists and keeps document lookup out of selected rows", () => {
    expect(aiTreatmentWorkspaceSource).toContain(
      "const projectDocumentsById = useMemo(",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "photosToProcessPageResult.items.map",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "testPhotoPageResult.items.map",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "Current test photo: {representativeTarget.title}",
    );
    expect(aiTreatmentWorkspaceSource).not.toContain("project.documents.find");
    expect(aiTreatmentWorkspaceSource).not.toContain(
      "Array.from({ length: itemCount })",
    );
  });

  it("memoizes the selected-original read-access count independently of goal edits", () => {
    expect(aiTreatmentWorkspaceSource).toMatch(
      /const selectedOriginalReadAccessCount = useMemo\(\s*\(\) =>\s*selectedSummary\.reduce\([\s\S]*?\[selectedSummary\],\s*\);/,
    );
    expect(aiTreatmentWorkspaceSource).not.toContain("selectedSummary.filter(");
    expect(aiTreatmentWorkspaceSource).toContain(
      "rolloutTargetIds.length,\n              selectedOriginalReadAccessCount,",
    );
  });

  it("uses motion-aware scrolling for every recovery navigation action", () => {
    expect(aiTreatmentRecoveryScrollBehavior(true)).toBe("auto");
    expect(aiTreatmentRecoveryScrollBehavior(false)).toBe("smooth");

    expect(
      aiTreatmentWorkspaceSource.match(
        /scrollAiTreatmentRecoveryTargetIntoView\(/g,
      ),
    ).toHaveLength(5);
    expect(aiTreatmentWorkspaceSource).not.toMatch(/behavior:\s*"smooth"/);
  });

  it("keeps reviewed-plan import visibly available and reports its local checking state", () => {
    expect(aiTreatmentReviewedPlanImportPresentation(false)).toEqual({
      label: "Import Another Gemini Plan",
      status: "",
    });
    expect(aiTreatmentReviewedPlanImportPresentation(true)).toEqual({
      label: "Checking Another Gemini Plan…",
      status: "Checking the imported plan locally…",
    });
  });
  it("lets each successful import settle its own busy state even after preview invalidation advances the file token", () => {
    expect(aiTreatmentPlanImportOwnsBusy(1, 1)).toBe(true);
    // The first completion remains the busy owner even if stale-file fencing advanced separately.
    expect(aiTreatmentPlanImportOwnsBusy(1, 2)).toBe(false);
    expect(aiTreatmentPlanImportOwnsBusy(2, 2)).toBe(true);
  });
  it("uses fixed stage-specific recovery copy for reviewed-plan imports", () => {
    expect(aiTreatmentReviewedPlanImportFailureCopy("plan-ready")).toBe(
      "Couldn’t import that plan. The current plan was kept. Check the file and try again.",
    );
    expect(aiTreatmentReviewedPlanImportFailureCopy("review")).toBe(
      "Couldn’t import that plan. The current plan and reviewed canary were kept. Check the file and try again.",
    );
  });
  it("recovers a failed second companion comparison only when the prior artifact remains restorable", () => {
    expect(
      aiTreatmentComparisonFailureRecovery("local-companion", true),
    ).toEqual({
      stage: "plan-ready",
      usesImportRecovery: false,
      restoresPriorReview: true,
    });
    // A baseline can survive invalidation, but without its visible artifact it must not reopen plan-ready.
    expect(
      aiTreatmentComparisonFailureRecovery("local-companion", false),
    ).toEqual({
      stage: "compose",
      usesImportRecovery: false,
      restoresPriorReview: false,
    });
    expect(aiTreatmentComparisonFailureRecovery("imported", true)).toEqual({
      stage: "compose",
      usesImportRecovery: true,
      restoresPriorReview: false,
    });
  });
  it("requires the exact canary review session as well as the current plan fingerprint", () => {
    const artifact = portableLookPlan("vivid");
    const binding = {
      planFingerprint: artifact.planFingerprint,
      reviewSessionId: 4,
    };
    expect(aiTreatmentCanaryReviewBindingMatches(binding, 4, artifact)).toBe(
      true,
    );
    expect(aiTreatmentCanaryReviewBindingMatches(binding, 5, artifact)).toBe(
      false,
    );
    expect(
      aiTreatmentCanApprove(artifact.planFingerprint, artifact, binding, 4),
    ).toBe(true);
    expect(
      aiTreatmentCanApprove(artifact.planFingerprint, artifact, binding, 5),
    ).toBe(false);
  });
  it("builds a canonical local-only receipt only from a final local planning activity", () => {
    const artifact = createAiTreatmentPlanArtifact({
      goal: "Never export this goal.",
      modelLabel: "gemini-3.5-flash-lite",
      projectId: "project-1",
      projectUpdatedAt: 1,
      providerLabel: "Gemini",
      recipeSnapshot: {
        description: "Test",
        id: "receipt-plan",
        loop: "product-cleanup",
        name: "Receipt plan",
        steps: [
          { type: "apply-photo-action", action: "denoise" },
          {
            type: "export",
            export: { fileSuffix: "ai-treatment", format: "png" },
          },
        ],
        tags: ["test"],
      },
      selectedProjectRefIds: ["document-1"],
      toolCallSummaries: [
        {
          command: "run-recipe-json",
          stepCount: 2,
          tool: "gimpshop.apply_recipe",
        },
      ],
    });
    const context = {
      intentMode: "describe-goal" as const,
      plannerRole: "fast" as const,
      planSource: "local-companion" as const,
      planningActivity: {
        kind: "planning-activity-v1" as const,
        maxRounds: 2,
        maxOutputTokens: 1024,
        observedRound: 1,
        finalStage: "plan-validated" as const,
        thinkingLevel: "minimal" as const,
      },
    };
    const serialized = aiTreatmentPlanningReceiptForAction(artifact, context);
    expect(serialized).toBe(
      aiTreatmentPlanningReceiptForAction(artifact, context),
    );
    expect(serialized).toContain('"kind":"gimpshop-planning-receipt"');
    expect(serialized).toContain(
      '"verification":"unverified-reported-planner"',
    );
    expect(serialized).not.toContain("Never export this goal.");
    expect(serialized).not.toContain(artifact.planFingerprint);
    expect(automationPlanningReceiptFilename()).toBe(
      "gimpshop-planning-receipt.json",
    );
    expect(
      aiTreatmentPlanningReceiptForAction(artifact, {
        ...context,
        planSource: "imported-plan",
        intentMode: "unknown",
        plannerRole: "unknown",
      }),
    ).toBeNull();
    expect(aiTreatmentPlanningReceiptFailureCopy()).toBe(
      "This planning receipt is no longer available. Review or generate a fresh local plan before exporting it.",
    );
    expect(aiTreatmentPlanningReceiptPendingCopy("copy")).toBe(
      "Copying the planning receipt locally…",
    );
    expect(aiTreatmentPlanningReceiptPendingCopy("download")).toBe(
      "Preparing the planning receipt download locally…",
    );
    expect(
      aiTreatmentTerminalPlanningActivity({
        stage: "plan-validated",
        round: 1,
        maxRounds: 2,
      }),
    ).toEqual({ stage: "plan-validated", round: 1, maxRounds: 2 });
    expect(
      aiTreatmentTerminalPlanningActivity({
        stage: "correction",
        round: 1,
        maxRounds: 2,
      }),
    ).toBeNull();
  });
  it("uses closed recovery copy without transport text and distinguishes proven local admission", () => {
    const proven = localPlanningFailureErrorFromJsonWire({
      code: "busy",
      providerDispatch: "not-started",
      ready: true,
    });
    expect(proven).not.toBeNull();
    expect(aiTreatmentPlanningFailureCopy(proven!)).toContain(
      "This attempt did not contact Gemini.",
    );
    expect(
      aiTreatmentPlanningFailureCopy(localPlanningFailure("timeout")),
    ).toContain("sent or may have been sent");
    expect(
      aiTreatmentPlanningFailureCopy(localPlanningFailure("timeout")),
    ).toContain("No automatic retry will run.");
    expect(
      aiTreatmentPreviewTransferAfterPlanningFailure("local-only", proven!),
    ).toBe("local-only");
    expect(
      aiTreatmentPreviewTransferAfterPlanningFailure(
        "local-only",
        localPlanningFailure("rate-limited"),
      ),
    ).toBe("sent-or-may-have-been-sent");
    expect(
      aiTreatmentPreviewTransferAfterPlanningFailure(
        "sent-or-may-have-been-sent",
        proven!,
      ),
    ).toBe("sent-or-may-have-been-sent");
  });

  it("normalizes blocker punctuation in the send checklist", () => {
    expect(aiTreatmentSendChecklistCopy([])).toBe(
      "Ready for one consented Gemini planning attempt. Review the plan before running a separate local disposable canary.",
    );
    expect(
      aiTreatmentSendChecklistCopy([
        "Show exact grid previews",
        "Planning goals cannot include credentials or access tokens.",
      ]),
    ).toBe(
      "Before sending to Gemini: Show exact grid previews · Planning goals cannot include credentials or access tokens.",
    );
  });

  it("builds local request starters without duplication or truncation", () => {
    const [result, constraints, order] = AI_TREATMENT_GOAL_BUILDING_BLOCKS;
    expect(AI_TREATMENT_GOAL_BUILDING_BLOCKS).toEqual([
      {
        label: "Add Result",
        fragment:
          "Apply the supported Dehaze and Denoise actions for a cleaner whole-image result.",
      },
      {
        label: "Add Constraints",
        fragment:
          "Use only supported whole-image photo actions; do not add a look, resize, or text layer.",
      },
      {
        label: "Add Order",
        fragment: "First apply Dehaze, then Denoise, then export the PNG copy.",
      },
    ]);
    expect(AI_TREATMENT_GOAL_STARTER_FEEDBACK).toEqual({
      added: "Added a local starting point.",
      alreadyPresent: "That starting point is already in the request.",
      full: "That starting point does not fit within the request limit.",
    });
    expect(AI_TREATMENT_GOAL_BUILDING_BLOCKS_BOUNDARY).toBe(
      "Review the exact editable sentence before adding it. Nothing is sent.",
    );
    expect(aiTreatmentAppendGoalBuildingBlock("", result.fragment)).toEqual({
      changed: true,
      feedback: AI_TREATMENT_GOAL_STARTER_FEEDBACK.added,
      goal: result.fragment,
    });
    expect(
      aiTreatmentAppendGoalBuildingBlock("Reduce haze.", constraints.fragment),
    ).toEqual({
      changed: true,
      feedback: AI_TREATMENT_GOAL_STARTER_FEEDBACK.added,
      goal: `Reduce haze.\n${constraints.fragment}`,
    });
    const duplicateGoal = `Reduce haze.\n${order.fragment}`;
    expect(
      aiTreatmentAppendGoalBuildingBlock(duplicateGoal, order.fragment),
    ).toEqual({
      changed: false,
      feedback: AI_TREATMENT_GOAL_STARTER_FEEDBACK.alreadyPresent,
      goal: duplicateGoal,
    });
    const fullGoal = "x".repeat(MAX_GOAL_CHARS - 1);
    expect(
      aiTreatmentAppendGoalBuildingBlock(fullGoal, result.fragment),
    ).toEqual({
      changed: false,
      feedback: AI_TREATMENT_GOAL_STARTER_FEEDBACK.full,
      goal: fullGoal,
    });
  });

  it("shows each exact editable cleanup starter before its accessible local add action", () => {
    expect(AI_TREATMENT_GOAL_BUILDING_BLOCKS_TITLE).toBe(
      "Cleanup Request Starters",
    );
    expect(AI_TREATMENT_GOAL_BUILDING_BLOCKS_PRESENTATION).toEqual([
      {
        actionLabel: "Add This Result",
        label: "Result",
        sentenceId: "ai-treatment-goal-starter-result",
      },
      {
        actionLabel: "Add These Constraints",
        label: "Constraints",
        sentenceId: "ai-treatment-goal-starter-constraints",
      },
      {
        actionLabel: "Add This Order",
        label: "Order",
        sentenceId: "ai-treatment-goal-starter-order",
      },
    ]);
    for (const block of AI_TREATMENT_GOAL_BUILDING_BLOCKS)
      expect(aiTreatmentWorkspaceSource).toContain(block.fragment);
    expect(aiTreatmentWorkspaceSource).toContain("{block.fragment}");
    expect(aiTreatmentWorkspaceSource).toContain(
      "id={presentation.sentenceId}",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "aria-describedby={presentation.sentenceId}",
    );
    expect(aiTreatmentWorkspaceSource).toContain("min-h-11 shrink-0");
  });

  it("creates a new local starter-feedback event for repeated messages", () => {
    const first = aiTreatmentNextGoalStarterFeedback(
      null,
      AI_TREATMENT_GOAL_STARTER_FEEDBACK.alreadyPresent,
    );
    const repeated = aiTreatmentNextGoalStarterFeedback(
      first,
      AI_TREATMENT_GOAL_STARTER_FEEDBACK.alreadyPresent,
    );
    expect(first).toEqual({
      id: 1,
      text: AI_TREATMENT_GOAL_STARTER_FEEDBACK.alreadyPresent,
    });
    expect(repeated).toEqual({
      id: 2,
      text: AI_TREATMENT_GOAL_STARTER_FEEDBACK.alreadyPresent,
    });
  });

  it("presents cancellation as a warning while retaining conservative recovery language", () => {
    expect(
      aiTreatmentRecoveryPresentation(localPlanningFailure("cancelled"), null),
    ).toEqual({
      className: "border-yellow-400/40 bg-yellow-400/10",
      title: "Planning Canceled",
    });
    expect(
      aiTreatmentRecoveryPresentation(localPlanningFailure("timeout"), null),
    ).toMatchObject({ title: "Planning Needs Your Review" });
    expect(
      aiTreatmentRecoveryPresentation(
        null,
        "The Gemini plan could not be imported.",
      ),
    ).toMatchObject({ title: "Plan Import Needs Your Review" });
    expect(
      aiTreatmentPlanningFailureCopy(localPlanningFailure("cancelled")),
    ).toContain("No automatic retry will run.");
  });

  it("fences stale companion readiness responses after a newer active check", () => {
    expect(aiTreatmentCompanionStatusOperationIsCurrent(2, 2)).toBe(true);
    expect(aiTreatmentCompanionStatusOperationIsCurrent(1, 2)).toBe(false);
  });

  it("explains an unavailable canary runner without disabling plan download", () => {
    expect(aiTreatmentCanaryUnavailableCopy(true, undefined, true)).toBeNull();
    expect(
      aiTreatmentCanaryUnavailableCopy(
        false,
        "Open a document before running a canary.",
        true,
      ),
    ).toBe("Open a document before running a canary.");
    expect(aiTreatmentCanaryUnavailableCopy(true, undefined, false)).toContain(
      "Disposable canary execution is unavailable",
    );
  });
  it("summarizes first-screen companion readiness without provider internals", () => {
    expect(
      aiTreatmentFirstScreenConnectionCopy({
        checking: true,
        profiles: [],
        ready: false,
      }),
    ).toEqual({
      action: "Check Connection",
      detail: "This local readiness check does not contact Gemini.",
      title: "Checking Local Gemini companion…",
    });
    expect(
      aiTreatmentFirstScreenConnectionCopy({
        checking: false,
        profiles: [{ label: "Fast" }, { label: "Stronger Reasoning" }],
        ready: true,
      }),
    ).toEqual({
      action: "Recheck Connection",
      detail:
        "Fast Plan and Detailed Plan are available. Planning still waits for exact preview review and one-attempt consent.",
      title: "Local Gemini companion ready",
    });
    expect(
      aiTreatmentFirstScreenConnectionCopy({
        checking: false,
        profiles: [],
        ready: true,
      }),
    ).toEqual({
      action: "Recheck Connection",
      detail:
        "The local companion is reachable, but it did not provide a usable Planning Quality. Recheck the connection or import a validated plan; this check does not contact Gemini.",
      title: "Planning Routes Unavailable",
    });
    expect(
      aiTreatmentFirstScreenConnectionCopy({
        checking: false,
        profiles: [],
        ready: false,
      }),
    ).toEqual({
      action: "Check Connection",
      detail:
        "Importing a validated plan remains available and does not contact a provider.",
      title: "Setup needed",
    });
  });

  it("keeps every selectable card on the shared forced-colors focus contract", () => {
    expect(AI_TREATMENT_CHOICE_CARD_CLASS).toContain("focus-ring-within");
    expect(AI_TREATMENT_CHOICE_CARD_CLASS).toContain(
      "forced-colors:focus-within:outline",
    );
    expect(AI_TREATMENT_CHOICE_CARD_CLASS).toContain(
      "forced-colors:focus-within:outline-2",
    );
  });

  it("requires a complete, distinct labeled example pair", () => {
    expect(aiTreatmentExampleError(null, null)).toBe(
      "Choose both an Original and a Desired Result image.",
    );
    expect(
      aiTreatmentExampleError(example("same.png"), example("same.png")),
    ).toBe("Original and Desired Result must be different images.");
    expect(
      aiTreatmentExampleError(example("before.png"), example("after.png")),
    ).toBeNull();
    const duplicate = aiTreatmentComposeExampleValidation(
      example("same.png"),
      example("same.png"),
      false,
      false,
    );
    expect(duplicate).toEqual({
      error: "Original and Desired Result must be different images.",
      issue: "duplicate-local",
    });
    expect(
      aiTreatmentComposeExampleValidation(
        example("same.png"),
        null,
        false,
        true,
      ),
    ).toEqual({ error: null, issue: "none" });
  });

  it("requires a canary from the exact current plan before approval", () => {
    const artifact = { planFingerprint: "fnv1a64:current" } as never;
    const binding = { planFingerprint: "fnv1a64:current", reviewSessionId: 1 };
    expect(aiTreatmentCanApprove(null, artifact, binding, 1)).toBe(false);
    expect(aiTreatmentCanApprove("fnv1a64:older", artifact, binding, 1)).toBe(
      false,
    );
    expect(aiTreatmentCanApprove("fnv1a64:current", artifact, binding, 1)).toBe(
      true,
    );
  });

  it("renders no portable-look disclosure for v2 or standard v3 plans", () => {
    const look = portableLookPlan("vivid");
    if (look.version !== 3)
      throw new Error("Portable look fixture must use the v3 artifact format.");
    const { lookPresetSnapshots: _snapshots, ...withoutSnapshots } = look;
    const legacy = {
      ...withoutSnapshots,
      version: 2 as const,
    } as AiTreatmentPlanArtifact;
    const standard = createAiTreatmentPlanArtifact({
      goal: "Reduce noise.",
      modelLabel: "Test",
      projectId: "project-1",
      projectUpdatedAt: 1,
      providerLabel: "Test",
      recipeSnapshot: {
        description: "Reduce noise.",
        id: "standard-treatment",
        loop: "product-cleanup",
        name: "Standard treatment",
        steps: [
          { type: "apply-photo-action", action: "denoise" },
          {
            type: "export",
            export: { fileSuffix: "ai-treatment", format: "png" },
          },
        ],
        tags: ["ai-treatment"],
      },
      selectedProjectRefIds: ["document-1"],
      toolCallSummaries: [
        {
          command: "run-recipe-json",
          stepCount: 2,
          tool: "gimpshop.apply_recipe",
        },
      ],
    });
    expect(aiTreatmentPortableLookDetails(legacy)).toBeNull();
    expect(aiTreatmentPortableLookDetails(standard)).toBeNull();
    expect(aiTreatmentCanaryLookPresetSnapshots(legacy)).toEqual([]);
    expect(aiTreatmentCanaryLookPresetSnapshots(standard)).toEqual([]);
  });

  it("uses each audited portable look snapshot for exact review copy and canary handoff", () => {
    const expected = [
      ["vivid", "Vivid", ["Vibrance", "Brightness-Contrast"]],
      [
        "matte-fade",
        "Matte Fade",
        ["Brightness-Contrast", "Vibrance", "Color Temperature"],
      ],
      ["sepia", "Sepia", ["Black & White", "Photo Filter"]],
    ] as const;
    for (const [presetId, label, operationLabels] of expected) {
      const artifact = portableLookPlan(presetId);
      if (artifact.version !== 3)
        throw new Error(
          "Portable look fixture must use the v3 artifact format.",
        );
      const details = aiTreatmentPortableLookDetails(artifact);
      expect(details).toEqual({ label, operationLabels });
      expect(
        aiTreatmentPortableLookMutationCopy(details, ["Apply look preset"]),
      ).toBe("See the complete ordered recipe above");
      // The plan helper is the canary handoff: it preserves the audited
      // snapshot and never asks the mutable editor registry to recapture it.
      const snapshots = aiTreatmentCanaryLookPresetSnapshots(artifact);
      expect(snapshots).toEqual(artifact.lookPresetSnapshots);
      expect(snapshots[0]).toMatchObject({
        id: presetId,
        label,
        nodes: expect.any(Array),
      });
    }
  });

  it("keeps a compound treatment’s complete ordered recipe visible from frozen evidence", () => {
    const vivid = portableLookPlan("vivid");
    if (vivid.version !== 3)
      throw new Error("Portable look fixture must use the v3 artifact format.");
    const compound = createAiTreatmentPlanArtifact({
      goal: "Resize, denoise, apply Vivid, add a fixed label, and export.",
      lookPresetSnapshots: vivid.lookPresetSnapshots,
      modelLabel: "Imported compound test plan",
      projectId: "project-1",
      projectUpdatedAt: 1,
      providerLabel: "Imported compound test plan",
      recipeSnapshot: {
        description: "A complete ordered compound treatment.",
        id: "compound-treatment",
        loop: "product-cleanup",
        name: "Compound treatment",
        steps: [
          { type: "resize-canvas", width: 1200, height: 900 },
          { type: "apply-photo-action", action: "denoise" },
          { type: "apply-look-preset", presetId: "vivid" },
          {
            type: "add-text-layer",
            text: { content: "E2E", name: "Proof label" },
          },
          {
            type: "export",
            export: { fileSuffix: "ai-treatment", format: "png" },
          },
        ],
        tags: ["ai-treatment", "compound"],
      },
      selectedProjectRefIds: ["document-1"],
      toolCallSummaries: [
        {
          command: "run-recipe-json",
          stepCount: 5,
          tool: "gimpshop.apply_recipe",
        },
      ],
    });
    expect(aiTreatmentRecipeStepLabels(compound)).toEqual([
      "Resize to 1200 × 900",
      "Apply Denoise",
      "Apply Frozen Vivid",
      "Add Fixed Text",
      "Export Fixed Flattened PNG",
    ]);
    expect(aiTreatmentPortableLookDetails(compound)).toMatchObject({
      label: "Vivid",
      operationLabels: ["Vibrance", "Brightness-Contrast"],
    });
    expect(aiTreatmentRecipeStepReview(compound)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "mutation",
          label: "Resize to 1200 × 900",
          details: [
            "Dimensions: 1200 × 900",
            "Anchor: Unspecified (editor default)",
          ],
        }),
        expect.objectContaining({ kind: "mutation", label: "Apply Denoise" }),
        expect.objectContaining({
          kind: "mutation",
          label: "Apply Frozen Vivid",
          details: ["Operations: Vibrance, Brightness-Contrast"],
        }),
        expect.objectContaining({
          kind: "mutation",
          label: "Add Fixed Text",
          textContent: "E2E",
          details: expect.arrayContaining([
            "Position: Unspecified (editor default)",
            "Font size: Unspecified (editor default)",
          ]),
        }),
        expect.objectContaining({
          kind: "export",
          label: "Export Fixed Flattened PNG",
        }),
      ]),
    );
    const textReview = aiTreatmentRecipeStepReview(compound).find(
      (step) => step.label === "Add Fixed Text",
    );
    expect(
      textReview?.details.filter((detail) => detail.startsWith("Alignment:")),
    ).toHaveLength(1);
  });

  it("refuses a post-parse portable-look swap or node mutation before canary or approval", () => {
    const vivid = portableLookPlan("vivid");
    const sepia = portableLookPlan("sepia");
    if (vivid.version !== 3 || sepia.version !== 3)
      throw new Error(
        "Portable look fixtures must use the v3 artifact format.",
      );

    const swapped = structuredClone(vivid);
    swapped.lookPresetSnapshots = structuredClone(sepia.lookPresetSnapshots);
    // Keep Vivid's original fingerprint: both execution boundaries must reject
    // this before they can hand the plan to a canary or approval callback.
    expect(aiTreatmentReparseArtifactForAction(swapped)).toMatchObject({
      artifact: null,
    });

    const alteredNodes = structuredClone(vivid);
    const firstNode = alteredNodes.lookPresetSnapshots[0]?.nodes[0];
    if (!firstNode)
      throw new Error("Vivid fixture must include a first snapshot node.");
    firstNode.params = { ...firstNode.params, vibrance: 0.21 };
    expect(aiTreatmentReparseArtifactForAction(alteredNodes)).toMatchObject({
      artifact: null,
    });
  });

  it("creates a safe portable-plan filename", () => {
    expect(aiTreatmentPlanFilename(" Summer / Launch! ")).toBe(
      "summer-launch-gemini-treatment-plan.json",
    );
    expect(aiTreatmentPlanFilename("///")).toBe(
      "project-gemini-treatment-plan.json",
    );
  });

  it("names only Gemini planning prerequisites and keeps static builds import-first", () => {
    expect(
      aiTreatmentGenerationBlockers({
        hasExamplePair: false,
        hasGoal: false,
        hasSelectedTarget: false,
        previewsReady: false,
        hasConsent: false,
        companionReady: false,
        mode: "goal",
      }),
    ).toEqual([
      "Describe the outcome you want.",
      "Choose at least one photo to process.",
      "Connection status did not provide an available Planning Quality. Recheck the Local Gemini companion connection before planning.",
    ]);
    expect(
      aiTreatmentGenerationBlockers({
        hasExamplePair: false,
        hasGoal: false,
        hasSelectedTarget: true,
        previewsReady: true,
        hasConsent: true,
        companionReady: true,
        mode: "example",
      }),
    ).toEqual(["Add an Original example."]);
    expect(aiTreatmentUsesLocalCompanion(true)).toBe(true);
    expect(aiTreatmentUsesLocalCompanion(false)).toBe(false);
    expect(aiTreatmentStageForBuild("compose", false)).toBe("choose");
    expect(aiTreatmentStageForBuild("compose", true)).toBe("compose");
    expect(aiTreatmentStageForBuild("review", false)).toBe("review");
  });

  it("names the only representative preview in consent copy without inventing a target", () => {
    expect(aiTreatmentRepresentativeTargetName("Hero frame.png")).toBe(
      "“Hero frame.png”",
    );
    expect(aiTreatmentRepresentativeTargetName(undefined)).toBe(
      "the first selected target",
    );
  });

  it("labels the exact encoded grid derivative by its actual dimensions and MIME type", () => {
    expect(
      aiTreatmentCompanionPreviewMimeType("data:image/webp;base64,AAAA"),
    ).toBe("image/webp");
    expect(aiTreatmentCompanionPreviewMimeType("not-a-data-url")).toBe(
      "unknown image format",
    );
    expect(
      aiTreatmentCompanionPreviewDetails({
        dataUrl: "data:image/jpeg;base64,AAAA",
        width: 768,
        height: 512,
      }),
    ).toBe("768 × 512 px · image/jpeg");
  });

  it("keeps an explicit planning route selection when a status refresh removes it", () => {
    const advertised = aiTreatmentAdvertisedPlanningProfiles({
      fast: { model: "gemini-3.5-flash-lite", thinkingLevel: "minimal" },
      reasoning: { model: "gemini-3.6-flash", thinkingLevel: "medium" },
    });
    const fastOnly = aiTreatmentAdvertisedPlanningProfiles({
      fast: { model: "gemini-3.5-flash-lite", thinkingLevel: "minimal" },
    });

    expect(AI_TREATMENT_DEFAULT_PLANNING_PROFILE).toBe("fast");
    expect(advertised.map((profile) => profile.id)).toEqual([
      "fast",
      "reasoning",
    ]);
    expect(fastOnly.map((profile) => profile.id)).toEqual(["fast"]);
    expect(
      aiTreatmentPlanningProfileSelection(
        AI_TREATMENT_DEFAULT_PLANNING_PROFILE,
        advertised,
      ),
    ).toBe("fast");
    expect(aiTreatmentPlanningProfileSelection("fast", advertised)).toBe(
      "fast",
    );
    expect(aiTreatmentPlanningProfileSelection("reasoning", advertised)).toBe(
      "reasoning",
    );
    expect(aiTreatmentPlanningProfileSelection("reasoning", fastOnly)).toBe(
      "reasoning",
    );
    expect(aiTreatmentPlanningQualitySummary("fast")).toBe(
      "Planning Quality · Fast · Lower Cost",
    );
    expect(aiTreatmentPlanningQualitySummary("reasoning")).toBe(
      "Planning Quality · Detailed · Better for Subtle Matching",
    );
    expect(aiTreatmentCanTryDetailedPlan("fast", advertised)).toBe(true);
    expect(aiTreatmentCanTryDetailedPlan("reasoning", advertised)).toBe(false);
    expect(aiTreatmentCanTryDetailedPlan("fast", fastOnly)).toBe(false);
    expect(aiTreatmentCanTryDetailedPlan(null, advertised)).toBe(false);
    expect(
      aiTreatmentCapabilityGapCanTryDetailedPlan("fast", advertised, false),
    ).toBe(true);
    expect(
      aiTreatmentCapabilityGapCanTryDetailedPlan("fast", advertised, true),
    ).toBe(false);
  });

  it("presents generic capability gaps without inferring regional authority", () => {
    expect(aiTreatmentCapabilityGapPresentation(false)).toEqual({
      isRegional: false,
      title: "Use a Compatible Treatment",
    });
    expect(aiTreatmentCapabilityGapPresentation(true)).toEqual({
      isRegional: true,
      title: "Choose a Regional Treatment",
    });
  });

  it("describes selected handle originals with local test/run access and precise preview boundaries", () => {
    expect(aiTreatmentSelectedPhotosCopy(2, 0, true)).toBe(
      "2 photos selected. You can prepare planning from a selected saved low-resolution preview first.",
    );
    expect(aiTreatmentSelectedPhotosCopy(2, 0, false)).toBe(
      "2 photos selected. Choose a selected photo with a saved local preview before planning.",
    );
    expect(aiTreatmentSelectedPhotosCopy(1, 1, true)).toBe(
      "1 photo selected. You can prepare planning from a selected saved low-resolution preview first. 1 local original may ask for read access when you run the local test or approved batch. The browser may not prompt again if access is already granted. That read permission stays local. Of your image data, Google receives only the exact low-resolution previews you separately display, review, and consent to; the displayed goal, bounded planning instructions/tool schema, and selected model route are also sent. This full original is never sent.",
    );
    expect(aiTreatmentSelectedPhotosCopy(5, 2, false)).toBe(
      "5 photos selected. Choose a selected photo with a saved local preview before planning. 2 local originals may ask for read access when you run the local test or approved batch. The browser may not prompt again if access is already granted. That read permission stays local. Of your image data, Google receives only the exact low-resolution previews you separately display, review, and consent to; the displayed goal, bounded planning instructions/tool schema, and selected model route are also sent. These full originals are never sent.",
    );
  });

  it("renders bounded planning activity without provider output or hidden reasoning", () => {
    expect(
      aiTreatmentPlanningActivityInlineCopy(
        { stage: "request-sent", round: 2, maxRounds: 3 },
        7,
      ),
    ).toBe(
      "Gemini planning · Round 2 of 3 · Sending reviewed previews · 7s elapsed",
    );
    expect(
      aiTreatmentPlanningActivityInlineCopy(
        { stage: "validating", round: 2, maxRounds: 3 },
        8,
      ),
    ).toBe(
      "Gemini planning · Round 2 of 3 · Validating proposed recipe · 8s elapsed",
    );
    expect(aiTreatmentPlanningActivityInlineCopy(null, -1)).toBe(
      "Gemini planning · Starting · Preparing reviewed previews · 0s elapsed",
    );
    expect(aiTreatmentModelActivityBudgetCopy("fast")).toBe(
      "Fast · gemini-3.5-flash-lite · minimal · up to 2 provider rounds · 1,024 output-token cap per round",
    );
    expect(aiTreatmentModelActivityBudgetCopy("reasoning")).toBe(
      "Detailed · gemini-3.6-flash · medium · up to 3 provider rounds · 4,096 output-token cap per round",
    );
  });

  it("summarizes the configured Gemini route and local handoff without claiming a provider call", () => {
    expect(aiTreatmentCompanionPreviewRoleLabel("reference")).toBe(
      "Reference example (reference)",
    );
    expect(aiTreatmentPlanningRouteDetails("fast")).toEqual({
      label: "Fast",
      maxOutputTokens: 1024,
      maxRounds: 2,
      model: "gemini-3.5-flash-lite",
      thinkingLevel: "minimal",
    });
    const reviewNeeded = aiTreatmentGeminiRequestPreflight({
      companionReady: false,
      consent: false,
      expectedPreviewCount: 3,
      hasLocalCanaryRunner: false,
      preparedPreviewRoles: [],
      previewsReady: false,
      profile: "reasoning",
      representativeTargetName: "“target-one”",
      rolloutTargetCount: 2,
      transferState: "local-only",
      usesLocalCompanion: true,
    });
    expect(reviewNeeded.routeBudget).toBe(
      "Detailed route · gemini-3.6-flash · medium thinking · up to 3 provider rounds · 4,096 output-token cap per round.",
    );
    expect(reviewNeeded.exactPreviews).toBe(
      "Review needed: 0 of 3 exact preview roles ready.",
    );
    expect(reviewNeeded.planningPreview).toBe(
      "Planning Preview: “target-one” (local title not sent). Google receives its reviewed gridded preview only as target. 2 local render/export attempts after approval.",
    );
    expect(reviewNeeded.canaryAndExports).toContain(
      "No local canary runner is available",
    );
    expect(reviewNeeded.canaryAndExports).toContain(
      "only after plan review and an explicit local action",
    );
    expect(reviewNeeded.canaryAndExports).toContain(
      "makes no provider request",
    );
    expect(reviewNeeded.consentAndTransfer).toContain(
      "Preview consent required. Exact previews remain local",
    );
    expect(reviewNeeded.consentAndTransfer).toContain(
      "Local Gemini companion is not ready.",
    );
    expect(reviewNeeded.providerBoundary).toContain(
      "displayed goal, reviewed gridded previews, and bounded planning instructions/tool schema",
    );
    expect(reviewNeeded.providerBoundary).toContain(
      "never other rollout images or per-target Gemini calls",
    );

    const ready = aiTreatmentGeminiRequestPreflight({
      companionReady: true,
      consent: true,
      expectedPreviewCount: 1,
      hasLocalCanaryRunner: true,
      preparedPreviewRoles: ["target"],
      previewsReady: true,
      profile: "fast",
      representativeTargetName: "“target-one”",
      rolloutTargetCount: 1,
      transferState: "sent-or-may-have-been-sent",
      usesLocalCompanion: true,
    });
    expect(ready.exactPreviews).toBe(
      "1 of 1 exact preview role ready: Planning target (target).",
    );
    expect(ready.consentAndTransfer).toContain("Preview consent confirmed.");
    expect(ready.consentAndTransfer).toContain(
      "were sent or may have been sent",
    );
    expect(ready.canaryAndExports).toContain(
      "A disposable local canary is available only after plan review and an explicit local action",
    );
    expect(ready.canaryAndExports).toContain("makes no provider request");
  });

  it("keeps the provider disclosure and profile guidance specific about data and task roles", () => {
    expect(aiTreatmentPlanningProfileCopy("fast")).toContain(
      "Default, Lower Cost",
    );
    expect(aiTreatmentPlanningProfileCopy("fast")).toContain("quickest plan");
    expect(aiTreatmentPlanningProfileCopy("fast")).toContain(
      "lowest provider cost",
    );
    expect(aiTreatmentPlanningProfileCopy("fast")).not.toContain("Recommended");
    expect(aiTreatmentPlanningProfileCopy("reasoning")).toContain(
      "Slower and may cost more",
    );
    expect(aiTreatmentPlanningProfileCopy("reasoning")).toContain(
      "Best for subtle matching or complex goals",
    );
    expect(AI_TREATMENT_REMOTE_DATA_DISCLOSURE).toContain(
      "does not persist raw provider material locally",
    );
    expect(AI_TREATMENT_REMOTE_DATA_DISCLOSURE).toContain(
      "content may be used to improve Google products",
    );
    expect(AI_TREATMENT_REMOTE_DATA_DISCLOSURE).toContain(
      "do not send sensitive imagery",
    );
    expect(AI_TREATMENT_REMOTE_DATA_DISCLOSURE).toContain(
      "Google project logging, retention, account terms, and abuse monitoring remain outside app control",
    );
    expect(AI_TREATMENT_REMOTE_DATA_DISCLOSURE).not.toContain("zero retention");
    expect(aiTreatmentConsentLabel("fast")).toBe(
      "Start one Fast planning attempt with up to 2 Google provider requests.",
    );
    expect(aiTreatmentConsentLabel("reasoning")).toBe(
      "Start one Detailed planning attempt with up to 3 Google provider requests.",
    );
    expect(aiTreatmentConsentPolicyCopy("fast")).toContain(
      "One Fast planning attempt can make up to 2 provider requests.",
    );
    expect(aiTreatmentConsentPolicyCopy("fast")).toContain(
      "exact displayed preview bytes may be resent in each request or correction",
    );
    expect(aiTreatmentConsentPolicyCopy("reasoning")).toContain(
      "One Detailed planning attempt can make up to 3 provider requests.",
    );
    expect(aiTreatmentConsentPolicyCopy("reasoning")).toContain(
      "they are not automatic retries",
    );
    expect(aiTreatmentConsentDescribedBy(false)).toBe(
      "ai-treatment-remote-data-disclosure ai-treatment-consent-policy",
    );
    expect(aiTreatmentConsentDescribedBy(true)).toBe(
      "ai-treatment-goal-safety ai-treatment-remote-data-disclosure ai-treatment-consent-policy",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      'id="ai-treatment-consent-policy"',
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "aiTreatmentConsentLabel(selectedPlanningProfile)",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "aiTreatmentConsentPolicyCopy(selectedPlanningProfile)",
    );
    expect(AI_TREATMENT_COMPANION_IMAGE_LABELS).toEqual({
      original: "Original example",
      desired: "Desired result example",
      target: "Planning target",
    });
  });

  it("resets an import control after a selection so the same corrected file can be selected again", () => {
    const input = { value: "e2e-ai-treatment-plan.json" } as HTMLInputElement;
    resetAiTreatmentImportInput(input);
    expect(input.value).toBe("");
  });

  it("ignores a plan that resolves immediately after cancellation or supersession", () => {
    const controller = new AbortController();
    expect(aiTreatmentPlanningOperationIsCurrent(7, 7, controller.signal)).toBe(
      true,
    );

    controller.abort();
    // The workspace uses this guard immediately before setting a plan or
    // launching a canary, so this late completion has no side effects.
    expect(aiTreatmentPlanningOperationIsCurrent(7, 7, controller.signal)).toBe(
      false,
    );

    const newerOperation = new AbortController();
    expect(
      aiTreatmentPlanningOperationIsCurrent(7, 8, newerOperation.signal),
    ).toBe(false);
  });

  it("consumes provider consent when planning is canceled", () => {
    const cancelPlanningSource = aiTreatmentWorkspaceSource.slice(
      aiTreatmentWorkspaceSource.indexOf("const cancelPlanning = () => {"),
      aiTreatmentWorkspaceSource.indexOf("const clearProviderConsent ="),
    );
    expect(cancelPlanningSource).toContain("setConsent(false);");
    expect(cancelPlanningSource).toContain(
      "Confirm again before another provider attempt.",
    );
  });

  it("keeps one synchronous canary operation current until it settles", () => {
    expect(aiTreatmentCanaryOperationIsCurrent(4, 4)).toBe(true);
    expect(aiTreatmentCanaryOperationIsCurrent(4, 5)).toBe(false);
    expect(aiTreatmentCanaryOperationIsCurrent(4, null)).toBe(false);
  });

  it("describes the plan-ready local boundary by source and replacement state", () => {
    expect(aiTreatmentPlanReadyLead("local-companion", false)).toContain(
      "Gemini returned a plan that passed local validation",
    );
    expect(aiTreatmentPlanReadyLead("imported", false)).toContain(
      "Importing did not contact Gemini",
    );
    expect(aiTreatmentPlanReadyLead("local-companion", true)).toContain(
      "any earlier canary no longer applies",
    );
  });

  it("offers a strictly local request revision only for companion plans", () => {
    expect(aiTreatmentCanReviseRequest("local-companion")).toBe(true);
    expect(aiTreatmentCanReviseRequest("imported")).toBe(false);
    expect(aiTreatmentCanReviseRequest(null)).toBe(false);
    expect(AI_TREATMENT_REVISE_REQUEST_FEEDBACK).toBe(
      "Draft restored. Update the request, then review the exact previews and confirm fresh consent before sending again.",
    );
    expect(AI_TREATMENT_REVISE_REQUEST_BOUNDARY).toBe(
      "Revise Request stayed local. It sent nothing, ran no canary, and changed neither the editor, Library, nor Jobs.",
    );
    expect(AI_TREATMENT_PREVIOUS_ATTEMPT_ACTIVITY_COPY).toBe(
      "This plan was discarded. Nothing ran locally.",
    );
    expect(
      aiTreatmentIsReviseRequestNotice(AI_TREATMENT_REVISE_REQUEST_FEEDBACK),
    ).toBe(true);
    expect(aiTreatmentIsReviseRequestNotice("Confirm fresh consent.")).toBe(
      false,
    );
    expect(aiTreatmentGoalDescribedBy(false, true)).toBe(
      "ai-treatment-revise-request-status",
    );
    expect(aiTreatmentGoalDescribedBy(true, true)).toBe(
      "ai-treatment-goal-safety ai-treatment-revise-request-status",
    );
    expect(aiTreatmentGoalDescribedBy(false, false)).toBeUndefined();
    expect(aiTreatmentShouldFocusStageHeading(true)).toBe(false);
    expect(aiTreatmentShouldFocusStageHeading(false)).toBe(true);
    expect(AI_TREATMENT_REVIEW_DECISION_QUESTION).toBe(
      "Does this plan match the requested result, constraints, and step order?",
    );
    expect(AI_TREATMENT_REVIEW_DECISION_BOUNDARY).toBe(
      "Review the complete treatment steps above. Running one disposable canary is a separate local action; it does not contact Gemini, approve the plan, or queue the rollout.",
    );
    expect(aiTreatmentReviewDecisionQuestion("project-intent-handoff")).toBe(
      "Does this replayable-batch boundary match the treatment steps shown here?",
    );
    expect(
      aiTreatmentReviewDecisionBoundary("project-intent-handoff"),
    ).toContain("planning-only reads");
    expect(aiTreatmentProjectIntentHandoffReset()).toEqual({
      previousAttemptActivity: false,
    });
    const compose = {
      consent: false,
      consentNotice: null,
      desired: null,
      goal: "",
      initialRepresentativeTargetId: "first",
      initialSelectedTargetIds: ["first", "second"],
      mode: "goal" as const,
      original: null,
      planningProfile: "fast" as const,
      preparedPreview: null,
      previousAttemptActivity: false,
      representativeTargetId: "first",
      selectedTargetIds: ["first", "second"],
      teachingProjectRefs: { originalRefId: null, desiredRefId: null },
    };
    expect(aiTreatmentProjectIntentHandoffHasDirtyCompose(compose)).toBe(false);
    expect(
      aiTreatmentProjectIntentHandoffHasDirtyCompose({
        ...compose,
        selectedTargetIds: ["first"],
      }),
    ).toBe(true);
    expect(
      aiTreatmentProjectIntentHandoffHasDirtyCompose({
        ...compose,
        representativeTargetId: "second",
      }),
    ).toBe(true);
    expect(
      aiTreatmentProjectIntentHandoffHasDirtyCompose({
        ...compose,
        mode: "example",
      }),
    ).toBe(true);
    expect(
      aiTreatmentProjectIntentHandoffHasDirtyCompose({
        ...compose,
        planningProfile: "reasoning",
      }),
    ).toBe(true);
  });

  it("ignores a slower example or plan file read after a newer selection starts", () => {
    expect(aiTreatmentFileReadOperationIsCurrent(4, 4)).toBe(true);
    expect(aiTreatmentFileReadOperationIsCurrent(4, 5)).toBe(false);
  });

  it("requires fresh provider consent when any disclosed planning payload or role changes", () => {
    expect(aiTreatmentConsentRequiresReconfirmation("planning-profile")).toBe(
      true,
    );
    expect(
      aiTreatmentConsentRequiresReconfirmation("representative-target"),
    ).toBe(true);
    expect(aiTreatmentConsentRequiresReconfirmation("example-content")).toBe(
      true,
    );
    expect(aiTreatmentConsentRequiresReconfirmation("mode")).toBe(true);
    expect(aiTreatmentConsentRequiresReconfirmation("goal")).toBe(true);
  });

  it("keeps Planning Preview + Canary on a selected eligible target and deterministically resets it", () => {
    expect(
      aiTreatmentRepresentativeTargetSelection(
        ["one", "two"],
        ["one", "two", "three"],
        "two",
      ),
    ).toBe("two");
    expect(
      aiTreatmentRepresentativeTargetSelection(
        ["one"],
        ["one", "two", "three"],
        "two",
      ),
    ).toBe("one");
    expect(
      aiTreatmentRepresentativeTargetSelection(["two"], ["one", "two"], null),
    ).toBe("two");
    expect(
      aiTreatmentRepresentativeTargetSelection([], ["one", "two"], "one"),
    ).toBeNull();
  });

  it("keeps legacy thumbnail-less targets batch-eligible while requiring a separate local planning preview", () => {
    expect(aiTreatmentPlanningPreviewIsAvailable(null)).toBe(false);
    expect(aiTreatmentPlanningPreviewIsAvailable(undefined)).toBe(false);
    expect(
      aiTreatmentPlanningPreviewIsAvailable("data:image/png;base64,AA=="),
    ).toBe(true);
    expect(
      aiTreatmentPlanningPreviewIsAvailable("https://example.test/private.png"),
    ).toBe(false);
    expect(
      aiTreatmentPlanningPreviewIsAvailable("data:image/svg+xml;base64,AA=="),
    ).toBe(false);
    // Selection remains stable even when its legacy ref has no thumbnail; the
    // UI marks it unavailable for preview and lets the user choose a viable row.
    expect(
      aiTreatmentRepresentativeTargetSelection(
        ["legacy", "previewable"],
        ["legacy", "previewable"],
        "legacy",
      ),
    ).toBe("legacy");
    expect(
      aiTreatmentRepresentativeTargetSelection(
        ["legacy", "previewable"],
        ["legacy", "previewable"],
        "previewable",
      ),
    ).toBe("previewable");
  });

  it("toggles selected targets in stable eligible order without retaining stale membership", () => {
    expect(
      aiTreatmentToggledSelectedTargets(["one", "three"], "two", [
        "one",
        "two",
        "three",
      ]),
    ).toEqual(["one", "two", "three"]);
    expect(
      aiTreatmentToggledSelectedTargets(["one", "two", "three"], "two", [
        "one",
        "two",
        "three",
      ]),
    ).toEqual(["one", "three"]);
    expect(
      aiTreatmentToggledSelectedTargets(["one", "missing"], "one", [
        "one",
        "two",
        "three",
      ]),
    ).toEqual([]);
  });

  it("keeps project teaching roles distinct and removes them from every rollout candidate in project order", () => {
    expect(
      aiTreatmentNormalizedTeachingProjectRefs(
        { originalRefId: "two", desiredRefId: "two" },
        ["one", "two", "three"],
      ),
    ).toEqual({ originalRefId: "two", desiredRefId: null });
    expect(
      aiTreatmentNormalizedTeachingProjectRefs(
        { originalRefId: "missing", desiredRefId: "three" },
        ["one", "two", "three"],
      ),
    ).toEqual({ originalRefId: null, desiredRefId: "three" });
    const teaching = aiTreatmentProjectTeachingRefIds(
      { originalRefId: "three", desiredRefId: "one" },
      ["one", "two", "three", "four"],
    );
    expect(teaching).toEqual(["one", "three"]);
    expect(
      aiTreatmentRolloutTargetIds(
        ["one", "two", "three", "four"],
        ["one", "two", "three"],
        teaching,
      ),
    ).toEqual(["two"]);
    // Uploaded examples do not carry project refs, so they leave the batch intact.
    expect(
      aiTreatmentRolloutTargetIds(["one", "two"], ["one", "two"], []),
    ).toEqual(["one", "two"]);
    expect(
      aiTreatmentRepresentativeTargetSelection(
        ["two"],
        ["one", "two", "three"],
        "one",
      ),
    ).toBe("two");
  });

  it("keeps local teaching review titles useful without changing generic provider labels", () => {
    expect(
      aiTreatmentProjectTeachingReviewCopy("original", "before-studio.png"),
    ).toEqual({
      alt: "Teaching example original: before-studio.png",
      caption: "Original · before-studio.png",
    });
    expect(
      aiTreatmentProjectTeachingReviewCopy("desired", "after-studio.png"),
    ).toEqual({
      alt: "Teaching example desired result: after-studio.png",
      caption: "Desired Result · after-studio.png",
    });
    expect(AI_TREATMENT_COMPANION_IMAGE_LABELS).toEqual({
      original: "Original example",
      desired: "Desired result example",
      target: "Planning target",
    });
  });

  it("maps only the structured safe-replay gap to actionable recipe guidance", () => {
    expect(aiTreatmentIsCapabilityGap({ code: "capability-gap" })).toBe(true);
    expect(aiTreatmentIsCapabilityGap({ code: "provider-error" })).toBe(false);
    expect(aiTreatmentIsCapabilityGap(new Error("capability-gap"))).toBe(false);
    expect(aiTreatmentCapabilityGapGuidance()).toContain(
      "target, selection, or UI-sensitive tools outside safe project replay",
    );
    expect(aiTreatmentCapabilityGapGuidance()).toContain(
      "safe whole-image treatment that may combine one audited Vivid, Matte Fade, or Sepia look, optional resize, and fixed text",
    );
  });

  it("offers selected targets to the human-only local region lane without replacing existing routes", () => {
    expect(aiTreatmentWorkspaceSource).toContain(
      "No Before/After images are required.",
    );
    expect(aiTreatmentWorkspaceSource).toContain("Photos to Process");
    expect(aiTreatmentWorkspaceSource).toContain("Test Photo");
    expect(aiTreatmentWorkspaceSource).toContain("Test one photo locally");
    expect(aiTreatmentWorkspaceSource).toContain(
      "aiTreatmentPlanningQualitySummary(selectedPlanningProfile)",
    );
    expect(aiTreatmentWorkspaceSource).toContain("!composeNextStepIsDedicated");
    expect(aiTreatmentWorkspaceSource).toContain("Return to Project");
    expect(aiTreatmentWorkspaceSource).toContain("focus-ring flex min-h-11");
    expect(aiTreatmentWorkspaceSource).not.toMatch(
      /<details[^>]*\bopen\b[^>]*>[\s\S]*Planning Quality/,
    );
    expect(aiTreatmentWorkspaceSource).toContain("Mark Regions Locally");
    expect(aiTreatmentWorkspaceSource).toContain(
      "selectedDocumentRefIds={rolloutTargetIds}",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "onStateChange={onLocalCleanupStateChange}",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "Low-resolution planning-grid coordinates are planning-only, not authoritative",
    );
    expect(aiTreatmentWorkspaceSource).toContain("Revise Goal");
    expect(aiTreatmentWorkspaceSource).toContain(
      "Use a Whole-Image Recipe Instead",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "capabilityGapCanTryDetailedPlan",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "capabilityGapPresentation.isRegional",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "bg-primary px-4 text-[12px] font-medium text-app",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "Local read access at test/run",
    );
  });

  it("opens the local regional lane with an inert reviewed-goal carryover only for strict suggestions", () => {
    expect(
      inspectLocalSpatialTreatmentPreflight("Remove the wire."),
    ).toMatchObject({
      recommendation: "suggest-treatment",
      suggestedTreatment: "content-aware-fill",
      title: "Content-Aware Fill May Fit",
    });
    expect(
      inspectLocalSpatialTreatmentPreflight("Redact the license plate."),
    ).toMatchObject({
      recommendation: "suggest-treatment",
      suggestedTreatment: "opaque-cover",
      title: "Opaque Cover May Fit",
    });
    expect(
      inspectLocalSpatialTreatmentPreflight(
        "Remove the wire and redact the plate.",
      ),
    ).toMatchObject({
      recommendation: "review-without-suggestion",
      suggestedTreatment: null,
      title: "Choose a Local Treatment",
    });
    expect(inspectLocalSpatialTreatmentPreflight("Blur faces.")).toMatchObject({
      recommendation: "suggest-treatment",
      suggestedTreatment: "regional-gaussian-blur",
      title: "Regional Blur May Fit",
      message:
        "Regional Blur is cosmetic only, not secure redaction: details may remain recognizable or recoverable. Review the marked region and choose a local treatment before previewing. This suggestion does not select or run a treatment.",
    });
    expect(aiTreatmentWorkspaceSource).toContain(
      "inspectLocalSpatialTreatmentPreflight",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "() => inspectLocalSpatialTreatmentPreflight(goal)",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      'localSpatialTreatmentPreflight.recommendation !== "none"',
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "{localSpatialTreatmentPreflight.title}",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "{localSpatialTreatmentPreflight.message}",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "localSpatialTreatmentPreflight.suggestedTreatment",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      'id="ai-treatment-local-region-preflight-open"',
    );
    expect(aiTreatmentWorkspaceSource).toMatch(
      /openLocalRegionCleanup\(\s*localSpatialTreatmentPreflight\.suggestedTreatment\s*,?\s*\)/,
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "openLocalRegionCleanup(null)",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "advisoryTreatment={localRegionCleanupAdvisory}",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "initialRegionSuggestionQuery={localRegionCleanupInitialSuggestionQuery}",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "reviewedLocalGoal={localRegionCleanupReviewedGoal}",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "initialAgentLocalRegionHandoff?.reviewedGoal ?? null",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "setLocalRegionCleanupReviewedGoal(null);",
    );
    expect(aiTreatmentWorkspaceSource).toContain("reviewedGoalCarryoverQuery(");
    expect(aiTreatmentWorkspaceSource).toContain(
      'localSpatialTreatmentPreflight.recommendation === "suggest-treatment"',
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "setLocalRegionCleanupInitialSuggestionQuery(null);",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "selectedDocumentRefIds={rolloutTargetIds}",
    );
    expect(aiTreatmentWorkspaceSource).not.toContain(
      "localSpatialTreatmentPreflight.reason",
    );
    expect(aiTreatmentWorkspaceSource).not.toMatch(
      /localSpatialTreatmentPreflight\.message[^}]*goal/,
    );
    expect(aiTreatmentWorkspaceSource).not.toContain(
      "advisoryTreatment={goal}",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "setLocalRegionCleanupAdvisory(null);",
    );
    expect(aiTreatmentWorkspaceSource).toContain("Choose a Regional Treatment");
    expect(aiTreatmentWorkspaceSource).toContain(
      "planning-only, not authoritative for a local region",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "Content-Aware Fill, Opaque Cover, or Regional Blur locally before previewing.",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "Regional Blur is cosmetic only, not secure redaction",
    );
  });

  it("consumes Project Intent handoffs once through a fresh local review boundary", () => {
    expect(aiTreatmentWorkspaceSource).toContain(
      "importProjectIntentTreatmentHandoffToAiTreatmentPlan",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "consumedProjectIntentHandoffIdsRef.current.has(handoff.id)",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "Start a Fresh AI Treatment Review?",
    );
    expect(aiTreatmentWorkspaceSource).toContain("Keep Current Review");
    expect(aiTreatmentWorkspaceSource).toContain("Project Intent Handoff");
    expect(aiTreatmentWorkspaceSource).toContain("Fresh Canary Required");
    expect(aiTreatmentWorkspaceSource).toContain(
      'planSource !== "project-intent-handoff" && Boolean(planningReceiptText())',
    );
    expect(aiTreatmentWorkspaceSource).not.toContain(
      "projectIntentHandoffMeta.goal",
    );
    expect(
      aiTreatmentWorkspaceSource.indexOf(
        "const preflight = prepareAiTreatmentPlanComparisonSnapshot(",
      ),
    ).toBeLessThan(
      aiTreatmentWorkspaceSource.indexOf(
        "clearComparisonSession();",
        aiTreatmentWorkspaceSource.indexOf("const applyProjectIntentHandoff"),
      ),
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      'settleProjectIntentHandoff(handoff.id, "unavailable")',
    );
  });

  it("keeps Project Mission local, project-ordered, and outside the provider path until normal planning consent", () => {
    expect(
      aiTreatmentProjectMissionTargetIds(
        ["three", "one", "missing"],
        ["one", "two", "three"],
      ),
    ).toEqual(["one", "three"]);
    expect(
      aiTreatmentProjectMissionMatchSetAfterLocalEdit({
        criteriaFingerprint: "project-target-criteria-v1:0000000000000000",
        locallyModified: false,
      }),
    ).toEqual({
      criteriaFingerprint: "project-target-criteria-v1:0000000000000000",
      locallyModified: true,
    });
    expect(aiTreatmentProjectMissionMatchSetAfterLocalEdit(null)).toBeNull();
    const frozenMatchSet = {
      criteriaFingerprint: "project-target-criteria-v1:0000000000000000",
      locallyModified: false,
    } as const;
    const missionHandoff = {
      criteriaFingerprint: frozenMatchSet.criteriaFingerprint,
    } as ProjectMissionHandoff;
    expect(
      aiTreatmentProjectMissionScopeIsFrozen(missionHandoff, frozenMatchSet),
    ).toBe(true);
    expect(
      aiTreatmentProjectMissionScopeIsFrozen(
        missionHandoff,
        aiTreatmentProjectMissionMatchSetAfterLocalEdit(frozenMatchSet),
      ),
    ).toBe(false);
    expect(aiTreatmentProjectMissionScopeIsFrozen(null, frozenMatchSet)).toBe(
      false,
    );
    expect(
      aiTreatmentProjectMissionHasMaterialChange(
        {
          goal: " Warm portraits ",
          representativeTargetId: "one",
          targetIds: ["one", "two"],
        },
        {
          goal: "Warm portraits",
          representativeTargetId: "one",
          selectedTargetIds: ["one", "two"],
        },
      ),
    ).toBe(false);
    expect(
      aiTreatmentProjectMissionHasMaterialChange(
        {
          goal: "Warm portraits",
          representativeTargetId: "one",
          targetIds: ["one", "two"],
        },
        {
          goal: "Warm portraits",
          representativeTargetId: "two",
          selectedTargetIds: ["one", "two"],
        },
      ),
    ).toBe(true);
    expect(aiTreatmentWorkspaceSource).toContain("Batch Treatment");
    expect(aiTreatmentWorkspaceSource).toContain("Start Batch Treatment");
    expect(aiTreatmentWorkspaceSource).toContain(
      "Choose photos by local rules, then let Gemini plan one reviewed",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "Matching stays in this Library project—not a watched folder—and",
    );
    expect(aiTreatmentWorkspaceSource).toContain("Edit Scope");
    expect(aiTreatmentWorkspaceSource).toContain(
      "This exact target set and test photo are frozen.",
    );
    expect(aiTreatmentWorkspaceSource).toContain("<BatchTreatmentJourney");
    expect(aiTreatmentWorkspaceSource).toContain(
      'stage === "canary-running" || stage === "review" ? "test" : "plan"',
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "aiTreatmentProjectMissionScopeIsFrozen(",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "if (projectMissionScopeFrozen) return;",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "disabled={projectMissionScopeFrozen}",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "Current Library project only—not a watched folder.",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "onConfirm={confirmProjectMission}",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "setProjectMissionOpen(false);",
    );
    expect(aiTreatmentWorkspaceSource).toContain('setMode("goal");');
    expect(aiTreatmentWorkspaceSource).toContain("setGoal(handoff.goal);");
    expect(aiTreatmentWorkspaceSource).toContain("setSelected(targetIds);");
    expect(aiTreatmentWorkspaceSource).toContain(
      "setRepresentativeTargetId(representativeId);",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "setTeachingProjectRefs({ originalRefId: null, desiredRefId: null });",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "initialHandoff={projectMissionDraft}",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "showCriteriaPlanner={isDevelopment}",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "onPlanningChange={setProjectMissionCriteriaPlanning}",
    );
    const developmentChooseScreen = aiTreatmentWorkspaceSource.slice(
      aiTreatmentWorkspaceSource.indexOf('if (stage === "choose")'),
      aiTreatmentWorkspaceSource.indexOf("Need a broader plan?"),
    );
    expect(
      developmentChooseScreen.indexOf("Start Batch Treatment"),
    ).toBeLessThan(
      developmentChooseScreen.indexOf("Match a Before &amp; After"),
    );
    expect(
      developmentChooseScreen.indexOf("Start Batch Treatment"),
    ).toBeLessThan(developmentChooseScreen.indexOf("Import Gemini Plan JSON"));
    expect(aiTreatmentWorkspaceSource).toContain(
      "const [projectMissionCriteriaPlanning, setProjectMissionCriteriaPlanning]",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "aiTreatmentProjectMissionScopeForHandoff",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "projectMissionScope ?? undefined",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "...(projectMissionScope ? { projectMissionScope } : {})",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "setProjectMissionDraft(null);",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      'stage === "planning" || projectMissionCriteriaPlanning',
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "return () => onPlanningChange?.(false);",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "projectMissionMatchSetHeadingRef",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "markProjectMissionLocallyModified();",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "projectMissionReturnTargetRef.current = returnTarget",
    );
    expect(aiTreatmentWorkspaceSource).toContain('openProjectMission("entry")');
    expect(aiTreatmentWorkspaceSource).toContain(
      'openProjectMission("review")',
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "ref={projectMissionReviewButtonRef}",
    );
    expect(aiTreatmentWorkspaceSource).not.toContain("projectMissionReturnRef");
    expect(aiTreatmentWorkspaceSource).toContain(
      "projectMissionReturnFocusRequest",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "const outerFrame = window.requestAnimationFrame",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "innerFrame = window.requestAnimationFrame",
    );
    expect(aiTreatmentWorkspaceSource).toContain(
      "setProjectMissionReturnFocusRequest((current) => current + 1)",
    );
    const missionStart = aiTreatmentWorkspaceSource.indexOf(
      "const openProjectMission =",
    );
    const missionEnd = aiTreatmentWorkspaceSource.indexOf(
      "const confirmProjectMission =",
      missionStart,
    );
    const missionOpenSource = aiTreatmentWorkspaceSource.slice(
      missionStart,
      missionEnd,
    );
    expect(missionOpenSource).not.toContain("setConsent(false);");
    expect(missionOpenSource).not.toContain("invalidatePreparedPreview();");
    expect(missionOpenSource).not.toContain("invalidate();");
    expect(missionOpenSource).not.toContain("fetch(");
    expect(missionOpenSource).not.toContain("runPlanning");
  });

  it("carries only an untouched, current local Mission scope through canary and approval", () => {
    const documents: LibraryProject["documents"] = [
      {
        id: "library-doc-ref-first-test",
        title: "First.png",
        width: 1200,
        height: 800,
        layerCount: 1,
        thumbnail: "data:image/png;base64,AA==",
        source: { kind: "snapshot", tileDocumentId: "tile-first" },
        addedAt: 1,
        flag: "pick",
      },
      {
        id: "library-doc-ref-second-test",
        title: "Second.png",
        width: 1200,
        height: 800,
        layerCount: 1,
        thumbnail: "data:image/png;base64,AA==",
        source: { kind: "snapshot", tileDocumentId: "tile-second" },
        addedAt: 2,
        flag: "pick",
      },
    ];
    const project: LibraryProject = {
      id: "project",
      name: "Project",
      createdAt: 1,
      updatedAt: 1,
      documents,
    };
    const criteria = {
      match: "all" as const,
      predicates: [
        {
          field: "flag" as const,
          operator: "eq" as const,
          value: "pick" as const,
        },
      ],
      order: "project-order" as const,
      take: null,
    };
    const scope = createProjectMissionScopeV1(
      criteria,
      "library-doc-ref-first-test",
      documents,
    );
    const handoff: ProjectMissionHandoff = {
      goal: "Local cleanup",
      scope,
      criteria: scope.criteria,
      selectedTargetIds: scope.documentRefIds,
      representativeTargetId: scope.representativeDocumentRefId,
      criteriaFingerprint: scope.criteriaFingerprint,
      counts: {
        candidate: 2,
        eligible: 2,
        matched: 2,
        selected: 2,
        overflow: 0,
        unavailable: 0,
        missingThumbnail: 0,
      },
    };
    const input = {
      artifactTargetIds: scope.documentRefIds,
      canaryDocumentRefId: scope.representativeDocumentRefId,
      handoff,
      matchSet: {
        criteriaFingerprint: fingerprintProjectTargetCriteriaV1(scope.criteria),
        locallyModified: false,
      },
      planSource: "local-companion" as const,
      project,
      representativeTargetId: scope.representativeDocumentRefId,
      rolloutTargetIds: scope.documentRefIds,
      teachingProjectRefIds: [],
    };
    const approved = aiTreatmentProjectMissionScopeForHandoff(input);
    expect(approved).toEqual(scope);
    expect(approved).not.toBe(scope);

    // Target changes, project teaching, or a replacement canary are deliberate
    // UI divergence: omit correlation rather than carrying stale scope.
    expect(
      aiTreatmentProjectMissionScopeForHandoff({
        ...input,
        artifactTargetIds: [scope.documentRefIds[0]],
      }),
    ).toBeNull();
    expect(
      aiTreatmentProjectMissionScopeForHandoff({
        ...input,
        teachingProjectRefIds: [scope.documentRefIds[0]],
      }),
    ).toBeNull();
    expect(
      aiTreatmentProjectMissionScopeForHandoff({
        ...input,
        canaryDocumentRefId: scope.documentRefIds[1],
      }),
    ).toBeNull();
    expect(() =>
      aiTreatmentProjectMissionScopeForHandoff({
        ...input,
        project: {
          ...project,
          documents: project.documents.map((document) =>
            document.id === scope.documentRefIds[0]
              ? { ...document, flag: "reject" as const }
              : document,
          ),
        },
      }),
    ).toThrow(/no longer matches/);
  });

  it("omits Mission scope after representative, imported, intent, or missing-Mission divergence", () => {
    const project = {
      id: "project",
      name: "Project",
      createdAt: 1,
      updatedAt: 1,
      documents: [
        {
          id: "library-doc-ref-first-test",
          title: "First.png",
          width: 1200,
          height: 800,
          layerCount: 1,
          thumbnail: "data:image/png;base64,AA==",
          source: { kind: "snapshot" as const, tileDocumentId: "tile-first" },
          addedAt: 1,
          flag: "pick" as const,
        },
      ],
    } satisfies LibraryProject;
    const scope = createProjectMissionScopeV1(
      {
        match: "all",
        predicates: [{ field: "flag", operator: "eq", value: "pick" }],
        order: "project-order",
        take: null,
      },
      "library-doc-ref-first-test",
      project.documents,
    );
    const handoff: ProjectMissionHandoff = {
      goal: "Local cleanup",
      scope,
      criteria: scope.criteria,
      selectedTargetIds: scope.documentRefIds,
      representativeTargetId: scope.representativeDocumentRefId,
      criteriaFingerprint: scope.criteriaFingerprint,
      counts: {
        candidate: 1,
        eligible: 1,
        matched: 1,
        selected: 1,
        overflow: 0,
        unavailable: 0,
        missingThumbnail: 0,
      },
    };
    const input = {
      artifactTargetIds: scope.documentRefIds,
      handoff,
      matchSet: {
        criteriaFingerprint: scope.criteriaFingerprint,
        locallyModified: false,
      },
      planSource: "local-companion" as const,
      project,
      representativeTargetId: scope.representativeDocumentRefId,
      rolloutTargetIds: scope.documentRefIds,
      teachingProjectRefIds: [],
    };
    expect(
      aiTreatmentProjectMissionScopeForHandoff({
        ...input,
        representativeTargetId: null,
      }),
    ).toBeNull();
    expect(
      aiTreatmentProjectMissionScopeForHandoff({
        ...input,
        planSource: "imported",
      }),
    ).toBeNull();
    expect(
      aiTreatmentProjectMissionScopeForHandoff({
        ...input,
        planSource: "project-intent-handoff",
      }),
    ).toBeNull();
    expect(
      aiTreatmentProjectMissionScopeForHandoff({ ...input, handoff: null }),
    ).toBeNull();
  });
});
