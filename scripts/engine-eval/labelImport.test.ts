import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { digest } from './calibrationData';
import type { CalibrationCheck, CheckLabel } from './calibrationJudge';
import { importLabelPack, parseLabelSubmission, renderLabelConsensus } from './labelImport';
import type { LabelKeyItem } from './labelInterchange';

const itemId = 'a'.repeat(32);
const itemJson = JSON.stringify({ itemId, request: 'Lighten the blue finish.' });
const item: LabelKeyItem = {
  itemId, outputId: 'b'.repeat(24), archive: 0, runKey: 'fixture', stratum: 'judge-vs-measure', itemSha256: digest(itemJson),
  checks: [{ id: 'check-1', type: 'tone change', sol: 'pass', gemini: 'pass' }],
  tone: { label: 'pass', sourceCode: 73.83, resultCode: 83.28, target: 85, full: 3, zero: 11, error: 1.72 },
};
const answer = (id: string, label: CheckLabel = 'pass', reason = 'The blue is visibly lighter.'): CalibrationCheck => ({ id, label, reason });
const submission = (checks: readonly unknown[], id = itemId) => JSON.stringify({ itemId: id, checks });

it('validates the file binding and requires each known check exactly once with one short reason', () => {
  const expected = { itemId, checks: [...item.checks, { id: 'other', type: 'preservation', sol: 'pass', gemini: 'pass' }] };
  const first = answer('check-1');
  const second = answer('other', 'uncertain', 'The edge is obscured.');
  expect(parseLabelSubmission(submission([second, first]), expected)).toEqual([first, second]);
  expect(() => parseLabelSubmission(submission([first, second], 'b'.repeat(32)), expected)).toThrow('matching itemId');
  expect(() => parseLabelSubmission(JSON.stringify({ itemId, checks: [first, second], arm: 'extra' }), expected)).toThrow('matching itemId');
  expect(() => parseLabelSubmission(submission([first]), expected)).toThrow('omitted');
  expect(() => parseLabelSubmission(submission([first, first]), expected)).toThrow('Invalid judge check');
  expect(() => parseLabelSubmission(submission([first, answer('unknown')]), expected)).toThrow('Invalid judge check');
  expect(() => parseLabelSubmission(submission([first, { ...second, label: true }]), expected)).toThrow('Invalid judge check');
  expect(() => parseLabelSubmission(submission([first, { ...second, reason: ' ' }]), expected)).toThrow('Invalid judge check');
  expect(() => parseLabelSubmission(submission([first, { ...second, reason: 'x'.repeat(501) }]), expected)).toThrow('short reason');
});

it('calculates unanimous and contested checks, Wilson intervals, peer rates, and mapped measure conflicts', () => {
  const votes: readonly (readonly [CheckLabel, CheckLabel, CheckLabel])[] = [
    ['pass', 'pass', 'fail'],
    ['pass', 'pass', 'pass'],
    ['fail', 'fail', 'fail'],
    ['uncertain', 'uncertain', 'uncertain'],
    ['fail', 'fail', 'pass'],
    ['pass', 'fail', 'fail'],
    ['fail', 'pass', 'uncertain'],
    ['pass', 'uncertain', 'pass'],
    ['uncertain', 'fail', 'fail'],
  ];
  const checks = votes.map(([sol, gemini], i) => ({ id: `check-${i + 1}`, type: i === 0 ? 'tone change' : 'preservation', sol, gemini }));
  const claude = checks.map(({ id }, i) => answer(id, votes[i]![2]));
  const report = renderLabelConsensus([{ item: { ...item, checks }, claude }]);
  expect(report).toContain('| All checks | 1 | 1 | 1 | 6/9 (66.7%) | 35.4%–87.9% |');
  expect(report).toContain('| preservation | 1 | 1 | 1 | 5/8 (62.5%) |');
  expect(report).toContain('| tone change | 0 | 0 | 0 | 1/1 (100.0%) | 20.7%–100.0% |');
  expect(report).toContain('| Sol | 1/1 (100.0%) | 1/1 (100.0%) | 1/1 (100.0%) | 1/3 (33.3%) |');
  expect(report).toContain('| Gemini | 1/1 (100.0%) | 1/1 (100.0%) | 1/2 (50.0%) | 1/1 (100.0%) |');
  expect(report).toContain('| Claude | 1/1 (100.0%) | 1/1 (100.0%) | 1/2 (50.0%) | 1/2 (50.0%) |');
  expect(report).toContain(`| ${itemId} | tone change | check-1 | pass | pass | fail |`);
  expect(report).toContain(`| ${itemId} | 73.83 → 83.28 | 85 | 1.72 | pass | pass | pass | fail | Claude |`);
  const unresolved = { ...item, tone: { ...item.tone!, label: 'uncertain' as const } };
  expect(renderLabelConsensus([{ item: unresolved, claude: [answer('check-1', 'fail')] }])).toContain('| Measure unresolved |');
});

it('checks all submissions before writing and replaces only its ledger block on reimport', async () => {
  const root = await mkdtemp(join(tmpdir(), 'label-import-test-'));
  try {
    const pack = join(root, 'pack');
    const labels = join(pack, 'labels');
    const ledger = join(root, 'ledger.md');
    const key = join(root, 'key.json');
    await mkdir(labels, { recursive: true });
    await mkdir(join(pack, itemId));
    const original = '# Ledger\n\n### model consensus, not human ground truth\n\nReplay data.\n\n## Next\n\nKeep me.\n';
    const labelPath = join(labels, `${itemId}.json`);
    const itemPath = join(pack, itemId, 'item.json');
    await Promise.all([
      writeFile(ledger, original),
      writeFile(key, JSON.stringify({ version: 1, items: [item] })),
      writeFile(itemPath, itemJson),
    ]);
    const paths = { pack, key, ledger };
    await expect(importLabelPack(paths)).rejects.toThrow('0/1 item files');
    await writeFile(labelPath, submission([answer('unknown')]));
    await expect(importLabelPack(paths)).rejects.toThrow('Invalid judge check');
    await writeFile(labelPath, submission([answer('check-1')]));
    await writeFile(itemPath, '{}');
    await expect(importLabelPack(paths)).rejects.toThrow('differs from the private key');
    expect(await readFile(ledger, 'utf8')).toBe(original);

    await writeFile(itemPath, itemJson);
    await expect(importLabelPack(paths)).resolves.toEqual({ items: 1, checks: 1 });
    const first = await readFile(ledger, 'utf8');
    expect(first).toContain('Replay data.');
    expect(first).toContain('## Next\n\nKeep me.');
    expect(first).toContain('| All checks | 1 | 0 | 0 | 0/1');
    expect(first.indexOf('#### In-session Claude label pack')).toBeLessThan(first.indexOf('## Next'));
    await importLabelPack(paths);
    expect(await readFile(ledger, 'utf8')).toBe(first);

    await writeFile(labelPath, submission([answer('check-1', 'fail')]));
    await importLabelPack(paths);
    const replaced = await readFile(ledger, 'utf8');
    expect(replaced.match(/#### In-session Claude label pack/g)).toHaveLength(1);
    expect(replaced).toContain('| All checks | 0 | 0 | 0 | 1/1');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
