import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUTOMATION_JOBS_DIALOG_ON_DEMAND_SOURCE_PATHS, RECORDED_RUN_ON_DEMAND_SOURCE_PATHS } from './chunk-policy';
import { emittedChunkFileName, MANUAL_CHUNK_SOURCE_PINS, manualChunkForPinnedSource } from '../vite.config';

// u-jobsplit (2026-12-13): the Jobs dialog's first-use closure was 1,491.96 of 1,500 kB because the recorded try-on
// renderer and project batch run shared its chunk, though no Jobs module imports them. They now load from their own
// on-demand `recorded-run` chunk. These checks keep that split from re-forming a chunk cycle (the df0c82061 TDZ).
const ROOT = resolve(import.meta.dirname, '..');
const RUN_PATHS = new Set<string>(RECORDED_RUN_ON_DEMAND_SOURCE_PATHS);

/** Repo-relative source paths of a file's runtime (non-type) static imports and re-exports. */
function runtimeImportPaths(path: string): string[] {
  const source = readFileSync(join(ROOT, path), 'utf8');
  const specifiers = [...source.matchAll(/^(?:import|export)\s+(?!type\s)[^;]*?from\s+'([^']+)'/gms)].map(match => match[1]);
  return specifiers.flatMap(specifier => {
    const base = specifier.startsWith('@/') ? `src/${specifier.slice(2)}` : specifier.startsWith('.') ? join(dirname(path), specifier) : null;
    if (base === null) return [];
    const hit = ['.ts', '.tsx', '/index.ts', '/index.tsx', ''].map(ext => `${base}${ext}`).find(candidate => existsSync(join(ROOT, candidate)) && !candidate.endsWith('/'));
    return hit === undefined ? [] : [hit];
  });
}

function pinnedTo(chunk: string): string[] {
  return MANUAL_CHUNK_SOURCE_PINS.filter(pin => pin.chunk === chunk && pin.match === 'exact').map(pin => pin.path);
}

describe('recorded-run chunk pins', () => {
  it('pins the try-on and project-run halves to recorded-run, served on demand', () => {
    expect(RUN_PATHS.size).toBe(8);
    for (const path of RUN_PATHS) expect(manualChunkForPinnedSource(`/repo/${path}`), path).toBe('recorded-run');
    expect(emittedChunkFileName('recorded-run')).toBe('history-recorder-lazy/[name]-[hash].js');
    // recordedBatch (recorded-automation) imports the replay planner, so it stays in recorded-automation.
    expect(manualChunkForPinnedSource('/repo/src/lib/automation/recorded/recordedReplay.ts')).toBe('recorded-automation');
  });

  it('keeps the halves off the Jobs dialog list, so opening Jobs no longer downloads them', () => {
    expect(AUTOMATION_JOBS_DIALOG_ON_DEMAND_SOURCE_PATHS.filter(path => path.includes('/recorded'))).toEqual([]);
    let scanned = 0;
    const reaches = AUTOMATION_JOBS_DIALOG_ON_DEMAND_SOURCE_PATHS.flatMap(path => {
      const imports = runtimeImportPaths(path);
      scanned += imports.length;
      return imports.filter(dependency => RUN_PATHS.has(dependency) || dependency.includes('/recorded')).map(dependency => `${path} -> ${dependency}`);
    });
    expect(scanned).toBeGreaterThan(20);
    expect(reaches).toEqual([]);
  });

  it('gives recorded-run no static importer among the chunks it imports (no evaluation cycle)', () => {
    const importedChunks = ['recorded-automation', 'recorded-leaf', 'history-recipe-recorder', 'automation-jobs-dialog'];
    let scanned = 0;
    const backEdges = importedChunks.flatMap(chunk => pinnedTo(chunk).flatMap(path => {
      const imports = runtimeImportPaths(path);
      scanned += imports.length;
      return imports.filter(dependency => manualChunkForPinnedSource(`/repo/${dependency}`) === 'recorded-run').map(dependency => `${chunk}: ${path} -> ${dependency}`);
    }));
    // recordedBatch -> recordedReplay alone is in scope, so the scan reaches real recorded imports.
    expect(runtimeImportPaths('src/lib/automation/recorded/recordedBatch.ts')).toContain('src/lib/automation/recorded/recordedReplay.ts');
    expect(scanned).toBeGreaterThan(40);
    expect(backEdges).toEqual([]);
  });
});
