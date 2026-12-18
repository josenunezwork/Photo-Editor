// u-desktopbundle: the desktop renderer (the agentic build, loaded from local app:// files with no service worker) is
// checked with `--desktop` against its own table. The web tables, and the agentic artifact without the flag, keep
// today's numbers; `--desktop` refuses a standalone or hosted dist.
import { describe, expect, it } from 'vitest';
import {
  AGENTIC_FIRST_USE_CLOSURE_WARN_GZIP_BYTES,
  BOOT_HARD_CEILING_GZIP_BYTES,
  DESKTOP_FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES,
  DESKTOP_FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES,
  ENTRY_HARD_CEILING_GZIP_BYTES,
  FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES,
  FIRST_USE_CHUNK_WARN_GZIP_BYTES,
  FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES,
  FIRST_USE_CLOSURE_WARN_GZIP_BYTES,
  PRECACHE_JS_HARD_CEILING_GZIP_BYTES,
  PRECACHE_TOTAL_RAW_CEILING_BYTES,
  bundleBudgetForRun,
  defaultBundleBudgetForMode,
  desktopBundleBudget,
  evaluateBundleBudget,
  evaluateFirstUseChunks,
  parseBundleGuardCliArgs,
  type BundleReport,
  type FirstUseChunkMetric,
} from './check-bundle-budget';

const KB = 1000;

function chunk(path: string, ownKb: number, closureKb: number): FirstUseChunkMetric {
  return { path, root: path.split('/')[0]!, family: 'agent', ownGzipBytes: ownKb * KB, closureGzipBytes: closureKb * KB, closureChunkPaths: [path] };
}

// Two first-use chunks shaped like the desktop build of 63d0840bb0 (largest own chunk, largest closure).
const measured = [chunk('agent-lazy/agent-image-task-x.js', 784.12, 1733.77), chunk('project-methods-lazy/project-methods-x.js', 224.52, 2137.19)];
const report = { firstUseChunks: measured } as unknown as BundleReport;

describe('desktop renderer budget table (--desktop)', () => {
  it('leaves every web table at today\'s numbers', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      const budget = defaultBundleBudgetForMode(mode);
      expect(bundleBudgetForRun(mode, false)).toEqual(budget);
      expect(budget.entryGzipBytes).toBe(450 * KB);
      expect(budget.bootGzipBytes).toBe(950 * KB);
      expect(budget.precachedGzipBytes).toBe(2_500 * KB);
      expect(budget.precacheTotalRawBytes).toBe(10_000 * KB);
      expect(budget.firstUseChunkWarnGzipBytes).toBe(FIRST_USE_CHUNK_WARN_GZIP_BYTES);
      expect(budget.firstUseChunkHardCeilingGzipBytes).toBe(500 * KB);
      expect(budget.firstUseClosureWarnGzipBytes).toBe(mode === 'agentic' ? AGENTIC_FIRST_USE_CLOSURE_WARN_GZIP_BYTES : FIRST_USE_CLOSURE_WARN_GZIP_BYTES);
      expect(budget.firstUseClosureHardCeilingGzipBytes).toBe(1_750 * KB);
    }
  });

  it('keeps entry, boot and every structural fence of the agentic table; replaces only wire- and install-priced ceilings', () => {
    const agentic = defaultBundleBudgetForMode('agentic');
    const desktop = desktopBundleBudget();
    expect(desktop.entryGzipBytes).toBe(ENTRY_HARD_CEILING_GZIP_BYTES);
    expect(desktop.bootGzipBytes).toBe(BOOT_HARD_CEILING_GZIP_BYTES);
    expect(desktop.forbiddenEntrySourcePrefixes).toBe(agentic.forbiddenEntrySourcePrefixes);
    expect(desktop.forbiddenBootSourcePrefixes).toBe(agentic.forbiddenBootSourcePrefixes);
    expect(desktop.forbiddenBootChunkNamePrefixes).toBe(agentic.forbiddenBootChunkNamePrefixes);
    expect(desktop.forbiddenShippedSourcePrefixes).toBe(agentic.forbiddenShippedSourcePrefixes);
    expect(desktop.firstUseChunkHardCeilingGzipBytes).toBeGreaterThan(FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES);
    expect(desktop.firstUseClosureHardCeilingGzipBytes).toBeGreaterThan(FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES);
    expect(desktop.precachedGzipBytes).toBeGreaterThan(PRECACHE_JS_HARD_CEILING_GZIP_BYTES);
    expect(desktop.precacheTotalRawBytes).toBeGreaterThan(PRECACHE_TOTAL_RAW_CEILING_BYTES);
    expect(desktop.firstUseChunkWarnGzipBytes).toBeLessThan(desktop.firstUseChunkHardCeilingGzipBytes);
    expect(desktop.firstUseClosureWarnGzipBytes).toBeLessThan(desktop.firstUseClosureHardCeilingGzipBytes);
  });

  it('only an agentic dist may use it', () => {
    expect(bundleBudgetForRun('agentic', true)).toEqual(desktopBundleBudget());
    expect(() => bundleBudgetForRun('standalone', true)).toThrow('--desktop checks the desktop renderer, which is the agentic build; this dist is standalone.');
    expect(() => bundleBudgetForRun('hosted', true)).toThrow('this dist is hosted.');
  });

  it('parses --desktop, default off', () => {
    expect(parseBundleGuardCliArgs([]).desktop).toBe(false);
    expect(parseBundleGuardCliArgs(['.tmp/desktop-web']).desktop).toBe(false);
    const parsed = parseBundleGuardCliArgs(['.tmp/desktop-web', '--desktop']);
    expect(parsed.desktop).toBe(true);
    expect(parsed.distDir).toBe('.tmp/desktop-web');
  });

  it('the measured desktop chunks fail the agentic web table and pass the desktop table, with warnings', () => {
    const web = evaluateFirstUseChunks(report, defaultBundleBudgetForMode('agentic'));
    // The agentic web table (500 kB chunk, 1,750 kB closure) still fails two: the image-task chunk's own size (784.12 kB)
    // and the methods chunk's closure (2,137.19 kB). The image-task closure (1,733.77 kB) fit under the raised 1,750 kB
    // closure ceiling, so it no longer adds a third error.
    expect(web.errors).toHaveLength(2);
    expect(web.errors.some(error => error.includes('agent-image-task-x.js is 784.12 kB gzip'))).toBe(true);
    expect(web.errors.some(error => error.includes('project-methods-x.js unprecached static closure is 2137.19 kB'))).toBe(true);
    const desktop = evaluateFirstUseChunks(report, bundleBudgetForRun('agentic', true));
    expect(desktop.chunks).toHaveLength(2);
    expect(desktop.errors).toEqual([]);
    expect(desktop.warnings).toEqual([
      'First-use chunk agent-lazy/agent-image-task-x.js is 784.12 kB gzip (over 600.00 kB soft warning; ceiling 1200.00 kB).',
    ]);
  });

  it('still fails a chunk or closure over the desktop ceilings', () => {
    const over = { firstUseChunks: [
      chunk('agent-lazy/huge-x.js', DESKTOP_FIRST_USE_CHUNK_HARD_CEILING_GZIP_BYTES / KB + 1, 100),
      chunk('agent-lazy/chain-x.js', 10, DESKTOP_FIRST_USE_CLOSURE_HARD_CEILING_GZIP_BYTES / KB + 1),
    ] } as unknown as BundleReport;
    expect(evaluateFirstUseChunks(over, desktopBundleBudget()).errors).toEqual([
      'First-use chunk agent-lazy/huge-x.js is 1201.00 kB gzip, over the 1200.00 kB per-chunk ceiling by 1.00 kB.',
      'First-use chunk agent-lazy/chain-x.js unprecached static closure is 3001.00 kB gzip across 1 chunk(s), over the 3000.00 kB closure ceiling by 1.00 kB.',
    ]);
  });

  it('evaluateBundleBudget applies the desktop precache backstop, not the web install ceiling', () => {
    const assets: BundleReport = {
      entryChunk: 'index-a.js', chunkGzipBytes: { 'index-a.js': 300 * KB, 'big-b.js': 2_400 * KB }, bootChunks: ['index-a.js'],
      entrySources: ['src/main.tsx'], bootChunkSources: { 'index-a.js': ['src/main.tsx'] },
      onDemandChunkGzipBytes: {}, nonAgentOnDemandChunkGzipBytes: {}, unknownOnDemandRoots: [], firstUseChunks: [],
    };
    const web = evaluateBundleBudget(assets, defaultBundleBudgetForMode('agentic'), 'agentic');
    expect(web.some(error => error.startsWith('Install-precached JavaScript is 2700.00 kB gzip'))).toBe(true);
    const desktop = evaluateBundleBudget(assets, desktopBundleBudget(), 'agentic');
    expect(desktop.some(error => error.startsWith('Install-precached JavaScript'))).toBe(false);
  });
});
