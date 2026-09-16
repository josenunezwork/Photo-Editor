import { describe, expect, it } from 'vitest';
import type { Sha256Hex } from '@/lib/automation/core/digest';
import { buildDeliveryPlanV1, type DeliveryPlanV1 } from './deliveryPlan';
import {
  DELIVERY_COLOR_PROFILE_CLAIM_V1,
  deliverableClassV1,
  deliverableGeometryV1,
} from './deliverableCatalogue';
import {
  buildDeliveryManifestV1,
  describeDeliveryManifestV1,
  type DeliveryManifestEntryV1,
  type DeliveryManifestV1,
} from './productionManifest';
import { digestDesignCandidateSpecV2, parseDesignCandidateSpecV2, type DesignCandidateSpecV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import {
  FIXTURE_BRAND_KIT_V2,
  FIXTURE_BRIEF_V2,
  deliveryContextV2,
  deliveryRenderSampleV1,
  fixtureDesignSpecV2,
  parsedFixtureSpecV2,
} from './__fixtures__/deliveryFixtures';

const EVIDENCE_DIGEST = '7'.repeat(64) as Sha256Hex;

const BODY_STEP = {
  id: 'body', sizePm: 400, lineHeightBp: 14_000, trackingBp: 0, weight: 400,
  font: { source: 'catalog', id: 'inter' },
} as const;

function bodyRun() {
  return {
    textSource: 'brief-required-copy-1', authoredText: null,
    step: 'body', token: 'ink', weightDelta: 0, italic: false,
  };
}

function textElement(id: string, frame: Record<string, number>) {
  return {
    id, kind: 'text', role: 'body', frame,
    align: 'left', valign: 'top', wrap: 'box', maxLines: null, opacityBp: 10_000,
    runs: [bodyRun()],
  };
}

/** A composition that satisfies every DT7 class check, so status can reach `passing`. */
function cleanSpecV2(): DesignCandidateSpecV2 {
  const base = fixtureDesignSpecV2(1_000, 1_000);
  const spec = parseDesignCandidateSpecV2({
    ...base,
    canvas: { width: 1_000, height: 1_000, artboards: [] },
    grid: null,
    typeScale: { steps: [{ ...BODY_STEP }] },
    elements: [textElement('copy', { x: 1_000, y: 1_000, width: 8_000, height: 8_000 })],
    rationale: { direction: 'A quiet block of copy, well inside the page.', hierarchy: ['copy'], risks: [] },
  });
  if (!spec) throw new Error('clean fixture does not parse');
  return spec;
}

/** One block held to the page edge, one held well inside it. */
function trimSpecV2(): DesignCandidateSpecV2 {
  const base = fixtureDesignSpecV2(1_000, 1_000);
  const spec = parseDesignCandidateSpecV2({
    ...base,
    canvas: { width: 1_000, height: 1_000, artboards: [] },
    grid: null,
    typeScale: { steps: [{ ...BODY_STEP }] },
    elements: [
      textElement('bleeding', { x: 0, y: 0, width: 4_000, height: 2_000 }),
      textElement('inside', { x: 2_000, y: 5_000, width: 4_000, height: 2_000 }),
    ],
    rationale: { direction: 'One block on the edge, one inside.', hierarchy: ['bleeding', 'inside'], risks: [] },
  });
  if (!spec) throw new Error('trim fixture does not parse');
  return spec;
}

async function planFor(spec: DesignCandidateSpecV2, classIds: readonly string[], reflow: unknown = null): Promise<DeliveryPlanV1> {
  const result = await buildDeliveryPlanV1({
    spec,
    reflow,
    classIds,
    brief: FIXTURE_BRIEF_V2,
    context: deliveryContextV2(),
    hasDocumentSource: true,
  });
  if (result.code !== 'planned') throw new Error(`expected a plan, got ${result.code}`);
  return result.plan;
}

async function plan(classIds: readonly string[], width = 800, height = 1_000): Promise<DeliveryPlanV1> {
  return planFor(parsedFixtureSpecV2(width, height), classIds);
}

/** Renders every planned deliverable at exactly its own compiled size. */
function honestRenders(built: DeliveryPlanV1) {
  const byClass = new Map(built.entries.flatMap((entry) => entry.outcome.kind === 'planned'
    ? [[entry.classId, deliveryRenderSampleV1(entry.outcome.plan.canvasWidth, entry.outcome.plan.canvasHeight)] as const]
    : []));
  return (classId: string) => byClass.get(classId as never) ?? null;
}

async function manifest(
  classIds: readonly string[],
  renders: (classId: string) => ReturnType<typeof deliveryRenderSampleV1> | null,
): Promise<DeliveryManifestV1> {
  const built = await plan(classIds);
  return buildDeliveryManifestV1({
    plan: built,
    format: 'pdf',
    evidenceDigest: EVIDENCE_DIGEST,
    kit: FIXTURE_BRAND_KIT_V2,
    renders: renders as never,
  });
}

function entryFor(record: DeliveryManifestV1, classId: string): DeliveryManifestEntryV1 {
  const entry = record.entries.find((candidate) => candidate.classId === classId);
  if (!entry) throw new Error(`no manifest entry for ${classId}`);
  return entry;
}

describe('production manifest', () => {
  it('measures each deliverable at its own size and says which size that was', async () => {
    const built = await plan(['social-square', 'social-story']);
    const record = buildDeliveryManifestV1({
      plan: built, format: 'png', evidenceDigest: EVIDENCE_DIGEST,
      kit: FIXTURE_BRAND_KIT_V2, renders: honestRenders(built) as never,
    });
    const square = entryFor(record, 'social-square');
    const story = entryFor(record, 'social-story');
    expect(square.evaluation.kind).toBe('measured');
    if (square.evaluation.kind !== 'measured') return;
    expect([square.evaluation.renderWidth, square.evaluation.renderHeight]).toEqual([1_080, 1_080]);
    if (story.evaluation.kind !== 'measured') throw new Error('expected a measured story');
    expect([story.evaluation.renderWidth, story.evaluation.renderHeight]).toEqual([1_080, 1_920]);
    expect(square.evaluation.findings.length).toBeGreaterThan(9);
  });

  it('refuses to measure a render of the wrong size instead of reporting the wrong rectangle', async () => {
    // The classic defect this guards: a sample taken from the primary render,
    // handed to an adaptation, producing a clean safe-area reading for a
    // composition whose type is off the page.
    const record = await manifest(['social-story'], () => deliveryRenderSampleV1(1_080, 1_080));
    const story = entryFor(record, 'social-story');
    expect(story.evaluation).toEqual({ kind: 'not-measured', reason: 'render-size-mismatch' });
    expect(story.status).not.toBe('passing');
  });

  it('never reports an unmeasured deliverable as passing', async () => {
    // A composition with nothing wrong with it, and no render supplied. It must
    // land on `unmeasured`, never on `passing`: "we did not look" and "we looked
    // and it was fine" are the two facts this manifest exists to keep apart.
    const built = await planFor(cleanSpecV2(), ['social-square']);
    const record = buildDeliveryManifestV1({
      plan: built, format: 'png', evidenceDigest: EVIDENCE_DIGEST,
      kit: FIXTURE_BRAND_KIT_V2, renders: () => null,
    });
    const square = entryFor(record, 'social-square');
    expect(square.classChecks.every((check) => check.severity === 'pass')).toBe(true);
    expect(square.evaluation).toEqual({ kind: 'not-measured', reason: 'no-render-sample' });
    expect(square.status).toBe('unmeasured');
    expect(record.passingCount).toBe(0);
    expect(record.unmeasuredCount).toBe(1);
  });

  it('reaches `passing` only when something was actually measured', async () => {
    const built = await planFor(cleanSpecV2(), ['social-square']);
    const withRender = buildDeliveryManifestV1({
      plan: built, format: 'png', evidenceDigest: EVIDENCE_DIGEST,
      kit: FIXTURE_BRAND_KIT_V2, renders: honestRenders(built) as never,
    });
    for (const entry of withRender.entries) {
      if (entry.status === 'passing') expect(entry.evaluation.kind).toBe('measured');
    }
    expect(withRender.passingCount + withRender.failingCount).toBe(1);
    expect(withRender.unmeasuredCount).toBe(0);
  });

  it('distinguishes "nothing to measure" from "nothing found"', async () => {
    const record = await manifest(['poster-a2-300'], () => null);
    const poster = entryFor(record, 'poster-a2-300');
    expect(poster.evaluation).toEqual({ kind: 'not-measured', reason: 'deliverable-refused' });
    expect(poster.status).toBe('refused');
    // A refused deliverable has no design to identify, and says so.
    expect(poster.specDigest).toBeNull();
    expect(poster.resolutionDigest).toBeNull();

    // ...but it DOES have a cause, and the record must carry it. Dropping the
    // plan's `code`/`elementId` left a refused row saying only that nothing was
    // measured — a mute entry beside legible ones, in a record whose whole
    // purpose is to be read.
    expect(poster.refusalCode).not.toBeNull();
    expect(poster.status).toBe('refused');
    const line = describeDeliveryManifestV1(record)[0]!;
    expect(line).toContain('[refused]');
    expect(line).toContain(`refused=${poster.refusalCode!}`);
  });

  it('leaves the refusal fields null for a deliverable that was produced', async () => {
    const built = await planFor(cleanSpecV2(), ['social-square']);
    const record = buildDeliveryManifestV1({
      plan: built, format: 'pdf', evidenceDigest: EVIDENCE_DIGEST, kit: FIXTURE_BRAND_KIT_V2,
      renders: honestRenders(built) as never,
    });
    const entry = entryFor(record, 'social-square');
    expect(entry.status).not.toBe('refused');
    expect(entry.refusalCode).toBeNull();
    expect(entry.refusalElementId).toBeNull();
    expect(describeDeliveryManifestV1(record)[0]).not.toContain('refused=');
  });

  it('reports a deliverable that fails its own class check as failing, not as delivered', async () => {
    // The leaderboard is 180 px tall; the fixture's body step is 360 permille of
    // the min edge, which is 6 px there, against a 14 px class minimum.
    const built = await plan(['web-banner-leaderboard']);
    const record = buildDeliveryManifestV1({
      plan: built, format: 'png', evidenceDigest: EVIDENCE_DIGEST,
      kit: FIXTURE_BRAND_KIT_V2, renders: honestRenders(built) as never,
    });
    const banner = entryFor(record, 'web-banner-leaderboard');
    const bodyCheck = banner.classChecks.find((check) => check.check === 'body-type-size');
    expect(bodyCheck).toBeDefined();
    expect(bodyCheck!.severity).not.toBe('pass');
    expect(bodyCheck!.observedBp).toBeLessThan(bodyCheck!.targetLoBp!);
    expect(banner.status).toBe('failing');
    expect(record.failingCount).toBe(1);
    expect(record.passingCount).toBe(0);
  });

  it('measures the body-size target against the class, so the same design passes on a poster', async () => {
    const built = await plan(['poster-a3-proof']);
    const record = buildDeliveryManifestV1({
      plan: built, format: 'pdf', evidenceDigest: EVIDENCE_DIGEST,
      kit: FIXTURE_BRAND_KIT_V2, renders: honestRenders(built) as never,
    });
    const poster = entryFor(record, 'poster-a3-proof');
    const bodyCheck = poster.classChecks.find((check) => check.check === 'body-type-size');
    // 360 permille of a 1431 px min edge is 51 px, well over the 17 px minimum.
    expect(bodyCheck?.severity).toBe('pass');
    expect(bodyCheck!.observedBp).toBeGreaterThan(bodyCheck!.targetLoBp!);
  });

  it('separates a frame that crosses the trim from one that merely sits inside it', async () => {
    const spec = trimSpecV2();
    const specDigest = await digestDesignCandidateSpecV2(spec);
    // `fill` holds the bleeding block to the page edge through the reflow; the
    // other keeps its inset. Without that the reflow would letterbox both and
    // neither would touch the trim, which is the correct behaviour and the wrong
    // test.
    const built = await planFor(spec, ['poster-a3-proof'], {
      version: 'design-reflow-spec-v2', kind: 'design-reflow-spec-v2', specDigest,
      rules: [
        { elementId: 'bleeding', anchor: 'top-left', growth: 'fill', dropBelowAspectBp: null, dropAboveAspectBp: null },
        { elementId: 'inside', anchor: 'center', growth: 'proportional', dropBelowAspectBp: null, dropAboveAspectBp: null },
      ],
    });
    const record = buildDeliveryManifestV1({
      plan: built, format: 'pdf', evidenceDigest: EVIDENCE_DIGEST,
      kit: FIXTURE_BRAND_KIT_V2, renders: () => null,
    });
    const checks = entryFor(record, 'poster-a3-proof').classChecks
      .filter((check) => check.check === 'safe-area');
    const bleeding = checks.find((check) => check.elementId === 'bleeding');
    const inside = checks.find((check) => check.elementId === 'inside');
    expect(bleeding?.severity).toBe('blocker');
    expect(bleeding!.observedBp).toBeGreaterThan(0);
    expect(inside?.severity).toBe('pass');
    expect(inside!.observedBp).toBeLessThanOrEqual(0);
  });

  it('reports no safe-area blocker for the same geometry on a screen class, which has no trim', async () => {
    const spec = trimSpecV2();
    const specDigest = await digestDesignCandidateSpecV2(spec);
    const built = await planFor(spec, ['social-square'], {
      version: 'design-reflow-spec-v2', kind: 'design-reflow-spec-v2', specDigest,
      rules: [
        { elementId: 'bleeding', anchor: 'top-left', growth: 'fill', dropBelowAspectBp: null, dropAboveAspectBp: null },
        { elementId: 'inside', anchor: 'center', growth: 'proportional', dropBelowAspectBp: null, dropAboveAspectBp: null },
      ],
    });
    const record = buildDeliveryManifestV1({
      plan: built, format: 'png', evidenceDigest: EVIDENCE_DIGEST,
      kit: FIXTURE_BRAND_KIT_V2, renders: () => null,
    });
    const bleeding = entryFor(record, 'social-square').classChecks
      .find((check) => check.check === 'safe-area' && check.elementId === 'bleeding');
    // Still outside the safe area — but nothing is cut off, so it is a concern
    // rather than a blocker. A class check that could not tell the two apart
    // would be reporting the class it was given, not the deliverable.
    expect(bleeding?.severity).toBe('concern');
  });

  it('measures the type/geometry divergence and passes it on a pure resize', async () => {
    const square = await manifest(['social-square'], (classId) =>
      classId === 'social-square' ? deliveryRenderSampleV1(1_080, 1_080) : null);
    const divergence = entryFor(square, 'social-square').classChecks
      .find((check) => check.check === 'type-scale-divergence');
    // 800x1000 -> 1080x1080: type 13500 against geometry 10800 is a 25% overrun.
    expect(divergence?.observedBp).toBe(12_500);
    expect(divergence?.severity).toBe('concern');

    const built = await plan(['social-story']);
    const record = buildDeliveryManifestV1({
      plan: built, format: 'png', evidenceDigest: EVIDENCE_DIGEST,
      kit: FIXTURE_BRAND_KIT_V2, renders: honestRenders(built) as never,
    });
    const story = entryFor(record, 'social-story').classChecks
      .find((check) => check.check === 'type-scale-divergence');
    expect(story?.observedBp).toBe(10_000);
    expect(story?.severity).toBe('pass');
  });

  it('records the class geometry, density and colour claim per entry', async () => {
    const record = await manifest(['poster-a3-proof'], () => null);
    const poster = entryFor(record, 'poster-a3-proof');
    const geometry = deliverableGeometryV1(deliverableClassV1('poster-a3-proof')!);
    expect(poster.dpi).toBe(120);
    expect(poster.geometry).toEqual(geometry);
    expect(poster.trimWidthUm).toBe(297_000);
    expect(poster.colorProfile).toBe(DELIVERY_COLOR_PROFILE_CLAIM_V1);
    expect(poster.colorProfile).toContain('No CMYK conversion');
    expect(poster.format).toBe('pdf');
  });

  it('binds each entry to the exact spec, brand kit and evidence it came from', async () => {
    const built = await plan(['social-square']);
    const record = buildDeliveryManifestV1({
      plan: built, format: 'png', evidenceDigest: EVIDENCE_DIGEST,
      kit: FIXTURE_BRAND_KIT_V2, renders: honestRenders(built) as never,
    });
    const square = entryFor(record, 'social-square');
    const outcome = built.entries[0]!.outcome;
    if (outcome.kind !== 'planned') throw new Error('expected a planned deliverable');
    expect(square.specDigest).toBe(outcome.plan.specDigest);
    expect(square.resolutionDigest).toBe(outcome.plan.resolutionDigest);
    expect(square.brandKitDigest).toBe(outcome.spec.brandKitDigest);
    expect(square.evidenceDigest).toBe(EVIDENCE_DIGEST);
    expect(record.sourceSpecDigest).toBe(built.sourceSpecDigest);
    // The entry must name the ADAPTATION, not the design it came from. Recording
    // the source digest per entry would look right in every field above and would
    // bind the manifest's findings to a spec that was never rendered.
    expect(square.specDigest).not.toBe(record.sourceSpecDigest);
    expect(square.specDigest).toBe(await digestDesignCandidateSpecV2(outcome.spec));
  });

  it('gives two deliverables of one design two different spec digests', async () => {
    const built = await plan(['social-square', 'social-story']);
    const record = buildDeliveryManifestV1({
      plan: built, format: 'png', evidenceDigest: EVIDENCE_DIGEST,
      kit: FIXTURE_BRAND_KIT_V2, renders: honestRenders(built) as never,
    });
    const digests = record.entries.map((entry) => entry.specDigest);
    expect(new Set(digests).size).toBe(2);
    // ...while the evidence they were chosen on is the one shared fact.
    expect(new Set(record.entries.map((entry) => entry.evidenceDigest)).size).toBe(1);
  });

  it('counts each entry under exactly one status', async () => {
    const built = await plan(['poster-a2-300', 'social-square', 'web-banner-leaderboard']);
    const renders = honestRenders(built);
    const record = buildDeliveryManifestV1({
      plan: built, format: 'png', evidenceDigest: EVIDENCE_DIGEST,
      kit: FIXTURE_BRAND_KIT_V2, renders: renders as never,
    });
    const total = record.passingCount + record.failingCount + record.unmeasuredCount + record.refusedCount;
    expect(total).toBe(record.entries.length);
    expect(record.refusedCount).toBe(1);
    expect(record.failingCount).toBeGreaterThan(0);
  });

  it('describes every entry, naming the reason when a finding count is absent', async () => {
    const built = await planFor(cleanSpecV2(), ['social-square']);
    const record = buildDeliveryManifestV1({
      plan: built, format: 'pdf', evidenceDigest: EVIDENCE_DIGEST,
      kit: FIXTURE_BRAND_KIT_V2, renders: () => null,
    });
    const lines = describeDeliveryManifestV1(record);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('social-square [unmeasured]');
    expect(lines[0]).toContain('1080 × 1080px @72dpi');
    // "none" would read as a clean bill of health; the line has to say nobody looked.
    expect(lines[0]).not.toContain('findings=none');
    expect(lines[0]).toContain('findings=not-measured (no render of this deliverable was supplied');
    expect(lines[0]).toContain('flags=');
  });

  it('names the failing class checks in the text form rather than hiding them behind a status', async () => {
    const built = await plan(['web-banner-leaderboard']);
    const record = buildDeliveryManifestV1({
      plan: built, format: 'png', evidenceDigest: EVIDENCE_DIGEST,
      kit: FIXTURE_BRAND_KIT_V2, renders: honestRenders(built) as never,
    });
    const line = describeDeliveryManifestV1(record)[0]!;
    expect(line).toContain('[failing]');
    expect(line).toContain('class-checks-failing=');
    expect(line).toContain('body-type-size:');
  });
});

/**
 * The manifest's headline claim, pinned where nothing else can satisfy it.
 *
 * `statusFor` fails a deliverable for either of two independent reasons: a DT7
 * class check, or a DT3 finding. The acceptance matrix's specs all trip a
 * safe-area class check, so every assertion there is satisfied by the class
 * half alone — an adversarial pass proved it by replacing `findingsFail` with
 * `false` and leaving all 148 tests green while a poster silently flipped to
 * `[passing]`.
 *
 * `cleanSpecV2` is the fixture that can tell the two apart: one block well
 * inside the page, so every class check passes and the ONLY thing that can
 * fail it is what the evaluators measured.
 */
describe('a deliverable fails on measured findings alone', () => {
  it('is failing when every class check passes and DT3 is severe', async () => {
    const built = await planFor(cleanSpecV2(), ['social-square']);
    const record = buildDeliveryManifestV1({
      plan: built, format: 'pdf', evidenceDigest: EVIDENCE_DIGEST, kit: FIXTURE_BRAND_KIT_V2,
      renders: honestRenders(built) as never,
    });
    const entry = entryFor(record, 'social-square');

    // The class half is silent: nothing here can account for a failure.
    expect(entry.classChecks.length).toBeGreaterThan(0);
    expect(entry.classChecks.filter((check) => check.severity === 'concern' || check.severity === 'blocker'))
      .toHaveLength(0);

    // The evaluator half is not.
    expect(entry.evaluation.kind).toBe('measured');
    if (entry.evaluation.kind !== 'measured') throw new Error('expected a measured evaluation');
    expect(['concern', 'blocker']).toContain(entry.evaluation.summary.worstSeverity);

    // So the verdict has exactly one possible source, and the manifest says it.
    expect(entry.status).toBe('failing');
    expect(record.failingCount).toBe(1);
    expect(record.passingCount).toBe(0);
    expect(describeDeliveryManifestV1(record)[0]).toContain('[failing]');
  });
});
