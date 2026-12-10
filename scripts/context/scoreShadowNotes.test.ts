import { linkSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contextNotesKey } from '@/lib/automation/project/context/contextNotesStore';
import { run, scoreDump } from './scoreShadowNotes';

const note = (ordinal: number, wouldApply: string) => ({
  jobId: 'job-1', ordinal, holdReason: 'low-contrast', wouldApply,
  why: { sentence: 's', evidence: { outcome: 'original', reason: 'low-contrast', photos: 1, runs: 1 } },
});
const dump = (): Record<string, string> => ({
  [contextNotesKey('p1', 'job-1')]: JSON.stringify({ version: 1, jobId: 'job-1', updatedAt: 100, notes: [note(0, 'original'), note(1, 'omit'), note(2, 'none')] }),
  'gimpshop.unrelated': 'secret',
});

describe('scoreShadowNotes script', () => {
  it('gives zeros and a plain message for empty, malformed and unknown-version dumps', () => {
    for (const bad of [{}, null, [], 'x', { [contextNotesKey('p1', 'job-1')]: '{"version":9}' }, { [contextNotesKey('p1', 'job-1')]: 'not json' }]) {
      const r = scoreDump(bad);
      expect(r.notes).toBe(0);
      expect(r.score.total.notes).toBe(0);
      expect(r.overrides).toBe('overrides: not in this dump');
    }
    expect(scoreDump({}).message).toMatch(/No shadow notes/);
  });

  it('scores notes with no decisions as undecided', () => {
    const r = scoreDump(dump());
    expect(r.notes).toBe(3);
    expect(r.score.total).toMatchObject({ fired: 2, undecided: 3, agreed: 0 });
  });

  it('refuses a held-out path before reading', () => {
    const lines: string[] = [];
    expect(run(['/x/holdout/dump.json'], l => lines.push(l))).toBe(2);
    expect(lines[0]).toMatch(/held-out/);
    expect(run(['/x/heldout.json'], () => {})).toBe(2);
  });

  it('prints a table and writes --json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shadow-'));
    writeFileSync(join(dir, 'd.json'), JSON.stringify(dump()));
    const lines: string[] = [];
    expect(run([join(dir, 'd.json'), '--json', join(dir, 'o.json')], l => lines.push(l))).toBe(0);
    expect(lines.join('\n')).toContain('by hold reason');
    expect(lines.join('\n')).not.toContain('secret');
    expect(JSON.parse(readFileSync(join(dir, 'o.json'), 'utf8')).notes).toBe(3);
  });

  it('refuses to overwrite the source dump when --json names the input path', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shadow-same-'));
    const input = join(dir, 'd.json');
    const original = JSON.stringify(dump());
    writeFileSync(input, original);
    const lines: string[] = [];
    expect(run([input, '--json', input], l => lines.push(l))).toBe(2);
    expect(readFileSync(input, 'utf8')).toBe(original);
    expect(lines.join('\n')).toMatch(/overwrite/i);
  });

  it('refuses to overwrite the source dump when --json is a hard link to it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shadow-hardlink-'));
    const input = join(dir, 'd.json');
    const alias = join(dir, 'o.json');
    const original = JSON.stringify(dump());
    writeFileSync(input, original);
    linkSync(input, alias);
    const lines: string[] = [];
    expect(run([input, '--json', alias], l => lines.push(l))).toBe(2);
    expect(readFileSync(input, 'utf8')).toBe(original);
    expect(lines.join('\n')).toMatch(/overwrite/i);
  });
});
