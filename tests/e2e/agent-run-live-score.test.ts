import { describe, expect, it } from "vitest";
import {
  LIVE_AGENT_EVALUATION_BUDGET_V1,
  scoreLiveAgentReceipt,
} from "./agent-run-live-score";
import { AGENT_RUN_DEFAULT_BUDGET_V1 } from "../../src/lib/automation/agent/agentRunProtocol";
import {
  decodePngDataUrl,
  horizontallyMirroredRgba,
  liveAgentFixtureDataUrl,
  rgbaDelta,
} from "./agent-run-live-fixtures";

function receipt(extra: Record<string, unknown> = {}) {
  return {
    budget: { ...LIVE_AGENT_EVALUATION_BUDGET_V1 },
    counts: {
      mutationAuthorityConsumed: 1,
      provenMutations: 1,
      turns: 1,
      visualObservations: 2,
      attemptsReverted: 0,
      mutationAuthorityRefunded: 0,
    },
    journal: [
      {
        errorCode: null,
        kind: "execution",
        outcome: "ok",
        revisionAfter: 2,
        revisionBefore: 1,
        sideEffect: "mutation",
        summaryCode: "executed",
        tool: "gimpshop.set_layer_properties",
        turn: 1,
      },
      {
        errorCode: null,
        kind: "validation",
        outcome: "ok",
        revisionAfter: 2,
        revisionBefore: 2,
        sideEffect: "visual-observation",
        summaryCode: "review-required",
        tool: "gimpshop.set_layer_properties",
        turn: 1,
      },
    ],
    inspections: [],
    model: "gemini-3.6-flash",
    profile: "agentic-reasoning-v1",
    terminal: { stage: "paused", status: "visual-check-required" },
    version: "agent-run-receipt-v1",
    ...extra,
  };
}
describe("live Agent Run receipt scorer", () => {
  it("returns only compact proof counts for a valid receipt", () =>
    expect(scoreLiveAgentReceipt(receipt())).toEqual({
      clean: true,
      mutationAuthority: 1,
      mutationCount: 1,
      visualCount: 2,
    }));
  it("admits one reviewed Gaussian Blur effect mutation without widening the receipt", () => {
    const effectReceipt = receipt({
      journal: receipt().journal.map((entry) => ({
        ...entry,
        tool: "gimpshop.manage_effect",
      })),
    });

    expect(scoreLiveAgentReceipt(effectReceipt)).toEqual({
      clean: true,
      mutationAuthority: 1,
      mutationCount: 1,
      visualCount: 2,
    });
  });
  it("pins the dated evaluator budget and fails when the product default drifts", () => {
    expect(LIVE_AGENT_EVALUATION_BUDGET_V1).toEqual({
      maxMutations: 4,
      maxTurns: 20,
      maxVisualObservations: 12,
    });
    expect(AGENT_RUN_DEFAULT_BUDGET_V1).toEqual(
      LIVE_AGENT_EVALUATION_BUDGET_V1,
    );
    expect(receipt().budget).toEqual(LIVE_AGENT_EVALUATION_BUDGET_V1);
    expect(scoreLiveAgentReceipt(receipt())).not.toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({
          budget: { maxMutations: 4, maxTurns: 8, maxVisualObservations: 5 },
        }),
      ),
    ).toBeNull();
  });
  it("rejects repair accounting in a one-turn live scenario", () => {
    expect(
      scoreLiveAgentReceipt(
        receipt({
          counts: {
            ...receipt().counts,
            attemptsReverted: 1,
            mutationAuthorityRefunded: 1,
          },
        }),
      ),
    ).toBeNull();
  });
  it.each([
    "exact-preview-prepared",
    "paused-after-bounded-action",
    "visual-check-required",
  ])("accepts the closed reviewed-pause status %s", (status) =>
    expect(
      scoreLiveAgentReceipt(
        receipt({ terminal: { stage: "paused", status } }),
      ),
    ).toEqual({
      clean: true,
      mutationAuthority: 1,
      mutationCount: 1,
      visualCount: 2,
    }));
  it("rejects invalid/mismatched receipts, discontinuous review evidence, and leakage", () => {
    expect(
      scoreLiveAgentReceipt(receipt({ model: "provider-response" })),
    ).toBeNull();
    expect(scoreLiveAgentReceipt(receipt({ journal: [] }))).toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({
          inspections: [{ provider: "malicious-inspection-payload" }],
        }),
      ),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({
          journal: [
            { ...receipt().journal[0], errorCode: "unexpected-error" },
            receipt().journal[1],
          ],
        }),
      ),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({
          journal: [
            receipt().journal[0],
            { ...receipt().journal[1], errorCode: "unexpected-error" },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({
          journal: [
            receipt().journal[0],
            { ...receipt().journal[1], turn: 2 },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({
          journal: [
            receipt().journal[0],
            { ...receipt().journal[1], tool: "none" },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({
          journal: [
            receipt().journal[0],
            { ...receipt().journal[1], tool: "gimpshop.transform_raster_layer" },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({
          journal: [
            { ...receipt().journal[0], revisionAfter: 3 },
            { ...receipt().journal[1], revisionBefore: 3, revisionAfter: 3 },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({
          journal: [
            { ...receipt().journal[0], sideEffect: "none" },
            receipt().journal[1],
          ],
        }),
      ),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({
          journal: [
            { ...receipt().journal[0], outcome: "failed" },
            receipt().journal[1],
          ],
        }),
      ),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({
          journal: [
            receipt().journal[0],
            receipt().journal[1],
            { ...receipt().journal[1], summaryCode: "extra-row" },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({ terminal: { stage: "finished", status: "completed" } }),
      ),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({ terminal: { stage: "paused", status: "companion-ready" } }),
      ),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({
          counts: {
            attemptsReverted: 0,
            mutationAuthorityConsumed: 2,
            mutationAuthorityRefunded: 0,
            provenMutations: 2,
            turns: 1,
            visualObservations: 2,
          },
        }),
      ),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({
          counts: {
            attemptsReverted: 0,
            mutationAuthorityConsumed: 1,
            mutationAuthorityRefunded: 0,
            provenMutations: 1,
            turns: 1,
            visualObservations: 3,
          },
        }),
      ),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt({
        ...receipt(),
        journal: [
          { ...receipt().journal[0], tool: "gimpshop.unknown" },
          receipt().journal[1],
        ],
      }),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt({ ...receipt(), runId: "must-reject" }),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt({ ...receipt(), authorization: "must-reject" }),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt({
        ...receipt(),
        preview: "data:image/png;base64,abc",
      }),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt(
        receipt({
          journal: [
            receipt().journal[0],
            { ...receipt().journal[1], revisionBefore: 1, revisionAfter: 1 },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      scoreLiveAgentReceipt(receipt({ note: "api_key=never" })),
    ).toBeNull();
  });
  it("keeps the fixture opaque/asymmetric and detects mirror mismatch", () => {
    const dataUrl = liveAgentFixtureDataUrl();
    expect(dataUrl).toMatch(/^data:image\/png;base64,/);
    const fixture = decodePngDataUrl(dataUrl);
    expect(fixture).toMatchObject({ height: 48, width: 64 });
    expect(fixture.data).toHaveLength(64 * 48 * 4);
    expect(
      horizontallyMirroredRgba(
        horizontallyMirroredRgba(fixture.data, fixture.width, fixture.height),
        fixture.width,
        fixture.height,
      ),
    ).toEqual(fixture.data);
    const source = new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]);
    const mirrored = horizontallyMirroredRgba(source, 2, 1);
    expect(mirrored).toEqual(new Uint8Array([4, 5, 6, 255, 1, 2, 3, 255]));
    expect(rgbaDelta(source, mirrored)).toMatchObject({
      maxDelta: 3,
      mismatchRatio: 1,
    });
  });
});
