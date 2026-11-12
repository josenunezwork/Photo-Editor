import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { GeneralImageCollectionSampleModelRequest } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import { prepareGeneralImageCollectionSampleModelContract, validateGeneralImageCollectionSampleModelDecision } from './collectionSampleSelectionModelContract';

function request(): GeneralImageCollectionSampleModelRequest {
  const dataUrl = `data:image/png;base64,${Buffer.from(encodeRgba8Png({ width: 1152, height: 320, data: new Uint8Array(1152 * 320 * 4) })).toString('base64')}`;
  return { selectionId: 'selection-1', routingPolicyId: 'a'.repeat(64), model: 'gpt-6.1-terra', modelCeilingMicros: 210000, goal: 'Recolor the visible truck', visualRequirements: [{ id: 'r1', text: 'Keep the background' }], method: { name: 'Recolor', purpose: 'Change paint', appliesWhen: 'A visible truck', excludes: 'Occluded paint', parameters: [{ name: 'strength', type: 'number', min: 0, max: 1, default: 1 }] }, sheet: { dataUrl, width: 1152, height: 320, cells: [0, 1].map(index => ({ index, x: index * 384, y: 0, width: 384, height: 320 })) } };
}

describe('collection sample selection model contract', () => {
  it('projects explicit declarative fields and exactly one sheet without local method provenance', () => {
    const original = request();
    const value = { ...original, sourceDigests: ['secret-digest'], method: { ...original.method, artifact: { program: 'secret-code' }, guidance: 'secret-guidance', qualification: 'secret-proof' }, sheet: { ...original.sheet, cells: original.sheet.cells.map(cell => ({ ...cell, sourcePixelDigest: 'secret-pixels', fileName: 'secret-file' })) } };
    const contract = prepareGeneralImageCollectionSampleModelContract(value);
    expect(contract.metadata).not.toContain('secret');
    expect(contract.metadata).not.toContain(original.selectionId);
    expect(contract.preview.dataUrl).toBe(original.sheet.dataUrl);
    expect(JSON.parse(contract.metadata).sheet.cells).toEqual(original.sheet.cells);
  });

  it('rejects substituted sheet geometry and invalid declarative parameters before dispatch', () => {
    const original = request();
    expect(() => prepareGeneralImageCollectionSampleModelContract({ ...original, sheet: { ...original.sheet, cells: [{ ...original.sheet.cells[0]!, index: 2 }] } })).toThrow();
    expect(() => prepareGeneralImageCollectionSampleModelContract({ ...original, method: { ...original.method, parameters: [{ name: 'x', type: 'number', min: 0, max: 1, default: 2 }] } })).toThrow();
  });

  it('rejects invented indexes, duplicate group members and duplicate hints using exact sheet membership', () => {
    const original = request();
    const decision = { kind: 'chosen', chosenIndex: 1, reason: 'Clear view', groups: [], hints: [] };
    expect(validateGeneralImageCollectionSampleModelDecision(decision, original)?.chosenIndex).toBe(1);
    expect(validateGeneralImageCollectionSampleModelDecision({ ...decision, chosenIndex: 2 }, original)).toBeNull();
    expect(validateGeneralImageCollectionSampleModelDecision({ ...decision, groups: [{ label: 'All', indexes: [0, 0] }] }, original)).toBeNull();
    const hint = { index: 0, suitability: 'uncertain', reason: 'Small preview' };
    expect(validateGeneralImageCollectionSampleModelDecision({ ...decision, hints: [hint, hint] }, original)).toBeNull();
  });
});

it('describes only the bounded collection sample and keeps the unsampled projection when context is absent', () => {
  const original = request();
  const unsampled = prepareGeneralImageCollectionSampleModelContract(original);
  const sample = prepareGeneralImageCollectionSampleModelContract({ ...original, sampleContext: { kind: 'collection-sample' } });
  expect(sample.instructions).toContain('Only a bounded sample');
  expect(sample.preview.metadata).toContain('sample cell indexes');
  expect(sample.metadata).toBe(unsampled.metadata);
  expect(sample.schema).toEqual(unsampled.schema);
  expect(unsampled.instructions).not.toContain('Only a bounded sample');
  const hidden = { ...original, sampleContext: { kind: 'collection-sample' as const }, collectionId: 'secret-collection', memberIds: ['secret-member'], sourceDigests: ['secret-digest'], sheet: { ...original.sheet, cells: original.sheet.cells.map(cell => ({ ...cell, fileName: 'secret-name', memberId: 'secret-member' })) } };
  expect(prepareGeneralImageCollectionSampleModelContract(hidden).metadata).not.toContain('secret');
});

it('rejects malformed sample context and a singleton sample while accepting an unsampled singleton', () => {
  const original = request();
  const singleton = { ...original, sheet: { ...original.sheet, cells: [original.sheet.cells[0]!] } };
  expect(() => prepareGeneralImageCollectionSampleModelContract(singleton)).not.toThrow();
  expect(() => prepareGeneralImageCollectionSampleModelContract({ ...singleton, sampleContext: { kind: 'collection-sample' } })).toThrow();
  expect(() => prepareGeneralImageCollectionSampleModelContract({ ...original, sampleContext: { kind: 'collection-sample', collectionId: 'hidden' } } as GeneralImageCollectionSampleModelRequest)).toThrow();
  const uncertain = { kind: 'uncertain', chosenIndex: null, reason: 'Sample cannot support a confident choice' };
  expect(validateGeneralImageCollectionSampleModelDecision(uncertain, { ...original, sampleContext: { kind: 'collection-sample' } })).toEqual(uncertain);
});
