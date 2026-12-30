import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { stampServiceWorker } from './sw-build';
import {
  readServiceWorkerStampErrors,
  type BundleBudget,
  type BundleReport,
  APPROVED_LITERT_RUNTIME_ARTIFACTS,
  APPROVED_WASM_ARTIFACTS,
  AGENT_COMPANION_FORBIDDEN_ARTIFACT_LITERALS,
  AGENT_ON_DEMAND_JS_ROOTS,
  BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES,
  BOOT_HARD_CEILING_GZIP_BYTES,
  ENTRY_HARD_CEILING_GZIP_BYTES,
  NON_AGENT_ON_DEMAND_JS_ROOTS,
  PRECACHE_ON_DEMAND_EXTENSIONS,
  PRECACHE_ON_DEMAND_PATH_SEGMENTS,
  RAW_WASM_GZIP_BUDGET_BYTES,
  RAW_WASM_RAW_BUDGET_BYTES,
  TOTAL_WASM_GZIP_BUDGET_BYTES,
  TOTAL_WASM_RAW_BUDGET_BYTES,
  classifyBundleArtifactMode,
  computeFirstUseStaticClosures,
  defaultBundleBudgetForMode,
  evaluateAgentCompanionArtifactAbsence,
  evaluateBundleBudget,
  evaluateFirstUseChunks,
  evaluateLiteRtRuntimeArtifacts,
  evaluatePrecacheManifest,
  evaluatePrecacheStaticImportBoundary,
  evaluateWasmBudget,
  evaluateWorkerArtifactRouting,
  evaluateWorkerOutputRouting,
  findUnmeasuredJavaScriptOutputs,
  formatBundleBudgetLimits,
  formatBundleGuardReport,
  formatInstallPrecacheMeasurement,
  isRawDecoderWasmPath,
  logicalChunkStem,
  parseBundleGuardCliArgs,
  parseStaticImportSpecifiers,
  readBundleReport,
  readPrecacheStorageTotals,
  type PrecachePolicy,
  type WasmBudget,
  type WasmReport,
} from './check-bundle-budget';
import { WORKER_OUTPUT_FILE_KINDS, workerOutputFileName } from './chunk-policy';
import { buildPrecacheManifest } from './sw-build';
import { buildCspMetaValue } from '@/lib/security/cspPolicy';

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
  forbiddenBootChunkNamePrefixes: ['icons-lazy', 'radix-lazy'],
};

function cleanReport(overrides: Partial<BundleReport> = {}): BundleReport {
  return {
    entryChunk: 'index-abc.js',
    chunkGzipBytes: {
      'index-abc.js': 383 * KB,
      'vendor-def.js': 200 * KB,
    },
    bootChunks: ['index-abc.js', 'vendor-def.js'],
    onDemandChunkGzipBytes: {},
    nonAgentOnDemandChunkGzipBytes: {},
    unknownOnDemandRoots: [],
    ...overrides,
  };
}

describe('evaluateBundleBudget', () => {
  it('passes when the entry and boot sets are under budget', () => {
    expect(evaluateBundleBudget(cleanReport(), budget)).toEqual([]);
  });

  it('passes when entry and boot sit exactly at their ceilings', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 420 * KB,
        'vendor-def.js': 200 * KB,
        'lazy-ghi.js': 100 * KB,
      },
    });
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

  it('treats non-boot precache JS, raw precache storage, and first-use chunks/closures as informational only', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 300 * KB,
        'vendor-def.js': 200 * KB,
        'lazyEditorSurfaces-xyz.js': 4_000 * KB,
      },
      bootChunks: ['index-abc.js', 'vendor-def.js'],
      precacheTotalRawBytes: 25_000 * KB,
      onDemandChunkGzipBytes: {
        'agent-lazy': { 'agent-run-abc.js': 900 * KB, 'agent-image-task-def.js': 1_200 * KB },
      },
      nonAgentOnDemandChunkGzipBytes: {
        'export-dialog-lazy': { 'big-dialog.js': 800 * KB },
      },
    });
    expect(evaluateBundleBudget(report, budget)).toEqual([]);
    const firstUseEval = evaluateFirstUseChunks(report);
    expect(firstUseEval.errors).toEqual([]);
    expect(firstUseEval.chunks).toHaveLength(3);
  });

  it('computes unprecached static closures for informational reporting in standalone and hosted builds', () => {
    const baseReport = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 280 * KB,
        'vendor-def.js': 200 * KB,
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
      'export-dialog-lazy/chain-1.js': 'import "./chain-2.js"; import "../assets/index-abc.js";',
      'export-dialog-lazy/chain-2.js': 'import "./chain-3.js";',
      'export-dialog-lazy/chain-3.js': 'import "../assets/hosted-dep-4.js";',
      'assets/hosted-dep-4.js': 'import "./hosted-dep-5.js";',
      'assets/hosted-dep-5.js': 'export const end = 1;',
    };

    const standaloneClosures = computeFirstUseStaticClosures(baseReport, artifacts, {
      hasInstallPrecache: true,
    });
    expect(standaloneClosures.find((c) => c.path === 'export-dialog-lazy/chain-1.js')?.closureChunkPaths).toEqual([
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
    expect(evaluateBundleBudget({ ...baseReport, firstUseChunks: hostedClosures }, defaultBundleBudgetForMode('hosted'))).toEqual([]);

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
      writeFileSync(resolve(dist, 'assets', 'non-resident-dep.js'), 'export const dep = "payload";');
      writeFileSync(resolve(dist, codec), 'export const decode = 1;');
      writeFileSync(
        resolve(dist, 'export-dialog-lazy', 'dialog-1.js'),
        `import "../assets/index-abc.js"; import "../assets/non-resident-dep.js"; import "../${codec}";`,
      );

      const hostedDiskReport = readBundleReport(dist);
      const hostedDialog = hostedDiskReport.firstUseChunks?.find((c) => c.path === 'export-dialog-lazy/dialog-1.js');
      expect(hostedDialog?.closureChunkPaths).toEqual([
        'assets/non-resident-dep.js',
        'export-dialog-lazy/dialog-1.js',
        codec,
      ]);

      writeFileSync(resolve(dist, 'manifest.webmanifest'), '{}');
      writeFileSync(
        resolve(dist, 'precache-manifest.json'),
        JSON.stringify([
          './',
          './index.html',
          './assets/index-abc.js',
          './assets/non-resident-dep.js',
          `./${codec}`,
        ]),
      );
      const standaloneDiskReport = readBundleReport(dist);
      const codecBytes = hostedDiskReport.nonAgentOnDemandChunkGzipBytes['image-codecs-lazy']?.['image-codecs-B82yU20D.js'];
      expect(codecBytes).toBeGreaterThan(0);
      expect(standaloneDiskReport.precachedImageDecodeChunkGzipBytes).toEqual({ [codec]: codecBytes });
      expect(standaloneDiskReport.nonAgentOnDemandChunkGzipBytes['image-codecs-lazy']).toEqual({});
      expect(standaloneDiskReport.precacheUrlCountsByExt?.['.js']).toBe(3);
      const standaloneDialog = standaloneDiskReport.firstUseChunks?.find(
        (c) => c.path === 'export-dialog-lazy/dialog-1.js',
      );
      expect(standaloneDialog?.closureChunkPaths).toEqual(['export-dialog-lazy/dialog-1.js']);
    } finally {
      rmSync(dist, { force: true, recursive: true });
    }
  });

  it('counts the blocking head script as entry and boot bytes', () => {
    const clean = cleanReport({});
    expect(evaluateBundleBudget(clean, budget)).toEqual([]);
    const errors = evaluateBundleBudget({ ...clean, headScriptGzipBytes: { 'theme.js': 3_000 * KB } }, budget);
    expect(errors.map((error) => error.split(' ')[0])).toEqual(['Entry', 'Boot-critical']);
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

  it('reports every violation when entry and boot both blow at once', () => {
    const report = cleanReport({
      chunkGzipBytes: {
        'index-abc.js': 500 * KB,
        'vendor-def.js': 300 * KB,
      },
    });
    const errors = evaluateBundleBudget(report, budget);
    expect(errors).toHaveLength(2);
    expect(errors.join('\n')).toContain('Entry chunk');
    expect(errors.join('\n')).toContain('Boot-critical');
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

  it('pins the first-load entry and boot ceilings and keeps lazy chunk prefixes out of modulepreloads', () => {
    expect(ENTRY_HARD_CEILING_GZIP_BYTES).toBe(450 * KB);
    expect(BOOT_HARD_CEILING_GZIP_BYTES).toBe(850 * KB);
    expect(BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES).toContain('icons-lazy');
    expect(BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES).toContain('agent-lazy');
    expect(BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES).toContain('worker-lazy');
    expect(BOOT_FORBIDDEN_CHUNK_NAME_PREFIXES).toContain('menu-rare-');
  });
});

describe('cross-mode guard policy and CLI formatting', () => {
  it('applies identical first-load ceilings across standalone, hosted, and agentic modes', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      const modeBudget = defaultBundleBudgetForMode(mode);
      expect(modeBudget.entryGzipBytes).toBe(450 * KB);
      expect(modeBudget.bootGzipBytes).toBe(850 * KB);
      expect(formatBundleBudgetLimits(modeBudget)).toContain('entry <= 450.00 kB, boot <= 850.00 kB');
    }
  });

  it('strips chunk hashes cleanly and parses CLI flags while accepting --verify-baseline-pin as a no-op', () => {
    expect(logicalChunkStem('assets/editor-core-CGwgApe4.js')).toBe('assets/editor-core');
    expect(logicalChunkStem('litert-wasm/litert_wasm_compat_internal.js')).toBe('litert-wasm/litert_wasm_compat_internal');
    expect(parseBundleGuardCliArgs(['dist-agentic', '--verify-baseline-pin'])).toEqual({
      distDir: 'dist-agentic',
      desktop: false,
    });
    expect(parseBundleGuardCliArgs(['--desktop', 'dist-agentic'])).toEqual({
      distDir: 'dist-agentic',
      desktop: true,
    });
    expect(() => parseBundleGuardCliArgs(['--unknown-flag'])).toThrow('Unknown CLI flag');
  });

  it('formats the bundle guard report cleanly with informational precache and first-use sections', () => {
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
    const output = formatBundleGuardReport({
      mode: 'standalone',
      distDisplay: 'dist',
      report: sampleReport,
      budget: defaultBundleBudgetForMode('standalone'),
      totals: sampleTotals,
      precacheReport: { offlineArtifact: true, urls: ['./', './index.html'] },
      wasmReport: { files: {} },
      firstUseEvaluation: { chunks: [], errors: [], warnings: [] },
      structuralStatus: {
        precacheImportClean: true,
        shapeClean: true,
        wasmClean: true,
        provenanceAndRoutingClean: true,
      },
    });
    expect(output).toContain('1. Start-up Ceilings & Offline Totals');
    expect(output).toContain('2. First-Use Chunks');
    expect(output).toContain('3. Structural, Provenance & Offline Boundaries');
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
      expect(run.stdout + run.stderr).toContain('sw.js was never stamped');
      expect(run.stdout + run.stderr).toContain('assets/editor-core');
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  }, 60_000);
});
