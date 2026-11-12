import { describe, expect, it, vi } from 'vitest';
import type { GeneralImageMethodRegionPreparationRequest } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { createGeneralImageMethodReferenceWitness, verifyGeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitness';
import { prepareMethodReference, matchesPreparedMethodReference } from './methodPreparedReference';

vi.mock('@/lib/automation/generalImage/methodReferenceWitness', () => ({
  createGeneralImageMethodReferenceWitness: vi.fn(async (slotName: string) => ({ slotName, width: 1, height: 1, pixelDigest: 'a'.repeat(64), canonicalPngDigest: 'b'.repeat(64), canonicalPngBytes: 70, decodeRevision: 'general-image-raster-decode-v1' })),
  digestGeneralImageMethodReferenceWitness: vi.fn(async () => 'c'.repeat(64)),
  verifyGeneralImageMethodReferenceWitness: vi.fn(async () => true),
}));
const reference = { id: 'logo', name: 'Brand', role: 'reference' as const, width: 1, height: 1, rgbaBase64: 'AAAA/w==' };
const collectionReference = { ...reference, id: 'collection-reference' };
function request(kind: 'task-reference' | 'collection-reference' = 'task-reference'): GeneralImageMethodRegionPreparationRequest {
  const selectedReference = kind === 'task-reference' ? reference : collectionReference;
  // Content digests are inert fixture data; this suite isolates the private reference seam.
  return {
    version: 'general-image-v14', taskId: 'task-1', intentEpoch: 0,
    source: { id: 'source', name: 'Source', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAA/w==' },
    protectionMask: null,
    method: {
      methodId: 'method-1', version: 1, contentDigest: 'e'.repeat(64), parentDigest: null,
      provenance: { model: 'routine', route: 'routine' },
      definition: {
        schema: 'general-image-method-v4', name: 'Replace mark', purpose: 'Replace the selected mark',
        appliesWhen: 'One mark is visible', excludes: '', guidance: '', parameters: [],
        referenceSlots: [{ name: 'logo', required: true }],
        artifact: { kind: 'python', program: 'def edit(images, context): return {}' },
        regionPreparation: {
          kind: 'sam-text', model: { modelId: 'sam-model', checkpointSha256: 'f'.repeat(64), executionRevision: 'sam-text-region-preparation-v1' },
          queryParts: [{ kind: 'literal', text: 'mark' }], matches: 'exactly-one', target: 'inside',
        },
      },
    },
    invocation: { parameters: [], referenceBindings: [{ name: 'logo', assetId: selectedReference.id }] },
    invocationDigest: 'a'.repeat(64),
    referencePreparation: kind === 'task-reference' ? { kind, reference } : { kind, referenceSetDigest: 'd'.repeat(64) },
    ...(kind === 'collection-reference' ? { collectionBinding: {
      collectionId: 'collection-1', manifestDigest: 'b'.repeat(64), admissionId: 'admission-1', executionEpoch: 1,
      memberId: 'member-1', attemptId: 'attempt-1', referenceSetDigest: 'd'.repeat(64),
    } } : {}),
  };
}

describe('private prepared method reference', () => {
  it('derives the witness from the exact selected admitted task reference', async () => {
    const result = await prepareMethodReference(request(), [reference], undefined, () => true);
    expect(result?.witness.slotName).toBe('logo');
    expect(result?.asset).toEqual(reference); expect(result?.asset).not.toBe(reference);
    expect(result?.witnessDigest).toBe('c'.repeat(64));
  });
  it('requires current private registration for the collection branch', async () => {
    expect(await prepareMethodReference(request('collection-reference'), [collectionReference], undefined, () => true)).toBeNull();
    const resolve = vi.fn(async () => collectionReference);
    expect(await prepareMethodReference(request('collection-reference'), [collectionReference], resolve, () => true)).not.toBeNull();
    expect(resolve).toHaveBeenCalledOnce();
  });
  it('refuses substituted pixels, an extra reference and a mismatched invocation asset', async () => {
    expect(await prepareMethodReference(request(), [{ ...reference, rgbaBase64: '/wAA/w==' }], undefined, () => true)).toBeNull();
    expect(await prepareMethodReference(request(), [reference, { ...reference, id: 'other' }], undefined, () => true)).toBeNull();
    const original = request(); const changed = { ...original, invocation: { ...original.invocation, referenceBindings: [{ name: 'logo', assetId: 'other' }] } };
    expect(await prepareMethodReference(changed, [reference], undefined, () => true)).toBeNull();
  });
  it('refuses Stop arriving while the witness is being computed', async () => {
    let active = true;
    vi.mocked(createGeneralImageMethodReferenceWitness).mockImplementationOnce(async () => { active = false; return null; });
    expect(await prepareMethodReference(request(), [reference], undefined, () => active)).toBeNull();
  });
  it('checks the actual execution reference before allowing one-use consumption', async () => {
    const prepared = (await prepareMethodReference(request(), [reference], undefined, () => true))!;
    expect(await matchesPreparedMethodReference(prepared.witness, prepared.witnessDigest, 'logo', [reference])).toBe(true);
    expect(await matchesPreparedMethodReference(prepared.witness, prepared.witnessDigest, 'other', [reference])).toBe(false);
    expect(await matchesPreparedMethodReference(prepared.witness, 'f'.repeat(64), 'logo', [reference])).toBe(false);
    vi.mocked(verifyGeneralImageMethodReferenceWitness).mockResolvedValueOnce(false);
    expect(await matchesPreparedMethodReference(prepared.witness, prepared.witnessDigest, 'logo', [reference])).toBe(false);
  });
});
