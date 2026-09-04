import { describe, expect, it } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { createAdjustmentNode } from '@/engine/ops/registry';
import type { AgentImageInspectionV1 } from './agentImageInspection';
import {
  AGENT_LOOK_BASELINE_MAX_READBACK_SAMPLES,
  AGENT_LOOK_BATCH_MAX_READBACK_SAMPLES,
  AGENT_LOOK_CAST_THRESHOLD_BP,
  AGENT_LOOK_CELL_COUNT,
  AGENT_LOOK_CELL_MAX_READBACK_SAMPLES,
  AGENT_LOOK_CLIPPING_THRESHOLD_BP,
  AGENT_LOOK_CONTRAST_THRESHOLD_BP,
  AGENT_LOOK_MAX_FINDINGS,
  AGENT_LOOK_MIN_CELL_SAMPLE_COUNT,
  agentLookEligibilityV1,
  agentLookExpectationV1,
  agentLookGridRectsV1,
  agentLookLocationWordV1,
  deriveAgentLookFindingsV1,
  readAgentLookBaselineFactsV1,
  readAgentLookCellFactsV1,
  type AgentLookBaselineFactsV1,
  type AgentLookCellFactsV1,
} from './agentLookFinding';

const NEUTRAL_CELL = {
  clippingHighlightsBp: 0,
  clippingShadowsBp: 0,
  whiteBalanceRedGreenBp: 5_000,
  whiteBalanceBlueGreenBp: 5_000,
  contrastP01ToP99Bp: 9_000,
} as const;

function cell(cellIndex: number, overrides: Partial<AgentLookCellFactsV1> = {}): AgentLookCellFactsV1 {
  return { cellIndex, sampleCount: 4_096, ...NEUTRAL_CELL, ...overrides };
}

function neutralCells(): AgentLookCellFactsV1[] {
  return Array.from({ length: AGENT_LOOK_CELL_COUNT }, (_unused, index) => cell(index));
}

function baseline(overrides: Partial<AgentLookBaselineFactsV1> = {}): AgentLookBaselineFactsV1 {
  return {
    sampleCount: 32_768,
    contrastP01ToP99Bp: 4_000,
    whiteBalanceRedGreenBp: 5_000,
    whiteBalanceBlueGreenBp: 5_000,
    ...overrides,
  };
}

function inspection(
  scope: AgentImageInspectionV1['scope'],
  sampleCount: number,
  metrics: Record<string, unknown>,
): AgentImageInspectionV1 {
  return {
    version: 'agent-image-inspection-v1',
    scope,
    sampleCount,
    metrics,
    digest: 'f'.repeat(64),
  } as AgentImageInspectionV1;
}

function fullCanvasDocument(width = 120, height = 90): Document {
  const layer = createRasterLayer({ name: 'Photo', width, height });
  return createDocument({ name: 'Look', width, height, layers: [layer] });
}

describe('the fixed 3 × 3 batch geometry', () => {
  it('covers a 10 × 8 document with nine row-major, gap-free, non-overlapping rects', () => {
    const rects = agentLookGridRectsV1(10, 8);
    expect(rects).not.toBeNull();
    expect(rects).toHaveLength(AGENT_LOOK_CELL_COUNT);
    // Row-major order: the first three share a top, the last three a bottom.
    expect(rects!.slice(0, 3).map((rect) => rect.y)).toEqual([0, 0, 0]);
    expect(rects!.map((rect) => rect.x).slice(0, 3)).toEqual([0, 3, 6]);
    // Every document pixel exactly once.
    const seen = new Set<string>();
    let area = 0;
    for (const rect of rects!) {
      area += rect.width * rect.height;
      for (let y = rect.y; y < rect.y + rect.height; y += 1) {
        for (let x = rect.x; x < rect.x + rect.width; x += 1) {
          const key = `${String(x)}:${String(y)}`;
          expect(seen.has(key)).toBe(false);
          seen.add(key);
        }
      }
    }
    expect(area).toBe(80);
    expect(seen.size).toBe(80);
  });

  it('refuses a document that cannot carry the grid', () => {
    expect(agentLookGridRectsV1(2, 300)).toBeNull();
    expect(agentLookGridRectsV1(300, 2)).toBeNull();
    expect(agentLookGridRectsV1(3, 3)).not.toBeNull();
    expect(agentLookGridRectsV1(10.5, 10)).toBeNull();
  });

  it('keeps the whole ten-read batch inside one 256 KiB readback envelope', () => {
    expect(AGENT_LOOK_CELL_COUNT * AGENT_LOOK_CELL_MAX_READBACK_SAMPLES + AGENT_LOOK_BASELINE_MAX_READBACK_SAMPLES)
      .toBe(AGENT_LOOK_BATCH_MAX_READBACK_SAMPLES);
    expect(AGENT_LOOK_BATCH_MAX_READBACK_SAMPLES).toBeLessThanOrEqual(65_536);
    expect(AGENT_LOOK_BATCH_MAX_READBACK_SAMPLES * 4).toBeLessThanOrEqual(256 * 1024);
  });

  it('names all nine locations row-major', () => {
    expect([0, 4, 8].map(agentLookLocationWordV1)).toEqual(['upper left', 'center', 'lower right']);
  });
});

describe('reading one cell and the whole-document baseline', () => {
  const metrics = {
    clipping: { highlights: 120, shadows: 40 },
    'white-balance': { redGreen: 5_400, blueGreen: 4_900 },
    contrast: { p01ToP99: 2_800 },
  };

  it('reads a rect receipt with every metric present', () => {
    expect(readAgentLookCellFactsV1(inspection('rect', 1_000, metrics), 4)).toEqual({
      cellIndex: 4,
      sampleCount: 1_000,
      clippingHighlightsBp: 120,
      clippingShadowsBp: 40,
      whiteBalanceRedGreenBp: 5_400,
      whiteBalanceBlueGreenBp: 4_900,
      contrastP01ToP99Bp: 2_800,
    });
  });

  it('refuses a thin, wrongly scoped, or incomplete receipt rather than reading it clean', () => {
    expect(readAgentLookCellFactsV1(inspection('rect', AGENT_LOOK_MIN_CELL_SAMPLE_COUNT - 1, metrics), 0)).toBeNull();
    expect(readAgentLookCellFactsV1(inspection('document', 1_000, metrics), 0)).toBeNull();
    expect(readAgentLookCellFactsV1(inspection('rect', 1_000, { ...metrics, contrast: {} }), 0)).toBeNull();
    expect(readAgentLookCellFactsV1(null, 0)).toBeNull();
    expect(readAgentLookCellFactsV1(inspection('rect', 1_000, metrics), 9)).toBeNull();
  });

  it('reads the baseline only from a whole-document receipt', () => {
    expect(readAgentLookBaselineFactsV1(inspection('document', 32_768, metrics))).toEqual({
      sampleCount: 32_768,
      contrastP01ToP99Bp: 2_800,
      whiteBalanceRedGreenBp: 5_400,
      whiteBalanceBlueGreenBp: 4_900,
    });
    expect(readAgentLookBaselineFactsV1(inspection('rect', 32_768, metrics))).toBeNull();
  });
});

describe('the v1 thresholds are exact', () => {
  const derive = (facts: Partial<AgentLookCellFactsV1>, base = baseline()) => {
    const cells = neutralCells();
    cells[4] = cell(4, facts);
    return deriveAgentLookFindingsV1({ documentWidth: 300, documentHeight: 300, cells, baseline: base });
  };

  it('holds minus-one / exact / plus-one for highlight and shadow clipping', () => {
    expect(derive({ clippingHighlightsBp: AGENT_LOOK_CLIPPING_THRESHOLD_BP - 1 })).toHaveLength(0);
    expect(derive({ clippingHighlightsBp: AGENT_LOOK_CLIPPING_THRESHOLD_BP })?.[0]?.code).toBe('highlight-clipping-present');
    expect(derive({ clippingHighlightsBp: AGENT_LOOK_CLIPPING_THRESHOLD_BP + 1 })?.[0]?.code).toBe('highlight-clipping-present');
    expect(derive({ clippingShadowsBp: AGENT_LOOK_CLIPPING_THRESHOLD_BP - 1 })).toHaveLength(0);
    expect(derive({ clippingShadowsBp: AGENT_LOOK_CLIPPING_THRESHOLD_BP })?.[0]?.code).toBe('shadow-clipping-present');
  });

  it('holds minus-one / exact / plus-one for the gray-world cast estimate', () => {
    const warm = baseline({ whiteBalanceRedGreenBp: 5_000 + AGENT_LOOK_CAST_THRESHOLD_BP + 1 });
    expect(derive({ whiteBalanceRedGreenBp: 5_000 + AGENT_LOOK_CAST_THRESHOLD_BP - 1 }, warm)).toHaveLength(0);
    expect(derive({ whiteBalanceRedGreenBp: 5_000 + AGENT_LOOK_CAST_THRESHOLD_BP }, warm)?.[0]?.code).toBe('gray-world-cast-estimate');
    expect(derive({ whiteBalanceRedGreenBp: 5_000 + AGENT_LOOK_CAST_THRESHOLD_BP + 1 }, warm)?.[0]?.code).toBe('gray-world-cast-estimate');
  });

  it('holds minus-one / exact / plus-one for low local contrast', () => {
    expect(derive({ contrastP01ToP99Bp: AGENT_LOOK_CONTRAST_THRESHOLD_BP + 1 })).toHaveLength(0);
    expect(derive({ contrastP01ToP99Bp: AGENT_LOOK_CONTRAST_THRESHOLD_BP })?.[0]?.code).toBe('low-local-contrast');
    expect(derive({ contrastP01ToP99Bp: AGENT_LOOK_CONTRAST_THRESHOLD_BP - 1 })?.[0]?.code).toBe('low-local-contrast');
  });
});

describe('ranking, deduplication and determinism', () => {
  function loudCells(): AgentLookCellFactsV1[] {
    const cells = neutralCells();
    // Two Auto Levels candidates in different cells; the more severe wins.
    cells[1] = cell(1, { clippingHighlightsBp: 500 });
    cells[7] = cell(7, { clippingHighlightsBp: 2_000 });
    // One cast candidate and one contrast candidate.
    cells[3] = cell(3, { whiteBalanceRedGreenBp: 6_000 });
    cells[5] = cell(5, { contrastP01ToP99Bp: 1_000 });
    return cells;
  }

  const derived = () => deriveAgentLookFindingsV1({
    documentWidth: 300,
    documentHeight: 300,
    cells: loudCells(),
    baseline: baseline({ whiteBalanceRedGreenBp: 6_000 }),
  });

  it('keeps at most one finding per action and at most three findings', () => {
    const findings = derived();
    expect(findings).not.toBeNull();
    expect(findings!.length).toBeLessThanOrEqual(AGENT_LOOK_MAX_FINDINGS);
    expect(new Set(findings!.map((finding) => finding.actionId)).size).toBe(findings!.length);
    // The severe cell wins Auto Levels; the milder one is not published.
    const levels = findings!.find((finding) => finding.actionId === 'editor.image.auto-levels');
    expect(levels?.cellIndex).toBe(7);
  });

  it('assigns local ordinals 1..n in descending severity order', () => {
    const findings = derived()!;
    expect(findings.map((finding) => finding.ordinal)).toEqual(
      Array.from({ length: findings.length }, (_unused, index) => index + 1),
    );
    for (let index = 1; index < findings.length; index += 1) {
      expect(findings[index - 1]!.severityRatioBp).toBeGreaterThanOrEqual(findings[index]!.severityRatioBp);
    }
  });

  it('prefers a highlight over a shadow at equal severity, then the lower cell', () => {
    const cells = neutralCells();
    cells[6] = cell(6, { clippingShadowsBp: 900 });
    cells[2] = cell(2, { clippingHighlightsBp: 900 });
    const findings = deriveAgentLookFindingsV1({ documentWidth: 300, documentHeight: 300, cells, baseline: baseline() })!;
    expect(findings).toHaveLength(1);
    expect(findings[0]!.code).toBe('highlight-clipping-present');
    expect(findings[0]!.cellIndex).toBe(2);
  });

  it('produces a deep-equal frozen result for identical input', () => {
    const first = derived()!;
    const second = derived()!;
    expect(second).toEqual(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first[0])).toBe(true);
    expect(first[0]!.executionAuthority).toBe('none');
  });

  it('refuses the whole batch when one cell is missing, short, or misaligned', () => {
    const cells = neutralCells();
    cells[2] = null as unknown as AgentLookCellFactsV1;
    expect(deriveAgentLookFindingsV1({ documentWidth: 300, documentHeight: 300, cells, baseline: baseline() })).toBeNull();
    const misaligned = neutralCells();
    misaligned[2] = cell(5);
    expect(deriveAgentLookFindingsV1({ documentWidth: 300, documentHeight: 300, cells: misaligned, baseline: baseline() })).toBeNull();
    expect(deriveAgentLookFindingsV1({ documentWidth: 300, documentHeight: 300, cells: neutralCells(), baseline: null })).toBeNull();
    expect(deriveAgentLookFindingsV1({ documentWidth: 2, documentHeight: 300, cells: neutralCells(), baseline: baseline() })).toBeNull();
    expect(deriveAgentLookFindingsV1({ documentWidth: 300, documentHeight: 300, cells: neutralCells().slice(1), baseline: baseline() })).toBeNull();
  });

  it('anchors each finding at the centre of its own cell', () => {
    const findings = derived()!;
    const rects = agentLookGridRectsV1(300, 300)!;
    for (const finding of findings) {
      const rect = rects[finding.cellIndex]!;
      expect(finding.rect).toEqual(rect);
      expect(finding.anchor).toEqual({ x: rect.x + Math.floor(rect.width / 2), y: rect.y + Math.floor(rect.height / 2) });
    }
  });
});

describe('the Look check expectation', () => {
  it('asks tone actions for a measurable increase bounded by the remaining headroom', () => {
    const expectation = agentLookExpectationV1('editor.image.auto-levels', baseline({ contrastP01ToP99Bp: 4_000 }), cell(0));
    expect(expectation).toEqual({
      version: 'agent-outcome-expectation-v1',
      scope: 'whole-image',
      assertions: [{ metric: 'contrast-p01-to-p99', comparator: 'increase', rangeBp: [1, 6_000] }],
    });
  });

  it('refuses to author an expectation with no honest movement left', () => {
    expect(agentLookExpectationV1('editor.image.auto-contrast', baseline({ contrastP01ToP99Bp: 10_000 }), cell(0))).toBeNull();
  });

  it('asserts one axis per out-of-band whole-image ratio, in the measured direction', () => {
    const warm = agentLookExpectationV1(
      'editor.image.auto-white-balance',
      baseline({ whiteBalanceRedGreenBp: 6_000, whiteBalanceBlueGreenBp: 4_000 }),
      cell(0, { whiteBalanceRedGreenBp: 6_200, whiteBalanceBlueGreenBp: 3_900 }),
    );
    expect(warm?.assertions).toEqual([
      { metric: 'white-balance-red-green', comparator: 'decrease', rangeBp: [1, 6_000] },
      { metric: 'white-balance-blue-green', comparator: 'increase', rangeBp: [1, 6_000] },
    ]);
  });

  it('discards a cast candidate whose cell disagrees with the whole image', () => {
    // The cell reads warm; the image reads cool. The whole-image correction
    // cannot honestly discharge that finding, so no expectation exists and
    // §3.7 drops the candidate.
    expect(agentLookExpectationV1(
      'editor.image.auto-white-balance',
      baseline({ whiteBalanceRedGreenBp: 4_000 }),
      cell(0, { whiteBalanceRedGreenBp: 6_000 }),
    )).toBeNull();
    const cells = neutralCells();
    cells[4] = cell(4, { whiteBalanceRedGreenBp: 6_000 });
    expect(deriveAgentLookFindingsV1({
      documentWidth: 300,
      documentHeight: 300,
      cells,
      baseline: baseline({ whiteBalanceRedGreenBp: 4_000 }),
    })).toHaveLength(0);
  });

  it('gives every published finding a whole-image expectation', () => {
    const cells = neutralCells();
    cells[0] = cell(0, { clippingHighlightsBp: 400 });
    const findings = deriveAgentLookFindingsV1({ documentWidth: 300, documentHeight: 300, cells, baseline: baseline() })!;
    expect(findings).toHaveLength(1);
    expect(findings[0]!.expectation.scope).toBe('whole-image');
    expect(findings[0]!.expectation.assertions.length).toBeGreaterThan(0);
  });
});

describe('eligibility is honest about what Look can correct', () => {
  it('admits one visible, unlocked, full-canvas raster layer with effects already on it', () => {
    const document = fullCanvasDocument();
    const layer = document.layers[0]!;
    layer.effects = [createAdjustmentNode('exposure')];
    expect(agentLookEligibilityV1(document)).toEqual({ eligible: true, layerId: layer.id });
  });

  it('refuses every excluded document or layer feature before offering a fix', () => {
    const reasons: readonly [string, (document: Document) => void][] = [
      ['not-one-layer', (document) => { document.layers.push(createAdjustmentLayer({ name: 'Curves', width: 120, height: 90, effects: [] })); }],
      ['layer-hidden-or-locked', (document) => { document.layers[0]!.visible = false; }],
      ['layer-hidden-or-locked', (document) => { document.layers[0]!.locked = true; }],
      ['layer-not-plain', (document) => { document.layers[0]!.opacity = 0.5; }],
      ['layer-not-plain', (document) => { document.layers[0]!.blendMode = 'multiply'; }],
      ['layer-not-plain', (document) => { document.layers[0]!.clipToBelow = true; }],
      ['layer-not-plain', (document) => { document.layers[0]!.hasMask = true; }],
      ['layer-not-plain', (document) => { document.layers[0]!.styles = [{ kind: 'stroke' } as never]; }],
      ['layer-not-full-canvas', (document) => { document.layers[0]!.rotation = 0.2; }],
      ['layer-not-full-canvas', (document) => { document.layers[0]!.offset = { x: 4, y: 0 }; }],
      ['layer-not-full-canvas', (document) => { document.layers[0]!.size = { w: 10, h: 10 }; }],
      ['layer-has-sidecar', (document) => { document.layers[0]!.text = { content: 'hi' } as never; }],
      ['document-has-selection', (document) => {
        (document as { selection: unknown }).selection = { width: 120, height: 90, data: new Float32Array(120 * 90), bounds: null };
      }],
    ];
    for (const [reason, mutate] of reasons) {
      const document = fullCanvasDocument();
      mutate(document);
      expect(agentLookEligibilityV1(document)).toEqual({ eligible: false, reason });
    }
  });

  it('refuses a document smaller than the grid and a missing document', () => {
    const tiny = createDocument({ name: 'Tiny', width: 2, height: 2, layers: [createRasterLayer({ name: 'p', width: 2, height: 2 })] });
    expect(agentLookEligibilityV1(tiny)).toEqual({ eligible: false, reason: 'document-too-small' });
    expect(agentLookEligibilityV1(null)).toEqual({ eligible: false, reason: 'not-one-layer' });
  });

  it('refuses when the single raster is not the active layer', () => {
    const document = fullCanvasDocument();
    (document as { activeLayerId: string | null }).activeLayerId = 'someone-else';
    expect(agentLookEligibilityV1(document)).toEqual({ eligible: false, reason: 'layer-not-active-raster' });
  });
});
