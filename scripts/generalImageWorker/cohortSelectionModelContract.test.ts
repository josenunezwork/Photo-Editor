import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { GeneralImageCohortSelectionModelRequest } from '@/lib/automation/generalImage/cohortSelectionTypes';
import { prepareGeneralImageCohortSelectionModelContract, validateGeneralImageCohortSelectionModelDecision } from './cohortSelectionModelContract';

function request(): GeneralImageCohortSelectionModelRequest {
  const dataUrl = `data:image/png;base64,${Buffer.from(encodeRgba8Png({ width: 1152, height: 320, data: new Uint8Array(1152 * 320 * 4) })).toString('base64')}`;
  return { selectionId: 'selection-1', routingPolicyId: 'a'.repeat(64), model: 'gpt-6.1-terra', modelCeilingMicros: 210000, goal: 'Recolor the visible truck', visualRequirements: [{ id: 'r1', text: 'Keep the background' }], method: { name: 'Recolor', purpose: 'Change paint', appliesWhen: 'A visible truck', excludes: 'Occluded paint', parameters: [{ name: 'strength', type: 'number', min: 0, max: 1, default: 1 }] }, sheet: { dataUrl, width: 1152, height: 320, cells: [0, 1].map(index => ({ index, x: index * 384, y: 0, width: 384, height: 320 })) } };
}

describe('representative selection model contract', () => {
  it('projects explicit declarative fields and exactly one sheet without local method provenance', () => {
    const original = request();
    const value = { ...original, sourceDigests: ['secret-digest'], method: { ...original.method, artifact: { program: 'secret-code' }, guidance: 'secret-guidance', qualification: 'secret-proof' }, sheet: { ...original.sheet, cells: original.sheet.cells.map(cell => ({ ...cell, sourcePixelDigest: 'secret-pixels', fileName: 'secret-file' })) } };
    const contract = prepareGeneralImageCohortSelectionModelContract(value);
    expect(contract.metadata).not.toContain('secret');
    expect(contract.metadata).not.toContain(original.selectionId);
    expect(contract.preview.dataUrl).toBe(original.sheet.dataUrl);
    expect(JSON.parse(contract.metadata).sheet.cells).toEqual(original.sheet.cells);
  });

  it('rejects substituted sheet geometry and invalid declarative parameters before dispatch', () => {
    const original = request();
    expect(() => prepareGeneralImageCohortSelectionModelContract({ ...original, sheet: { ...original.sheet, cells: [{ ...original.sheet.cells[0]!, index: 2 }] } })).toThrow();
    expect(() => prepareGeneralImageCohortSelectionModelContract({ ...original, method: { ...original.method, parameters: [{ name: 'x', type: 'number', min: 0, max: 1, default: 2 }] } })).toThrow();
  });

  it('rejects invented indexes, duplicate group members and duplicate hints using exact sheet membership', () => {
    const original = request();
    const decision = { kind: 'chosen', chosenIndex: 1, reason: 'Clear view', groups: [], hints: [] };
    expect(validateGeneralImageCohortSelectionModelDecision(decision, original)?.chosenIndex).toBe(1);
    expect(validateGeneralImageCohortSelectionModelDecision({ ...decision, chosenIndex: 2 }, original)).toBeNull();
    expect(validateGeneralImageCohortSelectionModelDecision({ ...decision, groups: [{ label: 'All', indexes: [0, 0] }] }, original)).toBeNull();
    const hint = { index: 0, suitability: 'uncertain', reason: 'Small preview' };
    expect(validateGeneralImageCohortSelectionModelDecision({ ...decision, hints: [hint, hint] }, original)).toBeNull();
  });
});

it('describes only the bounded collection sample and preserves cohort projection when context is absent', () => {
  const original = request();
  const cohort = prepareGeneralImageCohortSelectionModelContract(original);
  const sample = prepareGeneralImageCohortSelectionModelContract({ ...original, sampleContext: { kind: 'collection-sample' } });
  expect(sample.instructions).toContain('Only a bounded sample');
  expect(sample.preview.metadata).toContain('sample cell indexes');
  expect(sample.metadata).toBe(cohort.metadata);
  expect(sample.schema).toEqual(cohort.schema);
  expect(cohort.instructions).not.toContain('Only a bounded sample');
  const hidden = { ...original, sampleContext: { kind: 'collection-sample' as const }, collectionId: 'secret-collection', memberIds: ['secret-member'], sourceDigests: ['secret-digest'], sheet: { ...original.sheet, cells: original.sheet.cells.map(cell => ({ ...cell, fileName: 'secret-name', memberId: 'secret-member' })) } };
  expect(prepareGeneralImageCohortSelectionModelContract(hidden).metadata).not.toContain('secret');
});

it('rejects malformed sample context and a singleton sample while retaining a singleton cohort', () => {
  const original = request();
  const singleton = { ...original, sheet: { ...original.sheet, cells: [original.sheet.cells[0]!] } };
  expect(() => prepareGeneralImageCohortSelectionModelContract(singleton)).not.toThrow();
  expect(() => prepareGeneralImageCohortSelectionModelContract({ ...singleton, sampleContext: { kind: 'collection-sample' } })).toThrow();
  expect(() => prepareGeneralImageCohortSelectionModelContract({ ...original, sampleContext: { kind: 'collection-sample', collectionId: 'hidden' } } as GeneralImageCohortSelectionModelRequest)).toThrow();
  const uncertain = { kind: 'uncertain', chosenIndex: null, reason: 'Sample cannot support a confident choice' };
  expect(validateGeneralImageCohortSelectionModelDecision(uncertain, { ...original, sampleContext: { kind: 'collection-sample' } })).toEqual(uncertain);
});
