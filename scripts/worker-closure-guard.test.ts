import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeWorkerEvaluatedClosures,
  evaluateWorkerEvaluatedClosures,
  FORBIDDEN_WORKER_CLOSURE_CHUNK_STEMS,
  FORBIDDEN_WORKER_CLOSURE_SOURCE_PREFIXES,
  formatWorkerEvaluatedClosuresSummary,
  isEmittedWorkerEntryPath,
  WORKER_EVALUATED_CLOSURE_CEILINGS_GZIP_BYTES,
  workerPageLoadErrors,
  type WorkerClosureBundleReport,
} from './worker-closure-guard';

function makeReport(overrides: Partial<WorkerClosureBundleReport> = {}): WorkerClosureBundleReport {
  return {
    chunkGzipBytes: {},
    precachedImageDecodeChunkGzipBytes: {},
    onDemandChunkGzipBytes: {},
    nonAgentOnDemandChunkGzipBytes: {},
    allChunkSources: {},
    ...overrides,
  };
}

describe('worker-closure-guard', () => {
  it('discovers worker entries under worker-lazy and non-assets roots while skipping helper packs and assets URL wrappers', () => {
    expect(isEmittedWorkerEntryPath('worker-lazy/projectThumbnail.worker-CRGLL7t-.js')).toBe(true);
    expect(isEmittedWorkerEntryPath('worker-lazy/codec-worker-decode-59FrYykS.js')).toBe(true);
    expect(isEmittedWorkerEntryPath('agent-lazy/askPreparation.worker-Bl5DLjKf.js')).toBe(true);
    expect(isEmittedWorkerEntryPath('segmentation-lazy/objectSegmentation.worker-CDklAxis.js')).toBe(true);
    expect(isEmittedWorkerEntryPath('worker-lazy/codec-worker-pack-_5AosAyv.js')).toBe(false);
    expect(isEmittedWorkerEntryPath('assets/upscale.worker-CRXnN2g9.js')).toBe(false);
    expect(isEmittedWorkerEntryPath('assets/worker-codec-core-BwHW4Rug.js')).toBe(false);
    expect(isEmittedWorkerEntryPath('agent-lazy/agent-run-BdHxyYt_.js')).toBe(false);
  });

  it('counts assets/ chunks in worker evaluated closure even when hasInstallPrecache is true', () => {
    const report = makeReport({
      chunkGzipBytes: {
        'worker-codec-core-AAAABBBB.js': 40_600,
        'openableImageFile-CCCCDDDD.js': 400,
      },
      nonAgentOnDemandChunkGzipBytes: {
        'worker-lazy': {
          'projectThumbnail.worker-EEEEFFFF.js': 3_500,
        },
      },
    });
    const artifacts: Record<string, string> = {
      'worker-lazy/projectThumbnail.worker-EEEEFFFF.js':
        'import { a } from "../assets/worker-codec-core-AAAABBBB.js"; export { a };',
      'assets/worker-codec-core-AAAABBBB.js':
        'import { b } from "./openableImageFile-CCCCDDDD.js"; export const a = b;',
      'assets/openableImageFile-CCCCDDDD.js': 'export const b = 1;',
    };

    const closures = computeWorkerEvaluatedClosures(report, artifacts, { hasInstallPrecache: true });
    expect(closures).toHaveLength(1);
    const thumb = closures[0]!;
    expect(thumb.stem).toBe('worker-lazy/projectThumbnail.worker');
    expect(thumb.ownGzipBytes).toBe(3_500);
    // All three chunks — including both precached assets/ chunks — must be summed into evaluated closure.
    expect(thumb.evaluatedClosureGzipBytes).toBe(44_500);
    // Unprecached transfer excludes assets/ chunks when install precache is active.
    expect(thumb.unprecachedTransferGzipBytes).toBe(3_500);
    expect(thumb.closureChunkStems).toEqual([
      'assets/openableImageFile',
      'assets/worker-codec-core',
      'worker-lazy/projectThumbnail.worker',
    ]);
    expect(evaluateWorkerEvaluatedClosures(closures)).toEqual([]);

    // Without install precache (hosted), unprecached transfer equals the full evaluated closure.
    const hostedClosures = computeWorkerEvaluatedClosures(report, artifacts, { hasInstallPrecache: false });
    expect(hostedClosures[0]!.unprecachedTransferGzipBytes).toBe(44_500);
  });

  it('fails closed on static edges to forbidden page/UI chunks and UI/React sourcemap sources while allowing dynamic imports', () => {
    const forbiddenChunks = [
      { file: 'assets/AutomationRoot-11112222.js', stem: 'assets/AutomationRoot' },
      { file: 'assets/editor-core-11112222.js', stem: 'assets/editor-core' },
      { file: 'assets/radix-11112222.js', stem: 'assets/radix' },
      { file: 'assets/icons-11112222.js', stem: 'assets/icons' },
      { file: 'agent-lazy/agent-run-11112222.js', stem: 'agent-lazy/agent-run' },
    ] as const;

    for (const target of forbiddenChunks) {
      expect(FORBIDDEN_WORKER_CLOSURE_CHUNK_STEMS).toContain(target.stem);
      const isAgent = target.file.startsWith('agent-lazy/');
      const report = makeReport({
        chunkGzipBytes: isAgent ? {} : { [target.file.slice('assets/'.length)]: 10_000 },
        onDemandChunkGzipBytes: isAgent
          ? { 'agent-lazy': { [target.file.slice('agent-lazy/'.length)]: 10_000 } }
          : {},
        nonAgentOnDemandChunkGzipBytes: {
          'worker-lazy': { 'projectThumbnail.worker-AAAA1111.js': 3_000 },
        },
      });
      const relImport = `../${target.file}`;
      const staticArtifacts: Record<string, string> = {
        'worker-lazy/projectThumbnail.worker-AAAA1111.js': `import { x } from "${relImport}"; console.log(x);`,
        [target.file]: 'export const x = 1;',
      };
      const staticErrors = evaluateWorkerEvaluatedClosures(
        computeWorkerEvaluatedClosures(report, staticArtifacts),
      );
      expect(staticErrors).toHaveLength(1);
      expect(staticErrors[0]).toContain(target.stem);

      // A dynamic import() to a lazy chunk is NOT part of the worker's static startup closure.
      const dynamicArtifacts: Record<string, string> = {
        'worker-lazy/projectThumbnail.worker-AAAA1111.js': `export const load = () => import("${relImport}");`,
        [target.file]: 'export const x = 1;',
      };
      const dynamicClosures = computeWorkerEvaluatedClosures(report, dynamicArtifacts);
      expect(dynamicClosures[0]!.closureChunkStems).toEqual(['worker-lazy/projectThumbnail.worker']);
      expect(evaluateWorkerEvaluatedClosures(dynamicClosures)).toEqual([]);
    }

    // Forbidden React/Radix/Lucide and src/ui/**/*.tsx sourcemap sources fail closed even in an unnamed chunk.
    for (const badSource of [
      ...FORBIDDEN_WORKER_CLOSURE_SOURCE_PREFIXES.map((prefix) => `${prefix}index.js`),
      'src/ui/projects/ProjectTile.tsx',
    ]) {
      const report = makeReport({
        chunkGzipBytes: { 'sneaky-helper-AAAA1111.js': 5_000 },
        nonAgentOnDemandChunkGzipBytes: {
          'worker-lazy': { 'projectThumbnail.worker-BBBB2222.js': 3_000 },
        },
        allChunkSources: {
          'assets/sneaky-helper-AAAA1111.js': [`../../${badSource}`],
          'worker-lazy/projectThumbnail.worker-BBBB2222.js': ['../../src/lib/library/projectThumbnail.worker.ts'],
        },
      });
      const artifacts: Record<string, string> = {
        'worker-lazy/projectThumbnail.worker-BBBB2222.js':
          'import { h } from "../assets/sneaky-helper-AAAA1111.js"; export { h };',
        'assets/sneaky-helper-AAAA1111.js': 'export const h = 1;',
      };
      const errors = evaluateWorkerEvaluatedClosures(
        computeWorkerEvaluatedClosures(report, artifacts),
        { allChunkSources: report.allChunkSources },
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(badSource);
    }
  });

  it('fails hard on both forbidden page chunks and the per-worker ceiling for the rejected cx/mb-b-perf-1 graph', () => {
    // Reproduces the rejected cx/mb-b-perf-1 regression where sharing projectThumbnail.worker
    // without cutting page seams pulled AutomationRoot + editor-core + radix + icons + vendor
    // (615.3 kB across 22 chunks).
    const assetsChunks: Record<string, number> = {
      'AutomationRoot-11111111.js': 158_500,
      'editor-core-22222222.js': 232_000,
      'radix-33333333.js': 26_500,
      'icons-44444444.js': 16_500,
      'vendor-55555555.js': 59_300,
      'clipboardCopy-66666666.js': 22_100,
      'worker-codec-core-77777777.js': 40_600,
    };
    for (let i = 0; i < 14; i += 1) {
      assetsChunks[`helper${i.toString()}-88888888.js`] = 4_000;
    }
    const report = makeReport({
      chunkGzipBytes: assetsChunks,
      nonAgentOnDemandChunkGzipBytes: {
        'worker-lazy': { 'projectThumbnail.worker-99999999.js': 3_800 },
      },
    });
    const assetImports = Object.keys(assetsChunks)
      .map((name, idx) => `import * as m${idx.toString()} from "../assets/${name}";`)
      .join('\n');
    const artifacts: Record<string, string> = {
      'worker-lazy/projectThumbnail.worker-99999999.js': assetImports,
      ...Object.fromEntries(Object.keys(assetsChunks).map((name) => [`assets/${name}`, 'export const ok = 1;'])),
    };

    const closures = computeWorkerEvaluatedClosures(report, artifacts, { hasInstallPrecache: true });
    expect(closures).toHaveLength(1);
    expect(closures[0]!.closureChunkPaths).toHaveLength(22);
    expect(closures[0]!.evaluatedClosureGzipBytes).toBe(615_300);
    // Transfer-only view would have seen only 3.8 kB — evaluated closure catches all 615.3 kB.
    expect(closures[0]!.unprecachedTransferGzipBytes).toBe(3_800);

    const errors = evaluateWorkerEvaluatedClosures(closures);
    expect(errors.length).toBeGreaterThanOrEqual(2);
    expect(errors.some((e) => e.includes('assets/AutomationRoot') && e.includes('assets/editor-core'))).toBe(true);
    expect(errors.some((e) => e.includes('615.30 kB') && e.includes('exceeding its'))).toBe(true);
  });

  it('fails when exceeding a per-worker byte ceiling even with zero forbidden chunks', () => {
    const ceiling = WORKER_EVALUATED_CLOSURE_CEILINGS_GZIP_BYTES['worker-lazy/codec-worker-decode']!;
    const report = makeReport({
      chunkGzipBytes: { 'worker-codec-core-11111111.js': ceiling + 1 },
      precachedImageDecodeChunkGzipBytes: { 'worker-lazy/codec-worker-decode-22222222.js': 700 },
    });
    const artifacts: Record<string, string> = {
      'worker-lazy/codec-worker-decode-22222222.js': 'import "../assets/worker-codec-core-11111111.js";',
      'assets/worker-codec-core-11111111.js': 'export const core = 1;',
    };
    const closures = computeWorkerEvaluatedClosures(report, artifacts);
    const errors = evaluateWorkerEvaluatedClosures(closures);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('worker-lazy/codec-worker-decode');
    expect(errors[0]).toContain('exceeding its');

    const summary = formatWorkerEvaluatedClosuresSummary(closures);
    expect(summary.some((line) => line.includes('[FAIL]') && line.includes('worker-lazy/codec-worker-decode'))).toBe(true);
  });

  it('break-and-restore: fails when a worker imports assets/editor-core and restores green when removed', () => {
    const report = makeReport({
      chunkGzipBytes: {
        'worker-codec-core-11111111.js': 40_600,
        'editor-core-22222222.js': 232_000,
      },
      nonAgentOnDemandChunkGzipBytes: {
        'worker-lazy': { 'projectThumbnail.worker-33333333.js': 3_500 },
      },
    });
    const brokenArtifacts: Record<string, string> = {
      'worker-lazy/projectThumbnail.worker-33333333.js':
        'import "../assets/worker-codec-core-11111111.js"; import "../assets/editor-core-22222222.js";',
      'assets/worker-codec-core-11111111.js': 'export const c = 1;',
      'assets/editor-core-22222222.js': 'export const e = 2;',
    };
    const brokenErrors = evaluateWorkerEvaluatedClosures(
      computeWorkerEvaluatedClosures(report, brokenArtifacts),
    );
    expect(brokenErrors.length).toBeGreaterThanOrEqual(2);
    expect(brokenErrors.some((e) => e.includes('assets/editor-core'))).toBe(true);

    const restoredArtifacts: Record<string, string> = {
      'worker-lazy/projectThumbnail.worker-33333333.js': 'import "../assets/worker-codec-core-11111111.js";',
      'assets/worker-codec-core-11111111.js': 'export const c = 1;',
      'assets/editor-core-22222222.js': 'export const e = 2;',
    };
    const restoredErrors = evaluateWorkerEvaluatedClosures(
      computeWorkerEvaluatedClosures(report, restoredArtifacts),
    );
    expect(restoredErrors).toEqual([]);
  });

  it('names a worker that reaches React or Ask, at start or on first use, and a known load that is gone', () => {
    const dist = mkdtempSync(join(tmpdir(), 'worker-page-loads-'));
    const write = (path: string, code: string) => {
      mkdirSync(dirname(join(dist, path)), { recursive: true });
      writeFileSync(join(dist, path), code);
    };
    try {
      write('worker-lazy/a.worker-AAAA1111.js', 'import"../assets/math-AAAA1111.js";');
      write('assets/math-AAAA1111.js', 'const f=()=>import("./helper-AAAA1111.js");');
      write('assets/helper-AAAA1111.js', 'export const x=1;');
      expect(workerPageLoadErrors(dist, {})).toEqual([]);
      write('assets/helper-AAAA1111.js', 'import{a}from"./ui-AAAA1111.js";');
      write('assets/ui-AAAA1111.js', 'export const a=Symbol.for("react.transitional.element");');
      const load = 'a.worker: math -> helper';
      expect(workerPageLoadErrors(dist, {})).toEqual([expect.stringContaining(load)]);
      expect(workerPageLoadErrors(dist, { [load]: 'reason' })).toEqual([]);
      write('assets/math-AAAA1111.js', 'export*from"../agent-lazy/agent-run-AAAA1111.js";');
      write('agent-lazy/agent-run-AAAA1111.js', '');
      expect(workerPageLoadErrors(dist, { [load]: 'reason' })).toEqual([
        expect.stringContaining(`gone: ${load}`), expect.stringContaining('a.worker: at start -> agent-run'),
      ]);
    } finally { rmSync(dist, { recursive: true, force: true }); }
  });
});
