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
function request(kind: 'task-reference' | 'collection-reference' = 'task-reference'): GeneralImageMethodRegionPreparationRequest {
  // This fixture isolates the private reference seam; the shared request verifier owns method grammar.
  return {
    method: { definition: { schema: 'general-image-method-v4', referenceSlots: [{ name: 'logo', required: true }] } },
    invocation: { referenceBindings: [{ name: 'logo', assetId: reference.id }] },
    referencePreparation: kind === 'task-reference' ? { kind, reference } : { kind, referenceSetDigest: 'd'.repeat(64) },
  } as GeneralImageMethodRegionPreparationRequest;
}

describe('private prepared method reference', () => {
  it('derives the witness from the exact selected admitted task reference', async () => {
    const result = await prepareMethodReference(request(), [reference], undefined, () => true);
    expect(result?.witness.slotName).toBe('logo');
    expect(result?.asset).toEqual(reference); expect(result?.asset).not.toBe(reference);
    expect(result?.witnessDigest).toBe('c'.repeat(64));
  });
  it('requires current private registration for the collection branch', async () => {
    expect(await prepareMethodReference(request('collection-reference'), [reference], undefined, () => true)).toBeNull();
    const resolve = vi.fn(async () => reference);
    expect(await prepareMethodReference(request('collection-reference'), [reference], resolve, () => true)).not.toBeNull();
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
