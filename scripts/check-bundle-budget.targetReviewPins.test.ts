import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { manualChunkForPinnedSource } from '../vite.config';

// The Jobs target review chunk (target-review-lazy/) once value-imported two helpers that were pinned into the
// Jobs dialog's chunk. That one edge made opening the review statically load the whole dialog, its recorded-
// automation halves and the image engine behind them: 1,501 kB gzip, over the 1,500 kB first-use closure
// ceiling (main 0a8bdb172, 2026-12-12). A review module may read the dialog's modules by type only.
const REVIEW_DIR = 'src/ui/automation/jobs/target-review-lazy';
const ALIAS = '@/';

function valueImportSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  for (const match of source.matchAll(/^import\s+(type\s+)?[^;]*?from\s+'([^']+)'/gms)) {
    if (match[1] === undefined) specifiers.push(match[2]);
  }
  return specifiers;
}

function sourcePathFor(specifier: string): string | null {
  if (specifier.startsWith(ALIAS)) return `src/${specifier.slice(ALIAS.length)}`;
  if (specifier.startsWith('./')) return `${REVIEW_DIR}/${specifier.slice(2)}`;
  return null;
}

function pinnedChunk(path: string): string | undefined {
  for (const extension of ['.ts', '.tsx']) {
    const chunk = manualChunkForPinnedSource(`/repo/${path}${extension}`);
    if (chunk !== undefined) return chunk;
  }
  return undefined;
}

describe('target review chunk pins', () => {
  it('keeps every value import of the review modules out of the Jobs dialog chunk', () => {
    const files = readdirSync(resolve(import.meta.dirname, '..', REVIEW_DIR))
      .filter(name => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name));
    expect(files.length).toBeGreaterThan(4);
    const checked: string[] = [];
    const intoDialog: string[] = [];
    for (const name of files) {
      const source = readFileSync(resolve(import.meta.dirname, '..', REVIEW_DIR, name), 'utf8');
      for (const specifier of valueImportSpecifiers(source)) {
        const path = sourcePathFor(specifier);
        if (path === null) continue;
        checked.push(path);
        if (pinnedChunk(path) === 'automation-jobs-dialog') intoDialog.push(`${name} -> ${specifier}`);
      }
    }
    expect(checked).toContain('src/ui/automation/jobs/automationJobTargetResults');
    expect(intoDialog).toEqual([]);
  });

  it('puts the shared per-photo result helpers with the deferred ledger read', () => {
    for (const name of ['automationJobTargetResults.ts', 'automationJobTargetResultsCopy.ts']) {
      expect(manualChunkForPinnedSource(`/repo/src/ui/automation/jobs/${name}`)).toBe('target-results-snapshot');
    }
  });
});
