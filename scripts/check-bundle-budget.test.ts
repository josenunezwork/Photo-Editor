import { execFileSync, spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { stampServiceWorker } from './sw-build';
import {
  readServiceWorkerStampErrors,
  type BundleBaseline,
  type BundleBudget,
  type BundleGrowthAllowance,
  type BundleReport,
  AGENTIC_FIRST_USE_CLOSURE_WARN_GZIP_BYTES,
  APPROVED_LITERT_RUNTIME_ARTIFACTS,
  APPROVED_WASM_ARTIFACTS,
  AGENT_COMPANION_FORBIDDEN_ARTIFACT_LITERALS,
  AGENT_ON_DEMAND_JS_ROOTS,
  BOOT_ALARM_DELTA_GZIP_BYTES,
  BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES,
  BOOT_FORBIDDEN_SOURCE_PREFIXES,
  BOOT_HARD_CEILING_GZIP_BYTES,
  ENTRY_ALARM_DELTA_GZIP_BYTES,
  ENTRY_FORBIDDEN_SOURCE_PREFIXES,
  ENTRY_HARD_CEILING_GZIP_BYTES,
  FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES,
  FIRST_USE_CHUNK_WARN_GZIP_BYTES,
  FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES,
  FIRST_USE_CLOSURE_WARN_GZIP_BYTES,
  NON_AGENT_ON_DEMAND_JS_ROOTS,
  PRECACHE_ALARM_DELTA_GZIP_BYTES,
  PRECACHE_JS_HARD_CEILING_GZIP_BYTES,
  PRECACHE_ON_DEMAND_EXTENSIONS,
  PRECACHE_ON_DEMAND_PATH_SEGMENTS,
  PRECACHE_TOTAL_RAW_CEILING_BYTES,
  RAW_WASM_GZIP_BUDGET_BYTES,
  RAW_WASM_RAW_BUDGET_BYTES,
  SHIPPED_FORBIDDEN_SOURCE_PREFIXES,
  SOURCE_PATH_PINS,
  TOTAL_WASM_GZIP_BUDGET_BYTES,
  TOTAL_WASM_RAW_BUDGET_BYTES,
  attributeChunkSourcesGzip,
  buildBundleBaseline,
  classifyBundleArtifactMode,
  computeFirstUseStaticClosures,
  computeGroupDiffs,
  defaultBundleBudgetForMode,
  evaluateAgentCompanionArtifactAbsence,
  evaluateBundleBudget,
  evaluateFirstUseChunks,
  evaluateGrowthAlarms,
  evaluateLiteRtRuntimeArtifacts,
  evaluatePrecacheManifest,
  evaluatePrecacheStaticImportBoundary,
  evaluateSourcePathPinExistence,
  evaluateWasmBudget,
  evaluateWorkerArtifactRouting,
  evaluateWorkerOutputRouting,
  findUnmeasuredJavaScriptOutputs,
  firstUseClosureWarnCeilingForMode,
  formatBundleBudgetLimits,
  formatBundleGuardReport,
  formatInstallPrecacheMeasurement,
  isPlaceholderAllowanceReason,
  isRawDecoderWasmPath,
  loadWorkingTreeBaseline,
  logicalChunkStem,
  parseBundleBaseline,
  parseBundleGrowthAllowances,
  parseBundleGuardCliArgs,
  parseStaticImportSpecifiers,
  pruneConsumedAllowances,
  readBundleReport,
  readPrecacheStorageTotals,
  resolveComparisonBaseline,
  shouldVerifyWorkingTreeBaselinePin,
  summarizeStartupResidency,
  verifyBundleBaselinePin,
  type PrecachePolicy,
  type SourcePathPin,
  type WasmBudget,
  type WasmReport,
} from './check-bundle-budget';
import { decodeVlqSegment } from './source-map-segments';
import { WORKER_OUTPUT_FILE_KINDS, workerOutputFileName } from './chunk-policy';
import { buildPrecacheManifest } from './sw-build';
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
  precacheTotalRawBytes: 10_000 * KB,
  firstUseChunkWarnGzipBytes: 150 * KB,
  firstUseChunkHardCeilingGzipBytes: 500 * KB,
  firstUseClosureWarnGzipBytes: 750 * KB,
  firstUseClosureHardCeilingGzipBytes: 1_750 * KB,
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

  it('enforces the assets/ JS ceiling in hosted while skipping raw precache storage', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 421 * KB,
        'vendor-def.js': 200 * KB,
        'extra-ghi.js': 200 * KB,
      },
      precacheTotalRawBytes: 12_000 * KB,
    });
    const errors = evaluateBundleBudget(report, budget, 'hosted');
    expect(errors).toEqual([
      expect.stringContaining('Entry chunk'),
      expect.stringContaining('Boot-critical'),
      expect.stringContaining('Hosted assets/ JavaScript'),
    ]);
    expect(errors.join('\n')).not.toContain('Install precache storage');
  });

  it('enforces install precache JS and raw storage ceilings in standalone and agentic artifacts', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 400 * KB,
        'vendor-def.js': 200 * KB,
        'extra-ghi.js': 200 * KB,
      },
      precacheTotalRawBytes: 10_001 * KB,
    });
    for (const mode of ['standalone', 'agentic'] as const) {
      expect(evaluateBundleBudget(report, budget, mode)).toEqual([
        expect.stringContaining('Install-precached JavaScript'),
        expect.stringContaining('Install precache storage'),
      ]);
    }
  });

  it('passes any aggregate size of independent first-use chunks under the 500 kB per-chunk cap', () => {
    const report = cleanReport({
      onDemandChunkGzipBytes: {
        'agent-lazy': { 'agent-run-abc.js': 360 * KB, 'agent-image-task-def.js': 360 * KB },
      },
      nonAgentOnDemandChunkGzipBytes: {
        'export-dialog-lazy': {
          'synthetic-1.js': 300 * KB,
          'synthetic-2.js': 300 * KB,
          'synthetic-3.js': 300 * KB,
          'synthetic-4.js': 300 * KB,
          'synthetic-5.js': 300 * KB,
        },
      },
    });
    expect(evaluateBundleBudget(report, budget)).toEqual([]);
    const firstUseEval = evaluateFirstUseChunks(report, budget);
    expect(firstUseEval.errors).toEqual([]);
    expect(firstUseEval.warnings).toHaveLength(7);
  });

  it('warns above 150 kB and fails above 500 kB for a single first-use chunk', () => {
    const warnReport = cleanReport({
      nonAgentOnDemandChunkGzipBytes: { 'export-dialog-lazy': { 'big-dialog.js': 151 * KB } },
    });
    expect(evaluateBundleBudget(warnReport, budget)).toEqual([]);
    expect(evaluateFirstUseChunks(warnReport, budget).warnings).toEqual([
      expect.stringContaining('export-dialog-lazy/big-dialog.js'),
    ]);

    const failReport = cleanReport({
      onDemandChunkGzipBytes: { 'agent-lazy': { 'monolith.js': 501 * KB } },
    });
    expect(evaluateBundleBudget(failReport, budget)).toEqual([
      expect.stringContaining('First-use chunk agent-lazy/monolith.js'),
    ]);
  });

  it('computes unprecached static closures and fails chained chunks exceeding 1,750 kB even when each passes 500 kB', () => {
    const baseReport = cleanReport({
      nonAgentOnDemandChunkGzipBytes: {
        'export-dialog-lazy': {
          'chain-1.js': 360 * KB,
          'chain-2.js': 360 * KB,
          'chain-3.js': 360 * KB,
          'chain-4.js': 360 * KB,
          'chain-5.js': 360 * KB,
        },
      },
    });
    const artifacts: Record<string, string> = {
      'assets/index-abc.js': 'export const a = 1;',
      'export-dialog-lazy/chain-1.js': 'import "./chain-2.js"; import "../assets/index-abc.js";',
      'export-dialog-lazy/chain-2.js': 'import "./chain-3.js";',
      'export-dialog-lazy/chain-3.js': 'import "./chain-4.js";',
      'export-dialog-lazy/chain-4.js': 'import "./chain-5.js";',
      'export-dialog-lazy/chain-5.js': 'export const end = 1;',
    };
    const closures = computeFirstUseStaticClosures(baseReport, artifacts);
    const chain1 = closures.find((c) => c.path === 'export-dialog-lazy/chain-1.js');
    expect(chain1?.closureGzipBytes).toBe(1800 * KB);
    expect(chain1?.closureChunkPaths).toHaveLength(5);

    const chainedReport = {
      ...baseReport,
      allChunkSources: { 'assets/index-abc.js': ['src/main.tsx'] },
      firstUseChunks: closures,
    };
    for (const mode of ['standalone', 'agentic', 'hosted'] as const) {
      const errors = evaluateBundleBudget(chainedReport, defaultBundleBudgetForMode(mode), mode);
      expect(errors).toEqual([
        expect.stringContaining('unprecached static closure is 1800.00 kB'),
      ]);
    }
  });

  it('counts non-resident assets/ dependencies in hosted first-use closures while still excluding boot and startup-resident chunks', () => {
    // Reviewer's construction: five-chunk chain totalling 1,857.02 kB where
    // three chunks live in a first-use root (1,114.23 kB) and two live in
    // assets/ (742.79 kB) outside boot and startup-resident closures.
    const baseReport = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 280 * KB,
        'vendor-def.js': 200 * KB,
        'AutomationRoot-aaa.js': 120 * KB,
        'automation-dep-bbb.js': 30 * KB,
        'hosted-dep-4.js': 371_400,
        'hosted-dep-5.js': 371_390,
      },
      bootChunks: ['index-abc.js', 'vendor-def.js'],
      nonAgentOnDemandChunkGzipBytes: {
        'export-dialog-lazy': {
          'chain-1.js': 371_410,
          'chain-2.js': 371_410,
          'chain-3.js': 371_410,
        },
      },
    });
    const artifacts: Record<string, string> = {
      'assets/index-abc.js': 'import "./vendor-def.js";',
      'assets/vendor-def.js': 'export const v = 1;',
      'assets/AutomationRoot-aaa.js': 'import "./automation-dep-bbb.js";',
      'assets/automation-dep-bbb.js': 'export const a = 1;',
      'export-dialog-lazy/chain-1.js':
        'import "./chain-2.js"; import "../assets/index-abc.js"; import "../assets/AutomationRoot-aaa.js";',
      'export-dialog-lazy/chain-2.js': 'import "./chain-3.js";',
      'export-dialog-lazy/chain-3.js': 'import "../assets/hosted-dep-4.js";',
      'assets/hosted-dep-4.js': 'import "./hosted-dep-5.js";',
      'assets/hosted-dep-5.js': 'export const end = 1;',
    };

    const standaloneClosures = computeFirstUseStaticClosures(baseReport, artifacts, {
      hasInstallPrecache: true,
    });
    const standaloneChain1 = standaloneClosures.find((c) => c.path === 'export-dialog-lazy/chain-1.js');
    expect(standaloneChain1?.closureGzipBytes).toBe(1_114_230);
    expect(standaloneChain1?.closureChunkPaths).toEqual([
      'export-dialog-lazy/chain-1.js',
      'export-dialog-lazy/chain-2.js',
      'export-dialog-lazy/chain-3.js',
    ]);

    const hostedClosures = computeFirstUseStaticClosures(baseReport, artifacts, {
      hasInstallPrecache: false,
    });
    const hostedChain1 = hostedClosures.find((c) => c.path === 'export-dialog-lazy/chain-1.js');
    expect(hostedChain1?.closureGzipBytes).toBe(1_857_020);
    expect(hostedChain1?.closureChunkPaths).toEqual([
      'assets/hosted-dep-4.js',
      'assets/hosted-dep-5.js',
      'export-dialog-lazy/chain-1.js',
      'export-dialog-lazy/chain-2.js',
      'export-dialog-lazy/chain-3.js',
    ]);

    const hostedReport: BundleReport = {
      ...baseReport,
      allChunkSources: {
        'assets/index-abc.js': ['src/main.tsx'],
        'assets/vendor-def.js': ['node_modules/react/index.js'],
        'assets/AutomationRoot-aaa.js': ['src/ui/automation/AutomationRoot.tsx'],
        'assets/automation-dep-bbb.js': ['src/ui/automation/dep.ts'],
        'assets/hosted-dep-4.js': ['src/lib/shared4.ts'],
        'assets/hosted-dep-5.js': ['src/lib/shared5.ts'],
        'export-dialog-lazy/chain-1.js': ['src/ui/dialogs/c1.ts'],
        'export-dialog-lazy/chain-2.js': ['src/ui/dialogs/c2.ts'],
        'export-dialog-lazy/chain-3.js': ['src/ui/dialogs/c3.ts'],
      },
      firstUseChunks: hostedClosures,
    };
    const hostedErrors = evaluateBundleBudget(hostedReport, defaultBundleBudgetForMode('hosted'), 'hosted');
    expect(hostedErrors).toEqual([
      expect.stringContaining('unprecached static closure is 1857.02 kB'),
    ]);

    // Verify readBundleReport wires hosted (no precache manifest) vs standalone automatically.
    const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-hosted-closure-'));
    try {
      const codec = 'image-codecs-lazy/image-codecs-B82yU20D.js';
      mkdirSync(resolve(dist, 'assets'), { recursive: true });
      mkdirSync(resolve(dist, 'image-codecs-lazy'), { recursive: true });
      mkdirSync(resolve(dist, 'export-dialog-lazy'), { recursive: true });
      writeFileSync(
        resolve(dist, 'index.html'),
        '<!doctype html><head><script type="module" src="./assets/index-abc.js"></script></head>',
      );
      writeFileSync(resolve(dist, 'assets', 'index-abc.js'), 'export const entry = 1;');
      writeFileSync(resolve(dist, 'assets', 'AutomationRoot-aaa.js'), 'import "./automation-dep-bbb.js";');
      writeFileSync(resolve(dist, 'assets', 'automation-dep-bbb.js'), 'export const a = 1;');
      writeFileSync(resolve(dist, 'assets', 'non-resident-dep.js'), 'export const dep = "payload";');
      writeFileSync(resolve(dist, codec), 'export const decode = 1;');
      writeFileSync(
        resolve(dist, 'export-dialog-lazy', 'dialog-1.js'),
        `import "../assets/index-abc.js"; import "../assets/AutomationRoot-aaa.js"; import "../assets/non-resident-dep.js"; import "../${codec}";`,
      );

      // Hosted dist: no manifest.webmanifest / precache-manifest.json -> includes non-resident-dep.js.
      const hostedDiskReport = readBundleReport(dist);
      const hostedDialog = hostedDiskReport.firstUseChunks?.find((c) => c.path === 'export-dialog-lazy/dialog-1.js');
      expect(hostedDialog?.closureChunkPaths).toEqual([
        'assets/non-resident-dep.js',
        'export-dialog-lazy/dialog-1.js',
        codec,
      ]);

      // Standalone dist: manifest.webmanifest + precache-manifest.json -> excludes precached assets/.
      writeFileSync(resolve(dist, 'manifest.webmanifest'), '{}');
      writeFileSync(
        resolve(dist, 'precache-manifest.json'),
        JSON.stringify([
          './',
          './index.html',
          './assets/index-abc.js',
          './assets/AutomationRoot-aaa.js',
          './assets/automation-dep-bbb.js',
          './assets/non-resident-dep.js',
          `./${codec}`,
        ]),
      );
      const standaloneDiskReport = readBundleReport(dist);
      const codecBytes = hostedDiskReport.nonAgentOnDemandChunkGzipBytes['image-codecs-lazy']?.['image-codecs-B82yU20D.js'];
      expect(codecBytes).toBeGreaterThan(0);
      expect(standaloneDiskReport.precachedImageDecodeChunkGzipBytes).toEqual({ [codec]: codecBytes });
      expect(standaloneDiskReport.nonAgentOnDemandChunkGzipBytes['image-codecs-lazy']).toEqual({});
      expect(standaloneDiskReport.precacheUrlCountsByExt?.['.js']).toBe(5);
      const standaloneDialog = standaloneDiskReport.firstUseChunks?.find(
        (c) => c.path === 'export-dialog-lazy/dialog-1.js',
      );
      expect(standaloneDialog?.closureChunkPaths).toEqual(['export-dialog-lazy/dialog-1.js']);
    } finally {
      rmSync(dist, { force: true, recursive: true });
    }
  });

  it('counts the blocking head script as entry, boot and precached bytes', () => {
    const clean = cleanReport({});
    expect(evaluateBundleBudget(clean, budget)).toEqual([]);
    const errors = evaluateBundleBudget({ ...clean, headScriptGzipBytes: { 'theme.js': 3_000 * KB } }, budget);
    expect(errors.map((error) => error.split(' ')[0])).toEqual(['Entry', 'Boot-critical', 'Install-precached']);
  });

  it('reads the entry past the head script, measures that script, and still refuses any other top-level one', () => {
    const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-head-script-'));
    try {
      mkdirSync(resolve(dist, 'assets'));
      writeFileSync(resolve(dist, 'index.html'), '<script src="./theme.js"></script><script type="module" src="./assets/index-abc.js"></script>');
      writeFileSync(resolve(dist, 'assets/index-abc.js'), 'export const entry = 1;');
      writeFileSync(resolve(dist, 'theme.js'), 'document.title = "x";');
      writeFileSync(resolve(dist, 'stray.js'), '');
      const report = readBundleReport(dist);
      expect(report.entryChunk).toBe('index-abc.js');
      expect(report.headScriptGzipBytes?.['theme.js']).toBeGreaterThan(0);
      expect(report.unknownOnDemandRoots).toEqual(['stray.js']);
    } finally {
      rmSync(dist, { force: true, recursive: true });
    }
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

  it('pins the ADR 0162 experience-tied ceilings, per-change alarms, and first-use caps', () => {
    expect(ENTRY_HARD_CEILING_GZIP_BYTES).toBe(450 * KB);
    expect(BOOT_HARD_CEILING_GZIP_BYTES).toBe(950 * KB);
    expect(PRECACHE_JS_HARD_CEILING_GZIP_BYTES).toBe(2_500 * KB);
    expect(PRECACHE_TOTAL_RAW_CEILING_BYTES).toBe(10_000 * KB);
    expect(ENTRY_ALARM_DELTA_GZIP_BYTES).toBe(10 * KB);
    expect(BOOT_ALARM_DELTA_GZIP_BYTES).toBe(15 * KB);
    expect(PRECACHE_ALARM_DELTA_GZIP_BYTES).toBe(35 * KB);
    expect(FIRST_USE_CHUNK_WARN_GZIP_BYTES).toBe(150 * KB);
    expect(FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES).toBe(500 * KB);
    expect(FIRST_USE_CLOSURE_WARN_GZIP_BYTES).toBe(750 * KB);
    expect(AGENTIC_FIRST_USE_CLOSURE_WARN_GZIP_BYTES).toBe(1_150 * KB);
    expect(FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES).toBe(1_750 * KB);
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
      'src/ui/projects/ProjectDocumentSelectionInspector.',
      'src/ui/projects/projectDocumentSelectionInspectorModel.',
      'src/ui/projects/ProjectDocumentSelectionResults.',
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
      'src/ui/panels/AutomationPanel.tsx',
      'src/ui/dialogs/ClearHistoryDialog.tsx',
      'src/ui/projects/ProjectPhotoConflictNotice.tsx',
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
      'src/ui/projects/duplicates-lazy/',
      'src/ui/projects/families-lazy/',
      'src/ui/projects/catalogue-check-lazy/',
      'src/lib/library/batchExportSettings.',
      'src/lib/library/batchExportNamePlanner.',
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
      'icons-lazy', 'radix-lazy', 'raw-wasm', 'litert-wasm', 'heic-lazy', 'agent-lazy', 'lut-lazy', 'provenance-lazy',
      'performance-lazy', 'cull-lazy', 'history-recorder-lazy', 'creative-studio-lazy', 'segmentation-lazy',
      // Designer Team (DT0): one first-use root per lane family.
      'design-grammar-lazy', 'design-council-lazy', 'design-evaluators-lazy', 'design-substrate-lazy', 'design-delivery-lazy',
      // Agent Experience (AX3): one first-use root per lane family.
      'agent-brief-lazy', 'agent-review-lazy', 'agent-project-lazy', 'agent-learn-lazy',
      // Canvas Reply (north star §11 item 8): CR6's Look and CR8's Guard coach.
      'agent-look-lazy', 'editor-coach-lazy',
      'text-format-',
      'color-comparison-',
      'library-organization-',
      'project-duplicates-',
      'project-families-',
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
      'desktop-host-',
      'photoshop-',
      'photoshop-vendor-',
      'gpu-paint-',
      'automation-panel-',
      'automation-jobs-dialog-',
      'clear-history-',
      'project-photo-conflict-',
      'menu-rare-',
    ]);
  });
});

describe('experience-tied cross-mode guard policy, growth alarms, allowances, and attribution', () => {
  it('selects mode-specific closure warning ceilings from artifact mode only, never ambient env', () => {
    const previous = process.env.VITE_AGENTIC_BUILD;
    process.env.VITE_AGENTIC_BUILD = 'true';
    try {
      expect(firstUseClosureWarnCeilingForMode('standalone')).toBe(750 * KB);
      expect(firstUseClosureWarnCeilingForMode('hosted')).toBe(750 * KB);
      expect(firstUseClosureWarnCeilingForMode('agentic')).toBe(1_150 * KB);
      expect(formatBundleBudgetLimits(defaultBundleBudgetForMode('standalone'))).toContain('closure warn > 750.00 kB / fail > 1750.00 kB');
      expect(formatBundleBudgetLimits(defaultBundleBudgetForMode('agentic'))).toContain('closure warn > 1150.00 kB / fail > 1750.00 kB');
    } finally {
      if (previous === undefined) delete process.env.VITE_AGENTIC_BUILD;
      else process.env.VITE_AGENTIC_BUILD = previous;
    }
  });

  it('applies identical hard ceilings across standalone, hosted, and agentic modes', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      const modeBudget = defaultBundleBudgetForMode(mode);
      expect(modeBudget.entryGzipBytes).toBe(450 * KB);
      expect(modeBudget.bootGzipBytes).toBe(950 * KB);
      expect(modeBudget.precachedGzipBytes).toBe(2_500 * KB);
      expect(modeBudget.firstUseChunkHardCeilingGzipBytes).toBe(500 * KB);
      expect(modeBudget.firstUseClosureHardCeilingGzipBytes).toBe(1_750 * KB);
    }
  });

  it('fails a +30 kB boot addition without an allowance, passes with a matching one, and fails again once the base moves', () => {
    const baseSha = 'a'.repeat(40);
    const movedSha = 'b'.repeat(40);
    const baselineTotals = {
      entryGzipBytes: 285 * KB,
      bootGzipBytes: 650 * KB,
      precacheJsGzipBytes: 1_550 * KB,
    };
    const grownTotals = {
      ...baselineTotals,
      bootGzipBytes: 680 * KB,
    };

    const withoutAllowance = evaluateGrowthAlarms(grownTotals, baselineTotals, baseSha, []);
    expect(withoutAllowance.errors).toEqual([expect.stringContaining('Boot JS grew by +30.00 kB')]);

    const allowance: BundleGrowthAllowance = {
      baseCommit: baseSha,
      date: '2026-11-18',
      group: 'boot',
      maxGrowthGzipBytes: 32 * KB,
      reason: 'Offline ICC soft-proofing LUT interpolator in editor-core',
    };
    const withMatchingAllowance = evaluateGrowthAlarms(grownTotals, baselineTotals, baseSha, [allowance]);
    expect(withMatchingAllowance.errors).toEqual([]);
    expect(withMatchingAllowance.results.find((r) => r.group === 'boot')?.status).toBe('covered-by-allowance');

    const afterBaseMoves = evaluateGrowthAlarms(grownTotals, baselineTotals, movedSha, [allowance]);
    expect(afterBaseMoves.errors).toEqual([expect.stringContaining('Boot JS grew by +30.00 kB')]);
    expect(afterBaseMoves.staleAllowances).toEqual([allowance]);
  });

  it('refuses an allowance that exceeds the remaining distance to the hard ceiling', () => {
    const baseSha = 'c'.repeat(40);
    const baselineTotals = {
      entryGzipBytes: 420 * KB,
      bootGzipBytes: 920 * KB,
      precacheJsGzipBytes: 2_450 * KB,
    };
    const allowance: BundleGrowthAllowance = {
      baseCommit: baseSha,
      date: '2026-11-18',
      group: 'boot',
      maxGrowthGzipBytes: 40 * KB,
      reason: 'Allowance exceeding remaining 30 kB distance to 950 kB boot ceiling',
    };
    const evaluation = evaluateGrowthAlarms(baselineTotals, baselineTotals, baseSha, [allowance]);
    expect(evaluation.errors).toEqual([
      expect.stringContaining('exceeding the remaining distance to the 950.00 kB hard ceiling (30.00 kB)'),
    ]);
  });

  it('rejects malformed, wildcard, structural-guard, duplicate, and placeholder allowance entries', () => {
    const validSha = 'd'.repeat(40);
    const validEntry = {
      baseCommit: validSha,
      date: '2026-11-18',
      group: 'boot',
      maxGrowthGzipBytes: 30_000,
      reason: 'Offline ICC soft-proofing LUT interpolator in editor-core',
    };
    expect(parseBundleGrowthAllowances({ schemaVersion: 1, allowances: [validEntry] }).allowances).toHaveLength(1);

    // Wildcard groups and structural-guard exemptions are refused.
    for (const badGroup of ['*', 'all', 'shape', 'wasm', 'precache-boundary', 'firstUse']) {
      expect(() => parseBundleGrowthAllowances({
        schemaVersion: 1,
        allowances: [{ ...validEntry, group: badGroup }],
      })).toThrow('no wildcard groups and no structural-guard allowances');
    }
    // Extra properties (such as trying to waive a structural guard) are refused.
    expect(() => parseBundleGrowthAllowances({
      schemaVersion: 1,
      allowances: [{ ...validEntry, allowStructuralViolation: true }],
    })).toThrow('unexpected property');

    // Non-40-hex commits and invalid dates are refused.
    for (const badCommit of ['*', 'main', 'deadbeef', 'A'.repeat(40)]) {
      expect(() => parseBundleGrowthAllowances({
        schemaVersion: 1,
        allowances: [{ ...validEntry, baseCommit: badCommit }],
      })).toThrow('40-character lowercase hex');
    }
    for (const badDate of ['2026-02-30', '2026-13-01', 'today']) {
      expect(() => parseBundleGrowthAllowances({
        schemaVersion: 1,
        allowances: [{ ...validEntry, date: badDate }],
      })).toThrow('YYYY-MM-DD');
    }

    // Placeholder, blank, short, and multi-line reasons are refused.
    for (const badReason of [
      '',
      '   ',
      'n/a',
      'N/A - not applicable',
      'todo',
      'TODO: fill in later',
      'wip',
      'WIP: temporary bump',
      'todo todo todo',
      'temp bump growth',
      'aaaaaaaaaaaa',
      'Real reason\nwith newline',
    ]) {
      expect(isPlaceholderAllowanceReason(badReason)).toBe(true);
      expect(() => parseBundleGrowthAllowances({
        schemaVersion: 1,
        allowances: [{ ...validEntry, reason: badReason }],
      })).toThrow('explanatory sentence');
    }

    // Duplicate (baseCommit, group) pairs and invalid byte counts are refused.
    expect(() => parseBundleGrowthAllowances({
      schemaVersion: 1,
      allowances: [validEntry, validEntry],
    })).toThrow('duplicate allowance');
    expect(() => parseBundleGrowthAllowances({
      schemaVersion: 1,
      allowances: [{ ...validEntry, maxGrowthGzipBytes: 0 }],
    })).toThrow('positive integer');
    expect(() => parseBundleGrowthAllowances({
      schemaVersion: 1,
      allowances: [{ ...validEntry, maxGrowthGzipBytes: BOOT_HARD_CEILING_GZIP_BYTES + 1 }],
    })).toThrow('hard ceiling');
  });

  it('prunes consumed allowances behind the merge base while retaining active entries', () => {
    const oldSha = '1'.repeat(40);
    const currentSha = '2'.repeat(40);
    const oldEntry: BundleGrowthAllowance = {
      baseCommit: oldSha,
      date: '2026-11-17',
      group: 'boot',
      maxGrowthGzipBytes: 25_000,
      reason: 'Consumed boot allowance from previous merge base',
    };
    const activeEntry: BundleGrowthAllowance = {
      baseCommit: currentSha,
      date: '2026-11-18',
      group: 'entry',
      maxGrowthGzipBytes: 15_000,
      reason: 'Active entry allowance for current merge base',
    };
    const result = pruneConsumedAllowances([oldEntry, activeEntry], currentSha, (sha) => sha === oldSha);
    expect(result.pruned).toEqual([oldEntry]);
    expect(result.kept).toEqual([activeEntry]);
  });

  it('decodes VLQ segments, apportions chunk gzip bytes across sourcemap spans, and degrades cleanly when sourcemaps are absent', () => {
    expect(decodeVlqSegment('AAAA')).toEqual([0, 0, 0, 0]);
    expect(decodeVlqSegment('UCAA')).toEqual([10, 1, 0, 0]);

    const jsCode = 'const a=1;const b=22222222222222222222;';
    // Col 0 -> source 0 (length 10), col 10 -> source 1 (length 29).
    const attributed = attributeChunkSourcesGzip(
      jsCode,
      { sources: ['../src/a.ts', '../src/b.ts'], mappings: 'AAAA,UCAA' },
      3900,
    );
    expect(Math.round(attributed['src/a.ts'] ?? 0)).toBe(1000);
    expect(Math.round(attributed['src/b.ts'] ?? 0)).toBe(2900);

    // Top-15 contributor limit with signed bytes.
    const beforeSources: Record<string, number> = {};
    const afterSources: Record<string, number> = {};
    for (let i = 1; i <= 20; i += 1) {
      beforeSources[`src/file${i.toString().padStart(2, '0')}.ts`] = 1000;
      afterSources[`src/file${i.toString().padStart(2, '0')}.ts`] = 1000 + (i % 2 === 0 ? i * 500 : -i * 400);
    }
    const sourceDiff = computeGroupDiffs({
      beforeSources,
      afterSources,
      beforeChunks: { 'assets/index': 20_000 },
      afterChunks: { 'assets/index': 25_000 },
      missingSourcemaps: [],
    });
    expect(sourceDiff.attributionMode).toBe('sourcemap');
    expect(sourceDiff.degradedReason).toBeNull();
    expect(sourceDiff.totalChangedCount).toBe(20);
    expect(sourceDiff.rows).toHaveLength(15);
    expect(sourceDiff.rows[0]?.key).toBe('src/file20.ts');
    expect(sourceDiff.rows[0]?.deltaBytes).toBe(10_000);

    // Degrade to chunk-level attribution with an explicit note when sourcemaps are absent.
    const degradedDiff = computeGroupDiffs({
      beforeSources: { 'src/a.ts': 10_000 },
      afterSources: {},
      beforeChunks: { 'assets/editor-core': 100_000 },
      afterChunks: { 'assets/editor-core': 130_000 },
      missingSourcemaps: ['assets/editor-core-abc12345.js'],
    });
    expect(degradedDiff.attributionMode).toBe('chunk');
    expect(degradedDiff.degradedReason).toContain('sourcemaps absent');
    expect(degradedDiff.rows).toEqual([
      {
        key: 'assets/editor-core',
        beforeBytes: 100_000,
        afterBytes: 130_000,
        deltaBytes: 30_000,
        status: 'changed',
      },
    ]);
  });

  it('verifies baseline pin freshness and resolves missing-at-base, unresolvable-base, and valid baselines from git', () => {
    expect(logicalChunkStem('assets/editor-core-CGwgApe4.js')).toBe('assets/editor-core');
    expect(logicalChunkStem('litert-wasm/litert_wasm_compat_internal.js')).toBe('litert-wasm/litert_wasm_compat_internal');

    const rev = 'e'.repeat(40);
    const baseline: BundleBaseline = buildBundleBaseline({
      mode: 'standalone',
      editorRevision: rev,
      nodeVersion: 'v24.20.0',
      zlibVersion: '1.3.2',
      totals: {
        entryGzipBytes: 285_000,
        bootGzipBytes: 653_000,
        precacheJsGzipBytes: 1_547_000,
        precacheTotalRawBytes: 5_500_000,
        precacheTotalGzipBytes: 1_588_000,
        agentOnDemandGzipBytes: 462_000,
        nonAgentOnDemandGzipBytes: 919_000,
      },
      chunksByStem: { 'assets/index': 285_000 },
      sourcesByGroup: {
        entry: { 'src/main.tsx': 285_000 },
        boot: { 'src/main.tsx': 285_000 },
        precache: { 'src/main.tsx': 285_000 },
        firstUse: {},
      },
    });
    expect(parseBundleBaseline(baseline)).toEqual(baseline);
    expect(verifyBundleBaselinePin(baseline, baseline)).toEqual([]);
    const drifted = {
      ...baseline,
      totals: { ...baseline.totals, entryGzipBytes: 285_100 },
    };
    expect(verifyBundleBaselinePin(drifted, baseline)).toEqual([
      expect.stringContaining('Bundle baseline pin is stale; run npm run pins.'),
    ]);
    // Post-commit `__BUILD_SHA__` churn (same runtime, new revision) permits
    // <= 512 B total / <= 64 B per chunk while still refusing real drift or chunk changes.
    const postCommitChurn: BundleBaseline = {
      ...baseline,
      editorRevision: 'f'.repeat(40),
      totals: { ...baseline.totals, precacheJsGzipBytes: baseline.totals.precacheJsGzipBytes + 120 },
      chunks: { 'assets/index': 285_010 },
    };
    expect(verifyBundleBaselinePin(postCommitChurn, baseline)).toEqual([]);
    const postCommitRealGrowth: BundleBaseline = {
      ...postCommitChurn,
      totals: { ...baseline.totals, entryGzipBytes: baseline.totals.entryGzipBytes + 800 },
    };
    expect(verifyBundleBaselinePin(postCommitRealGrowth, baseline)).toEqual([
      expect.stringContaining('Bundle baseline pin is stale; run npm run pins.'),
    ]);
    // Different runtime permits <= 1,024 B total / <= 128 B per chunk drift.
    const crossRuntime = { ...drifted, runtime: { node: 'v22.0.0', zlib: '1.2.12' } };
    expect(verifyBundleBaselinePin(crossRuntime, baseline)).toEqual([]);

    // Exercise real git resolution: missing-at-base (first landing), resolved, and unresolvable ref.
    const repo = mkdtempSync(resolve(tmpdir(), 'gimpshop-bundle-base-'));
    try {
      const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString().trim();
      git('init', '-b', 'main');
      git('config', 'user.email', 'test@example.com');
      git('config', 'user.name', 'Test');
      mkdirSync(resolve(repo, 'scripts'), { recursive: true });
      writeFileSync(resolve(repo, 'README.md'), 'init\n');
      git('add', 'README.md');
      git('commit', '-m', 'base without baseline');
      git('update-ref', 'refs/remotes/origin/main', 'HEAD');

      const firstLanding = resolveComparisonBaseline(repo, 'origin/main');
      expect(firstLanding.status).toBe('missing-at-base');
      expect(firstLanding.mergeBase).toMatch(/^[0-9a-f]{40}$/u);

      const unresolvable = resolveComparisonBaseline(repo, 'refs/remotes/origin/does-not-exist');
      expect(unresolvable).toEqual({
        status: 'base-unresolvable',
        baseRef: 'refs/remotes/origin/does-not-exist',
        mergeBase: null,
        baseline: null,
      });

      writeFileSync(resolve(repo, 'scripts/bundle-baseline.json'), JSON.stringify(baseline, null, 2));
      git('add', 'scripts/bundle-baseline.json');
      git('commit', '-m', 'add baseline');
      git('update-ref', 'refs/remotes/origin/main', 'HEAD');

      const resolved = resolveComparisonBaseline(repo, 'origin/main');
      expect(resolved.status).toBe('resolved');
      if (resolved.status === 'resolved') {
        expect(resolved.baseline.totals.bootGzipBytes).toBe(653_000);
      }
    } finally {
      rmSync(repo, { force: true, recursive: true });
    }
  });

  it('parses CLI flags cleanly and rejects unknown flags', () => {
    expect(parseBundleGuardCliArgs(['dist-agentic', '--verify-baseline-pin', '--base', 'HEAD'])).toEqual({
      distDir: 'dist-agentic',
      writeBaselinePath: null,
      verifyBaselinePin: true,
      baseRef: 'HEAD',
      allowancesPath: null,
      baselinePinPath: null,
      desktop: false,
    });
    expect(() => parseBundleGuardCliArgs(['--unknown-flag'])).toThrow('Unknown CLI flag');
  });

  it('prints source attribution against the working-tree baseline on first landing, explains when absent, and verifies the pin on an unresolvable base regardless of flag', () => {
    // Unresolvable base forces working-tree pin verification on standalone even without --verify-baseline-pin.
    expect(shouldVerifyWorkingTreeBaselinePin('standalone', false, 'base-unresolvable')).toBe(true);
    expect(shouldVerifyWorkingTreeBaselinePin('standalone', false, 'missing-at-base')).toBe(false);
    expect(shouldVerifyWorkingTreeBaselinePin('standalone', false, 'resolved')).toBe(false);
    expect(shouldVerifyWorkingTreeBaselinePin('standalone', true, 'resolved')).toBe(true);
    expect(shouldVerifyWorkingTreeBaselinePin('hosted', false, 'base-unresolvable')).toBe(false);
    expect(shouldVerifyWorkingTreeBaselinePin('agentic', false, 'base-unresolvable')).toBe(false);

    const rev = 'a'.repeat(40);
    const mergeBase = 'b'.repeat(40);
    const workingBaseline: BundleBaseline = buildBundleBaseline({
      mode: 'standalone',
      editorRevision: rev,
      nodeVersion: 'v24.20.0',
      zlibVersion: '1.3.2',
      totals: {
        entryGzipBytes: 280_000,
        bootGzipBytes: 640_000,
        precacheJsGzipBytes: 1_500_000,
        precacheTotalRawBytes: 5_400_000,
        precacheTotalGzipBytes: 1_540_000,
        agentOnDemandGzipBytes: 450_000,
        nonAgentOnDemandGzipBytes: 900_000,
      },
      chunksByStem: { 'assets/index': 280_000 },
      sourcesByGroup: {
        entry: { 'src/main.tsx': 280_000 },
        boot: { 'src/main.tsx': 280_000, 'src/state/editorStore.ts': 360_000 },
        precache: { 'src/main.tsx': 280_000 },
        firstUse: {},
      },
    });

    const repo = mkdtempSync(resolve(tmpdir(), 'gimpshop-wt-baseline-'));
    try {
      const missingLoad = loadWorkingTreeBaseline(repo);
      expect(missingLoad.baseline).toBeNull();
      expect(missingLoad.error).toContain('Missing scripts/bundle-baseline.json');

      mkdirSync(resolve(repo, 'scripts'), { recursive: true });
      writeFileSync(resolve(repo, 'scripts/bundle-baseline.json'), JSON.stringify(workingBaseline));
      const presentLoad = loadWorkingTreeBaseline(repo);
      expect(presentLoad.error).toBeNull();
      expect(presentLoad.baseline).toEqual(workingBaseline);
    } finally {
      rmSync(repo, { force: true, recursive: true });
    }

    const sampleReport = cleanReport({
      chunkGzipBytes: { 'index-abc.js': 285_000, 'vendor-def.js': 365_000 },
      bootChunks: ['index-abc.js', 'vendor-def.js'],
    });
    const sampleTotals = {
      entryGzipBytes: 285_000,
      bootGzipBytes: 650_000,
      precacheJsGzipBytes: 1_510_000,
      precacheTotalRawBytes: 5_450_000,
      precacheTotalGzipBytes: 1_550_000,
      agentOnDemandGzipBytes: 450_000,
      nonAgentOnDemandGzipBytes: 900_000,
    };
    const sampleAttribution = {
      chunksByStem: { 'assets/index': 285_000 },
      chunksByGroup: {
        entry: { 'assets/index': 285_000 },
        boot: { 'assets/index': 285_000, 'assets/vendor': 365_000 },
        precache: { 'assets/index': 285_000 },
        firstUse: {},
      },
      sourcesByGroup: {
        entry: { 'src/main.tsx': 285_000 },
        boot: { 'src/main.tsx': 285_000, 'src/state/editorStore.ts': 365_000 },
        precache: { 'src/main.tsx': 285_000 },
        firstUse: {},
      },
      missingSourcemapsByGroup: { entry: [], boot: [], precache: [], firstUse: [] },
    };
    const sampleStartup = summarizeStartupResidency(
      sampleReport,
      { 'assets/index-abc.js': '', 'assets/vendor-def.js': '' },
      [],
    );
    const sharedFormatParams = {
      mode: 'standalone' as const,
      distDisplay: 'dist',
      report: sampleReport,
      budget: defaultBundleBudgetForMode('standalone'),
      totals: sampleTotals,
      startupResidency: sampleStartup,
      precacheReport: { offlineArtifact: true, urls: ['./', './index.html'] },
      wasmReport: { files: {} },
      firstUseEvaluation: { chunks: [], errors: [], warnings: [] },
      growthEvaluation: null,
      attribution: sampleAttribution,
      crossModeNotice: null,
      structuralStatus: {
        precacheImportClean: true,
        shapeClean: true,
        startupResidencyClean: true,
        wasmClean: true,
        provenanceAndRoutingClean: true,
      },
    };

    // First landing WITH working-tree baseline: prints source contributor report against working tree.
    const firstLandingWithWt = formatBundleGuardReport({
      ...sharedFormatParams,
      comparison: { status: 'missing-at-base', baseRef: 'origin/main', mergeBase, baseline: null },
      workingTreeBaseline: { path: 'scripts/bundle-baseline.json', baseline: workingBaseline, error: null },
    });
    expect(firstLandingWithWt).toContain('skipped per-change alarms');
    expect(firstLandingWithWt).toContain('3. Top Contributors vs Working-Tree Baseline');
    expect(firstLandingWithWt).toContain('src/main.tsx');
    expect(firstLandingWithWt).toContain('+5.00 kB');

    // First landing WITHOUT working-tree baseline: says in one line why there is nothing to compare.
    const firstLandingWithoutWt = formatBundleGuardReport({
      ...sharedFormatParams,
      comparison: { status: 'missing-at-base', baseRef: 'origin/main', mergeBase, baseline: null },
      workingTreeBaseline: {
        path: 'scripts/bundle-baseline.json',
        baseline: null,
        error: 'Missing scripts/bundle-baseline.json; run npm run pins.',
      },
    });
    expect(firstLandingWithoutWt).toContain('3. Top Contributors');
    expect(firstLandingWithoutWt).toContain('no scripts/bundle-baseline.json at merge base');
    expect(firstLandingWithoutWt).toContain('no working-tree scripts/bundle-baseline.json');

    // Unresolvable base: keeps the printed skip line.
    const unresolvableOutput = formatBundleGuardReport({
      ...sharedFormatParams,
      comparison: {
        status: 'base-unresolvable',
        baseRef: 'refs/remotes/origin/missing',
        mergeBase: null,
        baseline: null,
      },
      workingTreeBaseline: { path: 'scripts/bundle-baseline.json', baseline: workingBaseline, error: null },
    });
    expect(unresolvableOutput).toContain(
      'Baseline comparison: skipped per-change alarms — could not resolve merge base with "refs/remotes/origin/missing"',
    );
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
    expect(TOTAL_WASM_RAW_BUDGET_BYTES).toBeGreaterThan(28_147_949);
    expect(TOTAL_WASM_GZIP_BUDGET_BYTES).toBeGreaterThan(8_541_329);
    expect(RAW_WASM_RAW_BUDGET_BYTES).toBe(0);
    expect(RAW_WASM_GZIP_BUDGET_BYTES).toBe(0);
    expect(Object.keys(APPROVED_WASM_ARTIFACTS)).toEqual([
      'litert-wasm/litert_wasm_compat_internal.wasm',
      'litert-wasm/litert_wasm_internal.wasm',
      'litert-wasm/litert_wasm_threaded_internal.wasm',
    ]);
  });
});

describe('evaluateLiteRtRuntimeArtifacts', () => {
  it('pins the exact runtime distribution', () => {
    expect(evaluateLiteRtRuntimeArtifacts(APPROVED_LITERT_RUNTIME_ARTIFACTS)).toEqual([]);
    expect(Object.keys(APPROVED_LITERT_RUNTIME_ARTIFACTS)).toEqual([
      'litert-wasm/NOTICE.txt',
      'litert-wasm/litert_wasm_compat_internal.js',
      'litert-wasm/litert_wasm_compat_internal.wasm',
      'litert-wasm/litert_wasm_internal.js',
      'litert-wasm/litert_wasm_internal.wasm',
      'litert-wasm/litert_wasm_threaded_internal.js',
      'litert-wasm/litert_wasm_threaded_internal.wasm',
    ]);
  });

  it('rejects an extra mode, a missing loader, and hash drift', () => {
    const report = { ...APPROVED_LITERT_RUNTIME_ARTIFACTS } as Record<string, string>;
    delete report['litert-wasm/litert_wasm_internal.js'];
    report['litert-wasm/litert_wasm_compat_internal.js'] = '0'.repeat(64);
    report['litert-wasm/litert_wasm_jspi_internal.js'] = '1'.repeat(64);
    expect(evaluateLiteRtRuntimeArtifacts(report)).toEqual([
      'LiteRT runtime artifact litert-wasm/litert_wasm_compat_internal.js has SHA-256 '
        + `${'0'.repeat(64)}, expected ${APPROVED_LITERT_RUNTIME_ARTIFACTS['litert-wasm/litert_wasm_compat_internal.js']}.`,
      'Unapproved LiteRT runtime artifact litert-wasm/litert_wasm_jspi_internal.js.',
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
      urls: [...cleanPrecache, './assets/project-automation-lazy/lookalike.js', './assets/raw-wasm/lookalike.js'],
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

  it('produces guard diagnostics without EISDIR for excluded directories, directory entries, missing files, and paths outside dist/', () => {
    const root = mkdtempSync(resolve(tmpdir(), 'gimpshop-precache-storage-'));
    const dist = resolve(root, 'dist');
    try {
      mkdirSync(resolve(dist, 'assets'), { recursive: true });
      mkdirSync(resolve(dist, 'agent-lazy'), { recursive: true });
      writeFileSync(
        resolve(dist, 'index.html'),
        '<!doctype html><head><script type="module" src="./assets/index-abc.js"></script></head>',
      );
      writeFileSync(resolve(dist, 'manifest.webmanifest'), '{}');
      writeFileSync(resolve(dist, 'assets', 'index-abc.js'), 'export const entry = 1;');
      writeFileSync(resolve(root, 'outside-secret.txt'), 'must never be read from outside dist');

      // 1. Excluded directory (`./agent-lazy/`): exclusion guard names it and
      // reading the dist never crashes with EISDIR.
      writeFileSync(
        resolve(dist, 'precache-manifest.json'),
        JSON.stringify(['./', './index.html', './assets/index-abc.js', './agent-lazy/']),
      );
      const excludedDirReport = readBundleReport(dist);
      const exclusionErrors = evaluatePrecacheManifest(
        { offlineArtifact: true, urls: ['./', './index.html', './assets/index-abc.js', './agent-lazy/'] },
        precachePolicy,
      );
      expect(exclusionErrors).toEqual([expect.stringContaining('agent-lazy/')]);
      expect(excludedDirReport.precacheStorageErrors).toEqual([
        expect.stringContaining('./agent-lazy/'),
      ]);
      expect(excludedDirReport.precacheStorageErrors?.[0]).toContain('directory');

      // 2. Non-excluded directory entry (`./assets/`): produces the guard's directory diagnostic.
      const dirStorage = readPrecacheStorageTotals(
        dist,
        { offlineArtifact: true, urls: ['./', './index.html', './assets/'] },
        precachePolicy,
      );
      expect(dirStorage.errors).toEqual([
        expect.stringMatching(/\.\/assets\/.*directory/i),
      ]);

      // 3. Missing file entry (`./assets/missing-abc.js`): produces the guard's missing-file diagnostic.
      const missingStorage = readPrecacheStorageTotals(
        dist,
        { offlineArtifact: true, urls: ['./', './index.html', './assets/missing-abc.js'] },
        precachePolicy,
      );
      expect(missingStorage.errors).toEqual([
        expect.stringMatching(/\.\/assets\/missing-abc\.js.*missing|does not exist/i),
      ]);

      // 4. Paths outside dist/: produce the guard's outside-dist diagnostic and never read their bytes.
      const baselineStorage = readPrecacheStorageTotals(
        dist,
        { offlineArtifact: true, urls: ['./', './index.html'] },
        precachePolicy,
      );
      expect(baselineStorage.errors).toEqual([]);

      const outsideStorage = readPrecacheStorageTotals(
        dist,
        {
          offlineArtifact: true,
          urls: [
            './',
            './index.html',
            '../outside-secret.txt',
            './../outside-secret.txt',
            './assets/../../outside-secret.txt',
            '/etc/passwd',
          ],
        },
        precachePolicy,
      );
      expect(outsideStorage.errors).toHaveLength(4);
      for (const err of outsideStorage.errors) {
        expect(err).toMatch(/outside dist\//i);
      }
      expect(outsideStorage.totalRawBytes).toBe(baselineStorage.totalRawBytes);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('keeps every on-demand class in the shipped policy', () => {
    expect([...PRECACHE_ON_DEMAND_PATH_SEGMENTS]).toEqual(['raw-wasm/', 'litert-wasm/', 'agent-lazy/', 'lut-lazy/', 'provenance-lazy/', 'performance-lazy/', 'cull-lazy/', 'history-recorder-lazy/', 'creative-studio-lazy/', 'segmentation-lazy/', 'design-grammar-lazy/', 'design-council-lazy/', 'design-evaluators-lazy/', 'design-substrate-lazy/', 'design-delivery-lazy/', 'agent-brief-lazy/', 'agent-review-lazy/', 'agent-project-lazy/', 'agent-learn-lazy/', 'agent-look-lazy/', 'editor-coach-lazy/', 'content-aware-scale-lazy/', 'native-selection-lazy/', 'photo-action-preview-lazy/', 'image-codecs-lazy/', 'export-dialog-lazy/', 'wand-select-host-lazy/', 'desktop-host-lazy/', 'photoshop-lazy/', 'photoshop-vendor-lazy/', 'gpu-paint-lazy/', 'automation-panel-lazy/', 'automation-jobs-dialog-lazy/', 'clear-history-lazy/', 'project-photo-conflict-lazy/', 'text-format-lazy/', 'color-comparison-lazy/', 'library-organization-lazy/', 'project-duplicates-lazy/', 'project-families-lazy/', 'selection-refinement-lazy/', 'mask-reuse-lazy/', 'gradient-ramp-lazy/', 'library-source-recovery-lazy/', 'export-comparison-lazy/', 'target-review-lazy/', 'guide-workflow-lazy/', 'layer-clipping-lazy/', 'blend-if-review-lazy/', 'library-snapshot-open-lazy/', 'export-size-set-lazy/', 'job-history-lazy/', 'saved-selection-reuse-lazy/', 'layer-grouping-lazy/', 'layer-naming-lazy/', 'effect-color-review-lazy/', 'vector-anchor-geometry-lazy/', 'shape-selection-lazy/', 'layer-style-selection-lazy/', 'palette-extraction-lazy/', 'cull-preview-lazy/', 'image-size-pack-lazy/', 'marketplace-batch-lazy/', 'document-close-review-lazy/', 'layer-photographic-merge-lazy/', 'effect-settings-reuse-lazy/', 'export-delivery-review-lazy/', 'history-return-lazy/', 'layer-alignment-lazy/', 'channel-mixer-review-lazy/', 'library-version-review-lazy/', 'saved-selection-management-lazy/', 'batch-export-review-lazy/', 'project-methods-lazy/', 'catalogue-check-lazy/', 'whole-layer-filters-lazy/', 'project-automation-lazy/', 'project-method-lazy/', 'canvas-extension-lazy/', 'agent-provider-lazy/', 'heic-lazy/', 'menu-rare-lazy/', 'worker-lazy/']);
    expect([...NON_AGENT_ON_DEMAND_JS_ROOTS]).toEqual(['raw-wasm', 'litert-wasm', 'lut-lazy', 'provenance-lazy', 'performance-lazy', 'cull-lazy', 'history-recorder-lazy', 'creative-studio-lazy', 'segmentation-lazy', 'design-grammar-lazy', 'design-council-lazy', 'design-evaluators-lazy', 'design-substrate-lazy', 'design-delivery-lazy', 'editor-coach-lazy', 'content-aware-scale-lazy', 'native-selection-lazy', 'photo-action-preview-lazy', 'image-codecs-lazy', 'export-dialog-lazy', 'wand-select-host-lazy', 'desktop-host-lazy', 'photoshop-lazy', 'photoshop-vendor-lazy', 'gpu-paint-lazy', 'automation-panel-lazy', 'automation-jobs-dialog-lazy', 'clear-history-lazy', 'project-photo-conflict-lazy', 'text-format-lazy', 'color-comparison-lazy', 'library-organization-lazy', 'project-duplicates-lazy', 'project-families-lazy', 'selection-refinement-lazy', 'mask-reuse-lazy', 'gradient-ramp-lazy', 'library-source-recovery-lazy', 'export-comparison-lazy', 'target-review-lazy', 'guide-workflow-lazy', 'layer-clipping-lazy', 'blend-if-review-lazy', 'library-snapshot-open-lazy', 'export-size-set-lazy', 'job-history-lazy', 'saved-selection-reuse-lazy', 'layer-grouping-lazy', 'layer-naming-lazy', 'effect-color-review-lazy', 'vector-anchor-geometry-lazy', 'shape-selection-lazy', 'layer-style-selection-lazy', 'palette-extraction-lazy', 'cull-preview-lazy', 'image-size-pack-lazy', 'marketplace-batch-lazy', 'document-close-review-lazy', 'layer-photographic-merge-lazy', 'effect-settings-reuse-lazy', 'export-delivery-review-lazy', 'history-return-lazy', 'layer-alignment-lazy', 'channel-mixer-review-lazy', 'library-version-review-lazy', 'saved-selection-management-lazy', 'batch-export-review-lazy', 'project-methods-lazy', 'catalogue-check-lazy', 'whole-layer-filters-lazy', 'project-automation-lazy', 'project-method-lazy', 'canvas-extension-lazy', 'agent-provider-lazy', 'heic-lazy', 'menu-rare-lazy', 'worker-lazy']);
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
    // ADR 0162 retired constant aggregate on-demand ceilings in favor of per-chunk
    // and unprecached static-closure caps; the reviewed root registries and
    // precache extension exclusions remain fail-closed.
    expect(FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES).toBe(500 * KB);
    expect(FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES).toBe(1_750 * KB);
    expect([...PRECACHE_ON_DEMAND_EXTENSIONS]).toEqual(['.tflite']);
  });
});

describe('evaluatePrecacheStaticImportBoundary', () => {
  const shell = ['./', './index.html'];

  it('requires the emitted first-open worker and its codec imports in the install manifest, and installs export', () => {
    const worker = 'worker-lazy/codec-worker-decode-Dqz0QmXG.js';
    const codec = 'image-codecs-lazy/image-codecs-B82yU20D.js';
    const exportEncoder = 'image-codecs-lazy/export-jpeg-encoder-c833dW91.js';
    const artifacts = {
      [worker]: `import "../${codec}";`,
      [codec]: `const loadExport = () => import("./${exportEncoder.split('/')[1]}");`,
      [exportEncoder]: 'export const encoder = 1;',
    };
    const urls = JSON.parse(buildPrecacheManifest(Object.keys(artifacts))) as string[];
    const installed = { offlineArtifact: true, urls };
    expect(evaluatePrecacheManifest(installed, precachePolicy)).toEqual([]);
    expect(evaluatePrecacheStaticImportBoundary(artifacts, installed, precachePolicy)).toEqual([]);
    // scripts/offline-plan.ts installs the export encoders, so a first offline export works.
    expect(urls).toContain(`./${exportEncoder}`);
    expect(evaluatePrecacheStaticImportBoundary(
      artifacts, { ...installed, urls: urls.filter((url) => url !== `./${worker}`) }, precachePolicy,
    )).toEqual([expect.stringContaining(`missing ${worker}`)]);
    expect(evaluatePrecacheStaticImportBoundary(
      artifacts, { ...installed, urls: urls.filter((url) => url !== `./${codec}`) }, precachePolicy,
    )).toContainEqual(expect.stringContaining(`${worker} STATICALLY imports ${codec}`));
  });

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

describe('the offline worker of a finished build', () => {
  it('fails when a file changed after the stamp, or the worker was never stamped', () => {
    const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-stamp-'));
    try {
      const page = '<script src="./assets/app.js"></script>';
      const urls = ['./', './index.html', './assets/app.js'];
      const source = readFileSync(resolve(import.meta.dirname, '..', 'public', 'sw.js'), 'utf8');
      const check = () => readServiceWorkerStampErrors(dist, { offlineArtifact: true, urls });
      mkdirSync(resolve(dist, 'assets'));
      writeFileSync(resolve(dist, 'index.html'), page);
      writeFileSync(resolve(dist, 'assets/app.js'), 'app');
      writeFileSync(resolve(dist, 'sw.js'), stampServiceWorker(source, 'v', new Map([['index.html', Buffer.from(page)], ['assets/app.js', Buffer.from('app')]]), urls));
      expect(check()).toEqual([]);
      writeFileSync(resolve(dist, 'assets/app.js'), 'changed');
      expect(check()).toEqual([expect.stringContaining('./assets/app.js')]);
      writeFileSync(resolve(dist, 'sw.js'), source);
      expect(check()).toEqual([expect.stringContaining('never stamped')]);
      expect(readServiceWorkerStampErrors(dist, { offlineArtifact: false, urls: null })).toEqual([]);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('is part of the check that a release runs', () => {
    const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-stamp-cli-'));
    try {
      mkdirSync(resolve(dist, 'assets'));
      writeFileSync(resolve(dist, 'index.html'), `<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue('standalone')}" /><script type="module" src="./assets/index-a.js"></script>`);
      writeFileSync(resolve(dist, 'assets/index-a.js'), 'app');
      writeFileSync(resolve(dist, 'manifest.webmanifest'), '{}');
      writeFileSync(resolve(dist, 'precache-manifest.json'), JSON.stringify(['./', './index.html', './assets/index-a.js']));
      writeFileSync(resolve(dist, 'sw.js'), readFileSync(resolve(import.meta.dirname, '..', 'public', 'sw.js')));
      const run = spawnSync(process.execPath, [resolve('node_modules/vite-node/vite-node.mjs'), 'scripts/check-bundle-budget.ts', dist], {
        encoding: 'utf8', env: { ...process.env, VITEST: '' },
      });
      expect(run.status).toBe(1);
      expect(run.stdout + run.stderr).toContain('sw.js was never stamped');
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  }, 60_000);

  it('fails the CLI bundle guard when an emitted worker statically imports assets/editor-core', () => {
    const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-worker-closure-cli-'));
    try {
      mkdirSync(resolve(dist, 'assets'));
      mkdirSync(resolve(dist, 'worker-lazy'));
      writeFileSync(resolve(dist, 'index.html'), `<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue('standalone')}" /><script type="module" src="./assets/index-11111111.js"></script>`);
      writeFileSync(resolve(dist, 'assets/index-11111111.js'), 'console.log("app");');
      writeFileSync(resolve(dist, 'assets/editor-core-22222222.js'), 'export const core = 1;');
      writeFileSync(resolve(dist, 'worker-lazy/projectThumbnail.worker-33333333.js'), 'import { core } from "../assets/editor-core-22222222.js"; console.log(core);');
      writeFileSync(resolve(dist, 'manifest.webmanifest'), '{}');
      writeFileSync(resolve(dist, 'precache-manifest.json'), JSON.stringify(['./', './index.html', './assets/index-11111111.js', './assets/editor-core-22222222.js']));
      writeFileSync(resolve(dist, 'sw.js'), readFileSync(resolve(import.meta.dirname, '..', 'public', 'sw.js')));
      const run = spawnSync(process.execPath, [resolve('node_modules/vite-node/vite-node.mjs'), 'scripts/check-bundle-budget.ts', dist], {
        encoding: 'utf8', env: { ...process.env, VITEST: '' },
      });
      expect(run.status).toBe(1);
      expect(run.stdout + run.stderr).toContain('Worker evaluated-closure & page-chunk fence: FAIL');
      expect(run.stdout + run.stderr).toContain('assets/editor-core');
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  }, 60_000);
});
