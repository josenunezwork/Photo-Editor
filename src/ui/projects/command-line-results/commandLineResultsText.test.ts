import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMMAND_LINE_REVIEW_TEXT } from './commandLineResultsText';

describe('COMMAND_LINE_REVIEW_TEXT', () => {
  it('is exactly the review-project command', () => {
    expect(COMMAND_LINE_REVIEW_TEXT).toBe(
      'npm --silent run method -- review-project --in PHOTOS_FOLDER --out RESULTS_FOLDER --file REVIEW.gimpshoproj --name "REVIEW NAME"',
    );
  });

  it('has no import, so nothing from a project can reach it', () => {
    const source = readFileSync(new URL('./commandLineResultsText.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/\bimport\b/);
  });

  it('uses only flags that scripts/method.ts lists for review-project', () => {
    const method = readFileSync(new URL('../../../../scripts/method.ts', import.meta.url), 'utf8');
    const line = method.split('\n').find(row => row.includes('method -- review-project'));
    expect(line).toBeTruthy();
    for (const flag of ['review-project', '--in', '--out', '--file', '--name']) {
      expect(COMMAND_LINE_REVIEW_TEXT).toContain(flag);
      expect(line).toContain(flag);
    }
  });
});
