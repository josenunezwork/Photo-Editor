import { describe, expect, it, vi } from 'vitest';

import { createBlankDocument, bumpRevision } from '@/model/Document';

import {
  executePlaceLinkedDocument,
  issueHumanReviewedPlaceLinkedDocumentCapability,
  parsePlaceLinkedDocumentProposalV1,
  PLACE_LINKED_DOCUMENT_VERSION,
  type PlaceLinkedDocumentWitness,
} from './placeLinkedDocument';

function witness(document = createBlankDocument(8, 8), generation = 3): PlaceLinkedDocumentWitness {
  return { document, documentId: document.id, generation, revision: document.revision };
}

function reviewed(source = witness(), target = witness()) {
  return issueHumanReviewedPlaceLinkedDocumentCapability({
    source: { digest: 'a'.repeat(64), kind: 'open-tab', reviewToken: 'review-1', witness: source },
    target,
  });
}

function published(target: PlaceLinkedDocumentWitness, sourceDigest = 'a'.repeat(64)) {
  const afterDocument = bumpRevision(target.document);
  const after = { document: afterDocument, documentId: target.documentId, generation: target.generation + 1, revision: target.revision + 1 };
  return {
    history: { documentId: target.documentId, generationAfter: after.generation, generationBefore: target.generation, historyEntryId: 'history-1', revisionAfter: after.revision, revisionBefore: target.revision },
    publication: 'published' as const,
    sourceDigest,
    targetAfter: after,
  };
}

describe('place linked document authority', () => {
  it('only accepts a hostile-parser-resistant provider DTO that has no authority', () => {
    expect(parsePlaceLinkedDocumentProposalV1({ version: PLACE_LINKED_DOCUMENT_VERSION, sourceKind: 'open-tab' })).toEqual({ version: PLACE_LINKED_DOCUMENT_VERSION, sourceKind: 'open-tab' });
    expect(parsePlaceLinkedDocumentProposalV1({ version: PLACE_LINKED_DOCUMENT_VERSION, sourceKind: 'open-tab', reviewToken: 'forged' })).toBeNull();
    expect(parsePlaceLinkedDocumentProposalV1(JSON.parse('{"__proto__":{"polluted":true},"version":"place-linked-document-v1","sourceKind":"open-tab"}'))).toBeNull();
    expect(issueHumanReviewedPlaceLinkedDocumentCapability({
      source: { digest: 'a'.repeat(64), kind: 'open-tab', reviewToken: 'review-1', witness: witness() }, target: witness(),
    })).not.toBeNull();
  });

  it('consumes a reviewed capability once and publishes only an embedded-copy receipt', async () => {
    const source = witness(); const target = witness(); const capability = reviewed(source, target)!;
    let currentTarget = target;
    const callback = vi.fn(async () => { const result = published(target); currentTarget = result.targetAfter; return result; });
    const runtime = { execute: callback, readSource: () => source, readTarget: () => currentTarget };
    const result = await executePlaceLinkedDocument(capability, runtime);
    expect(result).toMatchObject({ code: 'published', receipt: { embeddedCopy: true, sourceDigest: 'a'.repeat(64), target: { revision: 2 } } });
    expect(JSON.stringify(result)).not.toMatch(/path|pixel|provider|handle|live.?link/i);
    expect(await executePlaceLinkedDocument(capability, runtime)).toEqual({ code: 'capability-consumed' });
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('rejects stale source, stale target, and same-document witnesses before callback execution', async () => {
    const source = witness(); const target = witness(); const execute = vi.fn();
    expect(await executePlaceLinkedDocument(reviewed(source, target)!, { execute, readSource: () => ({ ...source, generation: source.generation + 1 }), readTarget: () => target })).toEqual({ code: 'source-stale' });
    expect(await executePlaceLinkedDocument(reviewed(source, target)!, { execute, readSource: () => source, readTarget: () => ({ ...target, document: { ...target.document }, generation: target.generation }) })).toEqual({ code: 'target-stale' });
    expect(issueHumanReviewedPlaceLinkedDocumentCapability({ source: { digest: 'a'.repeat(64), kind: 'open-tab', reviewToken: 'review-1', witness: source }, target: source })).toBeNull();
    expect(execute).not.toHaveBeenCalled();
  });

  it('does not replay an explicit pre-publication failure, while marking it retry-safe', async () => {
    const source = witness(); const target = witness(); const execute = vi.fn(async () => ({ publication: 'not-published' as const, reason: 'decode failed' }));
    const runtime = { execute, readSource: () => source, readTarget: () => target };
    const capability = reviewed(source, target)!;
    await expect(executePlaceLinkedDocument(capability, runtime)).resolves.toEqual({ code: 'pre-publication-failed', reason: 'decode failed', retrySafe: true });
    await expect(executePlaceLinkedDocument(capability, runtime)).resolves.toEqual({ code: 'capability-consumed' });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('fails terminally when publication evidence is contradictory or callback throws', async () => {
    const source = witness(); const target = witness(); let currentTarget = target;
    const contradictory = async () => { const result = published(target, 'b'.repeat(64)); currentTarget = result.targetAfter; return result; };
    await expect(executePlaceLinkedDocument(reviewed(source, target)!, { execute: contradictory, readSource: () => source, readTarget: () => currentTarget })).resolves.toEqual({ code: 'publication-uncertain' });
    await expect(executePlaceLinkedDocument(reviewed(source, target)!, { execute: async () => { throw new Error('unknown'); }, readSource: () => source, readTarget: () => target })).resolves.toEqual({ code: 'publication-uncertain' });
  });
});
