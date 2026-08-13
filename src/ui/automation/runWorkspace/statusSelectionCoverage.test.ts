/**
 * ADR 0031 — the host computation behind the observation summary's optional
 * `selection.coverageBps`. Enrichment must be pure (no mutation of the input
 * status), bounded, and absent whenever it cannot be computed honestly.
 */
import { describe, expect, it } from "vitest";

import type { AutomationEditorStatus } from "@/lib/automation/recipe/status";
import { createBlankDocument } from "@/model/Document";
import { rasterizeRectangle } from "@/model/Selection";
import { withAgentSelectionCoverageV1 } from "./statusSelectionCoverage";

function statusWithSelection(bounds: { x: number; y: number; w: number; h: number } | null): AutomationEditorStatus {
  return {
    selection: bounds === null
      ? null
      : { active: true, bounds, feather: 0, height: 100, width: 100 },
  } as unknown as AutomationEditorStatus;
}

describe("withAgentSelectionCoverageV1", () => {
  it("adds document-coverage basis points for a live rect selection", () => {
    const document = createBlankDocument(100, 100, "Coverage");
    const selection = rasterizeRectangle(
      { x: 0, y: 0, w: 50, h: 100 },
      { width: 100, height: 100 },
    );
    const enriched = withAgentSelectionCoverageV1(
      statusWithSelection({ x: 0, y: 0, w: 50, h: 100 }),
      { ...document, selection },
    );
    expect(enriched.selection?.coverageBps).toBeGreaterThan(4500);
    expect(enriched.selection?.coverageBps).toBeLessThan(5500);
  });

  it("returns the original status untouched when there is no live bounded selection", () => {
    const document = createBlankDocument(100, 100, "Coverage");
    const status = statusWithSelection(null);
    expect(withAgentSelectionCoverageV1(status, document)).toBe(status);
    const noBounds = statusWithSelection({ x: 0, y: 0, w: 10, h: 10 });
    expect(withAgentSelectionCoverageV1(noBounds, null)).toBe(noBounds);
    // Never mutates the input record.
    expect(noBounds.selection && "coverageBps" in noBounds.selection).toBe(false);
  });
});
