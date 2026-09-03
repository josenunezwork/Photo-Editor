import { describe, expect, it } from 'vitest';
import { compileDesignCandidateV2, type DesignMaterializationPlanV2 } from '@/lib/automation/studio/candidates/v2/compilerV2';
import {
  buildDeliveryHandoffPackageV1,
  writeDeliveryTokensCssV1,
  writeDeliveryTokensJsonV1,
} from './tokensHandoff';
import { FIXTURE_BRIEF_V2, deliveryContextV2, fixtureDesignSpecV2 } from './__fixtures__/deliveryFixtures';

async function planFixture(width = 400, height = 500): Promise<DesignMaterializationPlanV2> {
  const result = await compileDesignCandidateV2({
    spec: fixtureDesignSpecV2(width, height),
    brief: FIXTURE_BRIEF_V2,
    context: deliveryContextV2(),
    hasDocumentSource: true,
  });
  if (result.code !== 'compiled') throw new Error(`expected a compile, got ${result.code}`);
  return result.plan;
}

describe('developer handoff package', () => {
  it('carries the resolved literals, which only the plan has', async () => {
    const plan = await planFixture();
    const handoff = buildDeliveryHandoffPackageV1(plan);
    expect(handoff.canvasWidthPx).toBe(400);
    expect(handoff.colors).toHaveLength(8);
    // `accent` resolves through a reference palette rank; the spec could not
    // name the value and the handoff must.
    const accent = handoff.colors.find((token) => token.id === 'accent');
    expect(accent?.hex).toMatch(/^#[0-9a-f]{6}$/u);
    // `highlight` comes from brand slot 0.
    expect(handoff.colors.find((token) => token.id === 'highlight')?.hex).toBe('#ff6b35');
  });

  it('folds a partial token alpha into an eight-digit CSS colour', async () => {
    const plan = await planFixture();
    const handoff = buildDeliveryHandoffPackageV1(plan);
    const muted = handoff.colors.find((token) => token.id === 'muted');
    expect(muted?.alphaBp).toBe(6_000);
    expect(muted?.css).toBe(`${muted!.hex}99`);
    const opaque = handoff.colors.find((token) => token.id === 'ink');
    expect(opaque?.css).toBe(opaque?.hex);
  });

  it('reports type in device pixels for this deliverable size', async () => {
    const small = buildDeliveryHandoffPackageV1(await planFixture(400, 500));
    const large = buildDeliveryHandoffPackageV1(await planFixture(800, 1_000));
    const smallBody = small.type.find((step) => step.id === 'body');
    const largeBody = large.type.find((step) => step.id === 'body');
    // 360 permille of the min edge: 14 px at 400, 29 px at 800.
    expect(smallBody?.fontSizePx).toBe(14);
    expect(largeBody?.fontSizePx).toBe(29);
    expect(smallBody?.fontFamily).toContain('Georgia');
  });

  it('omits the treatment from the geometry table, because it has no frame', async () => {
    const plan = await planFixture();
    const handoff = buildDeliveryHandoffPackageV1(plan);
    expect(handoff.elements.map((element) => element.id)).not.toContain('look');
    expect(handoff.elements).toHaveLength(9);
    const hero = handoff.elements[0]!;
    expect(hero.id).toBe('hero-photo');
    expect(hero.widthPx).toBe(400);
  });

  it('writes deterministic JSON with a trailing newline', async () => {
    const handoff = buildDeliveryHandoffPackageV1(await planFixture());
    const a = writeDeliveryTokensJsonV1(handoff);
    const b = writeDeliveryTokensJsonV1(handoff);
    expect(a).toBe(b);
    expect(a.endsWith('\n')).toBe(true);
    const parsed = JSON.parse(a) as Record<string, unknown>;
    expect(parsed.kind).toBe('delivery-handoff-v1');
    expect(parsed.specDigest).toBe(handoff.specDigest);
  });

  it('writes CSS custom properties a developer can paste', async () => {
    const handoff = buildDeliveryHandoffPackageV1(await planFixture());
    const css = writeDeliveryTokensCssV1(handoff);
    expect(css).toContain(':root {');
    expect(css).toContain('--canvas-width: 400px;');
    expect(css).toContain('--color-ink: #1c1d21;');
    expect(css).toContain('--type-body-size: 14px;');
    expect(css).toContain('--type-body-weight: 400;');
    expect(css).toContain('--grid-columns: 6;');
    expect(css.trimEnd().endsWith('}')).toBe(true);
    // The font stack survives whole; requoting its parts would break fallback.
    expect(css).toMatch(/--type-body-family: .*Georgia.*;/u);
  });

  it('exports each step weight at the weight the type scale declares', async () => {
    const handoff = buildDeliveryHandoffPackageV1(await planFixture());
    const css = writeDeliveryTokensCssV1(handoff);
    // The fixture's display step declares 800 and its headline step 700. The
    // headline element's SECOND run carries weightDelta -100, so a token built
    // from the wrong run of that step would export 700 under `display` and
    // nothing here would look unusual — which is the whole hazard.
    expect(css).toContain('--type-display-weight: 800;');
    expect(css).toContain('--type-headline-weight: 700;');
    const display = handoff.type.find((token) => token.id === 'display');
    expect(display?.fontWeight).toBe(800);
  });

  it('states the colour claim in both writers and claims nothing more', async () => {
    const handoff = buildDeliveryHandoffPackageV1(await planFixture());
    expect(handoff.colorProfile).toContain('sRGB IEC61966-2.1');
    expect(writeDeliveryTokensJsonV1(handoff)).toContain('No CMYK conversion');
    expect(writeDeliveryTokensCssV1(handoff)).toContain('No CMYK conversion');
  });

  it('omits the grid block when the design has no grid', async () => {
    const spec = fixtureDesignSpecV2(400, 500);
    spec.grid = null;
    const result = await compileDesignCandidateV2({
      spec, brief: FIXTURE_BRIEF_V2, context: deliveryContextV2(), hasDocumentSource: true,
    });
    if (result.code !== 'compiled') throw new Error('expected a compile');
    const handoff = buildDeliveryHandoffPackageV1(result.plan);
    expect(handoff.grid).toBeNull();
    expect(writeDeliveryTokensCssV1(handoff)).not.toContain('--grid-columns');
  });
});
