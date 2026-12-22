import { describe, expect, it } from 'vitest';
import { emittedChunkFileName, manualChunkForPinnedSource } from '../vite.config';
import {
  evaluatePrecacheOrphanChunks,
  findPrecacheOrphanChunks,
  PRECACHE_ORPHAN_SMALL_CHUNK_GZIP_BYTES,
  PRECACHE_ORPHAN_SMALL_TOTAL_GZIP_BYTES,
  type PrecacheOrphanChunk,
} from './check-bundle-budget';

// u-dialogbudget (2026-12-13). On main 2dbdba7b39 Rollup parked a 10.38 kB gzip shared chunk of Ask and Jobs-dialog
// modules (named after automationJobControlOutcomeCopy) in `assets/`: install-precached, while only first-use chunks
// imported it, with every other fence green. These tests drive the orphan guard on synthetic dists.

/** Incompressible-enough filler so a synthetic chunk crosses the small-orphan size. */
function filler(seed: number, length: number): string {
  let state = seed;
  let out = '';
  for (let i = 0; i < length; i += 1) {
    state = (state * 1103515245 + 12345) % 2147483648;
    out += String.fromCharCode(97 + (state % 26));
  }
  return `const s${seed}="${out}";`;
}

const INDEX_HTML = '<script type="module" src="./assets/index-AAAAAAAA.js"></script>';

function offline(urls: readonly string[]) {
  return { offlineArtifact: true, urls: urls.map(url => `./${url}`) };
}

describe('findPrecacheOrphanChunks', () => {
  it('flags a precached chunk only an unprecached chunk imports, naming its importer', () => {
    const artifacts = {
      'assets/index-AAAAAAAA.js': 'import{a}from"./shared-BBBBBBBB.js";import("../agent-lazy/run-CCCCCCCC.js");',
      'assets/shared-BBBBBBBB.js': 'export const a=1;',
      'agent-lazy/run-CCCCCCCC.js': `import{b}from"../assets/orphan-DDDDDDDD.js";`,
      'assets/orphan-DDDDDDDD.js': `${filler(1, 4000)}export const b=2;`,
    };
    const orphans = findPrecacheOrphanChunks(
      artifacts,
      offline(['assets/index-AAAAAAAA.js', 'assets/shared-BBBBBBBB.js', 'assets/orphan-DDDDDDDD.js']),
      INDEX_HTML,
    );
    expect(orphans.map(orphan => orphan.path)).toEqual(['assets/orphan-DDDDDDDD.js']);
    expect(orphans[0]!.stem).toBe('assets/orphan');
    expect(orphans[0]!.referencedBy).toEqual(['agent-lazy/run-CCCCCCCC.js']);
    expect(orphans[0]!.gzipBytes).toBeGreaterThanOrEqual(PRECACHE_ORPHAN_SMALL_CHUNK_GZIP_BYTES);
    const errors = evaluatePrecacheOrphanChunks(orphans, []);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('assets/orphan-DDDDDDDD.js');
    expect(errors[0]).toContain('agent-lazy/run-CCCCCCCC.js');
  });

  it('counts import() and worker URLs from precached code as reaching a chunk', () => {
    const artifacts = {
      'assets/index-AAAAAAAA.js':
        'import("./palette-BBBBBBBB.js");new Worker(new URL(""+new URL("tile.worker-CCCCCCCC.js",self.location.href).href,import.meta.url));',
      'assets/palette-BBBBBBBB.js': 'export const p=1;',
      'assets/tile.worker-CCCCCCCC.js': 'self.onmessage=()=>{};',
    };
    expect(findPrecacheOrphanChunks(
      artifacts,
      offline(['assets/index-AAAAAAAA.js', 'assets/palette-BBBBBBBB.js', 'assets/tile.worker-CCCCCCCC.js']),
      INDEX_HTML,
    )).toEqual([]);
  });

  it('does not call the blocking head script an orphan: the page runs it by name, without a hash', () => {
    expect(findPrecacheOrphanChunks({ 'theme.js': 'x' }, offline(['theme.js']), '<script src="./theme.js"></script>')).toEqual([]);
  });

  it('does not count a Vite preload list as reaching a chunk', () => {
    // Precached index preloads `dep` only as a dependency of the first-use `run` chunk.
    const artifacts = {
      'assets/index-AAAAAAAA.js':
        'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["../agent-lazy/run-CCCCCCCC.js","./dep-DDDDDDDD.js"])))=>i.map(i=>d[i]);import("../agent-lazy/run-CCCCCCCC.js");',
      'agent-lazy/run-CCCCCCCC.js': 'import{d}from"../assets/dep-DDDDDDDD.js";',
      'assets/dep-DDDDDDDD.js': 'export const d=1;',
    };
    const orphans = findPrecacheOrphanChunks(
      artifacts,
      offline(['assets/index-AAAAAAAA.js', 'assets/dep-DDDDDDDD.js']),
      INDEX_HTML,
    );
    expect(orphans.map(orphan => orphan.path)).toEqual(['assets/dep-DDDDDDDD.js']);
  });

  it('flags a precached chunk reached only through another orphan', () => {
    const artifacts = {
      'assets/index-AAAAAAAA.js': 'export const i=0;',
      'agent-lazy/run-CCCCCCCC.js': 'import"../assets/outer-DDDDDDDD.js";',
      'assets/outer-DDDDDDDD.js': 'import"./inner-EEEEEEEE.js";',
      'assets/inner-EEEEEEEE.js': 'export const n=1;',
    };
    const orphans = findPrecacheOrphanChunks(
      artifacts,
      offline(['assets/index-AAAAAAAA.js', 'assets/outer-DDDDDDDD.js', 'assets/inner-EEEEEEEE.js']),
      INDEX_HTML,
    );
    expect(orphans.map(orphan => [orphan.path, orphan.referencedBy])).toEqual([
      ['assets/inner-EEEEEEEE.js', ['assets/outer-DDDDDDDD.js']],
      ['assets/outer-DDDDDDDD.js', ['agent-lazy/run-CCCCCCCC.js']],
    ]);
  });

  it('is silent for the hosted artifact, which has no install precache', () => {
    expect(findPrecacheOrphanChunks(
      { 'assets/orphan-DDDDDDDD.js': 'export const b=2;' },
      { offlineArtifact: false, urls: null },
      INDEX_HTML,
    )).toEqual([]);
  });
});

describe('evaluatePrecacheOrphanChunks', () => {
  const orphan = (stem: string, gzipBytes: number): PrecacheOrphanChunk => ({
    path: `${stem}-ZZZZZZZZ.js`, stem, gzipBytes, referencedBy: ['agent-lazy/run-CCCCCCCC.js'],
  });

  it('lets a reviewed allowance keep a large orphan precached', () => {
    const large = orphan('worker-lazy/codec-worker-pack', 12_000);
    expect(evaluatePrecacheOrphanChunks([large], [{ stem: 'worker-lazy/codec-worker-pack', reason: 'offline decode' }]))
      .toEqual([]);
    expect(evaluatePrecacheOrphanChunks([large], [])).toHaveLength(1);
  });

  it('tolerates small orphans until together they reach the small total', () => {
    const small = PRECACHE_ORPHAN_SMALL_CHUNK_GZIP_BYTES - 1;
    const underCount = Math.floor((PRECACHE_ORPHAN_SMALL_TOTAL_GZIP_BYTES - 1) / small);
    const under = Array.from({ length: underCount }, (_, i) => orphan(`assets/leaf${i}`, small));
    expect(evaluatePrecacheOrphanChunks(under, [])).toEqual([]);
    const over = [...under, orphan('assets/one-more', small)];
    const errors = evaluatePrecacheOrphanChunks(over, []);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Small install-precached orphans total');
  });

  it('keeps the shipped allowance list to reviewed, reasoned entries', async () => {
    const { PRECACHE_ORPHAN_ALLOWANCES } = await import('./check-bundle-budget');
    for (const allowance of PRECACHE_ORPHAN_ALLOWANCES) {
      expect(allowance.stem).not.toMatch(/-[A-Za-z0-9_-]{8}$/);
      expect(allowance.reason.length).toBeGreaterThan(40);
    }
  });
});

// The batch protocol group left project-method-contracts (which the image task, and so the Jobs dialog, statically
// load) for its own project-method chunk, which only the method run and the Project Methods hub import.
const PROJECT_METHOD_BATCH_SOURCES = [
  'src/lib/automation/project/jobs/projectMethodBatchProtocol.ts',
  'src/lib/automation/project/jobs/projectMethodCandidateCodec.ts',
  'src/lib/automation/project/jobs/projectMethodStorageReclaim.ts',
  'src/lib/automation/project/jobs/projectMethodTiming.ts',
  'src/lib/automation/project/context/reviewLedgerStore.ts',
  'src/lib/automation/project/context/photoSceneClass.ts',
  'src/lib/automation/project/context/photoContext.ts',
  'src/lib/automation/project/context/photoSceneLog.ts',
] as const;

describe('precache orphan pins', () => {
  it('gives the project-method batch group its own first-use chunk in the standalone and hosted builds', () => {
    for (const path of PROJECT_METHOD_BATCH_SOURCES) {
      for (const mode of ['standalone', 'hosted'] as const) {
        expect(manualChunkForPinnedSource(`/repo/${path}`, mode), `${path} (${mode})`).toBe('project-method-batch');
      }
    }
    expect(emittedChunkFileName('project-method-batch')).toBe('project-method-lazy/[name]-[hash].js');
  });
});
