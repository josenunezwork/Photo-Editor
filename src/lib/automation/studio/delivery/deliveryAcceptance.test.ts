/**
 * The DT7 acceptance path, end to end: one chosen direction becomes a poster and
 * two social adaptations, each an editable document at its own named size, with
 * one manifest that reports each one's measured findings honestly.
 *
 * This is the program's original vertical slice, which was unreachable by
 * construction before this lane: `publicationKind` admitted one canvas per
 * session, sized to the source and clamped to 2048, and no export format was
 * reachable from Deliver.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Sha256Hex } from '@/lib/automation/core/digest';
import { digestDesignCandidateSpecV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import { buildDeliveryPlanV1 } from './deliveryPlan';
import { buildDeliveryManifestV1, describeDeliveryManifestV1 } from './productionManifest';
import { buildDeliveryPublicationRequestV1 } from './deliveryPublication';
import { planDeliveryExportV1, runDeliveryExportV1 } from './deliveryExport';
import { buildDeliveryHandoffPackageV1, writeDeliveryTokensCssV1 } from './tokensHandoff';
import { writeDeliverySvgV1 } from './svgHandoff';
import { DELIVERABLE_CLASSES_V1, deliverableClassV1, deliverableGeometryV1 } from './deliverableCatalogue';
import { pdfCropMarkOperatorsV1, pdfProductionGeometryV1 } from '@/lib/export/pdfProduction';
import {
  FIXTURE_BRAND_KIT_V2,
  FIXTURE_BRIEF_V2,
  deliveryContextV2,
  deliveryRenderSampleV1,
  parsedFixtureSpecV2,
} from './__fixtures__/deliveryFixtures';

const EVIDENCE = '5'.repeat(64) as Sha256Hex;
const MATRIX = ['poster-a3-proof', 'social-square', 'social-story'] as const;

describe('DT7 acceptance: a poster and two social adaptations', () => {
  it('delivers three editable documents, one manifest, and a handoff package', async () => {
    const spec = parsedFixtureSpecV2(800, 1_000);
    const specDigest = await digestDesignCandidateSpecV2(spec);

    // The person declares how the design should behave when it moves. Two of the
    // ten elements are ruled here; the rest reflow on the default and the
    // deliverables say so.
    const reflow = {
      version: 'design-reflow-spec-v2',
      kind: 'design-reflow-spec-v2',
      specDigest,
      rules: [
        { elementId: 'hero-photo', anchor: 'top-left', growth: 'fill-width', dropBelowAspectBp: null, dropAboveAspectBp: null },
        { elementId: 'caption', anchor: 'bottom-left', growth: 'proportional', dropBelowAspectBp: null, dropAboveAspectBp: 30_000 },
      ],
    };

    const planned = await buildDeliveryPlanV1({
      spec, reflow, classIds: MATRIX,
      brief: FIXTURE_BRIEF_V2, context: deliveryContextV2(), hasDocumentSource: true,
    });
    if (planned.code !== 'planned') throw new Error(`expected a plan, got ${planned.code}`);
    const plan = planned.plan;
    expect(plan.plannedCount).toBe(3);
    expect(plan.refusedCount).toBe(0);
    expect(plan.reflowDigest).toMatch(/^[a-f0-9]{64}$/u);

    // Three DIFFERENT sizes, all from one direction.
    const canvases = plan.entries.map((entry) =>
      entry.outcome.kind === 'planned' ? `${entry.outcome.plan.canvasWidth}x${entry.outcome.plan.canvasHeight}` : 'refused');
    expect(new Set(canvases).size).toBe(3);

    // Each one is an editable document offered through the unchanged path.
    const request = buildDeliveryPublicationRequestV1(plan);
    expect(request.items).toHaveLength(3);
    expect(request.publicationKind).toBe('new-unsaved-editable-tab');
    expect(request.withheld).toEqual([]);
    for (const item of request.items) {
      // Editable: real elements, not a flattened raster.
      expect(item.spec.elements.length).toBeGreaterThan(5);
      expect(item.plan.elements.some((element) => element.kind === 'text')).toBe(true);
    }

    // The manifest measures every deliverable at its own size.
    const renders = new Map(plan.entries.flatMap((entry) => entry.outcome.kind === 'planned'
      ? [[entry.classId, deliveryRenderSampleV1(entry.outcome.plan.canvasWidth, entry.outcome.plan.canvasHeight)] as const]
      : []));
    const manifest = buildDeliveryManifestV1({
      plan, format: 'pdf', evidenceDigest: EVIDENCE, kit: FIXTURE_BRAND_KIT_V2,
      renders: (classId) => renders.get(classId) ?? null,
    });
    expect(manifest.entries).toHaveLength(3);
    expect(manifest.unmeasuredCount).toBe(0);
    expect(manifest.refusedCount).toBe(0);
    for (const entry of manifest.entries) {
      expect(entry.evaluation.kind).toBe('measured');
      if (entry.evaluation.kind !== 'measured') continue;
      expect(entry.evaluation.findings.length).toBeGreaterThan(9);
      expect(entry.evidenceDigest).toBe(EVIDENCE);
      expect(entry.specDigest).not.toBeNull();
    }
    // ...and it is a record, not a certificate: at least one of the three has a
    // real problem at its own size, and the manifest names it.
    expect(manifest.failingCount).toBeGreaterThan(0);
    const lines = describeDeliveryManifestV1(manifest);
    expect(lines).toHaveLength(3);
    expect(lines.some((line) => line.includes('[failing]'))).toBe(true);
    expect(lines.every((line) => line.includes('undeclared-reflow'))).toBe(true);

    // The export queue writes one file per deliverable, under stable names.
    const download = vi.fn();
    const summary = await runDeliveryExportV1(manifest, 'pdf', {
      resolveFile: async (entry) => new File([new Uint8Array([1])], entry.fileName),
      download,
    });
    expect(summary).toMatchObject({ total: 3, succeeded: 3 });
    expect(planDeliveryExportV1(manifest, 'pdf').map((entry) => entry.fileName))
      .toEqual(['poster_a3_proof.pdf', 'social_square.pdf', 'social_story.pdf']);

    // The poster gets real print boxes, on the pixels that were actually rendered.
    const poster = plan.entries[0]!;
    if (poster.outcome.kind !== 'planned') throw new Error('expected a planned poster');
    const geometry = deliverableGeometryV1(deliverableClassV1('poster-a3-proof')!);
    const boxes = pdfProductionGeometryV1({
      mediaWidthPx: poster.outcome.plan.canvasWidth,
      mediaHeightPx: poster.outcome.plan.canvasHeight,
      bleedPx: geometry.bleedPx,
      dpi: poster.deliverableClass.dpi,
      cropMarks: true,
    });
    expect(boxes.trimBox[0]).toBeGreaterThan(boxes.bleedBox[0]);
    expect(boxes.mediaBox[2]).toBeGreaterThan(boxes.bleedBox[2]);

    // A vector handoff of the same deliverable, plus tokens a developer can use.
    const svg = writeDeliverySvgV1(poster.outcome.plan, () => 'data:image/png;base64,AAAA');
    expect(svg.code).toBe('written');
    const handoff = buildDeliveryHandoffPackageV1(poster.outcome.plan);
    expect(handoff.specDigest).toBe(poster.outcome.plan.specDigest);
    expect(writeDeliveryTokensCssV1(handoff)).toContain('--canvas-width: 1431px;');
  });

  it('puts no crop mark on printed artwork for ANY print class in the catalogue', () => {
    // The toy case (a bleed under PDF_CROP_MARK_OFFSET_PT) cannot see this: the
    // trim-relative and bleed-relative constructions agree there. Every print
    // class in the shipped catalogue carries a 3 mm bleed, which is 8.5 pt, and
    // that is where a mark measured from the trim lands 2.5 pt inside the ink.
    const printClasses = DELIVERABLE_CLASSES_V1.filter((entry) => entry.medium === 'print');
    expect(printClasses.length).toBeGreaterThan(0);
    for (const entry of printClasses) {
      const geometry = deliverableGeometryV1(entry);
      expect(geometry.bleedPx).toBeGreaterThan(0);
      const boxes = pdfProductionGeometryV1({
        mediaWidthPx: geometry.mediaWidthPx,
        mediaHeightPx: geometry.mediaHeightPx,
        bleedPx: geometry.bleedPx,
        dpi: entry.dpi,
        cropMarks: true,
      });
      // Nesting, stated rather than assumed: media contains bleed contains trim.
      expect(boxes.mediaBox[0]).toBeLessThanOrEqual(boxes.bleedBox[0]);
      expect(boxes.bleedBox[0]).toBeLessThan(boxes.trimBox[0]);
      expect(boxes.trimBox[2]).toBeLessThan(boxes.bleedBox[2]);
      expect(boxes.bleedBox[2]).toBeLessThanOrEqual(boxes.mediaBox[2]);

      const [bLeft, bBottom, bRight, bTop] = boxes.bleedBox;
      const segments = pdfCropMarkOperatorsV1(boxes)
        .split('\n')
        .filter((line) => line.endsWith(' l S'))
        .map((line) => {
          const n = line.split(' ').filter((token) => /^-?[\d.]+$/u.test(token)).map(Number);
          return { x0: n[0]!, y0: n[1]!, x1: n[2]!, y1: n[3]! };
        });
      expect(segments).toHaveLength(8);
      const intruding = segments.filter((segment) =>
        Math.min(segment.x0, segment.x1) < bRight && Math.max(segment.x0, segment.x1) > bLeft
        && Math.min(segment.y0, segment.y1) < bTop && Math.max(segment.y0, segment.y1) > bBottom);
      expect({ classId: entry.id, intruding: intruding.length }).toEqual({ classId: entry.id, intruding: 0 });
    }
  });

  it('leaves the source design untouched', async () => {
    const spec = parsedFixtureSpecV2(800, 1_000);
    const before = JSON.stringify(spec);
    const digestBefore = await digestDesignCandidateSpecV2(spec);
    const planned = await buildDeliveryPlanV1({
      spec, reflow: null, classIds: MATRIX,
      brief: FIXTURE_BRIEF_V2, context: deliveryContextV2(), hasDocumentSource: true,
    });
    expect(planned.code).toBe('planned');
    expect(JSON.stringify(spec)).toBe(before);
    expect(await digestDesignCandidateSpecV2(spec)).toBe(digestBefore);
  });
});
