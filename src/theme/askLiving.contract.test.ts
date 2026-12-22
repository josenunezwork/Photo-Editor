import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/** "Ask's living details" in docs/DESIGN_SYSTEM.md: one drawing per mark, one step track, one Ask outline in the box. */

const root = resolve(__dirname, '../..');
const SOURCE = 'src/ui/primitives/askSpark.ts';
const read = (file: string): string => readFileSync(resolve(root, file), 'utf8');
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src/ui/automation/*.ts', 'src/ui/automation/*.tsx', 'src/ui/primitives/ask*', 'src/ui/primitives/AskMark.tsx'],
  { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(file => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && file !== SOURCE);
const naming = (words: string): string[] => files.filter(file => read(file).includes(words));

describe('Ask’s marks are one drawing', () => {
  it('scans the real tree', () => { expect(files.length).toBeGreaterThan(150); });

  it('writes no shared path outside askSpark.ts', () => {
    const paths = [...read(SOURCE).matchAll(/_PATH = '([^']+)'/g)].map(match => match[1]!);
    expect(paths.length).toBeGreaterThanOrEqual(9);
    // The two sparks askSpark.ts computes, spelled as the copies used to be.
    for (const path of [...paths, 'M8 2.25Q8.9', 'M12 1.5Q12.39', 'M13 1.5Q13.23']) expect(naming(path), path).toEqual([]);
  });

  it('takes the ring’s radius from askSpark.ts', () => {
    expect(files.filter(file => /\br(?:="|: )5\.75\b/.test(read(file)))).toEqual([]);
  });
});

it('draws steps on one track, and leaves the box’s focus line the only Ask outline', () => {
  expect(naming('data-ask-step-dot')).toEqual(['src/ui/automation/agentRun/creative/partner/AskStepTrack.tsx']);
  // The wide live dot is what a second hand-made track would copy.
  expect(files.filter(file => /w-3\.5[^'"`]* bg-ask\b/.test(read(file)))).toEqual(['src/ui/automation/agentRun/creative/partner/AskStepTrack.tsx']);
  expect(naming('inset_0_0_0_1px_var(--ask)')).toEqual([]);
});
