import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

// Landing v2 lv1b: bulky evidence and photo-derived images are git-ignored; verdict JSON stays addable.
function ignored(path: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '-q', '--no-index', path], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('evidence ignore rules', () => {
  it.each([
    '.artifacts/somelane/crop-100.png',
    '.artifacts/somelane/deep/result.jpg',
    '.artifacts/somelane/run.log',
    'scripts/engine-eval/identity-receipts/lane/source.webp',
    'scripts/engine-eval/competition-receipts/lane/mask.png',
    'scripts/catalogue/proof/lane/after.jpeg',
  ])('ignores %s', path => {
    expect(ignored(path)).toBe(true);
  });

  it.each([
    '.artifacts/somelane/receipt.json',
    '.artifacts/somelane/report.md',
    'scripts/engine-eval/identity-receipts/lane/verdict.json',
    'scripts/engine-eval/competition-receipts/lane/summary.json',
    'scripts/catalogue/proof/lane/results.json',
    'scripts/generalImageWorker/__fixtures__/identityGate/fixture.png',
    'docs/screenshots/shot.png',
  ])('keeps %s addable', path => {
    expect(ignored(path)).toBe(false);
  });
});
