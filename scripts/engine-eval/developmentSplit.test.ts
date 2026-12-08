import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { developmentSplit } from './developmentSplit';
import { evaluateDraftChoice, truthBestChooser, type DraftChoiceCase } from './draftChoiceEval';

const here = dirname(fileURLToPath(import.meta.url));
const hashes = Array.from({ length: 600 }, (_, index) => createHash('sha256').update(`photo-${String(index)}`).digest('hex'));

it('files a photo by its hash alone, holds about a third back, and refuses anything that is not a sha256', () => {
  const check = hashes.filter(hash => developmentSplit(hash) === 'check').length;
  expect(check).toBeGreaterThan(150);
  expect(check).toBeLessThan(250);
  expect(hashes.map(developmentSplit)).toEqual(hashes.map(developmentSplit));
  expect(() => developmentSplit('not-a-digest')).toThrow(/sha256/);
  expect(() => developmentSplit('A'.repeat(64))).toThrow(/sha256/);
});

it('keeps the rule fixed: a change here moves photos between tune and check in every tool', () => {
  // Pinned sides for generated hashes. Changing the rule re-files every banked capture and dumped case.
  expect(hashes.slice(0, 12).map(developmentSplit).join(' ')).toMatchInlineSnapshot(`"tune check check tune check check tune check tune check check tune"`);
});

it('is the split the draft-choice meter reports', () => {
  const cases: DraftChoiceCase[] = hashes.slice(0, 60).map((sourceSha256, index) => ({
    truth: {
      id: `case-${String(index)}`, group: 'synthetic', sourceSha256, mainChoice: 'a',
      noDraft: { ink: 50, shadow: null, loss: 50, outsideChanged: 0 },
      candidates: [{ id: 'a', hardChecks: true, truth: { ink: 4, shadow: null, loss: 4, outsideChanged: 0 } }],
    },
    view: null, frames: 1,
  }));
  const report = evaluateDraftChoice(cases, truthBestChooser);
  const tune = hashes.slice(0, 60).filter(hash => developmentSplit(hash) === 'tune').length;
  expect(report.tune.cases).toBe(tune);
  expect(report.check.cases).toBe(60 - tune);
  expect(report.tuneRows.map(row => row.id)).toEqual(cases.filter(item => developmentSplit(item.truth.sourceSha256) === 'tune').map(item => item.truth.id));
});

it('is the only split rule in the capture bank and the draft-choice meter', () => {
  // Both tools must call the shared function; neither may carry a rule of its own.
  for (const file of ['captureBank.ts', 'draftChoiceEval.ts']) {
    const text = readFileSync(join(here, file), 'utf8');
    expect(text).toContain("from './developmentSplit'");
    expect(text).toMatch(/developmentSplit\(/);
    expect(text).not.toMatch(/readUInt32BE|% 3\b/);
  }
});
