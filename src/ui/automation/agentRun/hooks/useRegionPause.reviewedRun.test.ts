import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

// Scan all UI producers because the retired handoff can be reintroduced
// anywhere in the UI without a route back to its former workspace.

const ROOT = resolve(import.meta.dirname, '..', '..', '..', '..');

function codeOnly(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, ' '))
    .replace(/^[ \t]*\/\/.*$/gmu, (line) => line.replace(/./gu, ' '));
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir))) {
    const path = join(dir, entry);
    if (statSync(join(ROOT, path)).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/u.test(entry) && !/\.test\.tsx?$/u.test(entry))
      out.push(path);
  }
  return out;
}


describe('the retired local region review handoff', () => {
  it('has no producer of the retired affordance left in src', () => {
    const producers = sourceFiles('ui').filter((path) => {
      const text = codeOnly(path);
      return (
        text.includes('Continue in Local Region Review') ||
        text.includes('LocalRegionReviewIntroduction') ||
        text.includes('LocalRegionReviewCaptureControls') ||
        text.includes('Capture & Open Local Review')
      );
    });
    expect(producers).toEqual([]);
  });
});
