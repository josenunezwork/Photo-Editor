import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

/** Header bands keep a fixed 44 px row on every pointer; every other Ask control is 28 px on a fine pointer. */
const HEADER_FILES = ['partner/AskHeader.tsx', 'partner/AskWorkspaceFrame.tsx'];
const ROOT = 'src/ui/automation/agentRun/creative';

function sources(): string[] {
  return execFileSync('git', ['ls-files', ROOT], { encoding: 'utf8' }).split('\n')
    .filter(file => /\.(tsx|ts)$/.test(file) && !/\.test\./.test(file) && !HEADER_FILES.some(header => file.endsWith(header)));
}

describe('Ask controls are 28 px on a fine pointer and 44 px on a coarse one', () => {
  it('no Ask control sets min-h-11 outside the coarse-pointer media query', () => {
    const offenders = sources().flatMap(file => readFileSync(file, 'utf8').split('\n')
      .map((line, index) => ({ file, line: index + 1, tokens: line.split(/[\s'"`]+/) }))
      .filter(entry => entry.tokens.includes('min-h-11'))
      .map(entry => `${entry.file}:${entry.line}`));
    expect(offenders).toEqual([]);
  });

  it('the converted files keep the 44 px coarse-pointer size', () => {
    for (const file of ['partner/CreativePartnerSharingReview.tsx', 'partner/regions/ProtectedAreaControls.tsx', 'partner/demonstration/DemonstrationHistoryPanel.tsx']) {
      const source = readFileSync(`${ROOT}/${file}`, 'utf8');
      expect(source, file).toContain('min-h-7 [@media(pointer:coarse)]:min-h-11');
    }
  });
  it('buttons and control constants that shrink to 28 px keep vertical padding so a wrapped label is not flush with its border', () => {
    const offenders = sources().flatMap(file => readFileSync(file, 'utf8').split('\n')
      .map((line, index) => ({ file, line: index + 1, text: line }))
      .filter(entry => entry.text.includes('min-h-7 [@media(pointer:coarse)]:min-h-11')
        && /<button|\b(CONTROL|PRIMARY) =/.test(entry.text) && !/\bpy-\d/.test(entry.text))
      .map(entry => `${entry.file}:${entry.line}`));
    expect(offenders).toEqual([]);
  });
});
