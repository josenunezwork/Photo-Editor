import { describe, expect, it } from 'vitest';

import {
  type BundleReport,
  type PrecachePolicy,
  type StartupResidentDynamicRoot,
  PRECACHE_ON_DEMAND_PATH_SEGMENTS,
  PRECACHE_ON_DEMAND_EXTENSIONS,
  STARTUP_RESIDENT_DYNAMIC_ROOTS,
  evaluateStartupResidency,
  summarizeStartupResidency,
} from './check-bundle-budget';

const KB = 1000;

const policy: PrecachePolicy = {
  onDemandPathSegments: PRECACHE_ON_DEMAND_PATH_SEGMENTS,
  onDemandExtensions: PRECACHE_ON_DEMAND_EXTENSIONS,
};

/**
 * A miniature of the shipped shape: a two-chunk boot set that index.html
 * preloads, a `lazy()` root the entry chunk reaches only by `import()`, and one
 * chunk that root statically pulls in behind it. The dynamic edge is written
 * the way Rollup writes it so a parser that stopped excluding `import(...)`
 * would fold the root into the boot closure and the tests below would notice.
 */
function fixture(overrides: {
  artifacts?: Record<string, string>;
  report?: Partial<BundleReport>;
} = {}): { artifacts: Record<string, string>; report: BundleReport } {
  const artifacts: Record<string, string> = {
    'assets/index-abc.js': 'import"./vendor-def.js";const l=()=>import("./AutomationRoot-ghi.js");',
    'assets/vendor-def.js': 'export const react=1;',
    'assets/AutomationRoot-ghi.js': 'import{a}from"./recipe-catalog-jkl.js";export const R=a;',
    'assets/recipe-catalog-jkl.js': 'export const a=1;',
    ...overrides.artifacts,
  };
  const report: BundleReport = {
    entryChunk: 'index-abc.js',
    chunkGzipBytes: {
      'index-abc.js': 200 * KB,
      'vendor-def.js': 100 * KB,
      'AutomationRoot-ghi.js': 20 * KB,
      'recipe-catalog-jkl.js': 30 * KB,
    },
    bootChunks: ['index-abc.js', 'vendor-def.js'],
    entrySources: ['src/main.tsx'],
    bootChunkSources: {
      'index-abc.js': ['src/main.tsx'],
      'vendor-def.js': ['node_modules/react/index.js'],
    },
    onDemandChunkGzipBytes: {},
    nonAgentOnDemandChunkGzipBytes: {},
    unknownOnDemandRoots: [],
    ...overrides.report,
  };
  return { artifacts, report };
}

const automationRoot: readonly StartupResidentDynamicRoot[] = [
  { chunkPathPrefix: 'assets/AutomationRoot-', reason: 'rendered ungated on the first pass' },
];

describe('summarizeStartupResidency', () => {
  it('counts a lazy root the tree mounts unconditionally, which BOOT does not', () => {
    const { artifacts, report } = fixture();
    const summary = summarizeStartupResidency(report, artifacts, automationRoot);

    // BOOT sees only what index.html lists.
    expect(summary.bootChunkPaths).toEqual(['assets/index-abc.js', 'assets/vendor-def.js']);
    expect(summary.bootGzipBytes).toBe(300 * KB);
    // The dynamic edge out of the entry chunk is NOT followed into the closure.
    expect(summary.bootClosurePaths).toEqual(['assets/index-abc.js', 'assets/vendor-def.js']);
    expect(summary.bootClosureGzipBytes).toBe(300 * KB);

    // The declared root adds itself AND everything it statically imports.
    expect(summary.roots).toHaveLength(1);
    expect(summary.roots[0]?.matchedChunkPaths).toEqual(['assets/AutomationRoot-ghi.js']);
    expect(summary.roots[0]?.addedChunkPaths).toEqual([
      'assets/AutomationRoot-ghi.js',
      'assets/recipe-catalog-jkl.js',
    ]);
    expect(summary.roots[0]?.addedGzipBytes).toBe(50 * KB);

    expect(summary.residentGzipBytes).toBe(350 * KB);
    expect(summary.residentChunkPaths).toHaveLength(4);
  });

  it('charges a shared chunk once, to the first root that reaches it', () => {
    const { artifacts, report } = fixture({
      artifacts: {
        'assets/lazyEditorSurfaces-mno.js': 'import{a}from"./recipe-catalog-jkl.js";export const E=a;',
      },
      report: {
        chunkGzipBytes: {
          'index-abc.js': 200 * KB,
          'vendor-def.js': 100 * KB,
          'AutomationRoot-ghi.js': 20 * KB,
          'recipe-catalog-jkl.js': 30 * KB,
          'lazyEditorSurfaces-mno.js': 40 * KB,
        },
      },
    });
    const summary = summarizeStartupResidency(report, artifacts, [
      ...automationRoot,
      { chunkPathPrefix: 'assets/lazyEditorSurfaces-', reason: 'warmed from a bare mount effect' },
    ]);

    expect(summary.roots[0]?.addedGzipBytes).toBe(50 * KB);
    // recipe-catalog is already resident, so lazyEditorSurfaces is charged 40, not 70.
    expect(summary.roots[1]?.addedChunkPaths).toEqual(['assets/lazyEditorSurfaces-mno.js']);
    expect(summary.roots[1]?.addedGzipBytes).toBe(40 * KB);
    expect(summary.residentGzipBytes).toBe(390 * KB);
  });

  it('sums a root that ships outside assets/ from its own on-demand measurement', () => {
    const { artifacts, report } = fixture({
      artifacts: { 'agent-lazy/agent-run-pqr.js': 'export const A=1;' },
      report: { onDemandChunkGzipBytes: { 'agent-lazy': { 'agent-run-pqr.js': 60 * KB } } },
    });
    const summary = summarizeStartupResidency(report, artifacts, [
      { chunkPathPrefix: 'agent-lazy/agent-run-', reason: 'hypothetical unconditional mount' },
    ]);

    expect(summary.roots[0]?.addedGzipBytes).toBe(60 * KB);
    expect(summary.residentGzipBytes).toBe(360 * KB);
  });
});

describe('evaluateStartupResidency', () => {
  it('passes on the shipped shape: declared roots resolve, and all of them are precached', () => {
    const { artifacts, report } = fixture();
    const summary = summarizeStartupResidency(report, artifacts, automationRoot);
    expect(evaluateStartupResidency(summary, automationRoot, policy)).toEqual([]);
  });

  it('arm 1 — fails when a declared root no longer matches an emitted chunk', () => {
    const { artifacts, report } = fixture();
    const renamed: readonly StartupResidentDynamicRoot[] = [
      { chunkPathPrefix: 'assets/AutomationHost-', reason: 'rendered ungated on the first pass' },
    ];
    const summary = summarizeStartupResidency(report, artifacts, renamed);

    expect(summary.residentGzipBytes).toBe(300 * KB); // the bytes silently vanished
    const errors = evaluateStartupResidency(summary, renamed, policy);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('assets/AutomationHost-');
    expect(errors[0]).toContain('dropped out of the startup-residency inventory');
  });

  it('arm 2 — fails when a startup-resident chunk lives under a first-use root', () => {
    const { artifacts, report } = fixture({
      artifacts: { 'agent-lazy/agent-run-pqr.js': 'export const A=1;' },
      report: { onDemandChunkGzipBytes: { 'agent-lazy': { 'agent-run-pqr.js': 60 * KB } } },
    });
    const escaped: readonly StartupResidentDynamicRoot[] = [
      { chunkPathPrefix: 'agent-lazy/agent-run-', reason: 'hypothetical unconditional mount' },
    ];
    const summary = summarizeStartupResidency(report, artifacts, escaped);
    const errors = evaluateStartupResidency(summary, escaped, policy);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('agent-lazy/agent-run-pqr.js');
    expect(errors[0]).toContain('fetched on every cold load');
    expect(errors[0]).toContain('agent-lazy/');
  });

  it('arm 3 — fails when a declared root has become a static import BOOT already counts', () => {
    const { artifacts, report } = fixture({
      artifacts: {
        'assets/index-abc.js':
          'import"./vendor-def.js";import{R}from"./AutomationRoot-ghi.js";export const r=R;',
      },
    });
    const summary = summarizeStartupResidency(report, artifacts, automationRoot);

    expect(summary.bootClosurePaths).toContain('assets/AutomationRoot-ghi.js');
    const errors = evaluateStartupResidency(summary, automationRoot, policy);
    expect(errors.some((error) => error.includes('resolves entirely inside the boot closure'))).toBe(
      true,
    );
  });

  it('arm 4 — fails when the boot set statically imports a chunk index.html does not preload', () => {
    const { artifacts, report } = fixture({
      report: { bootChunks: ['index-abc.js'] },
    });
    const summary = summarizeStartupResidency(report, artifacts, automationRoot);
    const errors = evaluateStartupResidency(summary, automationRoot, policy);

    expect(errors.some((error) => error.includes('does not modulepreload'))).toBe(true);
    expect(errors.some((error) => error.includes('assets/vendor-def.js'))).toBe(true);
  });
});

describe('STARTUP_RESIDENT_DYNAMIC_ROOTS', () => {
  it('declares the unconditional roots with their mount sites', () => {
    expect(STARTUP_RESIDENT_DYNAMIC_ROOTS.map((root) => root.chunkPathPrefix)).toEqual([
      'assets/canvas-core-', 'assets/AutomationRoot-',
    ]);
    for (const root of STARTUP_RESIDENT_DYNAMIC_ROOTS) {
      expect(root.reason).toMatch(/(?:AppShell|EditorStage)\.tsx:\d+/);
    }
  });

  it('declares no root under a first-use path, which arm 2 exists to keep true', () => {
    for (const root of STARTUP_RESIDENT_DYNAMIC_ROOTS) {
      expect(
        PRECACHE_ON_DEMAND_PATH_SEGMENTS.some((segment) =>
          root.chunkPathPrefix.startsWith(segment),
        ),
      ).toBe(false);
    }
  });
});
