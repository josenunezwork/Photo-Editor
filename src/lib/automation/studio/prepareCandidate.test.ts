// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/text/text', () => ({ renderTextToPixels: (_content: unknown, width: number, height: number) => { const pixels = new Uint8Array(width * height * 4); pixels.fill(255); return pixels; } }));
vi.mock('@/lib/vector/vector', () => ({ renderVectorToPixels: (_content: unknown, width: number, height: number) => { const pixels = new Uint8ClampedArray(width * height * 4); pixels.fill(255); return pixels; } }));

import { CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1, compileExactCreativeStudioCandidateV1, createSystemPresetCandidateSpecV1, type CreativeStudioSystemPresetIdV1 } from './candidates/compiler';
import { digestCreativeStudioArtifactV1, type StudioDigest } from './contracts';
import { consumePreparedCreativeStudioCandidateV1, createStudioFontReadinessV1, digestStudioSourcePixelsV1, prepareCreativeStudioCandidateV1, verifyPreparedCreativeStudioCandidateSnapshotV1, type PreparedStudioCandidateV1 } from './prepareCandidate';

const d = (value: string): StudioDigest => value.repeat(64) as StudioDigest;
const brief = { version: 'creative-studio-v1', kind: 'creative-studio-brief', objective: 'Launch', audience: 'Readers', deliverable: 'Poster', hierarchy: ['Launch'], requiredCopy: ['Read locally'], constraints: ['Keep editable'], acceptanceCriteria: ['Legible'] } as const;
const brand = { version: 'creative-studio-v1', kind: 'brand-policy', summary: 'System palette', allowedColors: ['#ececf0', '#245fc7'], allowedFontFamilies: ['Inter, system-ui, sans-serif'], rules: ['Use reviewed colors'] } as const;
const direction = { version: 'creative-studio-v1', kind: 'creative-direction', direction: 'Editorial Signal', rationale: 'A bounded direction', hierarchy: ['Launch'], referenceDigests: [] } as const;

beforeEach(() => {
  Object.defineProperty(document, 'fonts', { configurable: true, value: { status: 'loaded', ready: Promise.resolve(), check: () => true } });
});

async function fixture(brandPolicy: typeof brand | null = brand, preset: CreativeStudioSystemPresetIdV1 = 'editorial-hero', edge = 32) {
  const [briefDigest, brandPolicyDigest, directionDigest] = await Promise.all([
    digestCreativeStudioArtifactV1(brief),
    brandPolicy ? digestCreativeStudioArtifactV1(brandPolicy) : Promise.resolve(null),
    digestCreativeStudioArtifactV1(direction),
  ]);
  const source = { width: edge, height: edge, pixels: new Uint8Array(edge * edge * 4).fill(255) };
  const spec = createSystemPresetCandidateSpecV1({ briefDigest, brandPolicyDigest, referenceBoardDigest: d('b'), source: { sourceDigest: await digestStudioSourcePixelsV1(source), sourceRevision: 1 }, directionDigest, preset, canvasWidth: edge, canvasHeight: edge });
  const compiled = await compileExactCreativeStudioCandidateV1(direction, spec);
  const fontReadiness = await createStudioFontReadinessV1();
  if (!compiled || !fontReadiness) throw new Error('fixture unavailable');
  return { source, spec, compiled, fontReadiness };
}

describe('Creative Studio candidate preparation', () => {
  it('binds the exact candidate, brief, brand, source, and editable layer order', async () => {
    const value = await fixture();
    const capability = await prepareCreativeStudioCandidateV1({ ...value, brief, brandPolicy: brand });
    const prepared = await consumePreparedCreativeStudioCandidateV1(capability, value.compiled, brief, brand);
    expect(prepared).not.toBeNull();
    expect(prepared?.document).toMatchObject({ revision: 1, layoutFrames: [] });
    expect(prepared?.layers.map((item) => item.layer.name)).toEqual(['Studio Image', 'Studio Headline', 'Studio Body']);
    await expect(prepareCreativeStudioCandidateV1({ ...value, brief: { ...brief, objective: 'Cross-wired copy' }, brandPolicy: brand })).resolves.toBeNull();
    await expect(prepareCreativeStudioCandidateV1({ ...value, brief, brandPolicy: { ...brand, allowedColors: ['#ffffff', '#000000'] } })).resolves.toBeNull();
  });

  it('paints every pixel of the canvas for every built-in direction', async () => {
    // There is no background layer anywhere in the pipeline: a document is
    // exactly image → shape? → headline → body, each sized to its own mapped
    // frame. So a skeleton whose image does not reach the edges publishes a
    // partly transparent document, and a re-skeleton can introduce that
    // silently — CS4a's first attempt at `minimal-quote` did, at 42.6% image
    // coverage. Only the opaque blocks are counted; text layers are mostly
    // transparent glyph coverage and must not be able to mask a hole.
    const edge = 64;
    for (const preset of CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1) {
      const value = await fixture(brand, preset, edge);
      // The prepared handle is opaque by design; the readable snapshot comes only
      // from the one-use consume, which is also what Canvas installation uses.
      const capability = await prepareCreativeStudioCandidateV1({ ...value, brief, brandPolicy: brand });
      const prepared = await consumePreparedCreativeStudioCandidateV1(capability, value.compiled, brief, brand);
      expect(prepared, preset).not.toBeNull();
      const painted = new Uint8Array(edge * edge);
      for (const item of prepared!.layers) {
        if (item.layer.name !== 'Studio Image' && item.layer.name !== 'Studio Shape') continue;
        for (let row = 0; row < item.height; row += 1) {
          for (let column = 0; column < item.width; column += 1) painted[((item.layer.offset.y + row) * edge) + item.layer.offset.x + column] = 1;
        }
      }
      expect(painted.indexOf(0), `${preset} leaves transparent canvas`).toBe(-1);
      expect(prepared!.document.width * prepared!.document.height).toBe(edge * edge);
    }
  });

  it('uses the frozen system policy for an explicitly unbranded candidate', async () => {
    const value = await fixture(null);
    const capability = await prepareCreativeStudioCandidateV1({ ...value, brief, brandPolicy: null });
    await expect(consumePreparedCreativeStudioCandidateV1(capability, value.compiled, brief, null)).resolves.not.toBeNull();
  });

  it('keeps exact bytes behind a one-use opaque capability and rejects a mismatched plan', async () => {
    const value = await fixture();
    const capability = await prepareCreativeStudioCandidateV1({ ...value, brief, brandPolicy: brand });
    expect(capability).not.toBeNull();
    if (!capability) return;
    expect(Object.getPrototypeOf(capability)).toBeNull();
    expect(Object.getOwnPropertyNames(capability)).toEqual([]);
    expect(() => Object.defineProperty(capability, 'layers', { value: [] })).toThrow();
    const prepared = await consumePreparedCreativeStudioCandidateV1(capability, value.compiled, brief, brand);
    expect(prepared?.layers.every((item) => item.pixels.every((byte) => byte === 255))).toBe(true);
    await expect(consumePreparedCreativeStudioCandidateV1(capability, value.compiled, brief, brand)).resolves.toBeNull();
    await expect(consumePreparedCreativeStudioCandidateV1(Object.freeze(Object.create(null)) as PreparedStudioCandidateV1, value.compiled, brief, brand)).resolves.toBeNull();

    const mismatchedCapability = await prepareCreativeStudioCandidateV1({ ...value, brief, brandPolicy: brand });
    const alteredRequest = Object.freeze({ ...value.compiled, steps: Object.freeze([]) });
    await expect(consumePreparedCreativeStudioCandidateV1(mismatchedCapability, alteredRequest, brief, brand)).resolves.toBeNull();
    await expect(consumePreparedCreativeStudioCandidateV1(mismatchedCapability, value.compiled, brief, brand)).resolves.toBeNull();
  });

  it('gives repeated preparations disjoint document, layer, and effect identities', async () => {
    const value = await fixture();
    const firstCapability = await prepareCreativeStudioCandidateV1({ ...value, brief, brandPolicy: brand });
    const secondCapability = await prepareCreativeStudioCandidateV1({ ...value, brief, brandPolicy: brand });
    const [first, second] = await Promise.all([
      consumePreparedCreativeStudioCandidateV1(firstCapability, value.compiled, brief, brand),
      consumePreparedCreativeStudioCandidateV1(secondCapability, value.compiled, brief, brand),
    ]);
    expect(first?.document.id).toMatch(/^studio-document-/u);
    expect(second?.document.id).toMatch(/^studio-document-/u);
    expect(first?.document.id).not.toBe(second?.document.id);
    expect(first?.document.layers.map((layer) => layer.id)).not.toEqual(second?.document.layers.map((layer) => layer.id));
    expect(first?.document.layers[0]?.effects.map((effect) => effect.id)).not.toEqual(second?.document.layers[0]?.effects.map((effect) => effect.id));
  });

  it('independently rejects plan, document, and layer-graph substitutions after capability consumption', async () => {
    const value = await fixture();
    const capability = await prepareCreativeStudioCandidateV1({ ...value, brief, brandPolicy: brand });
    const prepared = await consumePreparedCreativeStudioCandidateV1(capability, value.compiled, brief, brand);
    expect(prepared).not.toBeNull();
    if (!prepared) return;
    await expect(verifyPreparedCreativeStudioCandidateSnapshotV1(prepared, value.compiled, brief, brand)).resolves.not.toBeNull();

    const planSubstitution = Object.freeze({
      ...prepared,
      materialization: Object.freeze({ ...prepared.materialization, steps: Object.freeze([]) }),
    });
    await expect(verifyPreparedCreativeStudioCandidateSnapshotV1(planSubstitution, value.compiled, brief, brand)).resolves.toBeNull();

    const documentSubstitution = Object.freeze({
      ...prepared,
      document: Object.freeze({ ...prepared.document, layers: Object.freeze([]) }),
    });
    await expect(verifyPreparedCreativeStudioCandidateSnapshotV1(documentSubstitution, value.compiled, brief, brand)).resolves.toBeNull();

    const layerSubstitution = Object.freeze({
      ...prepared,
      layers: Object.freeze([...prepared.layers].reverse()),
    });
    await expect(verifyPreparedCreativeStudioCandidateSnapshotV1(layerSubstitution, value.compiled, brief, brand)).resolves.toBeNull();
  });

  it('copies one exact source observation before the first await and never executes accessors', async () => {
    const value = await fixture();
    const originalDigest = await digestStudioSourcePixelsV1(value.source);
    const pending = prepareCreativeStudioCandidateV1({ ...value, brief, brandPolicy: brand });
    value.source.pixels.fill(0);
    const capability = await pending;
    const prepared = await consumePreparedCreativeStudioCandidateV1(capability, value.compiled, brief, brand);
    expect(prepared?.sourcePixelsDigest).toBe(originalDigest);
    let reads = 0;
    const hostile = { height: 32, pixels: new Uint8Array(32 * 32 * 4) } as { width: number; height: number; pixels: Uint8Array };
    Object.defineProperty(hostile, 'width', { enumerable: true, get() { reads += 1; return 32; } });
    await expect(prepareCreativeStudioCandidateV1({ ...value, source: hostile, brief, brandPolicy: brand })).resolves.toBeNull();
    expect(reads).toBe(0);
  });
});
