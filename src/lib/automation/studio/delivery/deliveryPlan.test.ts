import { describe, expect, it } from 'vitest';
import {
  DESIGN_SPEC_BUDGETS_V2,
  digestDesignCandidateSpecV2,
  parseDesignCandidateSpecV2,
} from '@/lib/automation/studio/grammar/designSpecV2';
import { STUDIO_PREPARATION_LIMITS_V1 } from '@/lib/automation/studio/preparationLimits';
import { deliverableGeometryV1, deliverableClassV1 } from './deliverableCatalogue';
import { buildDeliveryPlanV1, type DeliveryPlanV1 } from './deliveryPlan';
import {
  FIXTURE_BRIEF_V2,
  deliveryContextV2,
  fixtureDesignSpecV2,
  parsedFixtureSpecV2,
} from './__fixtures__/deliveryFixtures';

const POSTER_AND_TWO_SOCIALS = ['poster-a3-proof', 'social-square', 'social-story'] as const;

async function plan(
  classIds: readonly string[],
  reflow: unknown = null,
  width = 800,
  height = 1_000,
): Promise<DeliveryPlanV1> {
  const result = await buildDeliveryPlanV1({
    spec: parsedFixtureSpecV2(width, height),
    reflow,
    classIds,
    brief: FIXTURE_BRIEF_V2,
    context: deliveryContextV2(),
    hasDocumentSource: true,
  });
  if (result.code !== 'planned') throw new Error(`expected a plan, got ${result.code}`);
  return result.plan;
}

describe('delivery matrix', () => {
  it('produces a poster and two social adaptations from one direction', async () => {
    const built = await plan(POSTER_AND_TWO_SOCIALS);
    expect(built.plannedCount).toBe(3);
    expect(built.refusedCount).toBe(0);
    const sizes = built.entries.map((entry) => entry.outcome.kind === 'planned'
      ? [entry.classId, entry.outcome.plan.canvasWidth, entry.outcome.plan.canvasHeight]
      : [entry.classId, 'refused']);
    expect(sizes).toEqual([
      ['poster-a3-proof', 1_431, 2_012],
      ['social-square', 1_080, 1_080],
      ['social-story', 1_080, 1_920],
    ]);
  });

  it('gives every adaptation the same direction and a DIFFERENT spec digest', async () => {
    const built = await plan(POSTER_AND_TWO_SOCIALS);
    const specs = built.entries.flatMap((entry) => entry.outcome.kind === 'planned' ? [entry.outcome] : []);
    const directions = new Set(specs.map((outcome) => outcome.spec.directionDigest));
    expect(directions.size).toBe(1);
    const digests = new Set(specs.map((outcome) => outcome.plan.specDigest));
    expect(digests.size).toBe(3);
  });

  it('binds the plan to the source specification by digest', async () => {
    const spec = parsedFixtureSpecV2(800, 1_000);
    const built = await plan(['social-square']);
    expect(built.sourceSpecDigest).toBe(await digestDesignCandidateSpecV2(spec));
    expect(built.reflowDigest).toBeNull();
  });

  it('flags a plan built with no reflow record at all', async () => {
    const built = await plan(['social-square']);
    const outcome = built.entries[0]!.outcome;
    expect(outcome.kind).toBe('planned');
    if (outcome.kind !== 'planned') return;
    expect(outcome.flags).toContain('no-reflow-record');
    expect(outcome.flags).toContain('undeclared-reflow');
    expect(outcome.undeclaredElementIds.length).toBeGreaterThan(0);
  });

  it('stops flagging undeclared reflow once every framed element has a rule', async () => {
    const spec = parsedFixtureSpecV2(800, 1_000);
    const specDigest = await digestDesignCandidateSpecV2(spec);
    const rules = spec.elements
      .filter((element) => element.kind !== 'treatment')
      .map((element) => ({
        elementId: element.id,
        anchor: element.kind === 'image' ? 'center' : 'top-left',
        growth: element.kind === 'image' ? 'fill' : 'proportional',
        dropBelowAspectBp: null,
        dropAboveAspectBp: null,
      }));
    const built = await plan(['social-square'], {
      version: 'design-reflow-spec-v2', kind: 'design-reflow-spec-v2', specDigest, rules,
    });
    const outcome = built.entries[0]!.outcome;
    if (outcome.kind !== 'planned') throw new Error('expected a planned deliverable');
    expect(outcome.flags).not.toContain('no-reflow-record');
    expect(outcome.flags).not.toContain('undeclared-reflow');
    expect(built.reflowDigest).toMatch(/^[a-f0-9]{64}$/u);
  });

  it('refuses one over-limit class WITHOUT taking the producible ones down with it', async () => {
    const built = await plan(['poster-a2-300', 'social-square', 'social-story']);
    expect(built.plannedCount).toBe(2);
    expect(built.refusedCount).toBe(1);
    const poster = built.entries[0]!;
    expect(poster.outcome).toMatchObject({ kind: 'refused', code: 'over-preparation-limit' });
    // The refusal still carries the measured overage, so it is actionable.
    expect(poster.producibility.code).toBe('over-edge-limit');
    expect(poster.producibility.maxEdgePx).toBeGreaterThan(poster.producibility.limitEdgePx);
  });

  it('refuses the whole call for invalid input rather than half-answering', async () => {
    const common = {
      spec: parsedFixtureSpecV2(),
      brief: FIXTURE_BRIEF_V2,
      context: deliveryContextV2(),
      hasDocumentSource: true,
      reflow: null,
    };
    expect((await buildDeliveryPlanV1({ ...common, classIds: [] })).code).toBe('no-classes');
    expect((await buildDeliveryPlanV1({ ...common, classIds: ['social-square', 'social-square'] })).code)
      .toBe('duplicate-class');
    expect((await buildDeliveryPlanV1({ ...common, classIds: ['poster-a1'] })).code).toBe('unknown-class');
  });

  it('refuses a reflow record authored against another specification', async () => {
    const result = await buildDeliveryPlanV1({
      spec: parsedFixtureSpecV2(),
      reflow: {
        version: 'design-reflow-spec-v2', kind: 'design-reflow-spec-v2',
        specDigest: '9'.repeat(64), rules: [],
      },
      classIds: ['social-square'],
      brief: FIXTURE_BRIEF_V2,
      context: deliveryContextV2(),
      hasDocumentSource: true,
    });
    expect(result.code).toBe('spec-digest-mismatch');
  });

  it('refuses a malformed reflow record', async () => {
    const result = await buildDeliveryPlanV1({
      spec: parsedFixtureSpecV2(),
      reflow: { version: 'design-reflow-spec-v2', kind: 'design-reflow-spec-v2', specDigest: 'nope', rules: [] },
      classIds: ['social-square'],
      brief: FIXTURE_BRIEF_V2,
      context: deliveryContextV2(),
      hasDocumentSource: true,
    });
    expect(result.code).toBe('invalid-reflow-spec');
  });

  it('compiles each adaptation at the class media size, bleed included', async () => {
    const built = await plan(['poster-a3-proof']);
    const entry = built.entries[0]!;
    const geometry = deliverableGeometryV1(deliverableClassV1('poster-a3-proof')!);
    if (entry.outcome.kind !== 'planned') throw new Error('expected a planned deliverable');
    expect(entry.outcome.plan.canvasWidth).toBe(geometry.mediaWidthPx);
    expect(entry.outcome.plan.canvasHeight).toBe(geometry.mediaHeightPx);
    expect(geometry.bleedPx).toBeGreaterThan(0);
  });

  it('carries the compiler substrate notes through as a flag', async () => {
    const built = await plan(['social-square']);
    const outcome = built.entries[0]!.outcome;
    if (outcome.kind !== 'planned') throw new Error('expected a planned deliverable');
    // The DT1 fixture carries two gradients and a non-centre stroke.
    expect(outcome.plan.substratePending.length).toBeGreaterThan(0);
    expect(outcome.flags).toContain('substrate-pending');
  });

  it('refuses a deliverable over the prepared-byte budget at THAT size, and plans the same design at a smaller one', async () => {
    // The budget is bytes, not pixels: a composition can sit inside the 2048 px
    // edge and the 4.19 Mpx canvas limit and still stack more full-bleed frames
    // than the preparer will allocate. That refusal has to arrive per class,
    // because the identical design is affordable one size down.
    const story = deliverableGeometryV1(deliverableClassV1('social-story')!);
    const bytesPerFullBleedFrame = story.mediaWidthPx * story.mediaHeightPx * 4;
    // Derived, not typed: the count is whatever it takes to clear the shipped
    // budget, so moving the budget or the class moves the test with it instead of
    // leaving a stale magic number that no longer exceeds anything.
    const fullBleedCount = Math.ceil(
      STUDIO_PREPARATION_LIMITS_V1.maxPreparedBytes / bytesPerFullBleedFrame,
    );
    const record = fixtureDesignSpecV2(story.mediaWidthPx, story.mediaHeightPx);
    const elements = record.elements as Record<string, unknown>[];
    // The grammar requires the treatment last, so the stack goes in front of it.
    const treatment = elements.pop()!;
    for (let index = 0; index < fullBleedCount; index += 1) {
      elements.push({
        id: `ballast-${index.toString()}`, kind: 'image', ref: { source: 'document' },
        frame: { x: 0, y: 0, width: 10_000, height: 10_000 },
        fit: 'cover', focalPm: null, radiusPm: 0, opacityBp: 10_000, blend: 'normal',
      });
    }
    elements.push(treatment);
    expect(elements.length).toBeLessThanOrEqual(DESIGN_SPEC_BUDGETS_V2.maxElements);
    const heavy = parseDesignCandidateSpecV2(record);
    if (!heavy) throw new Error('the over-budget fixture no longer parses');

    const result = await buildDeliveryPlanV1({
      spec: heavy,
      reflow: null,
      // Same source aspect as the story, so the full-bleed frames stay full bleed.
      classIds: ['social-story', 'web-banner-leaderboard'],
      brief: FIXTURE_BRIEF_V2,
      context: deliveryContextV2(),
      hasDocumentSource: true,
    });
    if (result.code !== 'planned') throw new Error(`expected a plan, got ${result.code}`);
    const [big, small] = result.plan.entries;
    expect(big!.outcome).toMatchObject({ kind: 'refused', code: 'over-byte-budget' });
    // Refused on BYTES, not on the canvas: the class itself is perfectly producible.
    expect(big!.producibility.code).toBe('producible');
    // The same design, one size down, is affordable — which is what makes the
    // refusal a measurement of this deliverable rather than of the design.
    expect(small!.outcome.kind).toBe('planned');
    expect(result.plan.plannedCount).toBe(1);
    expect(result.plan.refusedCount).toBe(1);
  });

  it('flags an aspect change only when the aspect actually changed', async () => {
    // 800x1000 (8000 bp) to a 1080x1080 square is a real aspect change; the same
    // design taken to a class of its own aspect is not. A flag that is always set
    // and a flag that is never set both satisfy "the flag id exists".
    const changed = await plan(['social-square'], null, 800, 1_000);
    const outcome = changed.entries[0]!.outcome;
    if (outcome.kind !== 'planned') throw new Error('expected a planned deliverable');
    expect(outcome.flags).toContain('aspect-changed');

    // social-story is 1080x1920; authoring at that exact aspect leaves it alone.
    const same = await plan(['social-story'], null, 1_080, 1_920);
    const unchanged = same.entries[0]!.outcome;
    if (unchanged.kind !== 'planned') throw new Error('expected a planned deliverable');
    expect(unchanged.flags).not.toContain('aspect-changed');
  });

  it('reports the two scales per deliverable', async () => {
    const built = await plan(['social-square', 'social-story'], null, 800, 1_000);
    const [square, story] = built.entries;
    if (square?.outcome.kind !== 'planned' || story?.outcome.kind !== 'planned') {
      throw new Error('expected two planned deliverables');
    }
    // 800x1000 -> 1080x1080: contain 1080/1000 = 1.08, min edge 1080/800 = 1.35.
    expect(square.outcome.geometryScaleBp).toBe(10_800);
    expect(square.outcome.typeScaleBp).toBe(13_500);
    // 800x1000 -> 1080x1920: contain and min edge agree at 1.35.
    expect(story.outcome.geometryScaleBp).toBe(13_500);
    expect(story.outcome.typeScaleBp).toBe(13_500);
  });
});
