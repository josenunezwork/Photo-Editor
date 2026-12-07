import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { runRoleProgramPhoto } from '@/lib/automation/generalImage/catalogueLayerRunner';
import { deriveProgramChecks } from '@/lib/automation/generalImage/measuredVerification';
import { CALIBRATED_PRIMITIVE_CALIBRATION, programLayerKindMap, reviewDraft } from '@/lib/automation/generalImage/reviewContract';
import { buildCatalogueFramingRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createLargeDocumentHost } from '@/test/generalImageNativeCanvasFixture';
import { useEditorStore } from '@/state/editorStore';
import { type GeneralImageWorkerBackend } from './service';
import { size, scene, baseRequest, startService, connect } from './service.layerProgram.process.fixture';

describe('worker HTTP LayerProgram contract', () => {
  it.each([false, true])('checks the production target before the calibrated protect-ring review (wrong pick: %s)', async wrongPick => {
    const width = 200;
    const height = 200;
    const photo = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const inCabinet = x >= 30 && x < 170 && y >= 25 && y < 175;
        const inSticker = x >= 80 && x < 116 && y >= 76 && y < 104;
        const inHandle = x >= 120 && x < 134 && y >= 74 && y < 108;
        const rgb: [number, number, number] = !inCabinet
          ? [250, 250, 250]
          : inSticker
            ? [220, 42, 46]
            : inHandle
              ? [190, 192, 196]
              : [52, 108, 162];
        photo.set([...rgb, 255], (y * width + x) * 4);
      }
    }
    let reviewCount = 0;
    const imageEdit = vi.fn<GeneralImageWorkerBackend['imageEdit']>();
    const { baseUrl, propose } = await startService(async turn => {
      const lp = turn.layerProgram!;
      if (lp.mode === 'plan') {
        const pick = lp.scene.parts.find(part => part.kind === 'product')?.pick ?? lp.scene.parts[0]!.pick!;
        return generalImageTestTurn(turn, {
          kind: 'layer-program-plan',
          intent: [
            wrongPick ? 'Remove the red sticker.' : 'Restore the cabinet finish with same-photo donor material over the marked and worn paint.',
            'Keep the original rectangular outline and the straight panel edges, including where the blue cabinet meets the light background.',
            'Keep the silver handle intact from top to bottom, checking that its edge remains straight and sharply separated from the blue panel.',
            'Preserve the cabinet’s original blue color outside the sticker area, with the same shading and highlights already present in the source.',
            'Where the sticker originally sat, match the surrounding panel so that it reads as one continuous surface at normal viewing size.',
            'Keep the white background unchanged, including along the silhouette and in the open space surrounding the cabinet.',
            'Check the area by the handle and along the sticker outline at native resolution for blur, abrupt seams, or a trace of the red pigment.',
            'Keep the original composition, subject proportions, and image dimensions so this result can sit alongside the source photo.',
            'Keep the existing falloff in brightness across the face of the cabinet, including the slight shading beneath the handle.',
            'Use the donor material at the scale of the existing paint texture so the repaired area has the same fine grain as the rest.',
            'Preserve the shape of the cabinet corners and the light around them so the unchanged cabinet remains recognizable.',
          ].map((say, index) => ({ id: `int-remove-${index}`, say, layerId: 'remove-sticker' })),
          queries: [],
          pre: [{
            id: 'remove-sticker',
            kind: 'patch',
            where: { pick },
            source: { inpaint: 'donor' },
            detail: 'none',
          }],
          reframe: null,
          post: [],
          summary: 'Remove the red sticker with same-photo donor inpainting.',
        });
      }
      if (lp.mode === 'review') {
        const candidateLabels = lp.review?.candidateLabels;
        if (candidateLabels && candidateLabels.length > 0) {
          return generalImageTestTurn(turn, {
            kind: 'layer-program-rank',
            decision: {
              winner: candidateLabels[0]!,
              ranking: [...candidateLabels],
              reason: 'Candidate A best preserves handle edge.',
              defectBox: null,
            },
          });
        }
        reviewCount += 1;
        return generalImageTestTurn(turn, {
          kind: 'layer-program-review',
          findings: reviewCount === 1
            ? [{
                layerId: 'remove-sticker',
                primitive: 'protected-detail',
                about: 'where',
                result: 'fail',
                box: { left: 5800, top: 3500, right: 6900, bottom: 5600 },
                preExisting: false,
                matchesControl: false,
                note: 'Inpaint patch softened the edge of the adjacent silver handle.',
              }]
            : [],
          summary: reviewCount === 1 ? 'Handle rim softening detected.' : 'Clean after local matte protection repair.',
        });
      }
      return generalImageTestTurn(turn, {
        kind: 'layer-program-cannot-meet',
        layerId: 'remove-sticker',
        reason: 'The rim could not be repaired locally.',
        deliverBestDraft: true,
        summary: 'The rim remains visible.',
      });
    }, { imageEdit, status: async () => candidateFixtureStatus });

    const host = createLargeDocumentHost(width, height, photo);
    const capture = (await host.port.capture(new AbortController().signal))!;
    const controller = createGeneralImageTaskController(connect(baseUrl), host.port);
    try {
      await controller.start({
        goal: wrongPick ? 'Remove the red sticker while keeping the silver handle intact.'
          : 'Restore the cabinet finish while keeping the silver handle intact.',
        assets: [capture.asset],
        binding: capture.binding,
        sourceKey: capture.sourceKey,
        sharePreviews: true,
        maxImageCostMicros: 0,
        maxModelCostMicros: 400_000,
      });
      const snap = controller.getSnapshot();
      expect(snap.phase, snap.summary || snap.error || '').toBe('partial');
      expect(snap.imageCostMicros).toBe(0);
      expect(imageEdit).not.toHaveBeenCalled();
      if (wrongPick) {
        expect(reviewCount).toBe(0);
        expect(snap.candidates).toHaveLength(0);
        return;
      }
      expect(reviewCount).toBe(1);
      const turns = propose.mock.calls.map(([req]) => req);
      expect(turns.filter(req => req.layerProgram?.mode === 'plan')).toHaveLength(1);
      expect(turns.filter(req => req.layerProgram?.mode === 'repair')).toHaveLength(1);
      const reviews = turns.filter(req => req.layerProgram?.mode === 'review' && !req.layerProgram.review?.candidateLabels);
      expect(reviews[0]?.layerProgram?.review?.instructions.length).toBeGreaterThan(4_000);
      expect(reviews[0]?.layerProgram?.review?.instructions).toContain('Open checks:');
      expect(reviews[0]?.layerProgram?.review?.instructions).toContain('[remove-sticker / protected-detail]');
      expect(reviews[0]?.layerProgram?.review?.instructions).toContain('Preserve the shape of the cabinet corners');
      expect(snap.layerProgram?.attempts).toEqual(expect.arrayContaining([
        expect.objectContaining({ layerId: 'remove-sticker', rung: 'host:adjust-matte:protect-ring', costMicros: 0 }),
      ]));
      expect(snap.layerProgramVerdict).toMatchObject({ state: 'partial', doubts: [
        expect.objectContaining({ layerId: 'remove-sticker', primitive: 'protected-detail', gating: true }),
      ] });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect((await controller.keep('human')).status).toBe('published');
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    } finally {
      controller.dispose();
      vi.unstubAllGlobals();
      useEditorStore.getState().setDocument(null);
      useEditorStore.setState({ resourceBridge: null });
    }
  });

  it('reviews the rendered role-bound catalogue frame without turning a source flaw into a doubt', async () => {
    const width = 200;
    const height = 160;
    const data = new Uint8Array(width * height * 4);
    const subjectMask = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const product = x >= 45 && x < 145 && y >= 20 && y < 140;
        const scratch = product && x === 70 && y >= 43 && y < 69;
        subjectMask[y * width + x] = product ? 255 : 0;
        data.set(scratch ? [160, 165, 170, 255] : product ? [52, 108, 162, 255] : [255, 255, 255, 255],
          (y * width + x) * 4);
      }
    }
    const source = { width, height, data };
    const template = buildCatalogueFramingRoleProgram({
      name: 'Catalogue frame', width: 220, height: 220, margin: 0.08, background: [255, 255, 255],
      removeCornerMarks: false, shadow: 'remove',
    });
    const rendered = await runRoleProgramPhoto({ photoId: 'cabinet.png', template, source, subjectMask });
    expect(rendered.raster).toMatchObject({ width: 220, height: 220 });
    expect(rendered.verdict).toEqual({ state: 'clean', doubts: [] });
    expect(rendered.providerCalls).toBe(0);

    const checks = deriveProgramChecks(rendered.program);
    const layerIds = [...new Set(checks.map(check => check.layerId))];
    const frameId = checks.find(check => check.kind === 'margins')!.layerId;
    const { baseUrl, propose } = await startService(turn => Promise.resolve(generalImageTestTurn(turn, {
      kind: 'layer-program-review',
      findings: [{
        layerId: frameId, primitive: 'protected-detail', about: 'what', result: 'fail',
        box: { left: 3010, top: 2380, right: 3110, bottom: 4390 },
        preExisting: true, matchesControl: false, note: 'A scratch is visible on the original panel.',
      }],
      summary: 'The original scratch is visible in both photos.',
    })));
    const client = connect(baseUrl);
    try {
      let transportFailure: unknown;
      const verdict = await reviewDraft({ before: source, after: rendered.raster, maxEdge: 220 }, [],
        rendered.program.intent, async payload => {
          const result = await client.propose({
            ...baseRequest,
            assignmentId: 'catalogue-review',
            assignmentAllowanceMicros: 0,
            role: 'critic',
            routing: { route: 'critic', reason: 'critic' },
            goal: 'Frame the cabinet on a square white background.',
            requirements: [{ id: 'req-1', text: 'Frame the cabinet on a square white background.' }],
            remainingExperiments: 0,
            remainingInspections: 0,
            assets: [{ id: 'source', role: 'source', name: 'Cabinet', width, height }],
            layerProgram: {
              mode: 'review', scene: { ...scene, native: { width, height }, working: { width, height },
                subject: { x: 45, y: 20, width: 100, height: 120 }, parts: [], corners: [] },
              refusedRungs: [], review: { allowedLayerIds: layerIds, instructions: payload.instructions },
            },
            previews: [
              renderGeneralImagePreviewFromBytes(width, height, data, 'overview-before', 'source', 220),
              renderGeneralImagePreviewFromBytes(220, 220, rendered.raster.data, 'overview-after', 'candidate', 220),
            ],
          }, new AbortController().signal).catch((error: unknown) => {
            transportFailure = error;
            throw error;
          });
          if (result.proposal.kind !== 'layer-program-review') throw new Error('Expected a review reply');
          return { findings: result.proposal.findings };
        }, {
          calibration: CALIBRATED_PRIMITIVE_CALIBRATION,
          checks,
          layerKinds: programLayerKindMap(rendered.program),
          measuredDoubts: rendered.verdict.doubts,
        });
      expect(transportFailure).toBeUndefined();
      expect(propose).toHaveBeenCalledTimes(1);
      const turn = propose.mock.calls[0]![0];
      expect(turn.layerProgram?.review?.instructions).toContain('The framed subject is cleanly centered');
      expect(turn.previews).toMatchObject([
        { role: 'source', width, height },
        { role: 'candidate', width: 220, height: 220 },
      ]);
      expect(verdict).toEqual({ state: 'clean', doubts: [] });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
