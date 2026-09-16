import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

import { codeOnly } from '@/test/sourceText';

import type { AgentCheckpointDiffResultV1 } from './agentObservationContractV2';
import { AGENT_IMAGE_INSPECTION_V1, type AgentImageInspectionV1 } from './agentImageInspection';
import {
  AGENT_EDIT_CRITIC_CODES_V1,
  AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1,
  AGENT_EDIT_CRITIC_SCOPE_LINE_V1,
  AGENT_EDIT_CRITIC_V1,
  CHROMA_GAMUT_CLIP_TRIGGER_BP,
  HIGHLIGHT_CLIPPING_TRIGGER_BP,
  PERCEPTUAL_LARGE_FLOOR_BP,
  PERCEPTUAL_NEGLIGIBLE_CEILING_BP,
  SHADOW_CLIPPING_TRIGGER_BP,
  TONE_BANDING_EMPTY_INTERIOR_BIN_TRIGGER,
  TONE_BANDING_TRIGGER_BP,
  WHITE_BALANCE_DRIFT_TRIGGER_BP,
  ZONE_CONTRAST_COLLAPSE_TRIGGER_BP,
  criticChromaGamutClippedV1,
  criticHighlightClippingIntroducedV1,
  criticPerceptualChangeLargeV1,
  criticPerceptualChangeNegligibleV1,
  criticShadowClippingIntroducedV1,
  criticToneBandingSuspectedV1,
  criticWhiteBalanceDriftedV1,
  criticZoneContrastCollapsedV1,
  describeAgentEditCriticFindingV1,
  describeAgentEditCriticUnverifiableV1,
  evaluateAgentEditCriticsV1,
  type AgentEditCriticCodeV1,
  type AgentEditCriticFindingV1,
  type AgentEditCriticOutcomeV1,
} from './agentEditCritic';

const MODULE_PATH = join(import.meta.dirname, 'agentEditCritic.ts');
/**
 * The module's code, comments blanked ({@link codeOnly}).
 *
 * Every scan below asks what the module DOES. Its header argues at length
 * against the authority it refuses, so it necessarily names `dispatch`, a keep
 * surface and an undo surface; reading raw source would make the explanation
 * the failure.
 */
const MODULE_CODE = codeOnly(readFileSync(MODULE_PATH, 'utf8'));

function histogramBins(interiorEmpty: number): Record<string, number> {
  const bins: Record<string, number> = {};
  for (let bin = 0; bin < 16; bin += 1) {
    // Empty the requested count of interior bins from bin01 upward.
    const empty = bin >= 1 && bin <= 14 && bin <= interiorEmpty;
    bins[`bin${String(bin).padStart(2, '0')}`] = empty ? 0 : 625;
  }
  return bins;
}

interface InspectionFixtureOverrides {
  readonly clippingHighlights?: number;
  readonly clippingShadows?: number;
  readonly redGreen?: number;
  readonly blueGreen?: number;
  readonly highlightsMean?: number;
  readonly shadowsMean?: number;
  readonly gamutClipped?: number;
  readonly emptyInteriorBins?: number;
}

function inspection(overrides: InspectionFixtureOverrides = {}): AgentImageInspectionV1 {
  return {
    version: AGENT_IMAGE_INSPECTION_V1,
    scope: 'document',
    sampleCount: 64,
    metrics: {
      clipping: {
        highlights: overrides.clippingHighlights ?? 0,
        shadows: overrides.clippingShadows ?? 0,
      },
      'white-balance': {
        redGreen: overrides.redGreen ?? 5000,
        blueGreen: overrides.blueGreen ?? 5000,
      },
      'zone-stats': {
        highlightsMean: overrides.highlightsMean ?? 8000,
        midtonesMean: 5000,
        shadowsMean: overrides.shadowsMean ?? 2000,
      },
      saturation: {
        gamutClipped: overrides.gamutClipped ?? 0,
        meanChroma: 1200,
        p95Chroma: 4000,
      },
      'luminance-histogram': histogramBins(overrides.emptyInteriorBins ?? 0),
    },
    digest: 'a'.repeat(64),
  };
}

function diffReceipt(
  metrics: AgentCheckpointDiffResultV1['metrics'],
): AgentCheckpointDiffResultV1 {
  return {
    version: 'checkpoint-diff-v1',
    algorithm: 'srgb8-rgba-absolute-v1',
    scope: 'document',
    samplerVersion: 'test-sampler-v1',
    documentWidth: 64,
    documentHeight: 48,
    baselineRevision: 1,
    baselinePreviewDigest: 'a'.repeat(64),
    revision: 2,
    previewDigest: 'b'.repeat(64),
    metrics,
  };
}

const DIFF_WITHOUT_DELTA_E = diffReceipt({
  'changed-pixel-coverage': 5000,
  'mean-absolute-rgba-delta': 400,
  'max-absolute-rgba-delta': 2000,
});

function diffWithMeanDeltaE(meanDeltaEBp: number): AgentCheckpointDiffResultV1 {
  return diffReceipt({
    'changed-pixel-coverage': 5000,
    'mean-absolute-rgba-delta': 400,
    'max-absolute-rgba-delta': 2000,
    'mean-delta-e': meanDeltaEBp,
    'p95-delta-e': Math.min(10_000, meanDeltaEBp * 2),
  });
}

function findingOf(outcome: AgentEditCriticOutcomeV1): AgentEditCriticFindingV1 {
  expect(outcome.status).toBe('finding');
  if (outcome.status !== 'finding') throw new Error('expected a finding');
  return outcome.finding;
}

/**
 * One positive and one negative evaluation per critic code, used both for
 * the per-critic assertions and for the closed-vocabulary coverage check.
 */
const CASES: readonly {
  readonly code: AgentEditCriticCodeV1;
  readonly positive: () => AgentEditCriticOutcomeV1;
  readonly negative: () => AgentEditCriticOutcomeV1;
}[] = [
  {
    code: 'highlight-clipping-introduced',
    positive: () => criticHighlightClippingIntroducedV1(
      inspection(), inspection({ clippingHighlights: HIGHLIGHT_CLIPPING_TRIGGER_BP + 50 }),
    ),
    negative: () => criticHighlightClippingIntroducedV1(
      inspection(), inspection({ clippingHighlights: HIGHLIGHT_CLIPPING_TRIGGER_BP - 1 }),
    ),
  },
  {
    code: 'shadow-clipping-introduced',
    positive: () => criticShadowClippingIntroducedV1(
      inspection(), inspection({ clippingShadows: SHADOW_CLIPPING_TRIGGER_BP }),
    ),
    negative: () => criticShadowClippingIntroducedV1(
      inspection({ clippingShadows: 400 }), inspection({ clippingShadows: 420 }),
    ),
  },
  {
    code: 'white-balance-drifted',
    positive: () => criticWhiteBalanceDriftedV1(
      inspection(), inspection({ blueGreen: 5000 + WHITE_BALANCE_DRIFT_TRIGGER_BP + 50 }),
    ),
    negative: () => criticWhiteBalanceDriftedV1(
      inspection(), inspection({ redGreen: 5000 + WHITE_BALANCE_DRIFT_TRIGGER_BP - 1 }),
    ),
  },
  {
    code: 'perceptual-change-negligible',
    positive: () => criticPerceptualChangeNegligibleV1(
      diffWithMeanDeltaE(PERCEPTUAL_NEGLIGIBLE_CEILING_BP - 1),
    ),
    negative: () => criticPerceptualChangeNegligibleV1(
      diffWithMeanDeltaE(PERCEPTUAL_NEGLIGIBLE_CEILING_BP),
    ),
  },
  {
    code: 'perceptual-change-large',
    positive: () => criticPerceptualChangeLargeV1(
      diffWithMeanDeltaE(PERCEPTUAL_LARGE_FLOOR_BP + 500),
    ),
    negative: () => criticPerceptualChangeLargeV1(diffWithMeanDeltaE(PERCEPTUAL_LARGE_FLOOR_BP)),
  },
  {
    code: 'zone-contrast-collapsed',
    positive: () => criticZoneContrastCollapsedV1(
      inspection({ highlightsMean: 8000, shadowsMean: 2000 }),
      inspection({ highlightsMean: 6000, shadowsMean: 3000 }),
    ),
    negative: () => criticZoneContrastCollapsedV1(
      inspection({ highlightsMean: 8000, shadowsMean: 2000 }),
      inspection({
        highlightsMean: 8000,
        shadowsMean: 2000 + ZONE_CONTRAST_COLLAPSE_TRIGGER_BP - 1,
      }),
    ),
  },
  {
    code: 'chroma-gamut-clipped',
    positive: () => criticChromaGamutClippedV1(
      inspection(), inspection({ gamutClipped: CHROMA_GAMUT_CLIP_TRIGGER_BP + 100 }),
    ),
    negative: () => criticChromaGamutClippedV1(
      inspection(), inspection({ gamutClipped: CHROMA_GAMUT_CLIP_TRIGGER_BP - 1 }),
    ),
  },
  {
    code: 'tone-banding-suspected',
    positive: () => criticToneBandingSuspectedV1(
      inspection(),
      inspection({ emptyInteriorBins: TONE_BANDING_EMPTY_INTERIOR_BIN_TRIGGER }),
    ),
    negative: () => criticToneBandingSuspectedV1(
      inspection(),
      inspection({ emptyInteriorBins: TONE_BANDING_EMPTY_INTERIOR_BIN_TRIGGER - 1 }),
    ),
  },
];

describe('agent edit critics — closed vocabulary', () => {
  it('exercises every critic code in one positive and one negative case', () => {
    const coveredCodes: AgentEditCriticCodeV1[] = [];
    for (const testCase of CASES) {
      const positive = findingOf(testCase.positive());
      expect(positive.code, testCase.code).toBe(testCase.code);
      expect(positive.magnitudeBp, testCase.code).toBeGreaterThanOrEqual(0);
      expect(['note', 'caution']).toContain(positive.severity);
      expect(testCase.negative().status, testCase.code).toBe('clean');
      coveredCodes.push(testCase.code);
    }
    expect(new Set(coveredCodes)).toEqual(new Set(AGENT_EDIT_CRITIC_CODES_V1));
  });

  it('pins every trigger constant at its documented value', () => {
    // The positive/negative cases above sit relative to these constants so
    // they always straddle the boundary; this pin is what makes a silently
    // moved threshold red. Changing a trigger is a deliberate, visible edit
    // here — the thresholds are asserted decisions, not validated facts.
    expect(HIGHLIGHT_CLIPPING_TRIGGER_BP).toBe(100);
    expect(SHADOW_CLIPPING_TRIGGER_BP).toBe(100);
    expect(WHITE_BALANCE_DRIFT_TRIGGER_BP).toBe(250);
    expect(PERCEPTUAL_NEGLIGIBLE_CEILING_BP).toBe(100);
    expect(PERCEPTUAL_LARGE_FLOOR_BP).toBe(1000);
    expect(ZONE_CONTRAST_COLLAPSE_TRIGGER_BP).toBe(1000);
    expect(CHROMA_GAMUT_CLIP_TRIGGER_BP).toBe(100);
    expect(TONE_BANDING_EMPTY_INTERIOR_BIN_TRIGGER).toBe(3);
  });

  it('reports finding magnitudes as the measured basis-point movement', () => {
    const highlight = findingOf(criticHighlightClippingIntroducedV1(
      inspection({ clippingHighlights: 100 }), inspection({ clippingHighlights: 340 }),
    ));
    expect(highlight.magnitudeBp).toBe(240);
    const banding = findingOf(criticToneBandingSuspectedV1(
      inspection(), inspection({ emptyInteriorBins: 4 }),
    ));
    // Four newly empty interior bins at 625 bp of luminance domain each.
    expect(banding.magnitudeBp).toBe(2500);
  });
});

describe('agent edit critics — fail closed', () => {
  it('marks every critic unverifiable on wholly absent evidence', () => {
    const report = evaluateAgentEditCriticsV1(null, null, null);
    expect(report.version).toBe(AGENT_EDIT_CRITIC_V1);
    expect(report.findings).toEqual([]);
    expect(new Set(report.unverifiable)).toEqual(new Set(AGENT_EDIT_CRITIC_CODES_V1));
  });

  it('treats an absent mean-delta-e as unverifiable, never as zero', () => {
    // The ΔE pair is an optional all-or-nothing receipt extension; a receipt
    // without it must not read as "negligible change".
    const report = evaluateAgentEditCriticsV1(inspection(), inspection(), DIFF_WITHOUT_DELTA_E);
    expect(report.unverifiable).toContain('perceptual-change-negligible');
    expect(report.unverifiable).toContain('perceptual-change-large');
    const findingCodes = report.findings.map((entry) => entry.code);
    expect(findingCodes).not.toContain('perceptual-change-negligible');
    expect(findingCodes).not.toContain('perceptual-change-large');
  });

  it('scopes a missing metric group to its own critics only', () => {
    const base = inspection();
    const metrics: Record<string, unknown> = { ...base.metrics };
    delete metrics['saturation'];
    const partial: AgentImageInspectionV1 = { ...base, metrics };
    const report = evaluateAgentEditCriticsV1(partial, partial, diffWithMeanDeltaE(500));
    expect(report.unverifiable).toEqual(['chroma-gamut-clipped']);
  });

  it('treats malformed metric values as unverifiable instead of throwing', () => {
    const malformed = {
      ...inspection(),
      metrics: {
        clipping: { highlights: 'not-a-number', shadows: -5 },
        'white-balance': { redGreen: 10_001, blueGreen: 0.5 },
        'zone-stats': null,
        saturation: 42,
        'luminance-histogram': { bin01: Number.NaN },
      },
    } as unknown as AgentImageInspectionV1;
    const report = evaluateAgentEditCriticsV1(malformed, malformed, diffWithMeanDeltaE(500));
    expect(report.findings).toEqual([]);
    expect(new Set(report.unverifiable)).toEqual(new Set([
      'highlight-clipping-introduced',
      'shadow-clipping-introduced',
      'white-balance-drifted',
      'zone-contrast-collapsed',
      'chroma-gamut-clipped',
      'tone-banding-suspected',
    ]));
  });

  it('is deterministic and returns frozen reports in declared code order', () => {
    const before = inspection();
    const after = inspection({
      clippingHighlights: 300,
      clippingShadows: 300,
      gamutClipped: 300,
    });
    const first = evaluateAgentEditCriticsV1(before, after, null);
    const second = evaluateAgentEditCriticsV1(before, after, null);
    expect(first).toEqual(second);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.findings)).toBe(true);
    expect(Object.isFrozen(first.unverifiable)).toBe(true);
    expect(first.findings.map((entry) => entry.code)).toEqual([
      'highlight-clipping-introduced',
      'shadow-clipping-introduced',
      'chroma-gamut-clipped',
    ]);
  });

  it('declares only real inspection metric groups for the shared readback', () => {
    expect([...AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1].sort()).toEqual([
      'clipping',
      'luminance-histogram',
      'saturation',
      'white-balance',
      'zone-stats',
    ]);
  });
});

describe('agent edit critics — measurement voice, no taste', () => {
  // A deterministic critic measures whether pixels moved as claimed. It says
  // nothing about whether the photograph is pleasing, and no emitted string
  // may imply that it does.
  const TASTE_LEXICON = /\b(better|worse|good|bad|improved|degraded|quality|beautiful|ugly|looks)\b/i;

  it('keeps every emitted copy string free of taste words', () => {
    const copy: string[] = [AGENT_EDIT_CRITIC_SCOPE_LINE_V1];
    for (const testCase of CASES) {
      copy.push(describeAgentEditCriticFindingV1(findingOf(testCase.positive())));
    }
    for (const code of AGENT_EDIT_CRITIC_CODES_V1) {
      copy.push(describeAgentEditCriticUnverifiableV1(code));
    }
    for (const line of copy) {
      expect(line, line).not.toMatch(TASTE_LEXICON);
      expect(line.length).toBeGreaterThan(0);
    }
  });

  it('speaks percentages to humans and states unverifiable critics outright', () => {
    const highlight = findingOf(criticHighlightClippingIntroducedV1(
      inspection(), inspection({ clippingHighlights: 240 }),
    ));
    expect(describeAgentEditCriticFindingV1(highlight)).toBe(
      'Highlight clipping increased 2.4%.',
    );
    expect(describeAgentEditCriticUnverifiableV1('perceptual-change-large')).toBe(
      'Perceptual change: not measured (no ΔE receipt).',
    );
  });
});

/**
 * cr8a's six allowlisted files, each classified by the ONLY shape in which it
 * is allowed to name this module.
 *
 * A bare allowlist stops being a guard the moment it has entries: it says
 * "these files may mention the critic" and nothing about how. The classes
 * below are what keeps the AX30 M8 property alive with consumers in the tree —
 * `dynamic-consumer` may load the evaluator, but only through a literal
 * `import(...)` that Rollup can see and split; `type-only` may not load it at
 * all; `test` may do as it likes, because a test is not shipped.
 */
const CR8A_CRITIC_REFERENCES: readonly Readonly<{
  path: string;
  kind: 'dynamic-consumer' | 'type-only' | 'test';
}>[] = [
  {
    kind: 'type-only',
    path: 'src/lib/automation/agent/review/agentCriticProjectionV1.ts',
  },
  { kind: 'test', path: 'src/lib/automation/agent/review/agentCriticProjectionV1.test.ts' },
  { kind: 'type-only', path: 'src/ui/automation/agentRun/workspace/copy.ts' },
  { kind: 'type-only', path: 'src/ui/automation/agentRun/workspace/criticVoiceCopy.ts' },
  { kind: 'test', path: 'src/ui/automation/agentRun/workspace/criticVoiceCopy.test.ts' },
  {
    kind: 'dynamic-consumer',
    path: 'src/ui/automation/agentRun/workspace/CriticFrameVoices.tsx',
  },
  { kind: 'test', path: 'src/ui/automation/agentRun/workspace/CriticFrameVoices.test.tsx' },
  /*
    cr8a-feed (2026-09-04, spec § 3.9 rule 3). cr8b shipped
    `AutomationJobCriticDisclosure.tsx` with `thresholdBpByCriticId` as an
    injected optional because this allowlist admitted only its executor at the
    time (cr8b deviation 4); the injection now has its supplier. The disclosure
    is the fourth reviewed dynamic consumer § 3.1 names: it loads the evaluator
    through one memoised literal `import(...)` and reads only the eight
    declared triggers, so the findings band can rank by threshold-normalised
    excess instead of comparing raw magnitudes in six different dimensions. It
    never evaluates a report and never rebuilds the code → threshold mapping —
    `agentCriticRuntimeFromModuleV1` stays the one place that does, loaded on
    the same dynamic edge so the Jobs chunk's static graph is unchanged.
  */
  {
    kind: 'dynamic-consumer',
    path: 'src/ui/automation/jobs/AutomationJobCriticDisclosure.tsx',
  },
  // Its sibling test holds the one assertion that keeps the disclosure's
  // inline threshold map and `agentCriticRuntimeFromModuleV1`'s from drifting.
  // The disclosure builds its own because a dynamic edge from the PRECACHED
  // Jobs surface to the projection module cost 2.03 kB of install precache —
  // measured, and what § 6.4 forbids; the assertion is what makes the second
  // spelling safe rather than a second source of truth.
  { kind: 'test', path: 'src/ui/automation/jobs/AutomationJobCriticDisclosure.test.tsx' },
  // ── cr8c additive lines (2026-09-04, spec §3.4/§3.5). Keep these when the
  // cr8a evidence-feed lane rewrites the entries above; they name a different
  // root. The editor Guard is the second production dynamic consumer: its
  // controller owns `editor-coach-lazy`'s one memoised literal `import(...)`,
  // and its two test files name the module only to assert that boundary — the
  // commit test proves `editorGuardCommit.ts` never reaches the evaluator at
  // all, and the controller test drives the injected loader. No production file
  // under `src/ui/canvas/editor-coach-lazy/` other than the controller may name
  // the critic, which the classification case below now also holds.
  // The root's two `import type` files: the vocabulary module needs the code
  // union so a rename there is a compile error here, and the correction
  // compiler needs the report shape to gate an offer. `isolatedModules`
  // guarantees both emit nothing.
  { kind: 'type-only', path: 'src/ui/canvas/editor-coach-lazy/editorGuardTypes.ts' },
  { kind: 'type-only', path: 'src/ui/canvas/editor-coach-lazy/editorGuardCorrectionV1.ts' },
  { kind: 'type-only', path: 'src/ui/canvas/editor-coach-lazy/editorGuardHistoryCache.ts' },
  { kind: 'test', path: 'src/ui/canvas/editor-coach-lazy/editorGuardHistoryCache.test.ts' },
  {
    kind: 'dynamic-consumer',
    path: 'src/ui/canvas/editor-coach-lazy/useEditorGuardController.ts',
  },
  { kind: 'test', path: 'src/ui/canvas/editor-coach-lazy/useEditorGuardController.test.tsx' },
  { kind: 'test', path: 'src/ui/canvas/editor-coach-lazy/editorGuardCommit.test.ts' },
  // Enumerates the closed code union to prove that six of the eight codes get
  // no candidate at all; a static type-and-value import in a test file, never
  // in production.
  { kind: 'test', path: 'src/ui/canvas/editor-coach-lazy/editorGuardCorrectionV1.test.ts' },
];

/**
 * The complete reviewed set of production consumers that may load the
 * evaluator at runtime, across all three CR8 lanes (spec §3.1). A fifth name
 * is a contract failure, not a merge detail.
 */
const CR8_REVIEWED_DYNAMIC_CONSUMERS = new Set([
  'CriticFrameVoices.tsx',
  'useEditorGuardController.ts',
  'projectBatchExecutor.ts',
  'AutomationJobCriticDisclosure.tsx',
]);

describe('agent edit critics — purity and authority isolation', () => {
  it('contains no nondeterminism, network, storage, or environment reads', () => {
    expect(MODULE_CODE).not.toMatch(
      /Math\.random|Date\.now|new Date|fetch\(|localStorage|sessionStorage|indexedDB|import\.meta\.env/,
    );
  });

  it('references no keep, undo, stop, or auto-decision surface', () => {
    // §2.2: an advisory verdict must not auto-keep or auto-undo anything.
    // The module may not even name a decision affordance.
    expect(MODULE_CODE).not.toMatch(
      /keepReviewedResult|undoReviewedResult|onKeep|onUndo|onStop|autoKeep|autoUndo|dispatch/i,
    );
  });

  it('is named only by explicitly reviewed consumers and their tests', () => {
    // The mechanical form of the no-new-authority argument: until a wiring
    // lane extends this allowlist in an explicit, reviewable edit, no shipped
    // module — repair driver, milestone path, outcome grading, any keep/undo
    // surface — can read a critic verdict at all.
    const allowed = new Set([
      'src/lib/automation/agent/agentEditCritic.ts',
      'src/lib/automation/agent/agentEditCritic.test.ts',
      // cr3b's CanvasView boundary test (2026-09-03) names the critic in its
      // list of modules CanvasView must never import; a textual mention that
      // exists to keep the critic OUT of the eager graph is not an import.
      'src/ui/canvas/CanvasView.agentCapability.test.ts',
      // cr8b (2026-09-04, spec §3.1/§3.8): the Jobs in-transient capture is the
      // ONE production dynamic consumer — a literal `await import(...)` inside
      // `projectBatchExecutor.ts`, never a static value import. The orchestrator
      // added this line on main because the file is lane 8a's and 8b ran
      // concurrently; the assertion below holds the dynamic-only shape.
      'src/lib/automation/project/jobs/projectBatchExecutor.ts',
      // cr8a (2026-09-04, spec §3.1/§3.2). Six files, one production dynamic
      // consumer among them. `CriticFrameVoices.tsx` owns the frame surface's
      // memoised literal `import(...)`; the other three production files reach
      // this module ONLY through `import type`, which `isolatedModules`
      // guarantees emits nothing — the projection needs the code union and the
      // report shape, the copy table is keyed by the code union so a rename
      // there is a compile error here, and the formatter validates a finding.
      // The next case classifies every one of them and holds the shape, so
      // this list widening does not weaken what the scan proves.
      ...CR8A_CRITIC_REFERENCES.map((entry) => entry.path),
      // CC5 / ADR 0077: independently measured evidence is loaded on demand,
      // separately from advisory model judgments and never as execution authority.
      'src/lib/automation/agent/creativePlanner/creativePlannerCritique.ts',
      'src/lib/automation/agent/creativePlanner/creativePlannerCritique.test.ts',
    ]);
    const srcRoot = join(process.cwd(), 'src');
    const files: string[] = [];
    const walk = (root: string): void => {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        const path = join(root, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(entry.name)) files.push(path);
      }
    };
    walk(srcRoot);
    for (const path of files) {
      const relativePath = relative(process.cwd(), path).split(sep).join('/');
      if (allowed.has(relativePath)) continue;
      expect(
        /agentEditCritic/.test(codeOnly(readFileSync(path, 'utf8'))),
        `unexpected critic reference in ${relativePath}`,
      ).toBe(false);
    }
  });

  it('loads the creative comparative evaluator only through a literal dynamic import', () => {
    const source = codeOnly(readFileSync(
      join(process.cwd(), 'src/lib/automation/agent/creativePlanner/creativePlannerCritique.ts'),
      'utf8',
    ));
    expect(/^import\s+(?!type\s)[^;]*from\s+'@\/lib\/automation\/agent\/agentEditCritic'/m.test(source)).toBe(false);
    expect(/await import\('@\/lib\/automation\/agent\/agentEditCritic'\)/.test(source)).toBe(true);
    expect(source).not.toMatch(/executeExactAgentDocumentCommand|keepReviewedResult|undoReviewedResult|dispatch/);
  });

  it('reaches the Jobs executor only through a literal dynamic import (cr8b)', () => {
    // The allowlisted production consumer may name the critic in exactly one
    // shape: `import('@/lib/automation/agent/agentEditCritic')`. A static value
    // import would pull the critic into whatever chunk the executor lives in.
    const executor = codeOnly(readFileSync(
      join(process.cwd(), 'src/lib/automation/project/jobs/projectBatchExecutor.ts'),
      'utf8',
    ));
    const staticImport = /^import\s+(?!type\s)[^;]*from\s+'@\/lib\/automation\/agent\/agentEditCritic'/m;
    expect(staticImport.test(executor), 'a static value import of the critic').toBe(false);
    if (/agentEditCritic/.test(executor)) {
      expect(
        /import\('@\/lib\/automation\/agent\/agentEditCritic'\)/.test(executor),
        'the critic mention is not a literal dynamic import',
      ).toBe(true);
    }
  });

  it('reaches every cr8a consumer as a type or a literal dynamic import, never a static value import', () => {
    // The shape guard behind the widened allowlist. A static value import from
    // any of these would drag the eight critics into whatever chunk the file
    // lives in — for `copy.ts` that is the whole Agent Run surface — which is
    // exactly the AX30 M8 failure the `agent-learn-lazy` pin exists to prevent.
    const staticValueImport =
      /^import\s+(?!type\s)[^;]*from\s+'@\/lib\/automation\/agent\/agentEditCritic'/m;
    // `typeof import(...)` is a type query and emits nothing, so it must not be
    // mistaken for the real dynamic edge.
    const literalDynamicImport =
      /(?<!typeof\s)import\('@\/lib\/automation\/agent\/agentEditCritic'\)/;
    for (const entry of CR8A_CRITIC_REFERENCES) {
      const source = readFileSync(join(process.cwd(), entry.path), 'utf8');
      expect(/agentEditCritic/.test(source), `${entry.path} no longer names the critic`)
        .toBe(true);
      if (entry.kind === 'test') continue;
      expect(
        staticValueImport.test(source),
        `${entry.path} statically imports the critic as a value`,
      ).toBe(false);
      expect(
        literalDynamicImport.test(source),
        `${entry.path} should be ${entry.kind}`,
      ).toBe(entry.kind === 'dynamic-consumer');
    }
  });

  it('admits no production dynamic consumer outside the reviewed CR8 set', () => {
    for (const entry of CR8A_CRITIC_REFERENCES) {
      if (entry.kind !== 'dynamic-consumer') continue;
      const segments = entry.path.split('/');
      const basename = segments[segments.length - 1] ?? '';
      expect(
        CR8_REVIEWED_DYNAMIC_CONSUMERS.has(basename),
        `${basename} is not one of CR8's four reviewed dynamic consumers`,
      ).toBe(true);
    }
  });

  it('derives the tone-banding trigger here rather than in a consumer (cr8a)', () => {
    // §3.1 rule 4: the bin span is module-private, so a presentation surface
    // could not build this threshold without copying one of its two factors —
    // a second source of truth for a number this module owns. Exporting the
    // product is the one narrow evaluator change CR8 is allowed to make.
    expect(TONE_BANDING_TRIGGER_BP).toBe(1875);
    expect(TONE_BANDING_TRIGGER_BP % TONE_BANDING_EMPTY_INTERIOR_BIN_TRIGGER).toBe(0);
    // It is the magnitude the tone-banding critic reports at exactly its own
    // trigger, so "how far past the trigger" is a question with an answer.
    const banding = criticToneBandingSuspectedV1(
      inspection(), inspection({ emptyInteriorBins: TONE_BANDING_EMPTY_INTERIOR_BIN_TRIGGER }),
    );
    expect(findingOf(banding).magnitudeBp).toBe(TONE_BANDING_TRIGGER_BP);
  });

  it('stays out of the outcome-assertion grading vocabulary', () => {
    // The diagnosis-vs-outcome-target line, held mechanically: nothing in the
    // grading, tool-surface, provider-turn, or policy modules may name the
    // critic, and the critic module may not import the outcome evaluator.
    const graded = [
      'src/lib/automation/agent/agentOutcomeAssertion.ts',
      'src/lib/automation/agent/agentToolSurface.ts',
      'src/lib/automation/agent/agentProviderTurn.ts',
      'src/lib/automation/agent/agentExecutionPolicy.ts',
      'src/lib/automation/agent/agentPolicyFeedback.ts',
    ];
    for (const path of graded) {
      expect(
        /agentEditCritic/.test(codeOnly(readFileSync(join(process.cwd(), path), 'utf8'))),
        path,
      ).toBe(false);
    }
    // The module's header comment names the exclusion it argues against, so
    // this pin is on imports: the critic may never pull the outcome grammar
    // into scope, which is what would make its codes constructible there.
    expect(MODULE_CODE).not.toMatch(/import[^;]*agentOutcomeAssertion/);
  });
});
