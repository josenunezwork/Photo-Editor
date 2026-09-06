import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { CreativeWholePhotoContinuationDocumentInputV1 } from './creativeSessionTypes';
import { buildCreativeTypedCandidateDocumentV1 } from './candidateDerivationDirectionsV1';
import { buildCreativeWholePhotoContinuationDocumentV1 } from './candidateDerivationWholePhotoContinuationV1';

function input(): CreativeWholePhotoContinuationDocumentInputV1 {
  const sourceDocument = createDocument({ id: 'doc', name: 'Photo', width: 8, height: 4,
    layers: [createRasterLayer({ id: 'source', name: 'Photo', width: 8, height: 4 })], activeLayerId: 'source' });
  const prior = buildCreativeTypedCandidateDocumentV1({ sourceDocument, sourceLayerId: 'source', treatment: { templateId: 'warm-color' }, ownedEffectIds: ['prior'] });
  if (!prior.ok) throw new Error('prior refused');
  const currentDocument = structuredClone(prior.document); currentDocument.revision += 1;
  return { sourceDocument, currentDocument, expectedCurrentDocument: prior.document, sourceLayerId: 'source',
    priorTreatment: { templateId: 'warm-color' }, priorOwnedEffectIds: ['prior'], treatment: { templateId: 'tonal-contrast' }, ownedEffectIds: ['next'] };
}

describe('creative base-only whole-photo continuation', () => {
  it('replaces exact owned treatment while preserving current metadata and revision', () => {
    const args = input(); args.currentDocument.name = 'Current title'; args.expectedCurrentDocument.name = 'Current title';
    args.currentDocument.dpi = 300; args.expectedCurrentDocument.dpi = 300;
    const result = buildCreativeWholePhotoContinuationDocumentV1(args);
    if (!result.ok) throw new Error(result.code);
    expect(result.document.name).toBe('Current title'); expect(result.document.dpi).toBe(300);
    expect(result.document.revision).toBe(args.currentDocument.revision);
    expect(result.document.layers[0]!.id).toBe('source');
    expect(result.document.layers[0]!.effects.map(effect => effect.type)).toEqual(['brightness-contrast']);
    expect(args.currentDocument.layers[0]!.effects[0]!.id).toBe('prior');
    expect(args.sourceDocument.layers[0]!.effects).toEqual([]);
  });
  it('refuses regional pairs, unrelated edits, stale witnesses and wrongly claimed prior recipes', () => {
    const pair = input(); pair.currentDocument.layers.push(structuredClone(pair.currentDocument.layers[0]!));
    expect(buildCreativeWholePhotoContinuationDocumentV1(pair)).toEqual({ ok: false, code: 'unsupported-target' });
    const stale = input(); stale.currentDocument.name = 'Changed after witness';
    expect(buildCreativeWholePhotoContinuationDocumentV1(stale)).toEqual({ ok: false, code: 'stale-document' });
    const foreign = input(); foreign.currentDocument.layers[0]!.effects[0]!.params.temperature = .2;
    expect(buildCreativeWholePhotoContinuationDocumentV1({ ...foreign, expectedCurrentDocument: structuredClone(foreign.currentDocument) })).toEqual({ ok: false, code: 'ownership-changed' });
    expect(buildCreativeWholePhotoContinuationDocumentV1({ ...input(), priorOwnedEffectIds: ['foreign'] })).toEqual({ ok: false, code: 'ownership-changed' });
  });
});
