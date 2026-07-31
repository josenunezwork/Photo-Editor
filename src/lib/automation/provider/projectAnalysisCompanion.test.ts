import { describe, expect, it } from "vitest";
import {
  requestProjectAnalysisCompanionPlan,
  parseProjectAnalysisCompanionPlanRequest,
} from "./projectAnalysisCompanion";
import { LocalPlanningFailureError } from "./localPlanningFailure";

const pixel = "data:image/png;base64,iVBORw0KGgo=";
const base = {
  allowRemoteContent: true,
  goal: "Make a coherent summer campaign.",
  phase: "overview",
  project: { id: "project-1", updatedAt: 4 },
  representativeTargetId: "doc-1",
  selectedProjectRefIds: ["doc-1"],
  targets: [{ id: "doc-1", version: 2 }],
  version: 1,
  bundle: {
    details: [],
    kind: "project-visual-analysis-bundle",
    sheets: [{ imageDataUrl: pixel, tokens: ["S1-A1"] }],
    version: 1,
  },
};

describe("Project Analysis companion request", () => {
  it("binds the overview to sheets only and does not accept the legacy image/mode wrapper", () => {
    expect(
      parseProjectAnalysisCompanionPlanRequest(base).request,
    ).toMatchObject({
      phase: "overview",
      bundle: { details: [], sheets: [{ tokens: ["S1-A1"] }] },
    });
    expect(
      parseProjectAnalysisCompanionPlanRequest({
        ...base,
        images: [],
        mode: "describe-goal",
      }).request,
    ).toBeNull();
  });

  it("requires exact reviewed details and fails closed for hostile phase/bundle combinations", () => {
    expect(
      parseProjectAnalysisCompanionPlanRequest({
        ...base,
        phase: "reviewed-details",
      }).request,
    ).toBeNull();
    const reviewed = {
      ...base,
      phase: "reviewed-details",
      bundle: {
        ...base.bundle,
        details: [{ imageDataUrl: pixel, token: "S1-A1" }],
      },
    };
    expect(
      parseProjectAnalysisCompanionPlanRequest(reviewed).request,
    ).toMatchObject({
      phase: "reviewed-details",
      bundle: { details: [{ token: "S1-A1" }] },
    });
    expect(
      parseProjectAnalysisCompanionPlanRequest({
        ...base,
        bundle: {
          ...base.bundle,
          details: [{ imageDataUrl: pixel, token: "S1-A1" }],
        },
      }).request,
    ).toBeNull();
    expect(
      parseProjectAnalysisCompanionPlanRequest({
        ...base,
        phase: "overview",
        bundle: {
          ...base.bundle,
          sheets: [{ imageDataUrl: pixel, tokens: ["document-private-id"] }],
        },
      }).request,
    ).toBeNull();
  });

  it("accepts only exact in-roster detail-review envelopes from the loopback route", async () => {
    const documentRef = {
      querySelector: () => ({ getAttribute: () => "nonce" }),
    } as unknown as Document;
    const locationRef = { origin: "http://127.0.0.1:5173" };
    const request = base as unknown as Parameters<
      typeof requestProjectAnalysisCompanionPlan
    >[0];
    const fetcher = async (_input: RequestInfo | URL, init?: RequestInit) =>
      new Response(
        JSON.stringify(
          init?.body === undefined
            ? {}
            : { detailTokens: ["S1-A1"], type: "detail-review-required" },
        ),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    await expect(
      requestProjectAnalysisCompanionPlan(request, {
        documentRef,
        fetcher: fetcher as typeof fetch,
        locationRef,
      }),
    ).resolves.toEqual({
      detailTokens: ["S1-A1"],
      kind: "detail-review-required",
    });
    for (const response of [
      { detailTokens: [], type: "detail-review-required" },
      { detailTokens: ["S1-A1", "S1-A1"], type: "detail-review-required" },
      { detailTokens: ["S1-B1"], type: "detail-review-required" },
      { detailTokens: ["S1-A1"], extra: true, type: "detail-review-required" },
      { detailTokens: ["S1-A1"], plan: {}, type: "detail-review-required" },
      { plan: {}, type: "plan", detailTokens: ["S1-A1"] },
    ]) {
      const badFetcher = async () =>
        new Response(JSON.stringify(response), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      await expect(
        requestProjectAnalysisCompanionPlan(request, {
          documentRef,
          fetcher: badFetcher as typeof fetch,
          locationRef,
        }),
      ).rejects.toMatchObject({
        code: "invalid-plan",
      } satisfies Partial<LocalPlanningFailureError>);
    }
  });
});
