import { describe, expect, it, vi } from 'vitest';
import { digestCanonicalJson } from '../core/digest';
import { AUTOMATION_CORE_BUDGETS } from '../core/budgets';
import { digestCreativeStudioArtifactV1, type StudioDigest } from './contracts';
import { compileExactCreativeStudioCandidateV1, createSystemPresetCandidateSpecV1 } from './candidates/compiler';
import { buildStudioEvidencePackV1, createStudioEvidenceCaptureV1, verifyStudioEvidencePackV1 } from './evidence';

function png(): Uint8Array { return new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWP4z8DwHwAFAAH/e+m+7wAAAABJRU5ErkJggg==', 'base64')); }
function crc(bytes: Uint8Array): number { let value = 0xffffffff; for (const byte of bytes) { value ^= byte; for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ (-(value & 1) & 0xedb88320); } return (value ^ 0xffffffff) >>> 0; }
function be(value: number): number[] { return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]; }
function chunk(type: string, data: number[]): number[] { const name = [...type].map((value) => value.charCodeAt(0)); return [...be(data.length), ...name, ...data, ...be(crc(new Uint8Array([...name, ...data])))]; }
function pngChunks(chunks: number[][]): Uint8Array { return new Uint8Array([137,80,78,71,13,10,26,10, ...chunks.flat()]); }
function rgbaIhdr(mode: number = 6): number[] { return [0,0,0,1,0,0,0,1,8,mode,0,0,0]; }
const d = (letter: string) => letter.repeat(64) as StudioDigest;
const rawRgbaRow = new Uint8Array([0, 255, 0, 0, 255]);

/** Keeps decompression boundary tests deterministic without allocating a bomb. */
async function withInflateChunks<T>(chunks: readonly Uint8Array[], action: (cancelled: () => number) => Promise<T>): Promise<T> {
  let cancelCount = 0; const pending = [...chunks];
  class FakeBlob {
    constructor(_parts: unknown[]) {}
    stream() { return { pipeThrough: (_stream: unknown) => ({ getReader: () => ({
      async read() { const value = pending.shift(); return value ? { done: false, value } : { done: true, value: undefined }; },
      async cancel() { cancelCount += 1; },
    }) }) }; }
  }
  class FakeDecompressionStream { constructor(_format: string) {} }
  vi.stubGlobal('Blob', FakeBlob);
  vi.stubGlobal('DecompressionStream', FakeDecompressionStream);
  try { return await action(() => cancelCount); } finally { vi.unstubAllGlobals(); }
}

async function redigest(value: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { digest: _digest, ...unsigned } = value;
  return { ...unsigned, digest: await digestCanonicalJson(unsigned, AUTOMATION_CORE_BUDGETS.parser, { domain: 'studio-evidence-v1' }) };
}
async function evidenceFixture() {
  const brief = { version: 'creative-studio-v1', kind: 'creative-studio-brief', objective: 'Launch', audience: 'Readers', deliverable: 'Poster', hierarchy: ['Headline'], requiredCopy: ['Copy'], constraints: ['Contrast'], acceptanceCriteria: ['Legible'] } as const;
  const references = { version: 'creative-studio-v1', kind: 'reference-board', references: [] } as const;
  const direction = { version: 'creative-studio-v1', kind: 'creative-direction', direction: 'Editorial', rationale: 'Clear', hierarchy: ['Headline'], referenceDigests: [] } as const;
  const [briefDigest, referenceBoardDigest, directionDigest] = await Promise.all([digestCreativeStudioArtifactV1(brief), digestCreativeStudioArtifactV1(references), digestCreativeStudioArtifactV1(direction)]);
  const source = { sourceDigest: d('a'), sourceRevision: 1 } as const;
  const spec = createSystemPresetCandidateSpecV1({ briefDigest, brandPolicyDigest: null, referenceBoardDigest, source, directionDigest, preset: 'editorial-hero', canvasWidth: 1, canvasHeight: 1 });
  const compiled = await compileExactCreativeStudioCandidateV1(direction, spec); if (!compiled) throw new Error('fixture compile failed');
  const previewDigest = await (await import('../core/digest')).sha256Bytes(png(), { domain: 'creative-studio-preview-v1' });
  const artifact = { version: 'creative-studio-v1', kind: 'design-candidate-artifact', candidateDigest: compiled.candidateDigest, materializationDigest: compiled.materializationDigest, source, previewDigest, previewWidth: 1, previewHeight: 1, previewByteLength: png().byteLength };
  const image = (role: 'full' | 'before' | 'diff') => ({ role, capture: createStudioEvidenceCaptureV1(png(), 1, 1, { candidateDigest: compiled.candidateDigest, role, cropOrdinal: null }), cropOrdinal: null });
  const qa = { classes: [{ id: 'text', complete: true, status: 'pass' }, { id: 'contrast', complete: true, status: 'pass' }, { id: 'palette', complete: true, status: 'pass' }, { id: 'font', complete: true, status: 'pass' }, { id: 'safe-area', complete: true, status: 'pass' }] } as const;
  return { brief, references, direction, spec, compiled, artifact, images: [image('full'), image('before'), image('diff')], qa };
}
describe('Creative Studio evidence capture boundary', () => {
  it('admits only dimension-matching PNG IHDR captures', () => {
    const binding = { candidateDigest: 'a'.repeat(64), role: 'full' as const, cropOrdinal: null };
    expect(createStudioEvidenceCaptureV1(new Uint8Array([0x89,0x50,0x4e]), 1, 1, binding)).toBeNull();
    expect(createStudioEvidenceCaptureV1(png(), 11, 10, binding)).toBeNull();
    expect(createStudioEvidenceCaptureV1(png(), 1, 1, binding)).not.toBeNull();
  });
  it('refuses extra fields, symbols, and digest-tampered durable packs', async () => {
    const base = { version: 'studio-evidence-v1', sourceDigest: 'a'.repeat(64), sourceRevision: 1, briefDigest: 'b'.repeat(64), brandDigest: null, referenceDigest: 'c'.repeat(64), directionDigest: 'd'.repeat(64), candidateDigest: 'e'.repeat(64), materializationDigest: 'f'.repeat(64), previewDigest: '0'.repeat(64), images: [], qa: {}, digest: '1'.repeat(64), authority: 'read-only', extra: true };
    expect(await verifyStudioEvidencePackV1(base)).toBeNull();
    const symbol = Symbol('x'); const hostile = { ...base }; Object.defineProperty(hostile, symbol, { value: true });
    expect(await verifyStudioEvidencePackV1(hostile)).toBeNull();
  });
  it('rejects invalid PNG CRCs and descriptor-hostile durable input', async () => {
    const binding = { candidateDigest: 'a'.repeat(64), role: 'full' as const, cropOrdinal: null };
    const damaged = png(); damaged[54] = (damaged[54] ?? 0) ^ 1;
    expect(createStudioEvidenceCaptureV1(damaged, 1, 1, binding)).toBeNull();
    const unsigned = {
      version: 'studio-evidence-v1', sourceDigest: 'a'.repeat(64), sourceRevision: 1, briefDigest: 'b'.repeat(64), brandDigest: null, referenceDigest: 'c'.repeat(64), directionDigest: 'd'.repeat(64), candidateDigest: 'e'.repeat(64), materializationDigest: 'f'.repeat(64), previewDigest: '0'.repeat(64),
      images: [
        { role: 'full', cropOrdinal: null, digest: '1'.repeat(64), width: 1, height: 1, byteLength: 70 },
        { role: 'before', cropOrdinal: null, digest: '2'.repeat(64), width: 1, height: 1, byteLength: 70 },
        { role: 'diff', cropOrdinal: null, digest: '3'.repeat(64), width: 1, height: 1, byteLength: 70 },
      ],
      qa: { classes: [
        { id: 'text', complete: true, status: 'pass' }, { id: 'contrast', complete: true, status: 'warn' }, { id: 'palette', complete: true, status: 'unmeasurable' }, { id: 'font', complete: false, status: 'warn' }, { id: 'safe-area', complete: true, status: 'pass' },
      ] }, authority: 'read-only' as const,
    };
    const value = { ...unsigned, digest: await digestCanonicalJson(unsigned, AUTOMATION_CORE_BUDGETS.parser, { domain: 'studio-evidence-v1' }) };
    expect(await verifyStudioEvidencePackV1(value)).not.toBeNull();
    Object.defineProperty(value, 'sourceDigest', { get: () => 'a'.repeat(64), enumerable: true });
    expect(await verifyStudioEvidencePackV1(value)).toBeNull();
  });
  it('copies only plain Uint8Array bytes and rejects subclasses, shared buffers, and proxy traps', () => {
    const binding = { candidateDigest: 'a'.repeat(64), role: 'full' as const, cropOrdinal: null };
    class Bytes extends Uint8Array {}
    expect(createStudioEvidenceCaptureV1(new Bytes(png()), 1, 1, binding)).toBeNull();
    let getterCalled = false; let prototypeCalled = false; let ownKeysCalled = false;
    const trapped = new Proxy(png(), { get(target, key, receiver) { getterCalled = true; return Reflect.get(target, key, receiver); }, getPrototypeOf(target) { prototypeCalled = true; return Reflect.getPrototypeOf(target); }, ownKeys(target) { ownKeysCalled = true; return Reflect.ownKeys(target); } });
    expect(createStudioEvidenceCaptureV1(trapped, 1, 1, binding)).toBeNull();
    expect(getterCalled).toBe(false);
    expect(prototypeCalled).toBe(false);
    expect(ownKeysCalled).toBe(false);
    if (typeof SharedArrayBuffer !== 'undefined') expect(createStudioEvidenceCaptureV1(new Uint8Array(new SharedArrayBuffer(80)), 1, 1, binding)).toBeNull();
  });
  it('rejects zero/noncontiguous IDAT, invalid RGBA8 IHDR, and unknown critical chunks', () => {
    const binding = { candidateDigest: d('a'), role: 'full' as const, cropOrdinal: null };
    const good = Array.from(png()); const idatStart = good.indexOf(73, 37); const idatLength = (good[idatStart - 4]! << 24) >>> 0 | good[idatStart - 3]! << 16 | good[idatStart - 2]! << 8 | good[idatStart - 1]!;
    const compressed = good.slice(idatStart + 4, idatStart + 4 + idatLength);
    expect(createStudioEvidenceCaptureV1(pngChunks([chunk('IHDR', rgbaIhdr()), chunk('IDAT', []), chunk('IEND', [])]), 1, 1, binding)).toBeNull();
    expect(createStudioEvidenceCaptureV1(pngChunks([chunk('IHDR', rgbaIhdr()), chunk('IDAT', compressed.slice(0, 2)), chunk('tEXt', [1]), chunk('IDAT', compressed.slice(2)), chunk('IEND', [])]), 1, 1, binding)).toBeNull();
    expect(createStudioEvidenceCaptureV1(pngChunks([chunk('IHDR', rgbaIhdr(2)), chunk('IDAT', compressed), chunk('IEND', [])]), 1, 1, binding)).toBeNull();
    expect(createStudioEvidenceCaptureV1(pngChunks([chunk('IHDR', rgbaIhdr()), chunk('ABCD', []), chunk('IDAT', compressed), chunk('IEND', [])]), 1, 1, binding)).toBeNull();
  });
  it('binds the exact direction, canonical plan, artifact materialization, and one-use captures', async () => {
    const value = await evidenceFixture();
    await expect(buildStudioEvidencePackV1({ ...value, brand: null })).resolves.not.toBeNull();
    await expect(buildStudioEvidencePackV1({ ...value, brand: null })).resolves.toBeNull();
    const mismatch = await evidenceFixture();
    await expect(buildStudioEvidencePackV1({ ...mismatch, brand: null, direction: { ...mismatch.direction, rationale: 'Different' } })).resolves.toBeNull();
    const materialization = await evidenceFixture();
    await expect(buildStudioEvidencePackV1({ ...materialization, brand: null, artifact: { ...materialization.artifact, materializationDigest: d('9') } })).resolves.toBeNull();
  });
  it('fails closed for inflater overflow, cancellation, invalid filters, truncation, and invalid DEFLATE', async () => {
    for (const scenario of [
      { name: 'over the exact raw ceiling', chunks: [new Uint8Array(6)], cancelled: true },
      { name: 'an unsupported filter', chunks: [new Uint8Array([5, 1, 2, 3, 4])], cancelled: true },
      { name: 'a truncated raw stream', chunks: [new Uint8Array(4)], cancelled: false },
    ]) {
      await withInflateChunks(scenario.chunks, async (cancelled) => {
        const fixture = await evidenceFixture();
        await expect(buildStudioEvidencePackV1({ ...fixture, brand: null })).resolves.toBeNull();
        expect(cancelled() > 0).toBe(scenario.cancelled);
      });
    }
  });
  it('enforces capture and durable aggregate byte caps without materializing a decompression bomb', async () => {
    const binding = { candidateDigest: d('a'), role: 'full' as const, cropOrdinal: null };
    expect(createStudioEvidenceCaptureV1(new Uint8Array(1_048_577), 1, 1, binding)).toBeNull();
    const fixture = await evidenceFixture();
    const pack = await buildStudioEvidencePackV1({ ...fixture, brand: null });
    expect(pack).not.toBeNull(); if (!pack) return;
    const images = Array.from(pack.images, (image) => ({ ...image, byteLength: 1_048_576 }));
    const tooLarge = await redigest({ ...pack, images: [...images, { ...images[0]!, role: 'crop', cropOrdinal: 0, byteLength: 1 }] });
    await expect(verifyStudioEvidencePackV1(tooLarge)).resolves.toBeNull();
  });
  it('rejects every durable manifest dimension, ordinal, and QA-shape escape hatch', async () => {
    const fixture = await evidenceFixture(); const pack = await buildStudioEvidencePackV1({ ...fixture, brand: null }); expect(pack).not.toBeNull(); if (!pack) return;
    const variants: Record<string, unknown>[] = [
      { ...pack, images: [{ ...pack.images[0]!, width: 2 }, ...Array.from(pack.images).slice(1)] },
      { ...pack, images: [{ ...pack.images[0]! }, { ...pack.images[1]!, cropOrdinal: 0 }, ...Array.from(pack.images).slice(2)] },
      { ...pack, images: [{ ...pack.images[0]! }, { ...pack.images[1]! }, { ...pack.images[2]! }, { ...pack.images[0]!, role: 'crop', cropOrdinal: 1 }] },
      { ...pack, qa: { classes: [{ id: 'contrast', complete: true, status: 'pass' }, ...Array.from(pack.qa.classes).slice(1)] } },
      { ...pack, qa: { classes: [...Array.from(pack.qa.classes).slice(0, 4), { id: 'safe-area', complete: false, status: 'pass' }] } },
    ];
    for (const variant of variants) await expect(verifyStudioEvidencePackV1(await redigest(variant))).resolves.toBeNull();
    const accessorPack = { ...(await redigest({ ...pack })) }; const accessorQa = { classes: Array.from(pack.qa.classes) }; Object.defineProperty(accessorQa.classes, '2', { enumerable: true, get() { throw new Error('read'); } });
    await expect(verifyStudioEvidencePackV1({ ...accessorPack, qa: accessorQa })).resolves.toBeNull();
  });
  it('binds brand, references, source, candidate, preview, and immutable input snapshots exactly', async () => {
    const original = await evidenceFixture();
    const changedBrand = { version: 'creative-studio-v1', kind: 'brand-policy', summary: 'Different', allowedColors: [], allowedFontFamilies: [], rules: ['Different'] };
    await expect(buildStudioEvidencePackV1({ ...original, brand: changedBrand })).resolves.toBeNull();
    const changedReferences = await evidenceFixture();
    await expect(buildStudioEvidencePackV1({ ...changedReferences, brand: null, references: { ...changedReferences.references, references: [{ digest: d('f'), label: 'x' }] } })).resolves.toBeNull();
    const changedSource = await evidenceFixture();
    await expect(buildStudioEvidencePackV1({ ...changedSource, brand: null, artifact: { ...changedSource.artifact, source: { sourceDigest: d('b'), sourceRevision: 1 } } })).resolves.toBeNull();
    const crossCandidate = await evidenceFixture();
    const alien = (role: 'full' | 'before' | 'diff') => ({ role, cropOrdinal: null, capture: createStudioEvidenceCaptureV1(png(), 1, 1, { candidateDigest: d('f'), role, cropOrdinal: null }) });
    await expect(buildStudioEvidencePackV1({ ...crossCandidate, brand: null, images: [alien('full'), alien('before'), alien('diff')] })).resolves.toBeNull();
    const wrongPreview = await evidenceFixture();
    await expect(buildStudioEvidencePackV1({ ...wrongPreview, brand: null, artifact: { ...wrongPreview.artifact, previewDigest: d('e') } })).resolves.toBeNull();
    const snapshotFixture = await evidenceFixture(); const mutableDirection: { version: string; kind: string; direction: string; rationale: string; hierarchy: readonly string[]; referenceDigests: readonly StudioDigest[] } = { ...snapshotFixture.direction };
    const pending = buildStudioEvidencePackV1({ ...snapshotFixture, direction: mutableDirection, brand: null });
    mutableDirection.rationale = 'mutated after admission';
    await expect(pending).resolves.not.toBeNull();
  });
});
