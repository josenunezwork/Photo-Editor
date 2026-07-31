import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import type { AutomationJobRecord } from "@/lib/automation/jobs";

import {
  AUTOMATION_JOBS_DIALOG_ANNOUNCEMENT_MS,
  AUTOMATION_JOBS_EMPTY_COPY,
  automationJobResumeAvailability,
  automationJobResumeHandoff,
  automationJobsFocusCandidates,
  automationJobsFocusTarget,
  automationJobsHealthActionLabel,
  automationJobsMayFocusAfterRefresh,
  automationJobCancelCopy,
  automationJobReviewAcknowledgement,
  automationJobsDialogFooter,
  automationJobsDialogHealthPresentation,
  automationJobsRefreshFeedback,
  automationJobsVisibleRefreshFeedback,
  refreshAutomationJobsWithoutUnhandledRejection,
} from "./AutomationJobsDialog";
import { automationJobsHealth } from "./automationJobsHealth";

const dialogSource = readFileSync(
  new URL("./AutomationJobsDialog.tsx", import.meta.url),
  "utf8",
);
const viewModelSource = readFileSync(
  new URL("./automationJobsViewModel.ts", import.meta.url),
  "utf8",
);

describe("Mission Scope Jobs disclosure contract", () => {
  it("keeps potentially reversible scope fingerprints out of the rendered disclosure and exposes its collapsed affordance", () => {
    expect(dialogSource).not.toContain("presentation.fingerprint");
    expect(dialogSource).not.toContain(
      "Criteria fingerprint (correlation-only)",
    );
    expect(dialogSource).not.toContain("job.dedupeKey}</dd>");
    expect(dialogSource).toContain("technicalCorrelation.hidden");
    expect(dialogSource).toContain("automationJobDisplayName(job)");
    expect(dialogSource).toContain("Local correlation is retained");
    expect(dialogSource).toContain("criteria can contain private metadata.");
    expect(viewModelSource).toContain(
      "Internal correlation hidden for Mission provenance.",
    );
    expect(viewModelSource).toContain(
      "job.plan.projectMissionScope !== undefined",
    );
    expect(dialogSource).toMatch(/<ChevronRight\s+aria-hidden="true"/u);
    expect(dialogSource).toContain("group-open:rotate-90");
    expect(dialogSource).toContain("min-h-11");
  });

  it("uses one dialog-local Library read per opening before it claims Mission provenance is current", () => {
    expect(dialogSource).toContain(
      'import { loadProjectsStrict } from "@/lib/library/libraryDb";',
    );
    expect(dialogSource.match(/loadProjectsStrict\(\)/gu)).toHaveLength(1);
    expect(dialogSource).toContain('setScopeRevalidationStatus("checking")');
    expect(dialogSource).toContain('setScopeRevalidationStatus("ready")');
    expect(dialogSource).toContain('setScopeRevalidationStatus("failed")');
    expect(dialogSource).toContain("Batch Treatment Scope · Checking…");
    expect(dialogSource).toContain(
      "Loading local Library metadata before revalidating this frozen scope.",
    );
    expect(dialogSource).toContain(
      "Loaded Library revalidation: current as of this Jobs opening.",
    );
    expect(dialogSource).toContain("scopeProjects={scopeProjects}");
    expect(dialogSource).toContain("scopeRevalidationStatus={");
    expect(
      dialogSource.match(/\bscopeRevalidationStatus\b/gu)?.length,
    ).toBeGreaterThan(3);
  });
});

describe("Automation Jobs dialog announcements", () => {
  it("expires one-off focus handoffs so the atomic durable-count summary can resume", () => {
    expect(AUTOMATION_JOBS_DIALOG_ANNOUNCEMENT_MS).toBe(2000);
    expect(dialogSource).toContain(
      "current === dialogAnnouncement ? null : current",
    );
    expect(dialogSource).toContain(
      "}, AUTOMATION_JOBS_DIALOG_ANNOUNCEMENT_MS);",
    );
  });
});

function queuedProjectBatch(
  batchSummary: AutomationJobRecord["batchSummary"],
): Pick<AutomationJobRecord, "status" | "plan" | "batchSummary"> {
  return {
    status: "queued",
    batchSummary,
    plan: {
      schemaVersion: 1,
      kind: "project-batch-v1",
      recipeId: "recipe",
      recipeVersion: "1",
      recipeSnapshot: {
        id: "recipe",
        name: "Recipe",
        description: "Recipe",
        loop: "social-variants",
        tags: [],
        steps: [],
      },
      target: { kind: "project", projectId: "project" },
      parameters: {},
      attachments: [],
      steps: [],
    },
  };
}

describe("automationJobCancelCopy", () => {
  it("describes an untouched queued batch as not started", () => {
    expect(
      automationJobCancelCopy(
        queuedProjectBatch({
          total: 3,
          completed: 0,
          processed: 0,
          skipped: 0,
          exported: 0,
          nextOrdinal: 0,
          activeOrdinal: null,
          activeTimeMs: null,
          resumeSafety: "safe",
        }),
      ),
    ).toMatchObject({
      title: "Cancel Queued Batch?",
      body: "This queued batch will not start. No target work or browser download requests have begun. Prior browser download requests cannot be retracted. Confirm any requested files were saved.",
      cancelLabel: "Keep Queued",
    });
  });

  it("does not overstate saved browser downloads when a resumed batch returns to the queue", () => {
    expect(
      automationJobCancelCopy(
        queuedProjectBatch({
          total: 3,
          completed: 1,
          processed: 1,
          skipped: 0,
          exported: 1,
          nextOrdinal: 1,
          activeOrdinal: null,
          activeTimeMs: null,
          resumeSafety: "safe",
        }),
      ),
    ).toMatchObject({
      title: "Cancel Remaining Batch?",
      body: "The remaining targets will not start. Prior browser download requests cannot be retracted. Confirm any requested files were saved.",
      cancelLabel: "Keep Remaining Batch",
    });
  });

  it.each(["running", "paused", "interrupted"] as const)(
    "keeps %s cancellation truthful about earlier browser requests",
    (status) => {
      const copy = automationJobCancelCopy({
        ...queuedProjectBatch({
          total: 3,
          completed: 1,
          processed: 1,
          skipped: 0,
          exported: 1,
          nextOrdinal: 1,
          activeOrdinal: status === "running" ? 1 : null,
          activeTimeMs: null,
          resumeSafety: "safe",
        }),
        status,
      });

      expect(copy?.body).toContain(
        "Prior browser download requests cannot be retracted. Confirm any requested files were saved.",
      );
      expect(copy?.body).not.toMatch(
        /completed downloads remain available|downloads are not undone|does not undo completed downloads/i,
      );
    },
  );
});

describe("automationJobReviewAcknowledgement", () => {
  it("uses the authoritative returned status rather than the stale attention-row status", () => {
    // Another tab can terminalize a paused/interrupted row before this tab's
    // acknowledgement transaction commits. The returned record is durable;
    // the rendered row is only an old snapshot and must not choose Saved.
    const staleRenderedStatus: AutomationJobRecord["status"] = "interrupted";
    const authoritativeReturnedStatus: AutomationJobRecord["status"] =
      "cancelled";

    expect(staleRenderedStatus).toBe("interrupted");
    expect(
      automationJobReviewAcknowledgement({
        status: authoritativeReturnedStatus,
      }),
    ).toEqual({
      announcement: "Alert acknowledged. The job moved to History.",
      destination: "history",
    });
  });

  it("keeps acknowledged operational work in Saved", () => {
    expect(automationJobReviewAcknowledgement({ status: "paused" })).toEqual({
      announcement: "Alert acknowledged. The saved job remains operational.",
      destination: "saved",
    });
  });
});

describe("automationJobResumeAvailability", () => {
  it("disables Resume only for the known-unavailable runner in this tab", () => {
    expect(
      automationJobResumeAvailability({
        capability: { available: false, reason: "web-locks-rejected" },
        latestPumpFailure: "raw lock error",
      }),
    ).toEqual({
      disabled: true,
      description:
        "This tab could not obtain the Web Locks coordination required to resume Jobs. This applies only to this tab; another tab’s runner may differ.",
    });
  });

  it("does not turn an unavailable runner in this tab into a claim about peer tabs", () => {
    const availability = automationJobResumeAvailability({
      capability: { available: false, reason: "insecure-context" },
      latestPumpFailure: null,
    });
    expect(availability.description).toContain(
      "This applies only to this tab; another tab’s runner may differ.",
    );
    expect(availability.description).not.toContain("will run");
  });

  it("keeps Resume available when the current tab has no known capability failure", () => {
    expect(automationJobResumeAvailability(undefined)).toEqual({
      disabled: false,
      description: null,
    });
    expect(
      automationJobResumeAvailability({
        capability: { available: true, mode: "web-locks" },
        latestPumpFailure: "runner stopped",
      }),
    ).toEqual({ disabled: false, description: null });
  });
});

describe("automationJobResumeHandoff", () => {
  it("uses the returned durable status for dialog feedback and the reclassified row destination", () => {
    // The stale rendered row was Saved before Resume. The mutation result is
    // authoritative and moves it into Queued before row-local feedback paints.
    const staleRenderedStatus: AutomationJobRecord["status"] = "paused";
    const authoritativeReturnedStatus: AutomationJobRecord["status"] = "queued";

    expect(staleRenderedStatus).toBe("paused");
    expect(
      automationJobResumeHandoff({
        id: "resume-job",
        status: authoritativeReturnedStatus,
      }),
    ).toEqual({
      announcement: "Resume saved. Job is Queued.",
      destination: "queued",
      jobId: "resume-job",
    });
  });

  it("keeps a concurrently claimed returned record focused in Running", () => {
    expect(
      automationJobResumeHandoff({ id: "claimed-job", status: "running" }),
    ).toEqual({
      announcement: "Resume saved. Job is Running.",
      destination: "running",
      jobId: "claimed-job",
    });
  });
});

describe("Jobs degraded-health presentation", () => {
  const clear = {
    fatalLoadUnavailable: false,
    mutationUnconfirmed: false,
    runnerUnavailable: false,
    runnerStopped: false,
    snapshotStale: false,
  };

  it("renders fixed issue copy in precedence order without surfacing raw store errors", () => {
    const presentation = automationJobsDialogHealthPresentation(
      automationJobsHealth({
        ...clear,
        mutationUnconfirmed: true,
        runnerUnavailable: true,
        snapshotStale: true,
      }),
      "web-locks-rejected",
    );
    expect(presentation).toEqual({
      heading: "Jobs Need Attention",
      bodies: [
        "The last Jobs change was not confirmed. Do not assume it took effect; review the saved job before trying again.",
        "The local runner is unavailable because this browser rejected the Web Locks request. Keep Jobs open and reload in a secure browser context before resuming queued work.",
        "Jobs could not refresh. This view shows the last saved local snapshot and may be out of date.",
      ],
    });
    expect(JSON.stringify(presentation)).not.toContain(
      "IndexedDB diagnostic secret",
    );
  });

  it("keeps footer status from contradicting degraded and fatal health", () => {
    expect(
      automationJobsDialogFooter(
        automationJobsHealth({ ...clear, snapshotStale: true }),
        true,
      ),
    ).toBe(
      "Jobs are degraded. Review the notices above before relying on the current view or runner.",
    );
    expect(
      automationJobsDialogFooter(
        automationJobsHealth({ ...clear, fatalLoadUnavailable: true }),
        true,
      ),
    ).toBe(
      "Job status is unavailable. Retry before relying on the current view or runner.",
    );
  });

  it("resolves workspace and launcher focus by source priority rather than DOM order", () => {
    const attention = '[data-automation-jobs-section="attention"] h2';
    const running = '[data-automation-jobs-section="running"] h2';
    const available = new Set([attention, running]);

    expect(automationJobsFocusCandidates(false, true)).toEqual([
      "#automation-jobs-health-heading",
      running,
      '[data-automation-jobs-section="queued"] h2',
      '[data-automation-jobs-section="saved"] h2',
      attention,
      "#automation-jobs-empty-heading",
      "#automation-jobs-history",
    ]);
    expect(
      automationJobsFocusTarget(
        automationJobsFocusCandidates(false, true),
        (candidate) => available.has(candidate),
      ),
    ).toBe(running);
    expect(
      automationJobsFocusTarget(
        automationJobsFocusCandidates(true, true),
        (candidate) => available.has(candidate),
      ),
    ).toBe(attention);
  });

  it("uses the same source priority after a clean recovery, independently of DOM order", () => {
    const attention = '[data-automation-jobs-section="attention"] h2';
    const saved = '[data-automation-jobs-section="saved"] h2';
    // Attention is intentionally listed first to model its earlier DOM position.
    const availableInDomOrder = [attention, saved];
    const isAvailable = (candidate: string) =>
      availableInDomOrder.includes(candidate);

    expect(
      automationJobsFocusTarget(
        automationJobsFocusCandidates(false, false),
        isAvailable,
      ),
    ).toBe(saved);
    expect(
      automationJobsFocusTarget(
        automationJobsFocusCandidates(true, false),
        isAvailable,
      ),
    ).toBe(attention);
  });

  it("falls back to the History heading when it is the only available Jobs focus target", () => {
    expect(
      automationJobsFocusTarget(
        automationJobsFocusCandidates(false, false),
        (candidate) => candidate === "#automation-jobs-history",
      ),
    ).toBe("#automation-jobs-history");
  });

  it("consumes an observational refresh rejection after the store call has run", async () => {
    let healthPublished = false;
    await expect(
      refreshAutomationJobsWithoutUnhandledRejection(async () => {
        healthPublished = true;
        throw new Error("diagnostic detail remains in store only");
      }),
    ).resolves.toBe(false);
    expect(healthPublished).toBe(true);
    await expect(
      refreshAutomationJobsWithoutUnhandledRejection(async () => undefined),
    ).resolves.toBe(true);
  });

  it("offers fixed refresh labels only for safely recoverable health states", () => {
    expect(
      automationJobsHealthActionLabel(
        automationJobsHealth({
          ...clear,
          fatalLoadUnavailable: true,
          snapshotStale: true,
        }),
      ),
    ).toBe("Retry Loading Jobs");
    expect(
      automationJobsHealthActionLabel(
        automationJobsHealth({ ...clear, snapshotStale: true }),
      ),
    ).toBe("Refresh Jobs");
    expect(
      automationJobsHealthActionLabel(
        automationJobsHealth({ ...clear, mutationUnconfirmed: true }),
      ),
    ).toBe("Refresh Jobs");
    expect(
      automationJobsHealthActionLabel(
        automationJobsHealth({
          ...clear,
          mutationUnconfirmed: true,
          snapshotStale: true,
        }),
      ),
    ).toBe("Refresh Jobs");
    expect(
      automationJobsHealthActionLabel(
        automationJobsHealth({ ...clear, runnerUnavailable: true }),
      ),
    ).toBeNull();
    expect(AUTOMATION_JOBS_EMPTY_COPY).toBe(
      "Open a project → Automate Project → run and review a canary → approve and queue.",
    );
  });

  it("makes refresh feedback depend on both settlement and the current store health", () => {
    expect(
      automationJobsRefreshFeedback(1, true, {
        error: null,
        refreshError: null,
      }),
    ).toEqual({ id: 1, kind: "status", text: "Job list refreshed." });
    expect(
      automationJobsRefreshFeedback(2, false, {
        error: null,
        refreshError: "hidden diagnostic",
      }),
    ).toEqual({
      id: 2,
      kind: "failure",
      text: "Jobs could not refresh. The last saved local snapshot remains shown.",
    });
    expect(
      automationJobsRefreshFeedback(3, true, {
        error: null,
        refreshError: "post-settlement snapshot stale",
      }),
    ).toEqual({
      id: 3,
      kind: "failure",
      text: "Jobs could not refresh. The last saved local snapshot remains shown.",
    });
    expect(
      automationJobsRefreshFeedback(4, false, {
        error: "post-settlement load failure",
        refreshError: null,
      }),
    ).toEqual({
      id: 4,
      kind: "failure",
      text: "Local job history still could not be loaded.",
    });
    expect(
      automationJobsRefreshFeedback(5, false, {
        error: null,
        refreshError: "fatal click became stale",
      }),
    ).toEqual({
      id: 5,
      kind: "failure",
      text: "Jobs could not refresh. The last saved local snapshot remains shown.",
    });
  });

  it("clears stale status during degraded health and failure after background recovery", () => {
    const success = automationJobsRefreshFeedback(1, true, {
      error: null,
      refreshError: null,
    });
    const failure = automationJobsRefreshFeedback(2, false, {
      error: null,
      refreshError: "snapshot stale",
    });
    expect(
      automationJobsVisibleRefreshFeedback(
        success,
        { error: null, refreshError: "batched degradation" },
        true,
      ),
    ).toBeNull();
    expect(
      automationJobsVisibleRefreshFeedback(
        success,
        { error: null, refreshError: null },
        true,
      ),
    ).toBeNull();
    expect(
      automationJobsVisibleRefreshFeedback(
        failure,
        { error: null, refreshError: "still stale" },
        true,
      ),
    ).toEqual(failure);
    expect(
      automationJobsVisibleRefreshFeedback(
        failure,
        { error: null, refreshError: null },
        false,
      ),
    ).toBeNull();
  });

  it("cancels scheduled recovery focus when health degrades after a clean refresh", () => {
    const success = automationJobsRefreshFeedback(1, true, {
      error: null,
      refreshError: null,
    });
    expect(
      automationJobsMayFocusAfterRefresh(
        success,
        { error: null, refreshError: null },
        false,
      ),
    ).toBe(true);
    expect(
      automationJobsMayFocusAfterRefresh(
        success,
        { error: null, refreshError: "newer snapshot failure" },
        true,
      ),
    ).toBe(false);
    expect(
      automationJobsMayFocusAfterRefresh(
        success,
        { error: null, refreshError: null },
        true,
      ),
    ).toBe(false);
  });

  it("allows post-refresh focus only after mutation health has fully recovered", () => {
    const success = automationJobsRefreshFeedback(1, true, {
      error: null,
      refreshError: null,
    });
    // A current refresh may clear mutation health; the full health projection
    // still fences focus when any other issue remains.
    expect(
      automationJobsMayFocusAfterRefresh(
        success,
        { error: null, refreshError: null },
        false,
      ),
    ).toBe(true);
    expect(
      automationJobsMayFocusAfterRefresh(
        success,
        { error: null, refreshError: null },
        true,
      ),
    ).toBe(false);
  });
});
