import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  PROJECT_AUTOMATION_FULL_PROJECT_BACK_ANNOUNCEMENT,
  PROJECT_AUTOMATION_INITIAL_DESCRIPTION,
  projectAutomationCloseBlocked,
  projectAutomationEntryCopy,
  projectAutomationActivationFocusWorkspace,
  projectAutomationQueuedReceiptPresentation,
  projectAutomationZoomCappedHeight,
  projectAutomationWorkspaceSurface,
  projectAutomationWorkspaceSurfaceProps,
} from "./ProjectAutomationWorkspace";

const projectAutomationWorkspaceSource = readFileSync(
  resolve(import.meta.dirname, "ProjectAutomationWorkspace.tsx"),
  "utf8",
);

describe("projectAutomationCloseBlocked", () => {
  it("keeps a consented AI planning request mounted without blocking idle review", () => {
    expect(
      projectAutomationCloseBlocked({
        aiPlanning: false,
        canaryRunning: false,
        intentPlanning: false,
        running: false,
      }),
    ).toBe(false);
    expect(
      projectAutomationCloseBlocked({
        aiPlanning: true,
        canaryRunning: false,
        intentPlanning: false,
        running: false,
      }),
    ).toBe(true);
  });

  it("keeps the dialog mounted while an in-memory Project Intent handoff is being settled", () => {
    expect(
      projectAutomationCloseBlocked({
        aiPlanning: false,
        canaryRunning: false,
        intentPlanning: false,
        running: false,
        handoffReviewing: true,
      }),
    ).toBe(true);
  });
});

describe("project automation busy close boundary", () => {
  it("points both disabled close actions at a stable status and names the visible recovery action honestly", () => {
    expect(projectAutomationWorkspaceSource).toContain(
      'id="project-automation-close-blocked-status"',
    );
    expect(projectAutomationWorkspaceSource).toContain(
      '"project-automation-close-blocked-status"',
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "Planning is active. Use the visible cancel action before leaving; content already sent cannot be retracted.",
    );
    expect(projectAutomationWorkspaceSource).not.toContain(
      "Use Cancel Planning before leaving",
    );
  });
});

describe("Project Intent local handoff wiring", () => {
  it("retains only a one-shot in-memory envelope and acknowledges the exact id", () => {
    expect(projectAutomationWorkspaceSource).toContain(
      "const [intentTreatmentHandoff, setIntentTreatmentHandoff]",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "activeIntentTreatmentHandoffId.current !== id",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "onProjectIntentTreatmentHandoff={intentTreatmentHandoff}",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "Opening a fresh local AI Treatment review.",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "activeIntentTreatmentHandoffId.current !== null",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "openFullProjectRequest",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "focusIntentReviewLanesRequest",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      'if (outcome === "unavailable") {',
    );
  });
});

describe("project automation entry description", () => {
  it("explains the four initial lanes without claiming an edit or queued job", () => {
    expect(PROJECT_AUTOMATION_INITIAL_DESCRIPTION).toBe(
      "Start a guided Batch Treatment or choose another planning, local-region, or reusable-recipe workflow. Nothing is edited or queued from this screen.",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "Planning-only review. Nothing is edited or queued here.",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "Guided local region treatment review.",
    );
  });
});

describe("project automation entry accessible naming", () => {
  it("keeps Agent Run local-region handoffs named through the destination dialog", () => {
    expect(projectAutomationEntryCopy(true)).toEqual({
      title: "Local Region Review",
      closeLabel: "Close Local Region Review",
      openingAnnouncement:
        "Local Region Review opened. The reviewed goal stays local; no mask, treatment, consent, approval, provider output, or execution authority was transferred.",
    });
    expect(projectAutomationWorkspaceSource).toContain(
      "const entryCopy = projectAutomationEntryCopy(",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "initialAgentLocalRegionHandoff !== null",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      '<Dialog.Title className="truncate text-sm font-semibold">',
    );
    expect(projectAutomationWorkspaceSource).toContain("{entryCopy.title}");
    expect(projectAutomationWorkspaceSource).toContain(
      "aria-label={entryCopy.closeLabel}",
    );
  });

  it("retains the general automation name and announcement outside the Agent Run handoff", () => {
    expect(projectAutomationEntryCopy(false)).toEqual({
      title: "Automate Project",
      closeLabel: "Close project automation",
      openingAnnouncement:
        "Batch Treatment is the primary guided workflow. Freeze a local scope, review a plan, test one photo, then approve new copies.",
    });
  });
});

describe("local cleanup dialog presentation", () => {
  it("does not describe a local cleanup review as a provider or batch operation", () => {
    expect(projectAutomationWorkspaceSource).toContain(
      "Guided local region treatment review. A new PNG download may be requested; nothing is queued, batched, or sent to a provider.",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "Manual treatment and its reviewed result stay local. An optional exact preview and query may be sent only after separate consent; nothing is queued or batched.",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "Manual treatment and its reviewed result stay local. An optional exact preview and query require separate consent; nothing is queued or batched.",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "remotePreviewSuggestionAvailable",
    );
    expect(projectAutomationWorkspaceSource).toContain("remoteSuggestionBusy");
    expect(projectAutomationWorkspaceSource).toContain(
      "The exact preview and query were sent or may have been sent. Keep this workspace open; cancelling cannot retract content.",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "Local region treatment has unexported regions, proposals, or a reviewed result. Closing requires confirmation.",
    );
    expect(projectAutomationWorkspaceSource).toContain("localCleanup.active");
  });
});

describe("projectAutomationZoomCappedHeight", () => {
  it("caps an overflowing CSS-zoomed portal surface to the effective visual viewport", () => {
    expect(
      projectAutomationZoomCappedHeight({
        offsetHeight: 900,
        rectHeight: 1800,
        viewportHeight: 900,
      }),
    ).toBe(450);
  });

  it("caps exact 1.05 zoom when the visual rectangle overflows", () => {
    expect(
      projectAutomationZoomCappedHeight({
        offsetHeight: 900,
        rectHeight: 945,
        viewportHeight: 900,
      }),
    ).toBe(857);
  });

  it("recomputes from natural geometry across a capped resize and zoom reset", () => {
    expect(
      projectAutomationZoomCappedHeight({
        offsetHeight: 900,
        rectHeight: 1800,
        viewportHeight: 900,
      }),
    ).toBe(450);
    expect(
      projectAutomationZoomCappedHeight({
        offsetHeight: 1000,
        rectHeight: 2000,
        viewportHeight: 1000,
      }),
    ).toBe(500);
    expect(
      projectAutomationZoomCappedHeight({
        offsetHeight: 1000,
        rectHeight: 1000,
        viewportHeight: 1000,
      }),
    ).toBeNull();
  });

  it("preserves a surface that already fits instead of enlarging it", () => {
    expect(
      projectAutomationZoomCappedHeight({
        offsetHeight: 860,
        rectHeight: 946,
        viewportHeight: 1000,
      }),
    ).toBeNull();
    expect(
      projectAutomationZoomCappedHeight({
        offsetHeight: 900,
        rectHeight: 900,
        viewportHeight: 900,
      }),
    ).toBeNull();
  });

  it("rejects unusable measurements", () => {
    expect(
      projectAutomationZoomCappedHeight({
        offsetHeight: 0,
        rectHeight: 1800,
        viewportHeight: 900,
      }),
    ).toBeNull();
    expect(
      projectAutomationZoomCappedHeight({
        offsetHeight: 900,
        rectHeight: Number.NaN,
        viewportHeight: 900,
      }),
    ).toBeNull();
    expect(
      projectAutomationZoomCappedHeight({
        offsetHeight: 900,
        rectHeight: 1800,
        viewportHeight: Number.POSITIVE_INFINITY,
      }),
    ).toBeNull();
  });
});

describe("project automation workspace draft lifecycle", () => {
  it("retains both local planning workspaces when moving between AI Treatment and Full Project", () => {
    expect(projectAutomationWorkspaceSurface("ai", "ai")).toBe("visible");
    expect(projectAutomationWorkspaceSurface("ai", "intent")).toBe(
      "retained-hidden",
    );
    expect(projectAutomationWorkspaceSurface("intent", "ai")).toBe(
      "retained-hidden",
    );
    expect(projectAutomationWorkspaceSurface("intent", "intent")).toBe(
      "visible",
    );
    expect(PROJECT_AUTOMATION_FULL_PROJECT_BACK_ANNOUNCEMENT).toBe(
      "Full Project draft and review remain local and retained.",
    );
  });

  it("makes the inactive retained workspace unavailable to accessibility and interaction", () => {
    expect(
      projectAutomationWorkspaceSurfaceProps(
        projectAutomationWorkspaceSurface("intent", "ai"),
      ),
    ).toMatchObject({ "aria-hidden": true, hidden: true, inert: "" });
    expect(
      projectAutomationWorkspaceSurfaceProps(
        projectAutomationWorkspaceSurface("ai", "ai"),
      ),
    ).toMatchObject({ "aria-hidden": false, hidden: false, inert: undefined });
  });

  it("unmounts local planning drafts for generic recipe planning and after queueing", () => {
    for (const stage of ["plan", "queued"] as const) {
      expect(projectAutomationWorkspaceSurface(stage, "ai")).toBe("unmounted");
      expect(projectAutomationWorkspaceSurface(stage, "intent")).toBe(
        "unmounted",
      );
    }
  });

  it("still blocks close while Full Project planning is active", () => {
    expect(
      projectAutomationCloseBlocked({
        aiPlanning: false,
        canaryRunning: false,
        intentPlanning: true,
        running: false,
      }),
    ).toBe(true);
  });

  it("moves focus to the newly active retained workspace without remounting it", () => {
    expect(projectAutomationActivationFocusWorkspace("ai", "intent")).toBe(
      "intent",
    );
    expect(projectAutomationActivationFocusWorkspace("intent", "ai")).toBe(
      "ai",
    );
    expect(projectAutomationActivationFocusWorkspace("ai", "ai")).toBeNull();
    expect(projectAutomationActivationFocusWorkspace("plan", "ai")).toBeNull();
  });
});

describe("queued automation success actions", () => {
  it("prioritizes the parent-owned Jobs view while retaining the local new-treatment reset", () => {
    const planAnotherIndex = projectAutomationWorkspaceSource.indexOf(
      "Plan Another Treatment",
    );
    const viewJobsIndex = projectAutomationWorkspaceSource.indexOf(
      "View Jobs",
      planAnotherIndex,
    );

    expect(planAnotherIndex).toBeGreaterThan(-1);
    expect(viewJobsIndex).toBeGreaterThan(planAnotherIndex);
    expect(projectAutomationWorkspaceSource).toContain(
      "rounded border border-border px-4",
    );
    expect(projectAutomationWorkspaceSource).toContain('setStage("ai");');
    expect(projectAutomationWorkspaceSource).toContain("setReceipt(null);");
    expect(projectAutomationWorkspaceSource).toContain(
      "setEnqueueInvocationId(null);",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "rounded bg-accent px-4 text-[12px] font-medium text-white",
    );
    expect(projectAutomationWorkspaceSource).toContain("onClick={onOpenJobs}");
    expect(
      projectAutomationWorkspaceSource.slice(
        planAnotherIndex,
        viewJobsIndex + "View Jobs".length,
      ),
    ).not.toContain("New Treatment");
  });

  it("embeds only the receipt-keyed read-only current run and names the queued work a Batch Treatment", () => {
    expect(projectAutomationWorkspaceSource).toContain(
      "<AutomationCurrentRun jobId={receipt.jobId} />",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "Batch Treatment Submitted",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "Existing Batch Treatment Found",
    );
    expect(projectAutomationWorkspaceSource).not.toContain(
      "{receipt.dedupeKey}",
    );
    expect(projectAutomationWorkspaceSource).toContain(
      "Internal dedupe and plan-correlation markers stay hidden.",
    );
    expect(projectAutomationWorkspaceSource).toContain("View Jobs");
  });

  it.each([
    "queued",
    "running",
    "paused",
    "interrupted",
    "failed",
    "cancelled",
    "succeeded",
  ] as const)(
    "keeps the immutable receipt truthful when durable %s status later changes",
    (durableStatus) => {
      const presentation = projectAutomationQueuedReceiptPresentation({
        dedupeKey: "internal-dedupe-key",
        durableStatus,
        jobId: "job-1",
        status: "deduped",
      });
      expect(presentation).toMatchObject({
        title: "Existing Batch Treatment Found",
        tone: "neutral",
      });
      expect(presentation.body).toContain("At submission time");
      expect(presentation.body).toContain("current status appears below");
      expect(presentation.next).toContain("authoritative progress");
      expect(presentation.next).not.toContain("will verify source permission");
    },
  );

  it("keeps a newly created receipt distinct from a deduped durable status", () => {
    expect(
      projectAutomationQueuedReceiptPresentation({
        dedupeKey: "internal-dedupe-key",
        durableStatus: "queued",
        jobId: "job-1",
        status: "created",
      }),
    ).toMatchObject({
      title: "Batch Treatment Submitted",
      tone: "positive",
    });
  });
});
