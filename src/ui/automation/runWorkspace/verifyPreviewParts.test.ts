/**
 * ADR 0033 — multi-part verify assembly. Ordering (sequential labeled images:
 * before, after, diff, crop), the manifest that states the parts and the
 * document mapping, crop/rect pairing, and the fail-closed ceilings.
 *
 * Budget decision pinned here in words and in the workspace suite in
 * behaviour: one review = ONE visual observation unit no matter how many
 * labeled parts ride it (ADR 0033 §Consent semantics — the parts are one
 * consented generation, never several).
 */
import { describe, expect, it } from "vitest";

import {
  assembleAgentVerifyPreviewPartsV1,
  sha256OfPngDataUrlV1,
  type AgentVerifyPreviewPartInputV1,
} from "./verifyPreviewParts";

const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL5HgAAAABJRU5ErkJggg==";

function part(overrides: Partial<AgentVerifyPreviewPartInputV1> = {}): AgentVerifyPreviewPartInputV1 {
  return {
    dataUrl: TINY_PNG_DATA_URL,
    sha256: "e".repeat(64),
    byteLength: 70,
    width: 1,
    height: 1,
    ...overrides,
  };
}

const DOCUMENT = { width: 400, height: 300 };
const AFTER = part();

describe("assembleAgentVerifyPreviewPartsV1", () => {
  it("assembles before/after/diff in pinned order with the stated document mapping", () => {
    const assembly = assembleAgentVerifyPreviewPartsV1({
      document: DOCUMENT,
      after: AFTER,
      before: part(),
      diff: part(),
    });
    expect(assembly).not.toBeNull();
    expect(assembly!.manifest.parts.map((entry) => entry.role)).toEqual([
      "before",
      "after",
      "diff",
    ]);
    expect(assembly!.manifest.document).toEqual(DOCUMENT);
    expect(assembly!.previewParts.map((entry) => entry.role)).toEqual([
      "before",
      "diff",
    ]);
    expect("cropRect" in assembly!.manifest).toBe(false);
  });

  it("pairs a crop part with its document-space rect and rejects an out-of-bounds rect", () => {
    const crop = {
      image: part(),
      rect: { x: 10, y: 20, width: 100, height: 50 },
    };
    const assembly = assembleAgentVerifyPreviewPartsV1({
      document: DOCUMENT,
      after: AFTER,
      before: part(),
      crop,
    });
    expect(assembly).not.toBeNull();
    expect(assembly!.manifest.parts.map((entry) => entry.role)).toEqual([
      "before",
      "after",
      "crop",
    ]);
    expect(assembly!.manifest.cropRect).toEqual(crop.rect);
    expect(
      assembleAgentVerifyPreviewPartsV1({
        document: DOCUMENT,
        after: AFTER,
        crop: { image: part(), rect: { x: 390, y: 0, width: 100, height: 50 } },
      }),
    ).toBeNull();
  });

  it("labels a crop-only observation's primary preview current, not after", () => {
    const assembly = assembleAgentVerifyPreviewPartsV1({
      document: DOCUMENT,
      after: AFTER,
      crop: { image: part(), rect: { x: 0, y: 0, width: 10, height: 10 } },
    });
    expect(assembly!.manifest.parts.map((entry) => entry.role)).toEqual([
      "current",
      "crop",
    ]);
  });

  it("returns null when nothing beyond the primary preview would ride", () => {
    expect(
      assembleAgentVerifyPreviewPartsV1({ document: DOCUMENT, after: AFTER }),
    ).toBeNull();
  });

  it("fails closed on the per-part ceilings", () => {
    expect(
      assembleAgentVerifyPreviewPartsV1({
        document: DOCUMENT,
        after: AFTER,
        before: part({ width: 1025 }),
      }),
    ).toBeNull();
    expect(
      assembleAgentVerifyPreviewPartsV1({
        document: DOCUMENT,
        after: AFTER,
        before: part({ byteLength: 1024 * 1024 + 1 }),
      }),
    ).toBeNull();
    expect(
      assembleAgentVerifyPreviewPartsV1({
        document: DOCUMENT,
        after: AFTER,
        before: part({ sha256: "not-a-hash" }),
      }),
    ).toBeNull();
    expect(
      assembleAgentVerifyPreviewPartsV1({
        document: DOCUMENT,
        after: AFTER,
        before: part({ dataUrl: "data:image/jpeg;base64,AAAA" }),
      }),
    ).toBeNull();
  });

  it("keeps the primary preview and deterministically omits lower-priority parts at the aggregate wire budget", () => {
    const nearlyFull = "data:image/png;base64," + "A".repeat(1_398_100);
    const primary = part({ dataUrl: nearlyFull, byteLength: 1_048_560 });
    const extra = part({ dataUrl: "data:image/png;base64," + "A".repeat(650_000), byteLength: 487_500 });
    const assembly = assembleAgentVerifyPreviewPartsV1({
      document: DOCUMENT,
      after: primary,
      before: extra,
      diff: extra,
      crop: { image: extra, rect: { x: 0, y: 0, width: 10, height: 10 } },
    });
    expect(assembly).not.toBeNull();
    expect(assembly!.manifest.parts.map((entry) => entry.role)).toEqual(["before", "after"]);
    expect(assembly!.previewParts.map((entry) => entry.role)).toEqual(["before"]);
    expect(assembly!.manifest.omittedParts).toEqual([
      { role: "diff", reason: "aggregate-wire-budget" },
      { role: "crop", reason: "aggregate-wire-budget" },
    ]);
    expect(assembly!.omittedParts).toEqual(assembly!.manifest.omittedParts);
  });
});

describe("sha256OfPngDataUrlV1", () => {
  it("digests a bounded base64 PNG data URL", async () => {
    const digest = await sha256OfPngDataUrlV1(TINY_PNG_DATA_URL);
    expect(digest).not.toBeNull();
    expect(digest!.byteLength).toBe(70);
    expect(digest!.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("returns null for non-PNG or malformed data URLs", async () => {
    expect(await sha256OfPngDataUrlV1("data:image/jpeg;base64,AAAA")).toBeNull();
    expect(await sha256OfPngDataUrlV1("data:image/png;base64,@@@@")).toBeNull();
    expect(await sha256OfPngDataUrlV1("")).toBeNull();
  });
});
