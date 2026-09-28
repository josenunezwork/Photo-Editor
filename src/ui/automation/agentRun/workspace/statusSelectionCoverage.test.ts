/**
 * ADR 0031 — the host computation behind the observation summary's optional
 * `selection.coverageBps`. Enrichment must be pure (no mutation of the input
 * status), bounded, and absent whenever it cannot be computed honestly.
 */
import { describe, expect, it } from 'vitest';

import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import { createBlankDocument } from '@/model/Document';
import { rasterizeRectangle } from '@/model/Selection';
import { withAgentSelectionCoverageV1 } from './statusSelectionCoverage';

function statusWithSelection(
  bounds: { x: number; y: number; w: number; h: number } | null,
  width = 100,
  height = 100,
): AutomationEditorStatus {
  return {
    selection: bounds === null
      ? null
      : { active: true, bounds, feather: 0, height, width },
  } as unknown as AutomationEditorStatus;
}

describe('withAgentSelectionCoverageV1', () => {
  it('adds document-coverage basis points for a live rect selection', () => {
    const document = createBlankDocument(100, 100, 'Coverage');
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

  it('returns the original status untouched when there is no live bounded selection', () => {
    const document = createBlankDocument(100, 100, 'Coverage');
    const status = statusWithSelection(null);
    expect(withAgentSelectionCoverageV1(status, document)).toBe(status);
    const noBounds = statusWithSelection({ x: 0, y: 0, w: 10, h: 10 });
    expect(withAgentSelectionCoverageV1(noBounds, null)).toBe(noBounds);
    // Never mutates the input record.
    expect(noBounds.selection && 'coverageBps' in noBounds.selection).toBe(false);
  });

  it.each([
    ['misses the bounded sample grid', 0, 0],
    ['rounds a sampled one-pixel selection to zero basis points', 1, 1],
  ])('omits misleading zero coverage when a one-pixel selection %s', (_name, x, y) => {
    const document = createBlankDocument(512, 512, 'Coverage');
    const status = statusWithSelection({ x, y, w: 1, h: 1 }, 512, 512);
    const selection = rasterizeRectangle(
      { x, y, w: 1, h: 1 },
      { width: 512, height: 512 },
    );

    const enriched = withAgentSelectionCoverageV1(status, { ...document, selection });

    expect(enriched).toBe(status);
    expect(enriched.selection).toEqual(status.selection);
    expect(enriched.selection && 'coverageBps' in enriched.selection).toBe(false);
  });

  it('removes a stale zero estimate without mutating the input status', () => {
    const document = createBlankDocument(512, 512, 'Coverage');
    const baseStatus = statusWithSelection({ x: 0, y: 0, w: 1, h: 1 }, 512, 512);
    const status = {
      ...baseStatus,
      selection: {
        ...baseStatus.selection!,
        feather: 3.5,
        coverageBps: 0,
      },
    };
    const selection = rasterizeRectangle(
      { x: 0, y: 0, w: 1, h: 1 },
      { width: 512, height: 512 },
    );

    const enriched = withAgentSelectionCoverageV1(status, { ...document, selection });

    expect(enriched).not.toBe(status);
    const { coverageBps: _staleCoverageBps, ...expectedSelection } = status.selection!;
    expect(enriched.selection).toEqual(expectedSelection);
    expect(enriched.selection && 'coverageBps' in enriched.selection).toBe(false);
    expect(status.selection?.coverageBps).toBe(0);
  });
});
