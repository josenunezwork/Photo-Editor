import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import {
  type BundleBudget,
  type BundleReport,
  APPROVED_LITERT_RUNTIME_ARTIFACTS,
  APPROVED_WASM_ARTIFACTS,
  AGENT_COMPANION_FORBIDDEN_ARTIFACT_LITERALS,
  AGENT_ON_DEMAND_JS_ROOTS,
  AGENT_SATELLITE_SOURCE_PREFIXES,
  BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES,
  BOOT_FORBIDDEN_SOURCE_PREFIXES,
  BOOT_GZIP_BUDGET_BYTES,
  ENTRY_FORBIDDEN_SOURCE_PREFIXES,
  ENTRY_GZIP_BUDGET_BYTES,
  ON_DEMAND_JS_GZIP_BUDGET_BYTES,
  AGENTIC_ON_DEMAND_JS_GZIP_BUDGET_BYTES,
  NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES,
  AGENTIC_NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES,
  NON_AGENT_ON_DEMAND_JS_ROOTS,
  PRECACHED_JS_GZIP_BUDGET_BYTES,
  PRECACHE_ON_DEMAND_EXTENSIONS,
  PRECACHE_ON_DEMAND_PATH_SEGMENTS,
  RAW_WASM_GZIP_BUDGET_BYTES,
  RAW_WASM_RAW_BUDGET_BYTES,
  SHIPPED_FORBIDDEN_SOURCE_PREFIXES,
  SOURCE_PATH_PINS,
  classifyBundleArtifactMode,
  formatInstallPrecacheMeasurement,
  formatBundleBudgetLimits,
  optionalAggregateBudgetForMode,
  TOTAL_WASM_GZIP_BUDGET_BYTES,
  TOTAL_WASM_RAW_BUDGET_BYTES,
  evaluateBundleBudget,
  evaluateAgentCompanionArtifactAbsence,
  evaluateLiteRtRuntimeArtifacts,
  evaluatePrecacheManifest,
  evaluatePrecacheStaticImportBoundary,
  evaluateWorkerArtifactRouting,
  evaluateWorkerOutputRouting,
  evaluateSourcePathPinExistence,
  parseStaticImportSpecifiers,
  evaluateWasmBudget,
  findUnmeasuredJavaScriptOutputs,
  formatAgentSatelliteLines,
  isRawDecoderWasmPath,
  summarizeAgentSatelliteAttribution,
  type PrecachePolicy,
  type SourcePathPin,
  type WasmBudget,
  type WasmReport,
} from './check-bundle-budget';
import { WORKER_OUTPUT_FILE_KINDS, workerOutputFileName } from './chunk-policy';
import { buildCspMetaValue } from '@/lib/security/cspPolicy';

describe('evaluateSourcePathPinExistence', () => {
  it('fails loudly when an exact source pin names a file that does not exist', () => {
    const repo = mkdtempSync(resolve(tmpdir(), 'gimpshop-source-pin-'));
    try {
      mkdirSync(resolve(repo, 'src', 'lib'), { recursive: true });
      const pins: readonly SourcePathPin[] = [{
        configuredAt: 'vite.config.ts',
        label: 'manualChunks “missing-chunk”',
        match: 'exact',
        path: 'src/lib/missing.ts',
      }];
      expect(evaluateSourcePathPinExistence(repo, pins)).toEqual([
        'manualChunks “missing-chunk” has a dead exact source pin: src/lib/missing.ts matches nothing. '
          + 'Restore the source or update/remove the pin in vite.config.ts.',
      ]);
      mkdirSync(resolve(repo, 'src', 'lib', 'missing.ts'));
      expect(evaluateSourcePathPinExistence(repo, pins)).toEqual([
        expect.stringContaining('src/lib/missing.ts matches nothing'),
      ]);
    } finally {
      rmSync(repo, { force: true, recursive: true });
    }
  });

  it('accepts a prefix only while at least one source file matches it', () => {
    const repo = mkdtempSync(resolve(tmpdir(), 'gimpshop-source-prefix-'));
    try {
      mkdirSync(resolve(repo, 'src', 'ui', 'dialogs'), { recursive: true });
      const pin: SourcePathPin = {
        configuredAt: 'scripts/check-bundle-budget.ts',
        label: 'BOOT_FORBIDDEN_SOURCE_PREFIXES',
        match: 'prefix',
        path: 'src/ui/dialogs/ExportDialog.',
      };
      expect(evaluateSourcePathPinExistence(repo, [pin])).toEqual([
        expect.stringContaining('src/ui/dialogs/ExportDialog. matches nothing'),
      ]);
      writeFileSync(resolve(repo, 'src', 'ui', 'dialogs', 'ExportDialog.test.tsx'), 'export {};');
      expect(evaluateSourcePathPinExistence(repo, [pin])).toEqual([
        expect.stringContaining('src/ui/dialogs/ExportDialog. matches nothing'),
      ]);
      writeFileSync(resolve(repo, 'src', 'ui', 'dialogs', 'ExportDialog.tsx'), 'export {};');
      expect(evaluateSourcePathPinExistence(repo, [pin])).toEqual([]);
    } finally {
      rmSync(repo, { force: true, recursive: true });
    }
  });

  it('keeps every configured forbidden-list and manualChunks pin live in the real repo', () => {
    expect(evaluateSourcePathPinExistence(resolve(import.meta.dirname, '..'), SOURCE_PATH_PINS)).toEqual([]);
  });
});

describe('evaluateAgentCompanionArtifactAbsence', () => {
  it('accepts a keyless production artifact', () => {
    expect(evaluateAgentCompanionArtifactAbsence({
      'assets/AgentRunWorkspace-abc.js': 'const source = "local-planner";',
    })).toEqual([]);
  });

  it('fails a seeded companion route, endpoint, and model violation', () => {
    const errors = evaluateAgentCompanionArtifactAbsence({
      'assets/AgentRun-seeded-violation.js': AGENT_COMPANION_FORBIDDEN_ARTIFACT_LITERALS.join('\n'),
    });
    // Counted from the registry rather than pinned to a number: a new forbidden
    // literal that nothing reported would otherwise slip past this test.
    expect(errors).toHaveLength(AGENT_COMPANION_FORBIDDEN_ARTIFACT_LITERALS.length);
    for (const literal of AGENT_COMPANION_FORBIDDEN_ARTIFACT_LITERALS)
      expect(errors.join('\n')).toContain(literal);
  });

  it('fences the model literal inside every reserved AX family root (AX3)', () => {
    // A chunk at agent-brief-lazy/agent-brief-*.js matches no /AgentRun/i
    // pattern, so before AX3 the reserved family roots sat outside the
    // model-literal fence entirely.
    const modelLiteral = AGENT_COMPANION_FORBIDDEN_ARTIFACT_LITERALS
      .find((literal) => literal.startsWith('gemini'));
    if (modelLiteral === undefined) throw new Error('model literal missing from the registry');
    for (const root of AGENT_ON_DEMAND_JS_ROOTS) {
      if (root === 'agent-lazy') continue;
      const errors = evaluateAgentCompanionArtifactAbsence({
        [`${root}/${root}-abc.js`]: `const model = "${modelLiteral}";`,
      });
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(modelLiteral);
    }
    // Outside the fenced paths the literal remains project-planning data, not
    // a companion route — the reviewed carve-out is unchanged.
    expect(evaluateAgentCompanionArtifactAbsence({
      'assets/projectPlanning-abc.js': `const model = "${modelLiteral}";`,
    })).toEqual([]);
  });

  it('permits only the ADR 0046 Google endpoint in the agentic artifact', () => {
    const artifacts = { 'assets/agent-provider.js': 'https://generativelanguage.googleapis.com/v1beta' };
    expect(evaluateAgentCompanionArtifactAbsence(artifacts, 'agentic')).toEqual([]);
    for (const mode of ['standalone', 'hosted'] as const) {
      expect(evaluateAgentCompanionArtifactAbsence(artifacts, mode)).toEqual([
        expect.stringContaining('generativelanguage.googleapis.com'),
      ]);
    }
  });

  it('keeps companion routes, Anthropic endpoints, and companion models forbidden in agentic artifacts', () => {
    const modelLiteral = AGENT_COMPANION_FORBIDDEN_ARTIFACT_LITERALS
      .find((literal) => literal.startsWith('gemini'));
    if (modelLiteral === undefined) throw new Error('model literal missing from the registry');
    const errors = evaluateAgentCompanionArtifactAbsence({
      'assets/AgentRun-provider.js': `/__gimpshop/local-ai/agent\napi.anthropic.com\n${modelLiteral}`,
    }, 'agentic');
    expect(errors).toHaveLength(3);
    expect(errors.join('\n')).toContain('/__gimpshop/local-ai/agent');
    expect(errors.join('\n')).toContain('api.anthropic.com');
    expect(errors.join('\n')).toContain(modelLiteral);
  });
});

describe('findUnmeasuredJavaScriptOutputs', () => {
  it('allows only the reviewed top-level service worker and fails a future top-level chunk', () => {
    const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-bundle-root-'));
    try {
      mkdirSync(resolve(dist, 'assets'));
      mkdirSync(resolve(dist, 'segmentation-lazy'));
      writeFileSync(resolve(dist, 'assets', 'index.js'), 'export {};');
      writeFileSync(resolve(dist, 'segmentation-lazy', 'local-segmentation.js'), 'export {};');
      writeFileSync(resolve(dist, 'sw.js'), 'self.addEventListener("fetch", () => {});');
      expect(findUnmeasuredJavaScriptOutputs(dist)).toEqual([]);
      // The reserved Agent Experience family roots (AX3) are measured roots
      // from the day they were reserved, not from the day a lane first emits.
      for (const root of AGENT_ON_DEMAND_JS_ROOTS) {
        mkdirSync(resolve(dist, root), { recursive: true });
        writeFileSync(resolve(dist, root, 'x.js'), 'export {};');
      }
      expect(findUnmeasuredJavaScriptOutputs(dist)).toEqual([]);
      writeFileSync(resolve(dist, 'unreviewed.js'), 'export {};');
      expect(findUnmeasuredJavaScriptOutputs(dist)).toEqual(['unreviewed.js']);
    } finally {
      rmSync(dist, { force: true, recursive: true });
    }
  });
});

const KB = 1000;

const budget: BundleBudget = {
  entryGzipBytes: 420 * KB,
  bootGzipBytes: 620 * KB,
  precachedGzipBytes: 720 * KB,
  onDemandGzipBytes: 300 * KB,
  nonAgentOnDemandGzipBytes: 320 * KB,
  forbiddenEntrySourcePrefixes: ['src/lib/automation/', 'src/ui/panels/'],
  forbiddenBootSourcePrefixes: ['src/ui/dialogs/ColorRangeDialog.', 'src/lib/export/tiff.'],
  forbiddenBootChunkNamePrefixes: ['icons-lazy', 'radix-lazy'],
};

/**
 * A minimal in-budget report the failure cases below perturb one axis at a
 * time. `bootChunkSources` auto-fills for whatever `bootChunks` ends up as
 * (entry chunk mirrors `entrySources`; other chunks get an inert vendor
 * source) so pre-existing cases stay single-axis; pass it explicitly to
 * exercise the boot-set shape guard.
 */
function cleanReport(overrides: Partial<BundleReport> = {}): BundleReport {
  const base = {
    entryChunk: 'index-abc.js',
    chunkGzipBytes: {
      'index-abc.js': 383 * KB,
      'vendor-def.js': 200 * KB,
    },
    bootChunks: ['index-abc.js', 'vendor-def.js'],
    entrySources: ['src/main.tsx', 'src/ui/layout/AppShell.tsx'],
    onDemandChunkGzipBytes: {},
    nonAgentOnDemandChunkGzipBytes: {},
    unknownOnDemandRoots: [],
    ...overrides,
  };
  return {
    ...base,
    bootChunkSources: overrides.bootChunkSources ?? Object.fromEntries(
      base.bootChunks.map((name) => [
        name,
        name === base.entryChunk ? base.entrySources : ['node_modules/react/index.js'],
      ]),
    ),
  };
}

describe('summarizeAgentSatelliteAttribution', () => {
  const [regions] = AGENT_SATELLITE_SOURCE_PREFIXES;

  it('attributes a fixture sourcemap to the right satellite, pro rata by source', () => {
    const report = cleanReport({
      onDemandChunkGzipBytes: {
        'agent-lazy': { 'AgentWorkspaceShell-abc.js': 1000, 'sharedReview-def.js': 300, 'unmapped-ghi.js': 50 },
        'agent-learn-lazy': { 'provenance-jkl.js': 200 },
        'agent-look-lazy': {},
      },
      allChunkSources: {
        // Four sources, one under regions/: a quarter of 1000.
        'agent-lazy/AgentWorkspaceShell-abc.js': [
          'src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx',
          `${regions}LocalRegionCleanupWorkspace.tsx`,
          'src/ui/automation/agentRun/hooks/useRegionPause.ts',
          'node_modules/react/index.js',
        ],
        // Unrelated review sources contribute no regional attribution.
        'agent-lazy/sharedReview-def.js': [
          'src/lib/automation/agent/review/agentReviewInbox.ts',
          'src/lib/automation/procedure/agentProcedureProvenanceV1.ts',
        ],
        'agent-lazy/unmapped-ghi.js': null,
        // Half under regions/: 100.
        'agent-learn-lazy/provenance-jkl.js': [
          `${regions}LocalRegionSuggestionPanel.tsx`,
          'src/lib/automation/procedure/agentProcedureProvenanceV1.ts',
        ],
      },
    });
    expect(summarizeAgentSatelliteAttribution(report)).toEqual([
      { root: 'agent-lazy', gzipBytesByPrefix: { [regions]: 250 } },
      { root: 'agent-learn-lazy', gzipBytesByPrefix: { [regions]: 100 } },
      { root: 'agent-look-lazy', gzipBytesByPrefix: { [regions]: 0 } },
    ]);
    expect(formatAgentSatelliteLines(summarizeAgentSatelliteAttribution(report))).toEqual([
      '  agent-lazy satellites (gzip, pro rata by sourcemap source): autopilot/regions/ 0.25 kB',
      '  agent-learn-lazy satellites (gzip, pro rata by sourcemap source): autopilot/regions/ 0.10 kB',
    ]);
  });

  it('attributes satellite bytes pinned under a non-Agent root, after the Agent roots', () => {
    const report = cleanReport({
      onDemandChunkGzipBytes: { 'agent-lazy': { 'a-abc.js': 400 } },
      nonAgentOnDemandChunkGzipBytes: {
        // Half under regions/: 200.
        'project-automation-lazy': { 'regionPause-mno.js': 400 },
        // Every source under regions/: all 120.
        'segmentation-lazy': { 'segmentation-pqr.js': 120 },
        'editor-chrome-lazy': { 'chrome-stu.js': 900 },
      },
      allChunkSources: {
        'agent-lazy/a-abc.js': ['src/ui/automation/agentRun/AgentRunWorkspace.tsx'],
        'project-automation-lazy/regionPause-mno.js': [
          `${regions}LocalRegionCleanupWorkspace.tsx`,
          'src/lib/automation/project/projectIntentPlan.ts',
        ],
        'segmentation-lazy/segmentation-pqr.js': [`${regions}localSegmentationPanel.tsx`],
        'editor-chrome-lazy/chrome-stu.js': ['src/ui/layout/EditorChrome.tsx'],
      },
    });
    expect(summarizeAgentSatelliteAttribution(report)).toEqual([
      { root: 'agent-lazy', gzipBytesByPrefix: { [regions]: 0 } },
      { root: 'project-automation-lazy', gzipBytesByPrefix: { [regions]: 200 } },
      { root: 'segmentation-lazy', gzipBytesByPrefix: { [regions]: 120 } },
      { root: 'editor-chrome-lazy', gzipBytesByPrefix: { [regions]: 0 } },
    ]);
    expect(formatAgentSatelliteLines(summarizeAgentSatelliteAttribution(report))).toEqual([
      '  project-automation-lazy satellites (gzip, pro rata by sourcemap source): autopilot/regions/ 0.20 kB',
      '  segmentation-lazy satellites (gzip, pro rata by sourcemap source): autopilot/regions/ 0.12 kB',
    ]);
  });

  it('prints no satellite line for a root that holds no satellite bytes', () => {
    const report = cleanReport({
      onDemandChunkGzipBytes: { 'agent-lazy': { 'a-abc.js': 400 } },
      allChunkSources: { 'agent-lazy/a-abc.js': ['src/ui/automation/agentRun/AgentRunWorkspace.tsx'] },
    });
    expect(formatAgentSatelliteLines(summarizeAgentSatelliteAttribution(report))).toEqual([]);
  });
});

describe('evaluateBundleBudget', () => {
  it('passes when the entry, boot set, precached, and on-demand sets are under budget', () => {
    expect(evaluateBundleBudget(cleanReport(), budget)).toEqual([]);
  });

  it('passes when every metric sits exactly at its budget', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 420 * KB,
        'vendor-def.js': 200 * KB,
        'lazy-ghi.js': 100 * KB,
      },
    });
    // 420 entry == entry budget; 620 boot == boot budget; 720 precached ==
    // precached budget. Every boundary is inclusive.
    expect(evaluateBundleBudget(report, budget)).toEqual([]);
  });

  it('fails when the entry chunk is over budget', () => {
    const report = cleanReport({
      chunkGzipBytes: { 'index-abc.js': 421 * KB },
      bootChunks: ['index-abc.js'],
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Entry chunk');
    expect(errors[0]).toContain('over');
  });

  it('fails when the preloaded boot set is over budget even though the entry is fine', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 300 * KB,
        'vendor-def.js': 200 * KB,
        'engine-ghi.js': 200 * KB,
      },
      bootChunks: ['index-abc.js', 'vendor-def.js', 'engine-ghi.js'],
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Boot-critical');
    expect(errors[0]).toContain('2 preloads');
  });

  it('ignores lazy chunks when weighing the boot set', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 300 * KB,
        'vendor-def.js': 200 * KB,
        // Heavier than the whole boot budget, but loaded on demand.
        'EditorChrome-xyz.js': 700 * KB,
      },
      bootChunks: ['index-abc.js', 'vendor-def.js'],
    });
    // Loosen only the precached budget so this test isolates the boot metric.
    const errors = evaluateBundleBudget(report, { ...budget, precachedGzipBytes: 1300 * KB });
    expect(errors).toEqual([]);
  });

  it('fails when the combined total is over budget even if the entry is fine', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 400 * KB,
        'vendor-def.js': 200 * KB,
        'extra-ghi.js': 200 * KB,
      },
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Install-precached JavaScript');
  });

  it('does not apply the install budget to hosted, while entry and boot still fail', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 421 * KB,
        'vendor-def.js': 200 * KB,
        'extra-ghi.js': 200 * KB,
      },
    });
    const errors = evaluateBundleBudget(report, budget, 'hosted');
    expect(errors).toEqual([
      expect.stringContaining('Entry chunk'),
      expect.stringContaining('Boot-critical'),
    ]);
    expect(errors.join('\n')).not.toContain('Install-precached JavaScript');
  });

  it('continues enforcing install precache in standalone and agentic artifacts', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 400 * KB,
        'vendor-def.js': 200 * KB,
        'extra-ghi.js': 200 * KB,
      },
    });
    for (const mode of ['standalone', 'agentic'] as const) {
      expect(evaluateBundleBudget(report, budget, mode)).toEqual([
        expect.stringContaining('Install-precached JavaScript'),
      ]);
    }
  });

  it('fails when the Agent Run on-demand segment exceeds its own budget', () => {
    const errors = evaluateBundleBudget(
      cleanReport({ onDemandChunkGzipBytes: { 'agent-lazy': { 'agent-run-abc.js': 301 * KB } } }),
      budget,
    );
    expect(errors).toEqual([expect.stringContaining('On-demand Agent Run JavaScript')]);
  });

  it('charges a reserved AX family root to the Agent fence, and names the family (AX3)', () => {
    const errors = evaluateBundleBudget(
      cleanReport({ onDemandChunkGzipBytes: { 'agent-brief-lazy': { 'agent-brief-abc.js': 301 * KB } } }),
      budget,
    );
    // The diagnostic names the charged family independently of the other aggregate.
    expect(errors).toEqual([expect.stringContaining('On-demand Agent Run JavaScript')]);
    expect(errors[0]).toContain('agent-brief-lazy');
    expect(errors.join('\n')).not.toContain('Non-Agent on-demand JavaScript');
  });

  it('sums the whole Agent family against the one fence, with a per-family breakdown', () => {
    const errors = evaluateBundleBudget(
      cleanReport({
        onDemandChunkGzipBytes: {
          'agent-lazy': { 'agent-run-abc.js': 280 * KB },
          'agent-review-lazy': { 'agent-review-def.js': 21 * KB },
          'agent-learn-lazy': {},
        },
      }),
      budget,
    );
    expect(errors).toEqual([expect.stringContaining('On-demand Agent Run JavaScript')]);
    expect(errors[0]).toContain('301.00 kB');
    expect(errors[0]).toContain('agent-lazy 280.00 kB');
    expect(errors[0]).toContain('agent-review-lazy 21.00 kB');
    // Empty roots are retained in the report but never named in the failure.
    expect(errors[0]).not.toContain('agent-learn-lazy');
  });

  it('bounds the aggregate of every reviewed non-Agent first-use root', () => {
    const errors = evaluateBundleBudget(cleanReport({
      nonAgentOnDemandChunkGzipBytes: {
        'lut-lazy': { 'lut-picker.js': 100 * KB },
        'provenance-lazy': { 'inspector.js': 221 * KB },
      },
    }), budget);
    expect(errors).toEqual([expect.stringContaining('Non-Agent on-demand JavaScript')]);
  });

  it('fails closed when a lazy output root was not explicitly reviewed', () => {
    const errors = evaluateBundleBudget(cleanReport({ unknownOnDemandRoots: ['unreviewed-lazy'] }), budget);
    expect(errors).toEqual([expect.stringContaining('Unreviewed on-demand output root(s): unreviewed-lazy')]);
  });

  it('reports every violation when several budgets blow at once', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 500 * KB,
        'vendor-def.js': 300 * KB,
      },
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(3);
    expect(errors.join('\n')).toContain('Entry chunk');
    expect(errors.join('\n')).toContain('Boot-critical');
    expect(errors.join('\n')).toContain('Install-precached JavaScript');
  });

  it('fails when a forbidden source directory re-enters the entry chunk', () => {
    const report = cleanReport({
      entrySources: [
        'src/main.tsx',
        'src/lib/automation/recipe/recipes.ts',
        'src/ui/panels/PropertiesPanel.tsx',
      ],
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('src/lib/automation/');
    expect(errors[0]).toContain('recipes.ts');
    expect(errors[1]).toContain('src/ui/panels/');
  });

  it('fails loudly when the entry sourcemap is missing instead of skipping the shape guard', () => {
    const report = cleanReport({ entrySources: [] });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('shape guard');
  });

  it('fails when a boot-forbidden source appears in a preloaded chunk, not just the entry', () => {
    const report = cleanReport({
      bootChunkSources: {
        'index-abc.js': ['src/main.tsx'],
        'vendor-def.js': ['node_modules/react/index.js', 'src/lib/export/tiff.ts'],
      },
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Boot chunk vendor-def.js');
    expect(errors[0]).toContain('src/lib/export/tiff.');
    expect(errors[0]).toContain('tiff.ts');
  });

  it('fails when a boot-forbidden source appears in the entry chunk itself', () => {
    const report = cleanReport({
      entrySources: ['src/main.tsx', 'src/ui/dialogs/ColorRangeDialog.tsx'],
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Boot chunk index-abc.js');
    expect(errors[0]).toContain('src/ui/dialogs/ColorRangeDialog.');
  });

  it('does not flag the 16-bit TIFF module with the tiff. prefix', () => {
    // Lane B's lazy tiff16.ts gets its own prefix entry when it lands; the
    // 8-bit writer's prefix must not misfire on it.
    const report = cleanReport({
      bootChunkSources: {
        'index-abc.js': ['src/main.tsx'],
        // Deliberately absurd fixture: even if the module appeared in a boot
        // chunk, THIS rule stays quiet — tiff16 is tiff16.'s business.
        'vendor-def.js': ['src/lib/export/tiff16.ts'],
      },
    });
    expect(evaluateBundleBudget(report, budget)).toEqual([]);
  });

  it('evaluates the entry-forbidden list against preloaded chunks too', () => {
    const report = cleanReport({
      bootChunkSources: {
        'index-abc.js': ['src/main.tsx'],
        'vendor-def.js': ['src/ui/panels/PropertiesPanel.tsx'],
      },
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Boot chunk vendor-def.js');
    expect(errors[0]).toContain('src/ui/panels/');
    expect(errors[0]).toContain('re-entered the preloaded boot set');
  });

  it('does not double-report an entry-list offense in the entry chunk', () => {
    const report = cleanReport({
      entrySources: ['src/main.tsx', 'src/ui/panels/PropertiesPanel.tsx'],
    });
    const errors = evaluateBundleBudget(report, budget);
    // Exactly one error: the entry guard's. The boot walk skips the entry
    // chunk for the entry list.
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Entry chunk');
  });

  it('fails loudly when a preloaded chunk has no sourcemap', () => {
    const report = cleanReport({
      bootChunkSources: {
        'index-abc.js': ['src/main.tsx'],
        'vendor-def.js': null,
      },
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Boot chunk vendor-def.js');
    expect(errors[0]).toContain('boot-set shape guard cannot run');
  });

  it('fails closed when a test-and-harness-only source ships or the all-chunk inventory is empty', () => {
    const shippedSourcePrefix = SHIPPED_FORBIDDEN_SOURCE_PREFIXES[0];
    const shippedSourceBudget = {
      ...budget,
      forbiddenShippedSourcePrefixes: [shippedSourcePrefix],
    };
    const shippedErrors = evaluateBundleBudget(cleanReport({
      allChunkSources: {
        'agent-lazy/benchmark-abc.js': [
          `${shippedSourcePrefix}benchmarkTasks.ts`,
        ],
      },
    }), shippedSourceBudget);
    expect(shippedErrors).toHaveLength(1);
    expect(shippedErrors[0]).toContain('agent-lazy/benchmark-abc.js');
    expect(shippedErrors[0]).toContain(shippedSourcePrefix);

    const missingInventoryErrors = evaluateBundleBudget(
      cleanReport({ allChunkSources: {} }),
      shippedSourceBudget,
    );
    expect(missingInventoryErrors).toEqual([
      expect.stringContaining('the shipped-source exclusion cannot run'),
    ]);
  });

  it('fails when a lazy-only cache chunk is modulepreloaded', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 300 * KB,
        'vendor-def.js': 100 * KB,
        'radix-lazy-xyz.js': 10 * KB,
      },
      bootChunks: ['index-abc.js', 'vendor-def.js', 'radix-lazy-xyz.js'],
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('radix-lazy-xyz.js');
    expect(errors[0]).toContain('modulepreload');
  });

  it('accepts the lazy cache chunks as ordinary non-preloaded chunks', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 300 * KB,
        'vendor-def.js': 100 * KB,
        'radix-lazy-xyz.js': 10 * KB,
        'icons-lazy-uvw.js': 5 * KB,
      },
    });
    expect(evaluateBundleBudget(report, budget)).toEqual([]);
  });

  it('flags a missing entry chunk rather than silently passing', () => {
    const report = cleanReport({
      entryChunk: 'index-missing.js',
      chunkGzipBytes: { 'vendor-def.js': 200 * KB },
      bootChunks: ['index-missing.js', 'vendor-def.js'],
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors.join('\n')).toContain('missing');
  });

  it('flags an empty assets directory', () => {
    const report = cleanReport({ chunkGzipBytes: {}, bootChunks: [] });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors.join('\n')).toContain('No JavaScript chunks');
  });

  it('pins the measured aggregate limits and the tightened entry and boot policy', () => {
    expect(ENTRY_GZIP_BUDGET_BYTES).toBe(320 * KB);
    expect(BOOT_GZIP_BUDGET_BYTES).toBe(695 * KB);
    expect(PRECACHED_JS_GZIP_BUDGET_BYTES).toBe(1555 * KB);
    expect(ON_DEMAND_JS_GZIP_BUDGET_BYTES).toBe(460 * KB);
    expect(AGENTIC_ON_DEMAND_JS_GZIP_BUDGET_BYTES).toBe(730 * KB);
    expect(NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES).toBe(855 * KB);
    expect(AGENTIC_NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES).toBe(860 * KB);
    expect(ENTRY_FORBIDDEN_SOURCE_PREFIXES.length).toBeGreaterThan(0);
  });

  it('keeps the shipped boot-set guard covering the IMP19 Lane F evictions', () => {
    // The twelve menuBarDialogs members (ColorRangeDialog first — IMP17
    // A-8a), the two on-demand export codecs, the CS3a-1 whole-layer filter
    // registry, and the lazy-chunk preload ban.
    expect([...BOOT_FORBIDDEN_SOURCE_PREFIXES]).toEqual([
      'src/engine/Compositor.',
      'src/lib/medianCut.',
      'src/lib/matchColor.',
      'src/tools/paint/redEye.',
      'src/ui/layout/DocumentNavigatorBody.',
      'src/ui/hub/ProjectsSection.',
      'src/ui/canvas/overlay/selectionOutline.',
      'src/engine/layerThumbnailRetention.',
      'src/engine/asyncTextureReadback.',
      'src/engine/TextureUploadVerifier.',
      'src/ui/canvas/pixelOps/regionTileSpillStorage.',
      'src/ui/canvas/pixelOps/regionTileSpillSerialization.',
      'src/tools/select/fuzzy.',
      'src/tools/select/wandReducedPreview.',
      'src/ui/dialogs/colorRangeSelection.',
      'src/ui/canvas/overlay/RecoveryReviewDialog.',
      'src/lib/automation/agent/agentImageInspection.',
      'src/lib/automation/agent/execution/agentExactResourceCommand.',
      'src/lib/image/open.',
      'src/lib/image/colorProfile.',
      'src/lib/image/fastHeaderProbe.',
      'src/lib/seamCarving.',
      'src/ui/canvas/hooks/compositeExportActions.',
      'src/ui/canvas/overlay/CropActionStrip.',
      'src/ui/canvas/SelectionRefinementMount.',
      'src/ui/dialogs/ExportDialog.',
      'src/ui/projects/organization-lazy/',
      'src/lib/library/organization-lazy/',
      'src/ui/canvas/selection-refinement-lazy/',
      'src/ui/panels/history-recorder-lazy/',
      'src/ui/panels/mask-reuse-lazy/',
      'src/ui/panels/gradient-ramp-lazy/',
      'src/ui/projects/source-recovery-lazy/',
      'src/ui/dialogs/export-comparison-lazy/',
      'src/ui/automation/jobs/target-review-lazy/',
      'src/ui/canvas/guide-workflow-lazy/',
      'src/ui/panels/layer-clipping-lazy/',
      'src/ui/panels/blend-if-review-lazy/',
      'src/ui/projects/snapshot-open-lazy/',
      'src/ui/dialogs/export-size-set-lazy/',
      'src/ui/automation/jobs/job-history-lazy/',
      'src/ui/dialogs/saved-selection-reuse-lazy/',
      'src/ui/panels/layer-grouping-lazy/',
      'src/ui/panels/layer-naming-lazy/',
      'src/ui/panels/effect-color-review-lazy/',
      'src/ui/layout/vector-anchor-geometry-lazy/',
      'src/ui/layout/shape-selection-lazy/',
      'src/ui/panels/layer-style-selection-lazy/',
      'src/ui/panels/palette-extraction-lazy/',
      'src/lib/library/cull-preview-lazy/',
      'src/ui/projects/image-size-pack-lazy/',
      'src/lib/export/pngSizePack/',
      'src/ui/projects/marketplace-batch-lazy/',
      'src/lib/marketplace/',
      'src/ui/canvas/document-close-review-lazy/',
      'src/ui/panels/layer-photographic-merge-lazy/',
      'src/ui/panels/effect-settings-reuse-lazy/',
      'src/ui/dialogs/export-delivery-review-lazy/',
      'src/ui/panels/history-return-lazy/',
      'src/ui/panels/layer-alignment-lazy/',
      'src/ui/panels/channel-mixer-review-lazy/',
      'src/ui/automation/jobs/start-review/',
      'src/ui/projects/version-review-lazy/',
      'src/ui/dialogs/saved-selection-management-lazy/',
      'src/ui/projects/batch-export-review-lazy/',
      'src/ui/projects/project-methods-lazy/',
      'src/lib/library/batchExportSettings.',
      // `f2882f3d` gave Library maintenance its own `library-maintenance` chunk
      // and banned it from the boot set, so an empty Hub boot no longer parses
      // it. It stays install-precached — a deferred parse, not an on-demand
      // network family and not a precache byte eviction — and this ban is the
      // second arm beside that commit's `MANUAL_CHUNK_SOURCE_PINS` entry.
      'src/lib/library/libraryMaintenance.',
      'src/lib/library/projectDocuments.',
      'src/lib/library/libraryVersionActions.',
      'src/lib/library/creativeCompanionActions.',
      // The Cloud-sync sidecars are install-precached but only parsed through
      // Library's fixed first-use import, so they receive the same boot guard.
      'src/lib/library/projectSyncSidecars.',
      'src/ui/canvas/overlay/NotificationCenter.',
      'src/ui/dialogs/ColorRangeDialog.',
      'src/ui/dialogs/DocumentSizeDialog.',
      'src/ui/dialogs/DuplicateLayerDialog.',
      'src/ui/dialogs/NewGroupDialog.',
      'src/ui/dialogs/NewGuideDialog.',
      'src/ui/dialogs/NewLayerDialog.',
      'src/ui/dialogs/RecentFilesDialog.',
      'src/ui/dialogs/RenameLayerDialog.',
      'src/ui/dialogs/SavedSelectionDialog.',
      'src/ui/dialogs/SelectionAdjustDialog.',
      'src/ui/dialogs/SizeOnlyDialog.',
      'src/ui/dialogs/TextLayerDialog.',
      'src/lib/export/bmp.',
      'src/lib/export/tiff.',
      'src/lib/export/tiff16.',
      // Canvas Reply byte-runway lane: the two project codecs are lazy-only in
      // the boot set. `projectFileKinds.` stays absent on purpose — the
      // synchronous predicate module is boot-resident by design.
      'src/lib/project/gimpshop.',
      'src/lib/project/openRaster.',
      'src/ui/canvas/pixelOps/wholeLayerFilterRegistry.',
      // cr-precache-evict: the single door onto the project automation
      // workspace graph, banned from the boot set as the second arm beside the
      // `project-automation-lazy` chunk-name ban.
      'src/ui/automation/projectMission/ProjectAutomationWorkspace.',
    ]);
    expect([...BOOT_FORBIDDEN_SOURCE_PREFIXES]).not.toContain('src/lib/project/projectFileKinds.');
    expect([...ENTRY_FORBIDDEN_SOURCE_PREFIXES]).not.toContain('src/lib/project/projectFileKinds.');
    expect([...BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES]).toEqual([
      'icons-lazy', 'radix-lazy', 'raw-wasm', 'litert-wasm', 'agent-lazy', 'lut-lazy', 'provenance-lazy',
      'performance-lazy', 'cull-lazy', 'history-recorder-lazy', 'creative-studio-lazy', 'segmentation-lazy', 'project-mission-lazy',
      // Designer Team (DT0): one first-use root per lane family.
      'design-grammar-lazy', 'design-council-lazy', 'design-evaluators-lazy', 'design-substrate-lazy', 'design-delivery-lazy',
      // Agent Experience (AX3): one first-use root per lane family.
      'agent-brief-lazy', 'agent-review-lazy', 'agent-project-lazy', 'agent-learn-lazy',
      // Canvas Reply (north star §11 item 8): CR6's Look and CR8's Guard coach.
      'agent-look-lazy', 'editor-coach-lazy',
      'text-format-',
      'color-comparison-',
      'library-organization-',
      'selection-refinement-',
      'mask-reuse-',
      'gradient-ramp-',
      'library-source-recovery-',
      'export-comparison-',
      'target-review-',
      'guide-workflow-',
      'layer-clipping-',
      'blend-if-review-',
      'library-snapshot-open-',
      'export-size-set-',
      'job-history-',
      'saved-selection-reuse-',
      'layer-grouping-',
      'layer-naming-',
      'effect-color-review-',
      'vector-anchor-geometry-',
      'shape-selection-',
      'layer-style-selection-',
      'palette-extraction-',
      'cull-preview-',
      'image-size-pack-',
      'marketplace-batch-',
      'marketplace-color-difference-',
      'document-close-review-',
      'layer-photographic-merge-',
      'effect-settings-reuse-',
      'export-delivery-review-',
      'history-return-',
      'layer-alignment-',
      'channel-mixer-review-',
      'library-version-review-',
      'saved-selection-management-',
      'batch-export-review-',
      'project-methods-',
      // The whole-layer CPU filters, moved out of install precache 2026-09-03.
      'whole-layer-filters-lazy',
      // The project automation workspace and the provider seat, moved out of
      // install precache 2026-09-05 (north-star §11.38).
      'project-automation-lazy',
      'project-method-',
      'canvas-extension-',
      'agent-provider-lazy',
      // Vite's separate worker build, reserved 2026-09-11: worker output is
      // fetched by new Worker(url) and can never be a legitimate modulepreload.
      'worker-lazy',
      'image-open-',
      'composite-export-',
      'crop-controls-',
      'content-aware-scale-',
      'image-codecs-',
      'export-dialog-',
      'wand-select-host-',
      'photoshop-',
      'photoshop-vendor-',
      'gpu-paint-',
    ]);
  });
});

describe('optionalAggregateBudgetForMode', () => {
  it('keeps standalone and hosted at the common optional aggregates', () => {
    const expected = {
      onDemandGzipBytes: 460 * KB,
      nonAgentOnDemandGzipBytes: 855 * KB,
    };
    expect(optionalAggregateBudgetForMode('standalone')).toEqual(expected);
    expect(optionalAggregateBudgetForMode('hosted')).toEqual(expected);
  });

  it('selects the Agentic aggregate only from its explicit artifact mode', () => {
    const previous = process.env.VITE_AGENTIC_BUILD;
    process.env.VITE_AGENTIC_BUILD = 'true';
    try {
      expect(optionalAggregateBudgetForMode('standalone')).toEqual({
        onDemandGzipBytes: 460 * KB,
        nonAgentOnDemandGzipBytes: 855 * KB,
      });
      expect(optionalAggregateBudgetForMode('agentic')).toEqual({
        onDemandGzipBytes: 730 * KB,
        nonAgentOnDemandGzipBytes: 860 * KB,
      });
    } finally {
      if (previous === undefined) delete process.env.VITE_AGENTIC_BUILD;
      else process.env.VITE_AGENTIC_BUILD = previous;
    }
  });

  it.each(['standalone', 'hosted', 'agentic'] as const)(
    'accepts the exact Agent-family limit and rejects one byte over in %s',
    (mode) => {
      const selected = { ...budget, ...optionalAggregateBudgetForMode(mode) };
      const report = (bytes: number) => cleanReport({
        onDemandChunkGzipBytes: { 'agent-lazy': { 'ask.js': bytes } },
      });
      expect(evaluateBundleBudget(report(selected.onDemandGzipBytes), selected, mode)).toEqual([]);
      expect(evaluateBundleBudget(report(selected.onDemandGzipBytes + 1), selected, mode)).toEqual([
        expect.stringContaining('On-demand Agent Run JavaScript'),
      ]);
    },
  );

  it.each(['standalone', 'hosted', 'agentic'] as const)(
    'accepts the exact non-Agent limit and rejects one byte over in %s',
    (mode) => {
      const selected = { ...budget, ...optionalAggregateBudgetForMode(mode) };
      const report = (bytes: number) => cleanReport({
        nonAgentOnDemandChunkGzipBytes: { 'lut-lazy': { 'lut.js': bytes } },
      });
      expect(evaluateBundleBudget(report(selected.nonAgentOnDemandGzipBytes), selected, mode)).toEqual([]);
      expect(evaluateBundleBudget(report(selected.nonAgentOnDemandGzipBytes + 1), selected, mode)).toEqual([
        expect.stringContaining('Non-Agent on-demand JavaScript'),
      ]);
    },
  );

  it.each(['standalone', 'agentic'] as const)(
    'accepts the exact install-precache limit and rejects one byte over in %s',
    (mode) => {
      const selected = { ...budget, precachedGzipBytes: PRECACHED_JS_GZIP_BUDGET_BYTES };
      const report = (bytes: number) => cleanReport({
        chunkGzipBytes: { 'index-abc.js': 0, 'deferred.js': bytes },
        bootChunks: ['index-abc.js'],
      });
      expect(evaluateBundleBudget(report(selected.precachedGzipBytes), selected, mode)).toEqual([]);
      expect(evaluateBundleBudget(report(selected.precachedGzipBytes + 1), selected, mode)).toEqual([
        expect.stringContaining('Install-precached JavaScript'),
      ]);
    },
  );

  it('keeps hosted outside the install-precache limit', () => {
    const selected = { ...budget, precachedGzipBytes: PRECACHED_JS_GZIP_BUDGET_BYTES };
    const report = cleanReport({
      chunkGzipBytes: { 'index-abc.js': 0, 'deferred.js': selected.precachedGzipBytes + 1 },
      bootChunks: ['index-abc.js'],
    });
    expect(evaluateBundleBudget(report, selected, 'hosted')).toEqual([]);
    expect(formatBundleBudgetLimits(selected)).toContain('install-precached <= 1555.00 kB');
  });

  it('uses the selected values in the evaluator and CLI diagnostics', () => {
    const agenticBudget = { ...budget, ...optionalAggregateBudgetForMode('agentic') };
    const atThreshold = cleanReport({
      onDemandChunkGzipBytes: { 'agent-lazy': { 'agent-run.js': 730 * KB } },
      nonAgentOnDemandChunkGzipBytes: { 'lut-lazy': { 'lut.js': 860 * KB } },
    });
    expect(evaluateBundleBudget(atThreshold, agenticBudget, 'agentic')).toEqual([]);
    expect(evaluateBundleBudget(atThreshold, { ...budget, ...optionalAggregateBudgetForMode('standalone') }, 'standalone'))
      .toEqual([
        expect.stringContaining('On-demand Agent Run JavaScript'),
        expect.stringContaining('Non-Agent on-demand JavaScript'),
      ]);
    expect(evaluateBundleBudget(cleanReport({
      onDemandChunkGzipBytes: { 'agent-lazy': { 'agent-run.js': 730 * KB + 1 } },
      nonAgentOnDemandChunkGzipBytes: { 'lut-lazy': { 'lut.js': 860 * KB + 1 } },
    }), agenticBudget, 'agentic')).toEqual([
      expect.stringContaining('On-demand Agent Run JavaScript'),
      expect.stringContaining('Non-Agent on-demand JavaScript'),
    ]);
    expect(formatBundleBudgetLimits(agenticBudget)).toContain('on-demand Agent Run <= 730.00 kB');
    expect(formatBundleBudgetLimits(agenticBudget)).toContain('non-Agent on-demand <= 860.00 kB');
  });
});

describe('classifyBundleArtifactMode', () => {
  const indexHtml = (mode: 'standalone' | 'hosted' | 'agentic', hostedMarker = mode === 'hosted') =>
    `<head>${hostedMarker ? '<meta name="gimpshop-hosted-build" content="true">' : ''}<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue(mode)}" /></head>`;

  it('recognizes each exact artifact mode from its emitted index markers', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      expect(classifyBundleArtifactMode(indexHtml(mode))).toBe(mode);
    }
  });

  it('fails closed for missing, duplicate, contradictory, or ambiguous markers', () => {
    expect(() => classifyBundleArtifactMode('<head></head>')).toThrow('exactly one');
    expect(() => classifyBundleArtifactMode(indexHtml('hosted', false))).toThrow('exactly one');
    expect(() => classifyBundleArtifactMode(indexHtml('standalone', true))).toThrow('exactly one');
    expect(() => classifyBundleArtifactMode(
      `${indexHtml('standalone')}<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue('agentic')}" />`,
    )).toThrow('exactly one');
    for (const additionalMode of ['standalone', 'agentic'] as const) {
      expect(() => classifyBundleArtifactMode(
        `${indexHtml('hosted')}<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue(additionalMode)}" />`,
      )).toThrow('exactly one');
    }
    expect(() => classifyBundleArtifactMode(`${indexHtml('standalone')}${indexHtml('standalone')}`)).toThrow('exactly one');
    expect(() => classifyBundleArtifactMode(`${indexHtml('hosted')}<meta name="gimpshop-hosted-build" content="true">`)).toThrow('exactly one');
  });

  it('reports hosted install precache as not applicable', () => {
    expect(formatInstallPrecacheMeasurement('hosted', 1_126 * KB)).toBe('N/A');
    expect(formatInstallPrecacheMeasurement('standalone', 1_126 * KB)).toBe('1126.00 kB');
    expect(formatInstallPrecacheMeasurement('agentic', 1_126 * KB)).toBe('1126.00 kB');
  });
});

const wasmBudget: WasmBudget = {
  totalRawBytes: 1000,
  totalGzipBytes: 500,
  rawDecoderRawBytes: 0,
  rawDecoderGzipBytes: 0,
  approvedArtifacts: {
    'litert-wasm/a.wasm': 'a'.repeat(64),
    'litert-wasm/b.wasm': 'b'.repeat(64),
  },
};

function wasmArtifact(rawBytes: number, gzipBytes: number, sha256: string): WasmReport['files'][string] {
  return { rawBytes, gzipBytes, sha256 };
}

function wasmReport(files: WasmReport['files']): WasmReport {
  return { files };
}

describe('evaluateWasmBudget', () => {
  it('passes when all WASM totals sit exactly at their inclusive budgets', () => {
    expect(
      evaluateWasmBudget(
        wasmReport({
          'litert-wasm/a.wasm': wasmArtifact(600, 300, 'a'.repeat(64)),
          'litert-wasm/b.wasm': wasmArtifact(400, 200, 'b'.repeat(64)),
        }),
        wasmBudget,
      ),
    ).toEqual([]);
  });

  it('reports raw and gzip aggregate overages independently', () => {
    const errors = evaluateWasmBudget(
      wasmReport({
        'litert-wasm/a.wasm': wasmArtifact(1001, 501, 'a'.repeat(64)),
        'litert-wasm/b.wasm': wasmArtifact(0, 0, 'b'.repeat(64)),
      }),
      wasmBudget,
    );
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('raw');
    expect(errors[1]).toContain('gzip');
  });

  it('fails closed when any RAW decoder WASM appears under the dedicated root', () => {
    const errors = evaluateWasmBudget(
      wasmReport({
        'litert-wasm/a.wasm': wasmArtifact(100, 50, 'a'.repeat(64)),
        'litert-wasm/b.wasm': wasmArtifact(100, 50, 'b'.repeat(64)),
        'raw-wasm/libraw-hash.wasm': wasmArtifact(200, 100, 'c'.repeat(64)),
      }),
      wasmBudget,
    );
    expect(errors).toHaveLength(3);
    expect(errors.join('\n')).toContain('RAW decoder');
    expect(errors.join('\n')).toContain('raw-wasm/libraw-hash.wasm');
  });

  it('rejects the candidate\'s observed Vite assets path even when it fits aggregate budgets', () => {
    const errors = evaluateWasmBudget(
      wasmReport({
        'litert-wasm/a.wasm': wasmArtifact(100, 50, 'a'.repeat(64)),
        'litert-wasm/b.wasm': wasmArtifact(100, 50, 'b'.repeat(64)),
        'assets/libraw-IP__XGtL.wasm': wasmArtifact(200, 100, 'c'.repeat(64)),
      }),
      wasmBudget,
    );
    expect(errors).toEqual([
      expect.stringContaining('Unapproved WebAssembly artifact assets/libraw-IP__XGtL.wasm'),
    ]);
  });

  it('rejects digest drift at an approved path', () => {
    const errors = evaluateWasmBudget(
      wasmReport({
        'litert-wasm/a.wasm': wasmArtifact(100, 50, 'c'.repeat(64)),
        'litert-wasm/b.wasm': wasmArtifact(100, 50, 'b'.repeat(64)),
      }),
      wasmBudget,
    );
    expect(errors).toEqual([expect.stringContaining('expected')]);
  });

  it('rejects a missing approved runtime artifact', () => {
    const errors = evaluateWasmBudget(
      wasmReport({ 'litert-wasm/a.wasm': wasmArtifact(100, 50, 'a'.repeat(64)) }),
      wasmBudget,
    );
    expect(errors).toEqual([
      'Approved WebAssembly artifact litert-wasm/b.wasm is missing from dist.',
    ]);
  });

  it('does not classify a filename containing raw-wasm outside that path segment', () => {
    expect(isRawDecoderWasmPath('litert-wasm/raw-wasm-compat.wasm')).toBe(false);
    expect(isRawDecoderWasmPath('assets/raw-wasm/libraw.wasm')).toBe(true);
    expect(isRawDecoderWasmPath('raw-wasm/libraw.wasm')).toBe(true);
  });

  it('fails loudly when the build contains no WASM artifacts', () => {
    expect(evaluateWasmBudget(wasmReport({}), wasmBudget)).toEqual([
      'No WebAssembly artifacts were found in dist — did the complete production build run?',
    ]);
  });

  it('keeps shipped WASM budgets above the measured LiteRT baseline and RAW at zero', () => {
    expect(TOTAL_WASM_RAW_BUDGET_BYTES).toBeGreaterThan(18_702_115);
    expect(TOTAL_WASM_GZIP_BUDGET_BYTES).toBeGreaterThan(5_677_239);
    expect(RAW_WASM_RAW_BUDGET_BYTES).toBe(0);
    expect(RAW_WASM_GZIP_BUDGET_BYTES).toBe(0);
    expect(Object.keys(APPROVED_WASM_ARTIFACTS)).toEqual([
      'litert-wasm/litert_wasm_compat_internal.wasm',
      'litert-wasm/litert_wasm_internal.wasm',
    ]);
  });
});

describe('evaluateLiteRtRuntimeArtifacts', () => {
  it('pins the exact no-options runtime distribution', () => {
    expect(evaluateLiteRtRuntimeArtifacts(APPROVED_LITERT_RUNTIME_ARTIFACTS)).toEqual([]);
    expect(Object.keys(APPROVED_LITERT_RUNTIME_ARTIFACTS)).toEqual([
      'litert-wasm/NOTICE.txt',
      'litert-wasm/litert_wasm_compat_internal.js',
      'litert-wasm/litert_wasm_compat_internal.wasm',
      'litert-wasm/litert_wasm_internal.js',
      'litert-wasm/litert_wasm_internal.wasm',
    ]);
  });

  it('rejects an extra mode, a missing loader, and hash drift', () => {
    const report = { ...APPROVED_LITERT_RUNTIME_ARTIFACTS } as Record<string, string>;
    delete report['litert-wasm/litert_wasm_internal.js'];
    report['litert-wasm/litert_wasm_compat_internal.js'] = '0'.repeat(64);
    report['litert-wasm/litert_wasm_threaded_internal.js'] = '1'.repeat(64);
    expect(evaluateLiteRtRuntimeArtifacts(report)).toEqual([
      'LiteRT runtime artifact litert-wasm/litert_wasm_compat_internal.js has SHA-256 '
        + `${'0'.repeat(64)}, expected ${APPROVED_LITERT_RUNTIME_ARTIFACTS['litert-wasm/litert_wasm_compat_internal.js']}.`,
      'Unapproved LiteRT runtime artifact litert-wasm/litert_wasm_threaded_internal.js.',
      'Approved LiteRT runtime artifact litert-wasm/litert_wasm_internal.js is missing from dist.',
    ]);
  });
});

const precachePolicy: PrecachePolicy = {
  onDemandPathSegments: PRECACHE_ON_DEMAND_PATH_SEGMENTS,
  onDemandExtensions: PRECACHE_ON_DEMAND_EXTENSIONS,
};

const cleanPrecache = ['./', './index.html', './assets/index-abc.js', './assets/index-abc.css'];

describe('evaluatePrecacheManifest', () => {
  it('passes a standalone manifest that warms only the shell and app assets', () => {
    expect(
      evaluatePrecacheManifest({ offlineArtifact: true, urls: cleanPrecache }, precachePolicy),
    ).toEqual([]);
  });

  it('fails when the LiteRT runtime is warmed at install time', () => {
    const errors = evaluatePrecacheManifest(
      {
        offlineArtifact: true,
        urls: [...cleanPrecache, './litert-wasm/litert_wasm_internal.wasm'],
      },
      precachePolicy,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('litert-wasm/');
    expect(errors[0]).toContain('first use');
  });

  it('fails when the .tflite model is warmed at install time', () => {
    const errors = evaluatePrecacheManifest(
      { offlineArtifact: true, urls: [...cleanPrecache, './assets/selfie-abc123.tflite'] },
      precachePolicy,
    );
    expect(errors).toEqual([expect.stringContaining('.tflite')]);
  });

  it('still fails closed on a future top-level RAW decoder path', () => {
    const errors = evaluatePrecacheManifest(
      { offlineArtifact: true, urls: [...cleanPrecache, './raw-wasm/libraw-hash.wasm'] },
      precachePolicy,
    );
    expect(errors).toEqual([expect.stringContaining('raw-wasm/')]);
  });

  it('keeps nested lookalikes on the ordinary install path', () => {
    expect(evaluatePrecacheManifest({
      offlineArtifact: true,
      urls: [...cleanPrecache, './assets/project-mission-lazy/lookalike.js', './assets/raw-wasm/lookalike.js'],
    }, precachePolicy)).toEqual([]);
  });

  it('reports every offending entry rather than only the first', () => {
    const errors = evaluatePrecacheManifest(
      {
        offlineArtifact: true,
        urls: [
          ...cleanPrecache,
          './litert-wasm/litert_wasm_internal.wasm',
          './litert-wasm/litert_wasm_internal.js',
          './assets/selfie-abc123.tflite',
        ],
      },
      precachePolicy,
    );
    expect(errors).toHaveLength(3);
  });

  it('fails loudly when a standalone build emitted no manifest instead of skipping the guard', () => {
    const errors = evaluatePrecacheManifest({ offlineArtifact: true, urls: null }, precachePolicy);
    expect(errors).toEqual([expect.stringContaining('no readable dist/precache-manifest.json')]);
  });

  it('fails when the offline shell entries are missing', () => {
    const errors = evaluatePrecacheManifest(
      { offlineArtifact: true, urls: ['./assets/index-abc.js'] },
      precachePolicy,
    );
    expect(errors).toHaveLength(2);
    expect(errors.join('\n')).toContain('"./"');
    expect(errors.join('\n')).toContain('"./index.html"');
  });

  it('fails on an empty manifest', () => {
    expect(evaluatePrecacheManifest({ offlineArtifact: true, urls: [] }, precachePolicy)).toEqual([
      'dist/precache-manifest.json is empty — the offline shell would not be cached at all.',
    ]);
  });

  it('does not police the hosted artifact, which ships the kill switch instead', () => {
    expect(evaluatePrecacheManifest({ offlineArtifact: false, urls: null }, precachePolicy)).toEqual(
      [],
    );
  });

  it('keeps every on-demand class in the shipped policy', () => {
    expect([...PRECACHE_ON_DEMAND_PATH_SEGMENTS]).toEqual(['raw-wasm/', 'litert-wasm/', 'agent-lazy/', 'lut-lazy/', 'provenance-lazy/', 'performance-lazy/', 'cull-lazy/', 'history-recorder-lazy/', 'creative-studio-lazy/', 'segmentation-lazy/', 'project-mission-lazy/', 'design-grammar-lazy/', 'design-council-lazy/', 'design-evaluators-lazy/', 'design-substrate-lazy/', 'design-delivery-lazy/', 'agent-brief-lazy/', 'agent-review-lazy/', 'agent-project-lazy/', 'agent-learn-lazy/', 'agent-look-lazy/', 'editor-coach-lazy/', 'content-aware-scale-lazy/', 'native-selection-lazy/', 'photo-action-preview-lazy/', 'image-codecs-lazy/', 'export-dialog-lazy/', 'wand-select-host-lazy/', 'photoshop-lazy/', 'photoshop-vendor-lazy/', 'gpu-paint-lazy/', 'text-format-lazy/', 'color-comparison-lazy/', 'library-organization-lazy/', 'selection-refinement-lazy/', 'mask-reuse-lazy/', 'gradient-ramp-lazy/', 'library-source-recovery-lazy/', 'export-comparison-lazy/', 'target-review-lazy/', 'guide-workflow-lazy/', 'layer-clipping-lazy/', 'blend-if-review-lazy/', 'library-snapshot-open-lazy/', 'export-size-set-lazy/', 'job-history-lazy/', 'saved-selection-reuse-lazy/', 'layer-grouping-lazy/', 'layer-naming-lazy/', 'effect-color-review-lazy/', 'vector-anchor-geometry-lazy/', 'shape-selection-lazy/', 'layer-style-selection-lazy/', 'palette-extraction-lazy/', 'cull-preview-lazy/', 'image-size-pack-lazy/', 'marketplace-batch-lazy/', 'document-close-review-lazy/', 'layer-photographic-merge-lazy/', 'effect-settings-reuse-lazy/', 'export-delivery-review-lazy/', 'history-return-lazy/', 'layer-alignment-lazy/', 'channel-mixer-review-lazy/', 'library-version-review-lazy/', 'saved-selection-management-lazy/', 'batch-export-review-lazy/', 'project-methods-lazy/', 'whole-layer-filters-lazy/', 'project-automation-lazy/', 'project-method-lazy/', 'canvas-extension-lazy/', 'agent-provider-lazy/', 'worker-lazy/']);
    expect([...NON_AGENT_ON_DEMAND_JS_ROOTS]).toEqual(['raw-wasm', 'litert-wasm', 'lut-lazy', 'provenance-lazy', 'performance-lazy', 'cull-lazy', 'history-recorder-lazy', 'creative-studio-lazy', 'segmentation-lazy', 'project-mission-lazy', 'design-grammar-lazy', 'design-council-lazy', 'design-evaluators-lazy', 'design-substrate-lazy', 'design-delivery-lazy', 'editor-coach-lazy', 'content-aware-scale-lazy', 'native-selection-lazy', 'photo-action-preview-lazy', 'image-codecs-lazy', 'export-dialog-lazy', 'wand-select-host-lazy', 'photoshop-lazy', 'photoshop-vendor-lazy', 'gpu-paint-lazy', 'text-format-lazy', 'color-comparison-lazy', 'library-organization-lazy', 'selection-refinement-lazy', 'mask-reuse-lazy', 'gradient-ramp-lazy', 'library-source-recovery-lazy', 'export-comparison-lazy', 'target-review-lazy', 'guide-workflow-lazy', 'layer-clipping-lazy', 'blend-if-review-lazy', 'library-snapshot-open-lazy', 'export-size-set-lazy', 'job-history-lazy', 'saved-selection-reuse-lazy', 'layer-grouping-lazy', 'layer-naming-lazy', 'effect-color-review-lazy', 'vector-anchor-geometry-lazy', 'shape-selection-lazy', 'layer-style-selection-lazy', 'palette-extraction-lazy', 'cull-preview-lazy', 'image-size-pack-lazy', 'marketplace-batch-lazy', 'document-close-review-lazy', 'layer-photographic-merge-lazy', 'effect-settings-reuse-lazy', 'export-delivery-review-lazy', 'history-return-lazy', 'layer-alignment-lazy', 'channel-mixer-review-lazy', 'library-version-review-lazy', 'saved-selection-management-lazy', 'batch-export-review-lazy', 'project-methods-lazy', 'whole-layer-filters-lazy', 'project-automation-lazy', 'project-method-lazy', 'canvas-extension-lazy', 'agent-provider-lazy', 'worker-lazy']);
    // AX3: the Agent family. agent-lazy plus the four reserved AX roots are
    // ONE family against the ONE 430 kB Agent fence; a root here must never
    // also appear in the non-Agent aggregate above.
    expect([...AGENT_ON_DEMAND_JS_ROOTS]).toEqual(['agent-lazy', 'agent-brief-lazy', 'agent-review-lazy', 'agent-project-lazy', 'agent-learn-lazy', 'agent-look-lazy']);
    for (const root of AGENT_ON_DEMAND_JS_ROOTS) {
      expect(NON_AGENT_ON_DEMAND_JS_ROOTS).not.toContain(root);
    }
    // Repriced 220 -> 232 kB on 2026-09-03 (owner decision, north-star §11.14)
    // in the same change that moved the 22 whole-layer CPU filters out of
    // install precache: install-precache 1123.03 -> 1110.81 and this aggregate
    // 216.42 -> 229.12 kB gzip. A relocation from install cost to first-use
    // cost, not a size win — the sum grew 0.48 kB of chunk framing.
    //
    // Repriced again 232 -> 240 kB on 2026-09-04 (owner decision via north-star
    // §11.31, CR8c). That reprice is the answer the comment above said
    // `editor-coach-lazy` would need, and unlike the 2026-09-03 one it DOES buy
    // room for new code: a read-only attribution proved no eviction set exists
    // in this family above 1 kB except dropping LiteRT's compat pair, which
    // would remove local segmentation from every browser without relaxed SIMD.
    // N is measured, not forecast: base 229.45 + the lane's measured 7.79 (a
    // 7.62 kB root plus 0.17 of chunk-hash churn) + the 2.55 kB of headroom
    // carried forward unchanged. The full argument is written on the constant
    // itself; both reprices left install-precache and boot exactly where they
    // were, and neither relaxed the 2 kB per-lane stop on the shared parts.
    //
    // Repriced again 240 -> 351 kB on 2026-09-05 (owner decision via north-star
    // §11.38, cr-precache-evict). Unlike the CR8c reprice this one buys no room
    // for new code: it pays for two graphs LEAVING install precache, so that
    // fence does not have to rise a third time. Measured across the lane:
    // install-precache 1123.42 -> 1020.51 (-102.91) and this aggregate
    // 237.38 -> 345.43 (+108.05); the 5.14 kB the sum grew is per-chunk framing
    // for `project-automation-lazy` (96.16 kB) and `agent-provider-lazy`
    // (11.95 kB). N = ceil(345.43 + 2.55) carries the previous headroom forward
    // unchanged, so the reprice is headroom-neutral. Entry and boot did not
    // move — no precache eviction ever buys boot a byte. The full argument,
    // including the honest cold-offline cost and the five rejected
    // alternatives, is written on the constant itself.
    // The current non-Agent allowances cover the lazy size-pack UI and decoder worker.
    // See docs/plan/18-bundle-fence-history.md for the measured allocation.
    expect(NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES).toBe(855 * KB);
    expect(AGENTIC_NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES).toBe(860 * KB);
    expect([...PRECACHE_ON_DEMAND_EXTENSIONS]).toEqual(['.tflite']);
  });
});

describe('evaluatePrecacheStaticImportBoundary', () => {
  const shell = ['./', './index.html'];

  it('allows a precached chunk to DYNAMICALLY import a first-use root', () => {
    // The shell can load an Ask draft on demand without caching it at install.
    const errors = evaluatePrecacheStaticImportBoundary(
      {
        'assets/CommandPalette-abc.js': 'const f=()=>import("../agent-lazy/agent-ask-draft-xyz.js");',
      },
      { offlineArtifact: true, urls: [...shell, './assets/CommandPalette-abc.js'] },
      precachePolicy,
    );
    expect(errors).toEqual([]);
  });

  it('fails when a precached chunk STATICALLY imports a first-use root', () => {
    // The regression this guard exists for. Turning the palette's dynamic
    // import into a static one leaves every byte fence green and the boot-set
    // shape guard blind (CommandPalette is neither the entry chunk nor a
    // modulepreload), while breaking the first offline use of the palette.
    const errors = evaluatePrecacheStaticImportBoundary(
      {
        'assets/CommandPalette-abc.js': 'import{a}from"../agent-lazy/agent-ask-draft-xyz.js";',
      },
      { offlineArtifact: true, urls: [...shell, './assets/CommandPalette-abc.js'] },
      precachePolicy,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('assets/CommandPalette-abc.js');
    expect(errors[0]).toContain('agent-lazy/agent-ask-draft-xyz.js');
    expect(errors[0]).toContain('never warmed at install');
  });

  it('requires a dynamic import from installed Jobs code to the method runtime', () => {
    const jobs = 'assets/AutomationRoot-abc.js';
    const method = 'project-method-lazy/project-method-xyz.js';
    const precache = { offlineArtifact: true, urls: [...shell, `./${jobs}`] };
    expect(evaluatePrecacheStaticImportBoundary(
      { [jobs]: `export const load = () => import("../${method}");` }, precache, precachePolicy,
    )).toEqual([]);
    expect(evaluatePrecacheStaticImportBoundary(
      { [jobs]: `export { run } from "../${method}";` }, precache, precachePolicy,
    )).toEqual([expect.stringContaining(`${jobs} STATICALLY imports ${method}`)]);
  });

  it('allows an on-demand chunk to statically import a precached one', () => {
    // The edge is only banned in one direction: an agent-lazy chunk is fetched
    // long after the precached shell it depends on is already cached.
    const errors = evaluatePrecacheStaticImportBoundary(
      { 'agent-lazy/agent-run-abc.js': 'import{a}from"../assets/vendor-xyz.js";' },
      { offlineArtifact: true, urls: [...shell, './assets/vendor-xyz.js'] },
      precachePolicy,
    );
    expect(errors).toEqual([]);
  });

  it('does not police the hosted artifact, which ships the kill switch instead', () => {
    const errors = evaluatePrecacheStaticImportBoundary(
      { 'assets/CommandPalette-abc.js': 'import{a}from"../agent-lazy/x-xyz.js";' },
      { offlineArtifact: false, urls: null },
      precachePolicy,
    );
    expect(errors).toEqual([]);
  });

  it('parses static import forms without matching dynamic import()', () => {
    expect(parseStaticImportSpecifiers('import{a as b}from"./x.js";')).toEqual(['./x.js']);
    expect(parseStaticImportSpecifiers('export{a}from"./y.js";')).toEqual(['./y.js']);
    expect(parseStaticImportSpecifiers('import"./side-effect.js";')).toEqual(['./side-effect.js']);
    expect(parseStaticImportSpecifiers('const p=import("./lazy.js");')).toEqual([]);
  });
});

describe('worker-build output routing', () => {
  // Two arms, deliberately independent. Arm 1 reads the configured patterns
  // and holds even with no worker in the tree; arm 2 reads real emitted
  // artifacts and is what catches a config that looks right and emits wrong.
  const policy = {
    onDemandPathSegments: PRECACHE_ON_DEMAND_PATH_SEGMENTS,
    onDemandExtensions: PRECACHE_ON_DEMAND_EXTENSIONS,
  } as const;

  it('accepts the routes the build actually configures', () => {
    const routed = Object.fromEntries(
      WORKER_OUTPUT_FILE_KINDS.map((kind) => [kind, workerOutputFileName(kind)]),
    ) as Record<(typeof WORKER_OUTPUT_FILE_KINDS)[number], string>;
    expect(evaluateWorkerOutputRouting(routed, policy)).toEqual([]);
  });

  it('fails every kind left on the install-precached Vite default', () => {
    const defaulted = {
      entry: 'assets/[name]-[hash].js',
      chunk: 'assets/[name]-[hash].js',
      asset: 'assets/[name]-[hash].[ext]',
    } as const;
    const errors = evaluateWorkerOutputRouting(defaulted, policy);
    expect(errors).toHaveLength(3);
    expect(errors[0]).toContain('Worker entry output is routed to');
    expect(errors[1]).toContain('Worker chunk output is routed to');
    expect(errors[2]).toContain('Worker asset output is routed to');
  });

  it('names a kind that was dropped from the worker output config', () => {
    // The realistic regression: Vite spreads the repo config OVER its own
    // defaults, so a removed key is not a type error and not a build failure.
    const missingChunk = {
      entry: workerOutputFileName('entry'),
      asset: workerOutputFileName('asset'),
    } as unknown as Record<(typeof WORKER_OUTPUT_FILE_KINDS)[number], string>;
    const errors = evaluateWorkerOutputRouting(missingChunk, policy);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Worker chunk output has no configured file name');
  });

  it('fails a worker constructed from a sibling path in the precached root', () => {
    // The exact emitted shape measured on 2026-09-11 with a throwaway probe:
    // Vite writes worker URLs RELATIVE to the constructing chunk, so a worker
    // beside its importer in assets/ carries no directory in the literal at
    // all. Resolving it against the chunk is what makes that case visible.
    const errors = evaluateWorkerArtifactRouting({
      'assets/index-abc.js':
        'function w(e){return new Worker(""+new URL("wholeLayerKernels-CKP4.js",import.meta.url).href,{name:e})}',
    }, policy);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('assets/wholeLayerKernels-CKP4.js');
    expect(errors[0]).toContain('under no PRECACHE_ON_DEMAND_PATH_SEGMENTS root');
  });

  it('accepts the routed form, including a SharedWorker and a nested importer', () => {
    const errors = evaluateWorkerArtifactRouting({
      'assets/index-abc.js':
        'function w(e){return new Worker(""+new URL("../worker-lazy/wholeLayerKernels-CKP4.js",import.meta.url).href,{type:"module",name:e})}',
      'whole-layer-filters-lazy/whole-layer-filters-abc.js':
        'const s=new SharedWorker(new URL("../worker-lazy/seamCarving-Dta.js",import.meta.url));',
      'assets/vendor-abc.js':
        'const b=new Worker(URL.createObjectURL(blob));',
    }, policy);
    expect(errors).toEqual([]);
  });

  it('resolves an absolute worker URL from the dist root, not the chunk', () => {
    // A hand-written absolute URL is the one form a relative resolve would
    // misfile: joined onto the chunk directory it would become
    // assets/assets/... and match nothing, quietly passing.
    const errors = evaluateWorkerArtifactRouting({
      'assets/index-abc.js': 'new Worker("/assets/wholeLayerKernels-CKP4.js")',
    }, policy);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('dist/assets/wholeLayerKernels-CKP4.js');
  });
});
