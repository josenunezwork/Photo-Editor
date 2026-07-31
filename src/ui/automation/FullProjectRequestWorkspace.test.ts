import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  fullProjectRequestActivityLabel,
  fullProjectRequestCanLeave,
  fullProjectRequestCompanionStatusIsCurrent,
  fullProjectRequestAvailableProfiles,
  fullProjectRequestDisclosureIsReady,
  fullProjectRequestErrorMessage,
  fullProjectRequestInvalidation,
  fullProjectRequestImportIsCurrent,
  fullProjectRequestPreviewIsCurrent,
  fullProjectRequestPlanningBlocked,
  fullProjectRequestPlanningFailureCopy,
  fullProjectRequestShouldPollCompanion,
  fullProjectRequestTransferAfterPlanningFailure,
  fullProjectRequestTreatmentHandoffActionIsCurrent,
  fullProjectRequestTreatmentHandoffEligible,
  fullProjectRequestTreatmentHandoffSourceLabel,
  fullProjectRequestTreatmentHandoffProposalSplit,
  fullProjectRequestTreatmentHandoffProgressLabel,
  fullProjectRequestTreatmentHandoffPreparationFailureCopy,
  fullProjectRequestReturnFocusTarget,
  fullProjectRequestReviewerNoteByteLength,
  fullProjectRequestReviewerSessionIsCurrent,
  fullProjectRequestReviewSummaryActionIsCurrent,
  fullProjectRequestReviewSummaryEditToken,
  fullProjectRequestSafeReviewSummary,
  PROJECT_INTENT_REVIEWER_ANNOTATIONS_BOUNDARY,
  PROJECT_INTENT_REVIEWER_NEXT_UNAVAILABLE_COPY,
  PROJECT_INTENT_TREATMENT_HANDOFF_ANNOTATIONS_EXCLUSION,
  PROJECT_INTENT_REVIEWER_NOTE_RECOVERY_COPY,
  fullProjectRequestReviewerNoteRecoveryCopy,
  fullProjectRequestReviewerNextScrollBehavior,
  fullProjectRequestComparisonIsCurrent,
  fullProjectRequestComparisonReviewReferencesLabel,
  fullProjectRequestRevisionSeed,
  fullProjectRequestRevisionRecoveryCopy,
  fullProjectRequestCandidateReviewUnavailableCopy,
  fullProjectRequestCandidateReviewCopyFailureCopy,
  fullProjectRequestCandidateReviewCanonicalJson,
  fullProjectRequestCandidateReviewCopyIsCurrent,
  fullProjectRequestCandidateReviewCopySuccessCopy,
  fullProjectRequestCandidateReviewDownloadFailureCopy,
  fullProjectRequestCandidateReviewDownloadSuccessCopy,
  fullProjectRequestComparisonSummaryFailureCopy,
  fullProjectRequestComparisonSummarySuccessCopy,
  fullProjectRequestComparisonSummaryUnavailableCopy,
  fullProjectRequestRevisionBaselineSourceLabel,
  PROJECT_INTENT_REVISION_BASELINE_COPY,
  PROJECT_INTENT_CANDIDATE_REVIEW_FILENAME,
  PROJECT_INTENT_PLAN_COMPARISON_SUMMARY_FILENAME,
  PROJECT_INTENT_TREATMENT_HANDOFF_FILENAME,
  FULL_PROJECT_REQUEST_REMOTE_DATA_DISCLOSURE_ID,
  FULL_PROJECT_REQUEST_VISUAL_ANALYSIS_THRESHOLD,
  fullProjectRequestConsentDescribedBy,
  fullProjectRequestProjectAnalysisCounts,
  fullProjectRequestProjectAnalysisInvalidates,
  fullProjectRequestProjectAnalysisPreviewIsCurrent,
  fullProjectRequestVisualMode,
} from "./FullProjectRequestWorkspace";
import { AI_TREATMENT_REMOTE_DATA_DISCLOSURE } from "./AiTreatmentWorkspace";
import {
  localPlanningFailure,
  localPlanningFailureErrorFromJsonWire,
} from "@/lib/automation/localPlanningFailure";
import {
  projectIntentPlanningContextForProject,
  validateProjectIntentPlanForProject,
} from "./projectIntentPlanningModel";
import {
  createProjectIntentPlanV1,
  projectIntentToolClassification,
  serializeProjectIntentPlanV1,
} from "@/lib/automation/projectIntentPlan";
import type { LibraryProject } from "@/lib/library/types";
import { createProjectIntentReviewerSession } from "./projectIntentReviewerDecisions";
import {
  prepareProjectIntentPlanComparisonDraft,
  validateProjectIntentPlanReplacementDraft,
} from "./projectIntentPlanComparisonModel";

const project = {
  id: "project-1",
  updatedAt: 10,
  documents: [
    {
      id: "first",
      title: "first.png",
      addedAt: 1,
      revisionAtAdd: 1,
      width: 100,
      height: 100,
      layerCount: 1,
      thumbnail: null,
      source: { kind: "snapshot", tileDocumentId: "first" },
    },
    {
      id: "second",
      title: "second.png",
      addedAt: 1,
      revisionAtAdd: 2,
      width: 100,
      height: 100,
      layerCount: 1,
      thumbnail: null,
      source: { kind: "snapshot", tileDocumentId: "second" },
    },
  ],
} as unknown as Pick<LibraryProject, "id" | "updatedAt" | "documents">;

describe("FullProjectRequestWorkspace planning-only invariants", () => {
  it("uses reviewed adaptive project analysis only at the large-project threshold", () => {
    expect(FULL_PROJECT_REQUEST_VISUAL_ANALYSIS_THRESHOLD).toBe(13);
    expect(fullProjectRequestVisualMode(12)).toBe("representative");
    expect(fullProjectRequestVisualMode(13)).toBe("project-analysis");
    expect(
      fullProjectRequestProjectAnalysisCounts({
        previewableSelectedTargetCount: 100,
        selectedTargetCount: 100,
        visibleSampleCount: 88,
      }),
    ).toEqual({ included: 72, omitted: 28, selected: 100 });
  });

  it("invalidates every reviewed visual-analysis input and fences stale local renders", () => {
    for (const change of [
      "goal",
      "profile",
      "membership",
      "representative",
      "thumbnail",
      "mode",
      "tokens",
      "details",
    ] as const)
      expect(fullProjectRequestProjectAnalysisInvalidates(change)).toBe(true);
    expect(
      fullProjectRequestProjectAnalysisPreviewIsCurrent(
        4,
        4,
        "current",
        "current",
      ),
    ).toBe(true);
    expect(
      fullProjectRequestProjectAnalysisPreviewIsCurrent(
        4,
        5,
        "current",
        "current",
      ),
    ).toBe(false);
    expect(
      fullProjectRequestProjectAnalysisPreviewIsCurrent(4, 4, "old", "current"),
    ).toBe(false);
  });

  it("keeps Project Analysis in two explicit consent states with no automatic detail follow-up", () => {
    const source = readFileSync(
      resolve(__dirname, "FullProjectRequestWorkspace.tsx"),
      "utf8",
    );
    expect(source).toContain("phase: projectAnalysisPhase");
    expect(source).toContain('setProjectAnalysisPhase("reviewed-details")');
    expect(source).toContain(
      "Detail Review Required. Review the exact detail views",
    );
    expect(source).toContain("No automatic retry will run.");
    expect(source).toContain("PROJECT_VISUAL_ANALYSIS_MAX_CANDIDATES");
    expect(source).toContain("PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_REVEALS");
    expect(source).toContain("Show Local Sample Roster");
    expect(source).toContain("Adaptive Project Analysis");
    expect(source).toContain("Show What Gemini Sees");
    expect(source.match(/requestProjectAnalysisCompanionPlan\(/g)).toHaveLength(
      1,
    );
    expect(source.replace(/\s+/g, " ")).toContain(
      "not a watched folder or an all-project scan",
    );
    expect(source).toContain("requestProjectAnalysisCompanionPlan");
  });

  it("resets an escalated Project Analysis to exact overview sheets and retains sent-state disclosure", () => {
    const source = readFileSync(
      resolve(__dirname, "FullProjectRequestWorkspace.tsx"),
      "utf8",
    );
    expect(source).toContain(
      "renderProjectVisualAnalysisBundle(\n          projectAnalysisSelection,\n          { detailTokens: [] },",
    );
    expect(source).toContain("setConsentedProjectAnalysisPhase(null);");
    expect(source).toContain("{visualPreviewReady ? (");
    expect(source).toContain(
      "The exact project analysis sheets are prepared locally and have not been sent.",
    );
    expect(source).toContain(
      "The prior request was sent or may have been sent. GIMPshop Web cannot retract content already sent to Google",
    );
  });

  it("does not construct a representative request when the large-project analysis branch has no representative preview", () => {
    const source = readFileSync(
      resolve(__dirname, "FullProjectRequestWorkspace.tsx"),
      "utf8",
    );
    const analysisBranch = source.indexOf('visualMode === "project-analysis"');
    const legacyRequest = source.indexOf("const legacyRequest");
    expect(analysisBranch).toBeGreaterThan(-1);
    expect(legacyRequest).toBeGreaterThan(analysisBranch);
    expect(source.slice(analysisBranch, legacyRequest)).not.toContain(
      "preview.dataUrl",
    );
    expect(source.slice(analysisBranch, legacyRequest)).not.toContain(
      "preview!.dataUrl",
    );
  });

  it("gives the explicit excluded-items return focus priority over generic handoff restoration", () => {
    expect(
      fullProjectRequestReturnFocusTarget({
        excludedItemsRequested: true,
        hasHandoff: true,
        returnedFromInactive: true,
      }),
    ).toBe("review-lanes");
    expect(
      fullProjectRequestReturnFocusTarget({
        excludedItemsRequested: false,
        hasHandoff: true,
        returnedFromInactive: true,
      }),
    ).toBe("handoff");
    expect(
      fullProjectRequestReturnFocusTarget({
        excludedItemsRequested: false,
        hasHandoff: true,
        returnedFromInactive: false,
      }),
    ).toBeNull();
  });

  it("offers only a locally revalidated replayable-batch review handoff", () => {
    const source = readFileSync(
      resolve(__dirname, "FullProjectRequestWorkspace.tsx"),
      "utf8",
    );
    expect(source).toContain("onReviewInAiTreatment?: (canonicalText: string)");
    expect(source).toContain(
      "validateProjectIntentTreatmentHandoffReviewDraft(",
    );
    expect(source).toContain("Review in AI Treatment");
    expect(source).toContain("? treatmentHandoffReviewRef.current");
    expect(source).toContain('reviewInAiTreatmentOutcome === "kept"');
    expect(source).toContain("Project Intent treatment import is unavailable.");
    expect(source).toContain('id="full-project-review-lanes-title"');
    expect(source).toContain("focusReviewLanesRequest");
    expect(source).toMatch(
      /Only the replayable batch transfers to a fresh AI Treatment\s+review\./,
    );
    expect(source.replace(/\s+/g, " ")).toContain(
      "Nothing is sent, run, approved, or queued.",
    );
  });

  it("describes each provider consent with the visible data disclosure in DOM order", () => {
    expect(fullProjectRequestConsentDescribedBy(false)).toBe(
      FULL_PROJECT_REQUEST_REMOTE_DATA_DISCLOSURE_ID,
    );
    expect(fullProjectRequestConsentDescribedBy(true)).toBe(
      `full-project-goal-safety ${FULL_PROJECT_REQUEST_REMOTE_DATA_DISCLOSURE_ID}`,
    );
    expect(AI_TREATMENT_REMOTE_DATA_DISCLOSURE).toBe(
      "GIMPshop Web does not persist raw provider material locally. Google project logging, retention, account terms, and abuse monitoring remain outside app control. On unpaid quota, content may be used to improve Google products, so do not send sensitive imagery.",
    );
  });

  it("renders one shared disclosure immediately before the active consent surface", () => {
    const source = readFileSync(
      resolve(__dirname, "FullProjectRequestWorkspace.tsx"),
      "utf8",
    );
    expect(source.match(/AI_TREATMENT_REMOTE_DATA_DISCLOSURE/g)).toHaveLength(
      2,
    );
    expect(
      source.match(/id=\{FULL_PROJECT_REQUEST_REMOTE_DATA_DISCLOSURE_ID\}/g),
    ).toHaveLength(1);
    expect(source).toContain(
      `id={FULL_PROJECT_REQUEST_REMOTE_DATA_DISCLOSURE_ID}`,
    );
    expect(source).toContain(
      "aria-describedby={fullProjectRequestConsentDescribedBy(\n                    !goalSafety.safe,\n                  )}",
    );
    expect(source.indexOf("AI_TREATMENT_REMOTE_DATA_DISCLOSURE}")).toBeLessThan(
      source.indexOf("aria-describedby={fullProjectRequestConsentDescribedBy("),
    );
  });

  it("only starts automatic companion polling while its retained surface is active", () => {
    expect(fullProjectRequestShouldPollCompanion(true)).toBe(true);
    expect(fullProjectRequestShouldPollCompanion(false)).toBe(false);
  });

  it("rejects an earlier status response after Back, inactive fencing, and a newer activation", () => {
    const requestA = 2;
    const inactiveFence = 3;
    const requestB = 5;
    expect(
      fullProjectRequestCompanionStatusIsCurrent(requestA, inactiveFence),
    ).toBe(false);
    expect(fullProjectRequestCompanionStatusIsCurrent(requestA, requestB)).toBe(
      false,
    );
    expect(fullProjectRequestCompanionStatusIsCurrent(requestB, requestB)).toBe(
      true,
    );
  });

  it("uses closed recovery copy and does not infer provider dispatch from a code alone", () => {
    const proven = localPlanningFailureErrorFromJsonWire({
      code: "busy",
      providerDispatch: "not-started",
      ready: true,
    });
    expect(proven).not.toBeNull();
    expect(fullProjectRequestPlanningFailureCopy(proven!)).toContain(
      "This attempt did not contact Gemini.",
    );
    expect(
      fullProjectRequestPlanningFailureCopy(
        localPlanningFailure("rate-limited"),
      ),
    ).toContain("sent or may have been sent");
    expect(
      fullProjectRequestPlanningFailureCopy(localPlanningFailure("cancelled")),
    ).toContain("No automatic retry will run.");
    expect(
      fullProjectRequestTransferAfterPlanningFailure("local-only", proven!),
    ).toBe("local-only");
    expect(
      fullProjectRequestTransferAfterPlanningFailure(
        "local-only",
        localPlanningFailure("rate-limited"),
      ),
    ).toBe("sent-or-may-have-been-sent");
    expect(
      fullProjectRequestTransferAfterPlanningFailure(
        "sent-or-may-have-been-sent",
        proven!,
      ),
    ).toBe("sent-or-may-have-been-sent");
  });
  it("preserves the local preview but renews consent when membership changes the target count", () => {
    expect(fullProjectRequestInvalidation("membership")).toEqual({
      consent: true,
      plan: true,
      preview: false,
    });
    expect(fullProjectRequestInvalidation("goal")).toEqual({
      consent: true,
      plan: true,
      preview: false,
    });
    expect(fullProjectRequestInvalidation("profile")).toEqual({
      consent: true,
      plan: true,
      preview: false,
    });
    expect(fullProjectRequestInvalidation("representative")).toEqual({
      consent: true,
      plan: true,
      preview: true,
    });
    expect(fullProjectRequestInvalidation("thumbnail")).toEqual({
      consent: true,
      plan: true,
      preview: true,
    });
  });

  it("advertises only the route roles received in safe companion status metadata", () => {
    expect(
      fullProjectRequestAvailableProfiles({
        fast: { model: "gemini-3.5-flash-lite" },
      }),
    ).toEqual(["fast"]);
    expect(
      fullProjectRequestAvailableProfiles({
        reasoning: { model: "gemini-3.6-flash" },
      }),
    ).toEqual(["reasoning"]);
    expect(fullProjectRequestAvailableProfiles(undefined)).toEqual([]);
  });

  it("captures ordered targets and rejects stale project versions on import", () => {
    const context = projectIntentPlanningContextForProject(
      project,
      ["second", "first"],
      "first",
    );
    expect(context.targets.map((target) => target.id)).toEqual([
      "first",
      "second",
    ]);
    const plan = createProjectIntentPlanV1({
      capabilityGaps: [
        {
          id: "gap-1",
          capability: "Human review is required before any future execution.",
        },
      ],
      oneOffActions: [],
      project: context.project,
      representativeTargetId: "first",
      targets: [...context.targets],
    });
    expect(validateProjectIntentPlanForProject(project, plan)).toEqual([]);
    expect(
      validateProjectIntentPlanForProject({ ...project, updatedAt: 11 }, plan),
    ).toContain("This project changed after this intent plan was created.");
  });

  it("fences a late local preview when either operation or reviewed inputs change", () => {
    expect(
      fullProjectRequestPreviewIsCurrent(4, 4, "goal-a|first", "goal-a|first"),
    ).toBe(true);
    expect(
      fullProjectRequestPreviewIsCurrent(4, 5, "goal-a|first", "goal-a|first"),
    ).toBe(false);
    expect(
      fullProjectRequestPreviewIsCurrent(
        4,
        4,
        "representative-a",
        "representative-b",
      ),
    ).toBe(false);
    expect(
      fullProjectRequestPreviewIsCurrent(
        4,
        4,
        "representative-a",
        "representative-a",
      ),
    ).toBe(true);
  });

  it("fences controlled late imports after a second import, a generated plan, or a review edit", () => {
    const firstImport = 41;
    expect(fullProjectRequestImportIsCurrent(firstImport, 41)).toBe(true);
    expect(fullProjectRequestImportIsCurrent(firstImport, 42)).toBe(false); // second import
    expect(fullProjectRequestImportIsCurrent(firstImport, 43)).toBe(false); // generated-plan request
    expect(fullProjectRequestImportIsCurrent(firstImport, 44)).toBe(false); // goal/profile/project/selection revision
  });

  it("keeps Back unavailable until an active request is explicitly canceled", () => {
    expect(fullProjectRequestCanLeave(true)).toBe(false);
    expect(fullProjectRequestCanLeave(false)).toBe(true);
  });

  it("keeps consent disabled until the current disclosure snapshot has every frozen part", () => {
    expect(
      fullProjectRequestDisclosureIsReady(null, "current", 2, 2, true),
    ).toBe(false);
    expect(
      fullProjectRequestDisclosureIsReady("older", "current", 2, 2, true),
    ).toBe(false);
    expect(
      fullProjectRequestDisclosureIsReady("current", "current", 0, 2, true),
    ).toBe(false);
    expect(
      fullProjectRequestDisclosureIsReady("current", "current", 2, 0, true),
    ).toBe(false);
    expect(
      fullProjectRequestDisclosureIsReady("current", "current", 2, 2, false),
    ).toBe(false);
    expect(
      fullProjectRequestDisclosureIsReady("current", "current", 2, 2, true),
    ).toBe(true);
  });

  it("uses one complete blocked predicate for both consent and stale-preview states", () => {
    const ready = {
      companionReady: true,
      consent: true,
      consentedProfileCurrent: true,
      disclosureReady: true,
      goal: "Plan this.",
      previewCurrent: true,
      representativeReady: true,
      selectedProfileAvailable: true,
    };
    expect(fullProjectRequestPlanningBlocked(ready)).toBe(false);
    expect(
      fullProjectRequestPlanningBlocked({ ...ready, consent: false }),
    ).toBe(true);
    expect(
      fullProjectRequestPlanningBlocked({
        ...ready,
        consentedProfileCurrent: false,
      }),
    ).toBe(true);
    expect(
      fullProjectRequestPlanningBlocked({ ...ready, previewCurrent: false }),
    ).toBe(true);
    expect(
      fullProjectRequestPlanningBlocked({
        ...ready,
        selectedProfileAvailable: false,
      }),
    ).toBe(true);
  });

  it("keeps failed planning activity safe and uses planning-only error language", () => {
    expect(fullProjectRequestActivityLabel("correction")).toBe(
      "Safe contract correction requested",
    );
    expect(fullProjectRequestActivityLabel("failed")).toBe(
      "Planning stopped safely",
    );
    expect(
      fullProjectRequestErrorMessage(
        Object.assign(new Error("treatment replay message"), {
          code: "invalid-plan",
        }),
      ),
    ).toBe(
      "Local AI returned a proposal that did not match the safe planning contract.",
    );
  });

  it("only exposes the review-only treatment handoff for a bound replayable batch", () => {
    const context = projectIntentPlanningContextForProject(
      project,
      ["first", "second"],
      "first",
    );
    const noBatch = createProjectIntentPlanV1({
      capabilityGaps: [
        { id: "manual", capability: "Manual review remains required." },
      ],
      oneOffActions: [],
      project: context.project,
      representativeTargetId: "first",
      targets: [...context.targets],
    });
    expect(
      fullProjectRequestTreatmentHandoffEligible(project, noBatch, {
        kind: "imported-plan",
      }),
    ).toBe(false);
    expect(
      fullProjectRequestTreatmentHandoffEligible(project, null, null),
    ).toBe(false);
  });

  it("keeps batch-shaped plans outside the AI Treatment v3 intersection review-only", () => {
    const context = projectIntentPlanningContextForProject(
      project,
      ["first", "second"],
      "first",
    );
    const outsideIntersection = createProjectIntentPlanV1({
      capabilityGaps: [],
      oneOffActions: [],
      project: context.project,
      representativeTargetId: "first",
      replayableBatch: {
        classification: projectIntentToolClassification(
          "gimpshop.run_project_batch",
        ),
        lookPresetSnapshots: [],
        recipe: {
          description:
            "A valid planning recipe that is not treatment compatible.",
          id: "preview-export",
          loop: "product-cleanup",
          name: "Preview export",
          steps: [
            { type: "apply-photo-action", action: "denoise" },
            {
              type: "export",
              export: { fileSuffix: "preview", format: "png" },
            },
          ],
          tags: ["preview"],
        },
      },
      targets: [...context.targets],
    });
    expect(
      fullProjectRequestTreatmentHandoffEligible(project, outsideIntersection, {
        kind: "imported-plan",
      }),
    ).toBe(false);
  });

  it("uses one action token to reject stale local handoff completions", () => {
    expect(fullProjectRequestTreatmentHandoffActionIsCurrent(7, 7)).toBe(true);
    expect(fullProjectRequestTreatmentHandoffActionIsCurrent(7, 8)).toBe(false);
  });

  it("uses the fixed portable AI Treatment handoff filename", () => {
    expect(PROJECT_INTENT_TREATMENT_HANDOFF_FILENAME).toBe(
      "gimpshop-project-intent-treatment-handoff.json",
    );
  });

  it("keeps local and imported handoff origin labels explicitly unverified", () => {
    const draft = {
      binding: {
        origin: "generated-locally",
        projectId: "project-1",
        projectUpdatedAt: 10,
        sourcePlanFingerprint: "plan",
      },
      canonicalText: "{}",
      laneCounts: {
        canaryRequired: true,
        capabilityGaps: 0,
        oneOffActions: 0,
        planningOnlyReads: 0,
        replayableBatches: 1,
      },
      sourceOrigin: "local-companion-unverified",
    } as const;
    expect(fullProjectRequestTreatmentHandoffSourceLabel(draft)).toBe(
      "Local companion proposal · Unverified",
    );
    expect(
      fullProjectRequestTreatmentHandoffSourceLabel({
        ...draft,
        binding: { ...draft.binding, origin: "imported-plan" },
        sourceOrigin: "imported-unverified",
      }),
    ).toBe("Imported plan · Unverified");
  });

  it("splits proposal counts only when each bound lane count matches", () => {
    expect(fullProjectRequestTreatmentHandoffProposalSplit(1, 1, 1, 1)).toEqual(
      { oneTimeProposalCount: 1, planningOnlyProposalCount: 1 },
    );
    expect(
      fullProjectRequestTreatmentHandoffProposalSplit(1, 1, 2, 0),
    ).toBeNull();
    expect(
      fullProjectRequestTreatmentHandoffProposalSplit(1, 2, 2, 1),
    ).toBeNull();
    expect(
      fullProjectRequestTreatmentHandoffProposalSplit(-1, 2, 1, 2),
    ).toBeNull();
  });

  it("announces only fixed local progress while a treatment handoff action is pending", () => {
    expect(fullProjectRequestTreatmentHandoffProgressLabel("preparing")).toBe(
      "Preparing the AI Treatment handoff locally…",
    );
    expect(fullProjectRequestTreatmentHandoffProgressLabel("copying")).toBe(
      "Copying the AI Treatment handoff locally…",
    );
    expect(fullProjectRequestTreatmentHandoffProgressLabel("downloading")).toBe(
      "Preparing the AI Treatment handoff download locally…",
    );
    expect(fullProjectRequestTreatmentHandoffProgressLabel(null)).toBeNull();
  });

  it("gives fixed non-echo recovery copy when local handoff preparation is no longer eligible", () => {
    expect(fullProjectRequestTreatmentHandoffPreparationFailureCopy()).toBe(
      "This Project Intent plan no longer matches the current local AI Treatment handoff boundary. Nothing was changed or sent. Keep the Project Intent Plan or review the current project and replayable batch.",
    );
  });

  it("keeps reviewer session bindings local, byte-aware, and fenced by a monotonic summary action", () => {
    const context = projectIntentPlanningContextForProject(
      project,
      ["first", "second"],
      "first",
    );
    const artifact = createProjectIntentPlanV1({
      capabilityGaps: [
        { id: "gap", capability: "Local review remains required." },
      ],
      oneOffActions: [],
      project: context.project,
      representativeTargetId: "first",
      targets: [...context.targets],
    });
    const session = createProjectIntentReviewerSession(artifact, {
      kind: "imported-plan",
    });
    expect(
      fullProjectRequestReviewerSessionIsCurrent(session, artifact, {
        kind: "imported-plan",
      }),
    ).toBe(true);
    expect(
      fullProjectRequestReviewerSessionIsCurrent(session, artifact, {
        kind: "generated-locally",
        requestedOutcome: "local",
      }),
    ).toBe(false);
    expect(fullProjectRequestReviewerNoteByteLength("é")).toBe(2);
    expect(fullProjectRequestReviewSummaryActionIsCurrent(4, 4)).toBe(true);
    expect(fullProjectRequestReviewSummaryActionIsCurrent(4, 5)).toBe(false);
    expect(fullProjectRequestReviewSummaryEditToken(4)).toBe(5);
  });

  it("fails closed for a canonical plan mismatch or an unknown reviewer session", () => {
    const context = projectIntentPlanningContextForProject(
      project,
      ["first", "second"],
      "first",
    );
    const artifact = createProjectIntentPlanV1({
      capabilityGaps: [
        { id: "gap", capability: "Local review remains required." },
      ],
      oneOffActions: [],
      project: context.project,
      representativeTargetId: "first",
      targets: [...context.targets],
    });
    const session = createProjectIntentReviewerSession(artifact, {
      kind: "imported-plan",
    })!;
    const changed = createProjectIntentPlanV1({
      capabilityGaps: [{ id: "gap", capability: "Changed local review." }],
      oneOffActions: [],
      project: context.project,
      representativeTargetId: "first",
      targets: [...context.targets],
    });
    expect(
      fullProjectRequestReviewerSessionIsCurrent(session, changed, {
        kind: "imported-plan",
      }),
    ).toBe(false);
    expect(
      fullProjectRequestSafeReviewSummary(
        changed,
        { kind: "imported-plan" },
        session,
      ),
    ).toBeNull();
    const forged = { ...session } as unknown as typeof session;
    expect(
      fullProjectRequestReviewerSessionIsCurrent(forged, artifact, {
        kind: "imported-plan",
      }),
    ).toBe(false);
    expect(
      fullProjectRequestSafeReviewSummary(
        artifact,
        { kind: "imported-plan" },
        forged,
      ),
    ).toBeNull();
  });

  it("uses the fixed advisory boundary and explicitly excludes annotations from the handoff", () => {
    expect(PROJECT_INTENT_REVIEWER_ANNOTATIONS_BOUNDARY).toBe(
      "Reviewer annotations stay in this local review. “Agree” is not approval, does not change the plan, and cannot run a canary, queue Jobs, or authorize execution.",
    );
    expect(PROJECT_INTENT_TREATMENT_HANDOFF_ANNOTATIONS_EXCLUSION).toBe(
      "Reviewer annotations are not included.",
    );
  });

  it("appends actionable fixed recovery guidance without echoing a rejected reviewer note", () => {
    expect(PROJECT_INTENT_REVIEWER_NOTE_RECOVERY_COPY).toBe(
      "Use no more than 256 UTF-8 bytes and remove credentials, opaque encoded payloads, or unsafe control formatting.",
    );
    expect(
      fullProjectRequestReviewerNoteRecoveryCopy(
        "Note was not saved because it did not meet the local safety policy.",
      ),
    ).toBe(
      "Note was not saved because it did not meet the local safety policy. Use no more than 256 UTF-8 bytes and remove credentials, opaque encoded payloads, or unsafe control formatting.",
    );
  });

  it("fences an older staged comparison when a newer candidate or clearing boundary arrives", () => {
    expect(fullProjectRequestComparisonIsCurrent(11, 11)).toBe(true);
    expect(fullProjectRequestComparisonIsCurrent(11, 12)).toBe(false);
    expect(fullProjectRequestComparisonIsCurrent(11, 13)).toBe(false);
  });

  it("labels ID-only comparison changes without exposing local reference values", () => {
    expect(fullProjectRequestComparisonReviewReferencesLabel(true)).toBe(
      "Local review references changed",
    );
    expect(fullProjectRequestComparisonReviewReferencesLabel(false)).toBe(
      "Local review references unchanged",
    );
  });

  it("seeds retained revision targets and only generated requested outcomes", () => {
    const context = projectIntentPlanningContextForProject(
      project,
      ["first", "second"],
      "first",
    );
    const artifact = createProjectIntentPlanV1({
      capabilityGaps: [{ id: "gap", capability: "Review." }],
      oneOffActions: [],
      project: context.project,
      representativeTargetId: "first",
      targets: [...context.targets],
    });
    expect(
      fullProjectRequestRevisionSeed(artifact, {
        kind: "generated-locally",
        requestedOutcome: "Revise locally.",
      }),
    ).toEqual({
      goal: "Revise locally.",
      representativeId: "first",
      selectedIds: ["first", "second"],
    });
    expect(
      fullProjectRequestRevisionSeed(artifact, { kind: "imported-plan" }).goal,
    ).toBe("");
  });

  it("uses fixed revision recovery copy requiring a fresh preview and consent", () => {
    const copy = fullProjectRequestRevisionRecoveryCopy(
      localPlanningFailure("cancelled"),
    );
    expect(copy).toContain(
      "The revision preview was cleared. Prepare a fresh revision preview and confirm fresh consent before another attempt.",
    );
    expect(copy).toContain(
      "The request was sent or may have been sent and cannot be retracted.",
    );
    expect(copy).toContain("No automatic retry will run.");
    expect(copy).not.toContain("unchanged");
  });

  it("keeps the missing reviewer-next target recovery local and non-identifying", () => {
    expect(PROJECT_INTENT_REVIEWER_NEXT_UNAVAILABLE_COPY).toBe(
      "The next unreviewed item is unavailable in this local review.",
    );
  });

  it("uses automatic scrolling when the reviewer requests reduced motion", () => {
    expect(fullProjectRequestReviewerNextScrollBehavior(true)).toBe("auto");
    expect(fullProjectRequestReviewerNextScrollBehavior(false)).toBe("smooth");
  });

  it("keeps candidate review download naming and stale recovery copy fixed and source-neutral", () => {
    expect(PROJECT_INTENT_CANDIDATE_REVIEW_FILENAME).toBe(
      "gimpshop-project-intent-candidate.json",
    );
    expect(fullProjectRequestCandidateReviewUnavailableCopy()).toBe(
      "This local candidate review is no longer current. The current plan was kept; stage a fresh candidate to review it.",
    );
  });

  it("uses fixed local candidate JSON copy feedback and fences stale clipboard completion", () => {
    expect(fullProjectRequestCandidateReviewCopySuccessCopy()).toBe(
      "Candidate JSON copied locally.",
    );
    expect(fullProjectRequestCandidateReviewCopyFailureCopy()).toBe(
      "The candidate JSON could not be copied. The current plan and local candidate review remain unchanged.",
    );
    expect(fullProjectRequestCandidateReviewCopyIsCurrent(7, 7)).toBe(true);
    expect(fullProjectRequestCandidateReviewCopyIsCurrent(7, 8)).toBe(false);
  });

  it("uses one canonical candidate JSON serialization for disclosure, download, and clipboard handoff", () => {
    const context = projectIntentPlanningContextForProject(
      project,
      ["first"],
      "first",
    );
    const candidate = createProjectIntentPlanV1({
      capabilityGaps: [{ id: "gap", capability: "Review locally." }],
      oneOffActions: [],
      project: context.project,
      representativeTargetId: "first",
      targets: [...context.targets],
    });
    expect(fullProjectRequestCandidateReviewCanonicalJson(candidate)).toBe(
      serializeProjectIntentPlanV1(candidate),
    );
  });

  it("uses honest retained-baseline provenance and fixed candidate download recovery", () => {
    expect(
      fullProjectRequestRevisionBaselineSourceLabel({
        kind: "generated-locally",
        requestedOutcome: "Local review.",
      }),
    ).toBe("Local Companion Proposal");
    expect(
      fullProjectRequestRevisionBaselineSourceLabel({ kind: "imported-plan" }),
    ).toBe("Imported Plan");
    expect(PROJECT_INTENT_REVISION_BASELINE_COPY).toBe(
      "The retained current comparison baseline is stored locally, unverified, and not approved. A revision is staged only for comparison; opening it sends nothing and a fresh preview and consent are required before any companion request.",
    );
    expect(fullProjectRequestCandidateReviewDownloadFailureCopy()).toBe(
      "The candidate JSON could not be downloaded. The current plan and local candidate review remain unchanged.",
    );
    expect(fullProjectRequestCandidateReviewDownloadSuccessCopy()).toBe(
      "Candidate JSON download started locally.",
    );
  });

  it("uses fixed privacy-safe comparison-summary handoff filenames and feedback", () => {
    expect(PROJECT_INTENT_PLAN_COMPARISON_SUMMARY_FILENAME).toBe(
      "gimpshop-project-plan-comparison.md",
    );
    expect(fullProjectRequestComparisonSummarySuccessCopy("copying")).toBe(
      "Comparison summary copied locally.",
    );
    expect(fullProjectRequestComparisonSummarySuccessCopy("downloading")).toBe(
      "Comparison summary download started locally.",
    );
    expect(fullProjectRequestComparisonSummaryFailureCopy("copying")).toBe(
      "The comparison summary could not be copied. The current plan and candidate comparison remain unchanged.",
    );
    expect(fullProjectRequestComparisonSummaryFailureCopy("downloading")).toBe(
      "The comparison summary could not be downloaded. The current plan and candidate comparison remain unchanged.",
    );
    expect(fullProjectRequestComparisonSummaryUnavailableCopy()).toBe(
      "This local comparison is no longer current. The current plan was kept; stage a fresh candidate to compare it.",
    );
  });

  it("validates the exact current comparison without replacing the retained baseline", () => {
    const context = projectIntentPlanningContextForProject(
      project,
      ["first", "second"],
      "first",
    );
    const current = createProjectIntentPlanV1({
      capabilityGaps: [{ id: "current", capability: "Current review." }],
      oneOffActions: [],
      project: context.project,
      representativeTargetId: "first",
      targets: [...context.targets],
    });
    const candidate = createProjectIntentPlanV1({
      capabilityGaps: [{ id: "candidate", capability: "Candidate review." }],
      oneOffActions: [],
      project: context.project,
      representativeTargetId: "first",
      targets: [...context.targets],
    });
    const draft = prepareProjectIntentPlanComparisonDraft({
      project,
      current,
      currentOrigin: { kind: "imported-plan" },
      candidate,
      candidateOrigin: { kind: "imported-plan" },
    }).draft;
    const baselineFingerprint = current.planFingerprint;
    const validation = validateProjectIntentPlanReplacementDraft(draft, {
      project,
      current,
      currentOrigin: { kind: "imported-plan" },
      candidate,
      candidateOrigin: { kind: "imported-plan" },
    });
    expect(validation.candidate).toEqual(candidate);
    expect(current.planFingerprint).toBe(baselineFingerprint);
    expect(
      validateProjectIntentPlanReplacementDraft(draft, {
        project: { ...project, updatedAt: 11 },
        current,
        currentOrigin: { kind: "imported-plan" },
        candidate,
        candidateOrigin: { kind: "imported-plan" },
      }).candidate,
    ).toBeNull();
  });

  it("preserves the model-validated generated origin outcome while imported replacement stays kind-only", () => {
    const context = projectIntentPlanningContextForProject(
      project,
      ["first", "second"],
      "first",
    );
    const current = createProjectIntentPlanV1({
      capabilityGaps: [{ id: "current", capability: "Current review." }],
      oneOffActions: [],
      project: context.project,
      representativeTargetId: "first",
      targets: [...context.targets],
    });
    const candidate = createProjectIntentPlanV1({
      capabilityGaps: [{ id: "candidate", capability: "Candidate review." }],
      oneOffActions: [
        {
          id: "candidate-action",
          toolName: "gimpshop.apply_recipe",
          arguments: {},
          classification: projectIntentToolClassification(
            "gimpshop.apply_recipe",
          ),
        },
      ],
      project: context.project,
      representativeTargetId: "first",
      targets: [...context.targets],
    });
    const generated = {
      kind: "generated-locally" as const,
      requestedOutcome: "Keep this requested outcome.",
    };
    const prepared = prepareProjectIntentPlanComparisonDraft({
      project,
      current,
      currentOrigin: { kind: "imported-plan" },
      candidate,
      candidateOrigin: generated,
    });
    const generatedValidation = validateProjectIntentPlanReplacementDraft(
      prepared.draft,
      {
        project,
        current,
        currentOrigin: { kind: "imported-plan" },
        candidate,
        candidateOrigin: generated,
      },
    );
    expect(generatedValidation.origin).toEqual(generated);
    const importedPrepared = prepareProjectIntentPlanComparisonDraft({
      project,
      current,
      currentOrigin: generated,
      candidate,
      candidateOrigin: { kind: "imported-plan" },
    });
    const importedValidation = validateProjectIntentPlanReplacementDraft(
      importedPrepared.draft,
      {
        project,
        current,
        currentOrigin: generated,
        candidate,
        candidateOrigin: { kind: "imported-plan" },
      },
    );
    expect(importedValidation.origin).toEqual({ kind: "imported-plan" });
  });
});
