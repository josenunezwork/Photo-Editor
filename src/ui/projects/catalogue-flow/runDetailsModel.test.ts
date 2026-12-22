import { describe, expect, it } from 'vitest';
import { DEFECT_CLASSES, notCheckedOf, VERIFIER_CATALOGUE, type ResultEvidenceV1, type VerifierCatalogueEntry } from '@/lib/automation/project/record';
import { testEvidence, testVerifier } from '@/lib/automation/project/record/recordTestFixtures';
import { runDetailsModel, type RunDetailsInput } from './runDetailsModel';

const input = (patch: Partial<RunDetailsInput> = {}): RunDetailsInput => ({
  photos: 200, ready: 153, measured: null, needYou: 11, kept: 0, decided: 0, leftAlone: 36, results: 164, evidence: [], ...patch,
});
/** One stored row per result, as the recorder writes them: nothing claimed beyond what its measurements looked for. */
const rows = (count: number, patch: Partial<ResultEvidenceV1> = {}): ResultEvidenceV1[] => Array.from({ length: count }, (_, ordinal) =>
  testEvidence({ resultId: `method:job-1:${ordinal}`, ordinal, notChecked: notCheckedOf([testVerifier()]), ...patch }));
/** Every number the line shows, in order. */
const numbersIn = (line: string) => [...line.matchAll(/\d+/g)].map(match => Number(match[0]));

describe('runDetailsModel: the counts line', () => {
  it('adds up for the plan’s example', () => {
    const model = runDetailsModel(input());
    expect(model.line).toBe('200 photos · 153 ready · 11 need you · 36 left as they were');
    expect(model.parts).toEqual([
      { part: 'photos', count: 200 }, { part: 'ready', count: 153 }, { part: 'needYou', count: 11 }, { part: 'leftAlone', count: 36 },
    ]);
    expect(model.addsUp).toBe(true);
  });

  it('counts drafts and measured while the drafts are still being measured at full size', () => {
    const model = runDetailsModel(input({ ready: 156, measured: 91, needYou: 8 }));
    expect(model.line).toBe('200 photos · 156 drafts · 91 measured at full size · 8 need you · 36 left as they were');
    expect(model.addsUp).toBe(true);
    expect(runDetailsModel(input({ ready: 156, measured: 156, needYou: 8 })).line).toBe('200 photos · 156 ready · 8 need you · 36 left as they were');
  });

  it('names kept photos and photos the person settled, and leaves out any part of 0', () => {
    expect(runDetailsModel(input({ ready: 138, kept: 12, decided: 3 })).line)
      .toBe('200 photos · 138 ready · 11 need you · 12 kept · 3 decided by you · 36 left as they were');
    const none = runDetailsModel(input({ photos: 153, needYou: 0, leftAlone: 0 }));
    expect(none.line).toBe('153 photos · 153 ready');
    expect(none.parts.map(entry => entry.part)).toEqual(['photos', 'ready']);
    expect(runDetailsModel(input({ ready: 156, measured: 0, needYou: 8 })).parts.map(entry => entry.part))
      .toEqual(['photos', 'drafts', 'needYou', 'leftAlone']);
  });

  it('has a form for one', () => {
    expect(runDetailsModel(input({ photos: 1, ready: 0, needYou: 1, leftAlone: 0 })).line).toBe('1 photo · 1 needs you');
    expect(runDetailsModel(input({ photos: 2, ready: 1, measured: 0, needYou: 0, leftAlone: 1 })).line).toBe('2 photos · 1 draft · 1 left as they were');
  });

  it('still shows the line when the counts disagree, and says they do', () => {
    const model = runDetailsModel(input({ needYou: 12 }));
    expect(model.line).toBe('200 photos · 153 ready · 12 need you · 36 left as they were');
    expect(model.addsUp).toBe(false);
    expect(runDetailsModel(input({ photos: 199 })).addsUp).toBe(false);
  });

  it('shows each count it was handed, exactly and once', () => {
    const cases: Partial<RunDetailsInput>[] = [
      {}, { ready: 156, measured: 91, needYou: 8 }, { ready: 138, kept: 12, decided: 3 }, { photos: 7, ready: 7, needYou: 0, leftAlone: 0 },
      { photos: 40, ready: 9, measured: 4, needYou: 5, kept: 13, decided: 6, leftAlone: 7 },
    ];
    for (const patch of cases) {
      const given = input(patch);
      const model = runDetailsModel(given);
      const measuring = given.measured !== null && given.measured < given.ready;
      const expected = [given.photos, given.ready, ...(measuring ? [given.measured ?? 0] : []), given.needYou, given.kept, given.decided, given.leftAlone]
        .filter(count => count > 0);
      expect(numbersIn(model.line)).toEqual(expected);
      expect(model.addsUp).toBe(true);
    }
  });
});

describe('runDetailsModel: made on this computer is read from the rows, never assumed', () => {
  it('is true only when every result has a row and every row says the device made it', () => {
    expect(runDetailsModel(input({ results: 4, evidence: rows(4) })).madeHere).toBe(true);
  });

  it('is false with one row missing', () => {
    expect(runDetailsModel(input({ results: 4, evidence: rows(3) })).madeHere).toBe(false);
    expect(runDetailsModel(input({ results: 4, evidence: [] })).madeHere).toBe(false);
  });

  it('is false when one row was made by the image engine', () => {
    const evidence = [...rows(3), testEvidence({ resultId: 'method:job-1:3', ordinal: 3, resultClass: 'generated', madeBy: 'engine' })];
    expect(runDetailsModel(input({ results: 4, evidence })).madeHere).toBe(false);
  });

  it('counts a result once when it has a draft row and a full-size row', () => {
    const twice = [...rows(4), ...rows(4, { stage: 'full-size' })];
    expect(runDetailsModel(input({ results: 4, evidence: twice })).madeHere).toBe(true);
    // Two rows of one result do not stand in for a result with none.
    expect(runDetailsModel(input({ results: 4, evidence: [...rows(3), ...rows(1, { stage: 'full-size' })] })).madeHere).toBe(false);
  });

  it('is false for a run with no results, and when the rows are not this run’s results', () => {
    expect(runDetailsModel(input({ results: 0, evidence: [] })).madeHere).toBe(false);
    expect(runDetailsModel(input({ results: 3, evidence: rows(4) })).madeHere).toBe(false);
  });
});

describe('runDetailsModel: what is not looked after is worked out from the rows', () => {
  const NAMED_FIRST = ['product-part-missing', 'text-damaged', 'tone-shifted'];

  it('is all 19 with the shipped catalogue, with rows and without', () => {
    expect(runDetailsModel(input()).notLookedAfter).toHaveLength(19);
    const model = runDetailsModel(input({ results: 4, evidence: rows(4) }));
    expect(model.notLookedAfter).toHaveLength(19);
    expect([...model.notLookedAfter].sort()).toEqual([...DEFECT_CLASSES].sort());
  });

  it('names three first and keeps the rest in the catalogue’s order', () => {
    const { notLookedAfter } = runDetailsModel(input());
    expect(notLookedAfter.slice(0, 3)).toEqual(NAMED_FIRST);
    expect(notLookedAfter.slice(3)).toEqual(DEFECT_CLASSES.filter(defect => !NAMED_FIRST.includes(defect)));
  });

  it('is 18 when a measurement that looks for the picture’s size passed on every row', () => {
    const catalogue: VerifierCatalogueEntry[] = VERIFIER_CATALOGUE.map(entry => entry.id === 'output-size' ? { ...entry, detects: ['frame-size'] } : entry);
    const verifiers = [testVerifier({ id: 'output-size', unit: 'pixels', value: 1, limit: { min: null, max: 2 } })];
    const notChecked = notCheckedOf(verifiers, catalogue);
    expect(notChecked).toHaveLength(18);
    const model = runDetailsModel(input({ results: 4, evidence: rows(4, { verifiers, notChecked }) }));
    expect(model.notLookedAfter).toHaveLength(18);
    expect(model.notLookedAfter).not.toContain('frame-size');
  });

  it('keeps a thing on the list while any row’s measurements did not look for it', () => {
    const catalogue: VerifierCatalogueEntry[] = VERIFIER_CATALOGUE.map(entry => entry.id === 'output-size' ? { ...entry, detects: ['frame-size'] } : entry);
    const looked = notCheckedOf([testVerifier({ id: 'output-size', unit: 'pixels', value: 1, limit: { min: null, max: 2 } })], catalogue);
    const evidence = [...rows(3, { notChecked: looked }), testEvidence({ resultId: 'method:job-1:3', ordinal: 3, notChecked: notCheckedOf([]) })];
    expect(runDetailsModel(input({ results: 4, evidence })).notLookedAfter).toHaveLength(19);
  });
});
