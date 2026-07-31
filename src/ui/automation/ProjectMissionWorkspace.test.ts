import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  createProjectTargetCriteriaV1,
  resolveProjectTargetCriteriaV1,
} from "@/lib/automation/projectTargetCriteria";
import { MAX_LIBRARY_THUMBNAIL_BYTES } from "@/lib/library/libraryDb";
import type { LibraryDocumentRef, LibraryProject } from "@/lib/library/types";

import {
  createProjectMissionHandoff,
  normalizeProjectMissionGoal,
  projectMissionPlannerProjectWitness,
  PROJECT_MISSION_COPY,
  PROJECT_MISSION_TARGET_PAGE_SIZE,
  ProjectMissionWorkspace,
  projectMissionRatingQuickValue,
  projectMissionMaximumDraftError,
  projectMissionPreviewIsAvailable,
  projectMissionTargetPage,
  projectMissionTitleQuickValue,
  projectMissionTitleDraftError,
  projectMissionBlockedReason,
} from "./ProjectMissionWorkspace";

function documentRefId(label: string): string {
  const hash = Array.from(label).reduce(
    (value, character) => (value * 31 + character.charCodeAt(0)) >>> 0,
    17,
  );
  const suffix =
    `${hash.toString(16).padStart(8, "0")}${((hash ^ 0xa5a5a5a5) >>> 0).toString(16).padStart(8, "0")}`.slice(
      0,
      12,
    );
  return `library-doc-ref-00000000-0000-4000-8000-${suffix}`;
}

function document(
  label: string,
  options: Partial<LibraryDocumentRef> = {},
): LibraryDocumentRef {
  const id = documentRefId(label);
  return {
    id,
    title: `${label}.png`,
    width: 1600,
    height: 900,
    layerCount: 1,
    thumbnail: "data:image/png;base64,preview",
    source: { kind: "snapshot", tileDocumentId: `tile-${label}` },
    addedAt: 1,
    ...options,
  };
}

function project(documents: readonly LibraryDocumentRef[]): LibraryProject {
  return {
    id: "project-1",
    name: "Summer selects",
    createdAt: 1,
    updatedAt: 1,
    documents: [...documents],
  };
}

describe("ProjectMissionWorkspace", () => {
  const criteria = createProjectTargetCriteriaV1({
    match: "all",
    predicates: [{ field: "flag", operator: "eq", value: "pick" }],
    order: "project-order",
    take: 2,
  });
  const documents = [
    document("first", { flag: "pick" }),
    document("second", { flag: "pick", thumbnail: null }),
    document("third", { flag: "pick" }),
  ];

  it("keeps matching local-only and never imports a provider, bridge, job, editor, fetch, or window boundary", () => {
    const source = readFileSync(
      new URL("./ProjectMissionWorkspace.tsx", import.meta.url),
      "utf8",
    );
    expect(source).not.toMatch(
      /\bfetch\b|\bwindow\b|AutomationBridge|\bJOB\b|from\s+['"][^'"]*provider|@\/engine|@\/state\/document/i,
    );
    expect(source).toContain('from "@/lib/automation/projectTargetCriteria"');
    expect(source).not.toContain("projectTargetCriteriaCompanion");
  });

  it("normalizes a safe bounded goal and blocks confirmation until the goal, selected target, and previewable representative exist", () => {
    const resolution = resolveProjectTargetCriteriaV1(criteria, documents);
    expect(normalizeProjectMissionGoal("  Warm the portraits  ")).toBe(
      "Warm the portraits",
    );
    expect(normalizeProjectMissionGoal("bad\u202Egoal")).toBeNull();
    expect(
      projectMissionBlockedReason(
        "",
        resolution,
        documentRefId("first"),
        documents,
      ),
    ).toContain("bounded treatment goal");
    expect(
      projectMissionBlockedReason(
        "Warm portraits",
        resolution,
        null,
        documents,
      ),
    ).toContain("previewable test photo");
    expect(
      projectMissionBlockedReason(
        "Warm portraits",
        resolution,
        documentRefId("second"),
        documents,
      ),
    ).toContain("previewable test photo");
    expect(
      projectMissionBlockedReason(
        "Warm portraits",
        resolution,
        documentRefId("first"),
        documents,
      ),
    ).toBeNull();
  });

  it("only treats bounded local PNG, JPEG, or WebP data URLs as preview authority", () => {
    const resolution = resolveProjectTargetCriteriaV1(criteria, documents);
    expect(projectMissionPreviewIsAvailable("data:image/png;base64,AA==")).toBe(
      true,
    );
    expect(
      projectMissionPreviewIsAvailable("https://example.test/private.png"),
    ).toBe(false);
    expect(
      projectMissionPreviewIsAvailable("data:text/plain;base64,AA=="),
    ).toBe(false);
    expect(
      projectMissionPreviewIsAvailable(
        `data:image/png;base64,${"A".repeat(MAX_LIBRARY_THUMBNAIL_BYTES)}`,
      ),
    ).toBe(false);
    expect(
      projectMissionPreviewIsAvailable(
        `data:image/png;base64,${"A".repeat(900_000)}`,
      ),
    ).toBe(false);
    expect(
      projectMissionBlockedReason(
        "Warm portraits",
        resolution,
        documentRefId("first"),
        [
          document("first", {
            flag: "pick",
            thumbnail: "https://example.test/private.png",
          }),
          ...documents.slice(1),
        ],
      ),
    ).toContain("previewable test photo");
  });

  it("does not render untrusted Library thumbnail schemes as an image source while retaining valid local previews", () => {
    const unsafe = [
      "https://example.test/thumbnail.png",
      "blob:https://example.test/thumbnail",
      "file:///private/thumbnail.png",
      "data:image/svg+xml;base64,AA==",
    ];
    for (const thumbnail of unsafe) {
      const html = renderToStaticMarkup(
        createElement(ProjectMissionWorkspace, {
          project: project([document("unsafe", { flag: "pick", thumbnail })]),
          onBack: () => undefined,
          onConfirm: () => undefined,
        }),
      );
      expect(html).not.toContain(`src="${thumbnail}"`);
      expect(html).toContain("No preview");
    }

    const safe = "data:image/webp;base64,AA==";
    const html = renderToStaticMarkup(
      createElement(ProjectMissionWorkspace, {
        project: project([document("safe", { flag: "pick", thumbnail: safe })]),
        onBack: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(html).toContain(`src="${safe}"`);
  });

  it("retains invalid title and maximum drafts for inline correction without coercing them into criteria", () => {
    expect(projectMissionTitleDraftError("../private/title")).toContain(
      "path or URL",
    );
    expect(
      projectMissionTitleDraftError("https://example.test/title"),
    ).toContain("path or URL");
    expect(projectMissionTitleDraftError("portrait")).toBeNull();
    expect(projectMissionMaximumDraftError("0")).toContain("1 through 1000");
    expect(projectMissionMaximumDraftError("1001")).toContain("1 through 1000");
    expect(projectMissionMaximumDraftError("1")).toBeNull();
  });

  it("does not misrepresent advanced rating operators in the at-least quick control", () => {
    const lte = createProjectTargetCriteriaV1({
      match: "all",
      predicates: [{ field: "rating", operator: "lte", value: 3 }],
      order: "project-order",
      take: null,
    });
    const unset = createProjectTargetCriteriaV1({
      match: "all",
      predicates: [{ field: "rating", operator: "unset" }],
      order: "project-order",
      take: null,
    });
    const exactFour = createProjectTargetCriteriaV1({
      match: "all",
      predicates: [{ field: "rating", operator: "eq", value: 4 }],
      order: "project-order",
      take: null,
    });
    const exactFive = createProjectTargetCriteriaV1({
      match: "all",
      predicates: [{ field: "rating", operator: "eq", value: 5 }],
      order: "project-order",
      take: null,
    });
    expect(projectMissionRatingQuickValue(lte)).toBe(
      "__advanced-rating-rule__",
    );
    expect(projectMissionRatingQuickValue(unset)).toBe(
      "__advanced-rating-rule__",
    );
    expect(projectMissionRatingQuickValue(exactFour)).toBe(
      "__advanced-rating-rule__",
    );
    expect(projectMissionRatingQuickValue(exactFive)).toBe("5");

    for (const [criteria, ratedDocuments] of [
      [lte, documents.map((document) => ({ ...document, rating: 3 }))],
      [unset, documents],
      [exactFour, documents.map((document) => ({ ...document, rating: 4 }))],
    ] as const) {
      const resolution = resolveProjectTargetCriteriaV1(
        criteria,
        ratedDocuments,
      );
      const handoff = createProjectMissionHandoff(
        "Warm portraits",
        resolution,
        documentRefId("first"),
        ratedDocuments,
      )!;
      const html = renderToStaticMarkup(
        createElement(ProjectMissionWorkspace, {
          initialHandoff: handoff,
          project: project(ratedDocuments),
          onBack: () => undefined,
          onConfirm: () => undefined,
        }),
      );
      expect(html).toContain('value="__advanced-rating-rule__" selected=""');
      expect(html).toContain("Advanced rating rule — see Current Local Rules");
    }
  });

  it("keeps accepted title rules visible without misrepresenting advanced operators", () => {
    const contains = createProjectTargetCriteriaV1({
      match: "all",
      predicates: [{ field: "title", operator: "contains", value: "portrait" }],
      order: "project-order",
      take: null,
    });
    const exact = createProjectTargetCriteriaV1({
      match: "all",
      predicates: [
        { field: "title", operator: "equals", value: "private-title.png" },
      ],
      order: "project-order",
      take: null,
    });
    expect(projectMissionTitleQuickValue(contains)).toBe("portrait");
    expect(projectMissionTitleQuickValue(exact)).toBe("");

    const html = renderToStaticMarkup(
      createElement(ProjectMissionWorkspace, {
        initialHandoff: createProjectMissionHandoff(
          "Warm portraits",
          resolveProjectTargetCriteriaV1(exact, [document("private-title")]),
          documentRefId("private-title"),
          [document("private-title")],
        ),
        project: project([document("private-title")]),
        onBack: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(html).toContain(
      "Advanced title rule active—see Current Local Rules",
    );
    expect(html).toContain("Remove Title Rule");
    expect(html).not.toContain('aria-label="Title literal rule"');
  });

  it("emits detached normalized criteria and exact local matcher order for a valid handoff", () => {
    const resolution = resolveProjectTargetCriteriaV1(criteria, documents);
    const handoff = createProjectMissionHandoff(
      "  Warm the portraits  ",
      resolution,
      documentRefId("first"),
      documents,
    );
    expect(handoff).toEqual({
      goal: "Warm the portraits",
      scope: expect.any(Object),
      criteria,
      selectedTargetIds: [documentRefId("first"), documentRefId("second")],
      representativeTargetId: documentRefId("first"),
      criteriaFingerprint: resolution.criteriaFingerprint,
      counts: resolution.counts,
    });
    expect(handoff?.criteria).not.toBe(resolution.criteria);
    expect(handoff?.selectedTargetIds).not.toBe(resolution.selectedIds);
    expect(handoff?.scope.documentRefIds).toEqual(handoff?.selectedTargetIds);
    expect(handoff?.scope.representativeDocumentRefId).toBe(
      handoff?.representativeTargetId,
    );
    expect(handoff?.scope.criteria).toBe(handoff?.criteria);
    expect(handoff?.scope.criteriaFingerprint).toBe(
      handoff?.criteriaFingerprint,
    );
    expect(handoff?.scope.selectedTargetCount).toBe(handoff?.counts.selected);
    expect(Object.isFrozen(handoff?.scope)).toBe(true);
    expect(Object.isFrozen(handoff?.scope.documentRefIds)).toBe(true);
    expect(JSON.stringify(handoff?.scope)).not.toContain("Warm the portraits");
    expect(JSON.stringify(handoff?.scope)).not.toContain("Summer selects");
    expect(JSON.stringify(handoff?.scope)).not.toContain("first.png");
    expect(JSON.stringify(handoff?.scope)).not.toContain("thumbnail");
    expect(JSON.stringify(handoff?.scope)).not.toContain("provider");
  });

  it("retains selected handoff IDs in Library project order even when the review list uses a different final order", () => {
    const orderedDocuments = [
      document("first", { flag: "pick", rating: 1 }),
      document("second", { flag: "pick", rating: 5 }),
      document("third", { flag: "pick", rating: 3 }),
    ];
    const orderedCriteria = createProjectTargetCriteriaV1({
      match: "all",
      predicates: [{ field: "flag", operator: "eq", value: "pick" }],
      order: "rating-desc",
      take: 3,
    });
    const resolution = resolveProjectTargetCriteriaV1(
      orderedCriteria,
      orderedDocuments,
    );
    const handoff = createProjectMissionHandoff(
      "Warm portraits",
      resolution,
      documentRefId("second"),
      orderedDocuments,
    );
    expect(resolution.selectedIds).toEqual([
      documentRefId("second"),
      documentRefId("third"),
      documentRefId("first"),
    ]);
    expect(handoff?.selectedTargetIds).toEqual([
      documentRefId("first"),
      documentRefId("second"),
      documentRefId("third"),
    ]);
    expect(handoff?.scope.documentRefIds).toEqual([
      documentRefId("first"),
      documentRefId("second"),
      documentRefId("third"),
    ]);
  });

  it("states the one-time local Batch Treatment boundary, exact copy behavior, frozen-scope intent, local count, and accessible 44px target controls", () => {
    const html = renderToStaticMarkup(
      createElement(ProjectMissionWorkspace, {
        project: project(documents),
        onBack: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(PROJECT_MISSION_COPY.boundary).toContain(
      "currently in this Library project, not a watched folder",
    );
    expect(PROJECT_MISSION_COPY.boundary).toContain(
      "one-time local Batch Treatment mission",
    );
    expect(PROJECT_MISSION_COPY.preservation).toContain(
      "Originals are never overwritten",
    );
    expect(PROJECT_MISSION_COPY.freeze).toContain(
      "Changing rules requires a new freeze",
    );
    expect(html).toContain("Batch Treatment Scope");
    expect(html).toContain('aria-label="Batch Treatment progress"');
    expect(html).toContain('aria-current="step"');
    expect(html).toContain("Manual matching makes zero provider requests");
    expect(html).toContain("new PNG copies through browser download requests");
    expect(html).toContain('aria-live="polite"');
    expect(html.match(/aria-live=/g) ?? []).toHaveLength(1);
    expect(html).toContain("Flag rule");
    expect(html).toContain("At least rating rule");
    expect(html).toContain("Orientation rule");
    expect(html).toContain("Source kind rule");
    expect(html).toContain("Title literal rule");
    expect(html).toContain("Maximum matches (blank for all)");
    expect(html).toContain("Match Priority");
    expect(html).toContain("Selected Match Review");
    expect(html).toContain("Find a selected photo");
    expect(html).toContain("Showing 1–3 of 3 selected · Page 1 of 1");
    expect(html).toContain('aria-atomic="true" role="status"');
    expect(html).toContain("Current Local Rules");
    expect(html).toContain("Reset All Local Rules");
    expect(html).toContain("Processing remains in the current project order.");
    expect(html).toContain(
      "The test photo is the sole later Gemini planning preview only after separate review and consent.",
    );
    expect(html).toContain("Project size:</span> 3 images");
    expect(html).toContain(
      "Match result:</span> 3 matched · 3 selected · 0 overflow",
    );
    expect(html).toContain(
      "Project-wide availability:</span> 0 unavailable · 1 missing preview",
    );
    expect(html).toContain(
      "Frozen scope:</span> Freeze these 3 exact local targets for later review.",
    );
    expect(html).toContain("min-h-11");
    expect(html).toContain('aria-label="Freeze 3 Targets"');
    expect(html).toContain(">Freeze 3 Targets</button>");
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('role="alert"');

    const single = renderToStaticMarkup(
      createElement(ProjectMissionWorkspace, {
        project: project([document("only")]),
        onBack: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(single).toContain('aria-label="Freeze 1 Target"');
    expect(single).toContain(">Freeze 1 Target</button>");
    expect(single).not.toContain("Freeze 1 Targets");
    expect(single).toContain("Project size:</span> 1 image");
    expect(single).toContain(
      "Frozen scope:</span> Freeze this 1 exact local target for later review.",
    );
  });

  it("paginates the explicit test-photo review without mounting all 1000 target cards", () => {
    expect(PROJECT_MISSION_TARGET_PAGE_SIZE).toBe(25);
    expect(projectMissionTargetPage(1000, 0)).toEqual({
      start: 0,
      end: 25,
      page: 0,
      pageCount: 40,
    });
    expect(projectMissionTargetPage(1000, 39)).toEqual({
      start: 975,
      end: 1000,
      page: 39,
      pageCount: 40,
    });
    expect(projectMissionTargetPage(1000, 99)).toEqual({
      start: 975,
      end: 1000,
      page: 39,
      pageCount: 40,
    });

    const many = Array.from({ length: 1000 }, (_, index) =>
      document(`page-${index}`),
    );
    const html = renderToStaticMarkup(
      createElement(ProjectMissionWorkspace, {
        project: project(many),
        onBack: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(html.match(/name="project-mission-test-photo"/g)).toHaveLength(25);
    expect(html).toContain("Showing 1–25 of 1000 selected · Page 1 of 40");
    expect(html).toContain("Selected match review pages");
  });

  it("keeps the optional development helper behind a build-time dynamic boundary while retaining the full AST visible locally", () => {
    const advancedCriteria = createProjectTargetCriteriaV1({
      match: "any",
      predicates: [
        { field: "megapixels", operator: "lte", value: 24 },
        { field: "layer-count", operator: "gte", value: 2 },
      ],
      order: "rating-desc",
      take: 4,
    });
    const resolution = resolveProjectTargetCriteriaV1(
      advancedCriteria,
      documents,
    );
    const handoff = createProjectMissionHandoff(
      "Warm portraits",
      resolution,
      documentRefId("first"),
      documents,
    )!;
    const staticHtml = renderToStaticMarkup(
      createElement(ProjectMissionWorkspace, {
        initialHandoff: handoff,
        project: project(documents),
        onBack: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    const developmentHtml = renderToStaticMarkup(
      createElement(ProjectMissionWorkspace, {
        initialHandoff: handoff,
        project: project(documents),
        onBack: () => undefined,
        onConfirm: () => undefined,
        showCriteriaPlanner: true,
      }),
    );
    expect(staticHtml).toContain("Current Local Rules");
    expect(staticHtml).toContain("Predicate 1: Megapixels is at most 24");
    expect(staticHtml).toContain("Predicate 2: Layer count is at least 2");
    expect(staticHtml).not.toContain("Gemini Rule Helper");
    // renderToStaticMarkup does not resolve a lazy chunk. Browser development
    // mode resolves this slot after mount; production drops the import branch.
    expect(developmentHtml).toContain("Loading development rule helper…");
    const source = readFileSync(
      new URL("./ProjectMissionWorkspace.tsx", import.meta.url),
      "utf8",
    );
    expect(source).toContain("import.meta.env.DEV");
    expect(source).toContain(
      'await import("./ProjectMissionDevelopmentCriteriaPlanner")',
    );
    expect(source).not.toContain('from "./ProjectTargetCriteriaPlanner"');
    const developmentBoundary = readFileSync(
      new URL(
        "./ProjectMissionDevelopmentCriteriaPlanner.tsx",
        import.meta.url,
      ),
      "utf8",
    );
    expect(developmentBoundary).toContain(
      "Optional Gemini help sends only an exact, separately reviewed sentence",
    );
    expect(developmentBoundary).toContain("ProjectTargetCriteriaPlanner");
  });

  it("locally replaces the whole reviewed AST, synchronizes hidden drafts, clears an invalid representative, and focuses the review after resolution", () => {
    const source = readFileSync(
      new URL("./ProjectMissionWorkspace.tsx", import.meta.url),
      "utf8",
    );
    const invalidationStart = source.indexOf(
      "const criteriaPlannerInvalidationKey",
    );
    const invalidationEnd = source.indexOf(
      "const currentLocalRules",
      invalidationStart,
    );
    const invalidationBlock = source.slice(invalidationStart, invalidationEnd);
    expect(source).toContain("const applyCriteriaProposal =");
    expect(source).toContain("setCriteria(normalized);");
    expect(source).toContain(
      "setTitleDraft(projectMissionTitleQuickValue(normalized));",
    );
    expect(source).toContain(
      'setMaximumDraft(normalized.take?.toString() ?? "");',
    );
    expect(source).toContain(
      "nextResolution.selectedIds.includes(representativeTargetId)",
    );
    expect(source).toContain("setRepresentativeTargetId(representative);");
    expect(source).toContain("setFocusMatchReview(true);");
    expect(source).toContain("matchReviewHeadingRef.current?.focus");
    expect(source).toContain("criteriaPlannerInvalidationKey");
    expect(source).toContain("projectMissionPlannerProjectWitness(project)");
    expect(invalidationBlock).toContain(
      "fingerprintProjectTargetCriteriaV1(criteria)",
    );
    expect(invalidationBlock).toContain("projectWitness");
    expect(invalidationBlock).toContain("maximumDraft");
    expect(invalidationBlock).toContain("titleDraft");
    expect(invalidationBlock).not.toContain("goal");
    expect(invalidationBlock).not.toContain("project.documents.map");
    expect(source).not.toContain("const handoff = criteriaInputError");
    expect(source).toContain("const handoff = createProjectMissionHandoff");
  });

  it("builds a small deterministic Rule Helper project witness without retaining local metadata", () => {
    const first = project([document("first")]);
    const witness = projectMissionPlannerProjectWitness(first);
    expect(witness).toMatch(/^project-mission-project-v1:[0-9a-f]{16}$/);
    expect(witness).not.toContain(documentRefId("first"));
    expect(witness).not.toContain("first.png");
    expect(projectMissionPlannerProjectWitness(first)).toBe(witness);
    expect(
      projectMissionPlannerProjectWitness({ ...first, updatedAt: 2 }),
    ).not.toBe(witness);
  });

  it("defers its entry heading focus until nested dialog and helper focus work settles, then cancels pending frames on unmount", () => {
    const source = readFileSync(
      new URL("./ProjectMissionWorkspace.tsx", import.meta.url),
      "utf8",
    );
    expect(source).toContain("const outerFrame = requestAnimationFrame");
    expect(source).toContain("innerFrame = requestAnimationFrame");
    expect(source).toContain(
      "headingRef.current?.focus({ preventScroll: true })",
    );
    expect(source).toContain("}, [project.id]);");
    expect(source).toContain("cancelAnimationFrame(outerFrame);");
    expect(source).toContain(
      "if (innerFrame !== null) cancelAnimationFrame(innerFrame);",
    );
  });

  it("restores a confirmed draft, permits a large project with a narrow local match, and explains an over-cap match without throwing", () => {
    const resolution = resolveProjectTargetCriteriaV1(criteria, documents);
    const handoff = createProjectMissionHandoff(
      "Warm portraits",
      resolution,
      documentRefId("first"),
      documents,
    )!;
    const restored = renderToStaticMarkup(
      createElement(ProjectMissionWorkspace, {
        initialHandoff: handoff,
        project: project(documents),
        onBack: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(restored).toContain("Warm portraits");
    expect(restored).toContain('checked=""');
    const tooLarge = Array.from({ length: 1001 }, (_, index) =>
      document(`image-${index}`),
    );
    const html = renderToStaticMarkup(
      createElement(ProjectMissionWorkspace, {
        project: project(tooLarge),
        onBack: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(html).toContain(
      "Local rules matched 1001 images, exceeding the 1000-target Batch Treatment cap",
    );
    expect(html).toContain(
      "set Maximum matches to 1000 or fewer before continuing",
    );
    expect(html).toContain('disabled=""');
    const narrowedDocuments = tooLarge.map((item, index) => ({
      ...item,
      rating: index === 1000 ? 5 : 1,
    }));
    const narrowedCriteria = createProjectTargetCriteriaV1({
      match: "all",
      predicates: [{ field: "rating", operator: "eq", value: 5 }],
      order: "project-order",
      take: null,
    });
    expect(
      resolveProjectTargetCriteriaV1(narrowedCriteria, narrowedDocuments)
        .counts,
    ).toMatchObject({ candidate: 1001, matched: 1, selected: 1 });
  });

  it("keeps invalid project-source arrays distinct from an over-cap local match", () => {
    const source = readFileSync(
      new URL("./ProjectMissionWorkspace.tsx", import.meta.url),
      "utf8",
    );
    expect(source).toContain("error instanceof RangeError");
    expect(source).toContain("local image list is invalid or incomplete");
    expect(source).not.toContain(
      "Narrow the project or import a smaller set before matching a Project Mission.",
    );
  });
});
