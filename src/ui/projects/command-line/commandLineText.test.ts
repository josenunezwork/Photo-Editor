import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMMAND_LINE_COPY } from './commandLineCopy';
import { COMMAND_LINE_MENU_COPY } from './commandLineMenuCopy';
import { COMMAND_LINE_RUN_TEXT } from './commandLineText';

const read = (url: string) => readFileSync(new URL(url, import.meta.url), 'utf8');

describe('command line text', () => {
  it('is the exact command, byte for byte', () => {
    expect(COMMAND_LINE_RUN_TEXT).toBe(
      'npm --silent run method -- run --method LOOK.look.json --in PHOTOS_FOLDER --out NEW_RESULTS_FOLDER --json',
    );
    expect(COMMAND_LINE_RUN_TEXT).toMatch(/^[\x20-\x7e]+$/);
  });

  it('is fenced: the text file imports nothing and the card imports nothing about the project', () => {
    expect(read('./commandLineText.ts')).not.toMatch(/\bimport\b/);
    expect(read('./commandLineMenuCopy.ts')).not.toMatch(/\bimport\b/);
    const card = read('./CommandLineCard.tsx');
    const paths = [...card.matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm)].map(match => match[1] ?? '');
    expect(paths.length).toBeGreaterThan(0);
    for (const path of paths) {
      for (const banned of ['library', 'state/', 'record', 'automation', 'projects/Project', 'agentRun']) {
        expect(path, path).not.toContain(banned);
      }
    }
  });

  it('uses only flags that the run subcommand of scripts/method.ts reads', () => {
    const usage = readFileSync(new URL('../../../../scripts/method.ts', import.meta.url), 'utf8');
    expect(usage).toContain('method -- run --method FILE --in DIR --out DIR');
    // The flags `run` parses: the parseFlags call that follows the line refusing any other subcommand.
    const runPart = usage.slice(usage.indexOf("if (subcommand !== 'run')"));
    const parsed = /parseFlags\(args, \[([^\]]*)\], \[([^\]]*)\]\)/.exec(runPart);
    expect(parsed).not.toBeNull();
    const runFlags = new Set([...`${parsed![1]!},${parsed![2]!}`.matchAll(/'(--[a-z-]+)'/g)].map(match => match[1]));
    const used = COMMAND_LINE_RUN_TEXT.split(' ').filter(word => /^--[a-z]/.test(word) && word !== '--silent');
    expect(used).toEqual(['--method', '--in', '--out', '--json']);
    for (const flag of used) expect(runFlags.has(flag), flag).toBe(true);
  });

  it('uses none of the banned words', () => {
    const text = [...Object.values(COMMAND_LINE_COPY), ...Object.values(COMMAND_LINE_MENU_COPY)].join(' ');
    const banned = /\b(kind|rule|taught|learned|proof|proven|held|brief|delivery|steps?|tools?|computed|generated|free|confidence|shelf|stale|check)\b|%/i;
    expect(text).not.toMatch(banned);
  });
});
