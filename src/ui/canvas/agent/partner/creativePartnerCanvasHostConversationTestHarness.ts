import { expect, type Mock } from 'vitest';
import { creativeAssignmentDraftCropFrameV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { remapImportedDocumentIds } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { createGimpshopArchive, parseGimpshopProject } from '@/lib/project/gimpshop';
import { useEditorStore } from '@/state/editorStore';
import { buildGeometryKeepOperationV1 } from '@/ui/canvas/agent/creativePartnerGeometryAndDenoise';
import { waitForStateUnderLoad as waitForState } from '@/test/waitForUnderLoad';
import { createRealSessionHarness, createTiltedHorizonPixels, cropTopLeftRgba8, productPhoto } from './creativePartnerCanvasHostTestHarness';

export function askConversationHarness() {
  const conversing = async (pixels?: Uint8Array, beforeAdmission?: (h: ReturnType<typeof createRealSessionHarness>) => void, mayRefuse = false) => {
    const h = createRealSessionHarness({ width: 400, height: 300, ...(pixels ? { pixels } : {}) });
    beforeAdmission?.(h);
    const admission = await h.session.admitSource(useEditorStore.getState().document!);
    if (!mayRefuse) expect(admission).toEqual({ code: 'admitted' });
    const view = () => h.session.client.getView();
    const settled = () => waitForState(() => expect(view()).toMatchObject({ execution: 'idle', publicationReview: expect.anything() }));
    const operation = (kind: string) => view().currentDraft!.graph.operations.find(item => item.kind === kind);
    return { h, view, operation, admitted: admission.code === 'admitted',
      say: async (text: string) => {
        expect(h.session.client.dispatch({ type: 'submit', text, context: view().inputContext }).code).toBe('accepted');
        await settled();
      },
      strength: async (percent: number) => {
        expect(h.session.client.dispatch({ type: 'set-strength', percent, context: view().inputContext! }).code).toBe('accepted');
        await settled();
      } };
  };
  /**
   * The photo as it comes back: written to a project file, read, and given new ids, as every open and restore does.
   * `edit` is what the person did by hand after that; `reload: false` starts a new session on the open document instead.
   */
  const reopened = async (from: ReturnType<typeof createRealSessionHarness>, edit?: (h: ReturnType<typeof createRealSessionHarness>) => void, reload = true, mayRefuse = false) => {
    const saved = useEditorStore.getState().document!, base = from.layerStore.get('base')!;
    const packed = async ({ width, height, data }: { width: number; height: number; data: Uint8Array | Uint8ClampedArray }) => {
      const bytes = new Uint8Array(8 + data.length);
      bytes.set(new Uint8Array(new Uint32Array([width, height]).buffer));
      bytes.set(data, 8);
      return bytes;
    };
    const project = await parseGimpshopProject(new File([(await createGimpshopArchive({ document: saved, viewport: useEditorStore.getState().viewport,
      readLayerPixels: () => base, readMaskPixels: from.readMaskPixels, encodePixels: packed })).slice()], 'Photo.gimpshop'));
    const { document, sourceLayerIdByRuntimeId } = remapImportedDocumentIds(project.document);
    return conversing(base.data, h => {
      if (!reload) {
        for (const [id, mask] of from.maskStore) h.maskStore.set(id, { ...mask, data: mask.data.slice() });
        h.layerStore.set(saved.layers[0]!.id, { ...base, data: base.data.slice() });
      } else for (const layer of document.layers) {
        if (!layer.hasMask) { h.layerStore.set(layer.id, { ...base, data: base.data.slice() }); continue; }
        const bytes = project.files[`masks/${sourceLayerIdByRuntimeId.get(layer.id)}.png`]!, [width, height] = new Uint32Array(bytes.slice(0, 8).buffer) as unknown as [number, number];
        h.maskStore.set(layer.id, { width, height, storageMutationGeneration: 1,
          data: Float32Array.from({ length: width * height }, (_, at) => bytes[8 + ((height - 1 - Math.floor(at / width)) * width + at % width) * 4]! / 255) });
      }
      useEditorStore.getState().setDocument(reload ? document : { ...saved, selection: null });
      edit?.(h);
    }, mayRefuse);
  };
  /** An effect whatever its layer holds. */
  const unmarked = ({ asLeft: _asLeft, ...effect }: AdjustmentNode) => effect;
  const nodes = () => useEditorStore.getState().document!.layers.flatMap(layer => layer.effects);
  const horizon = () => createTiltedHorizonPixels(400, 300, 2);

  const layersNow = () => useEditorStore.getState().document!.layers;
  const keepsSaying = async (ask: Awaited<ReturnType<typeof conversing>>, words: string) => {
    await ask.say(words);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
  };

  /** A small repeatable source of chance, so a failing case can be run again by its number. */
  const chance = (seed: number) => {
    let state = seed * 2654435761 >>> 0;
    const next = () => { state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 >>> 0; return (state ^ state >>> 13) >>> 0; };
    return { below: (count: number) => next() % count, pick: <T,>(from: readonly T[]) => from[next() % from.length]! };
  };

  /** Where the totals below are read: the product, and the backdrop or scene in each half. */
  const PLACES = [{ at: [25, 30], product: true, top: true }, { at: [200, 40], product: false, top: true }, { at: [200, 260], product: false, top: false }] as const;
  const totals = (layers: readonly Layer[], masks: ReadonlyMap<string, { width: number; height: number; data: Float32Array }>, type: string, field: string, dx = 0) =>
    PLACES.map(({ at: [x, y] }) => layers.reduce((sum, layer) => {
      const mask = layer.hasMask ? masks.get(layer.id)! : null;
      const sx = mask ? Math.max(0, Math.min(mask.width - 1, x - dx)) : x;
      const covered = mask ? mask.data[(mask.height - 1 - y) * mask.width + sx]! : 1;
      return sum + covered * layer.effects.filter(effect => effect.type === type).reduce((all, effect) => all + ((effect.params as Readonly<Record<string, number>>)[field] ?? 0), 0);
    }, 0));
  // What each request adds to a look, and what asking for less takes off it, the first and the second time. A look that
  // is all the draft holds, with none under it to go on from, is taken back in full by its opposite (`alone`). A kept
  // look changed in place stops at the limit of its effect (`most`).
  const LOOKS: readonly Readonly<{ words: string; type: string; field: string; more: number; step?: number; less: string; off: readonly number[]; alone?: number; most?: number }>[] = [
    { words: 'brighten it', type: 'exposure', field: 'exposure', more: 0.35, less: 'darken it', off: [0.35, 0.35] },
    { words: 'make it warmer', type: 'color-temperature', field: 'temperature', more: 0.48, less: 'make it cooler', off: [0.24, 0.48], alone: 0.48, most: 1 },
    { words: 'add contrast', type: 'brightness-contrast', field: 'contrast', more: 0.15, less: 'less contrast', off: [0.05, 0.05] },
    { words: 'sharpen it', type: 'sharpen', field: 'scale', more: 0.6, step: 0.9, less: 'less sharp', off: [0.3, 0.15] },
  ];
  return { conversing, reopened, unmarked, nodes, horizon, layersNow, keepsSaying, chance, PLACES, totals, LOOKS };
}

export function productDraftHarness(subjectCutout: { compute: Mock }) {
  const { conversing } = askConversationHarness();

  /** An off-centre product on white whose cutout is read from the pixels. */
  const findProduct = () => {
    subjectCutout.compute.mockImplementation(async (image: { width: number; height: number; rgba: Uint8Array }) => ({
      alpha: Uint8Array.from({ length: image.width * image.height }, (_, i) => [0, 1, 2].every(c => image.rgba[i * 4 + c]! < 128) ? 255 : 0), method: 'plain-background' }));
  };
  const shopPhoto = async () => { findProduct(); return conversing(productPhoto(400, 300).pixels); };
  /** The same, with a product large enough for a small listing square and wholly inside a centred square crop. */
  const largePixels = () => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) pixels.set(x >= 80 && x < 200 && y >= 60 && y < 200 ? [60, 65, 75, 255] : [255, 255, 255, 255], (y * 400 + x) * 4);
    return pixels;
  };
  const largeProduct = async () => { findProduct(); return conversing(largePixels()); };

  /** Alpha at a corner, and the product's own first and last solid column and row. */
  const seeThrough = (layer: { width: number; height: number; data: Uint8Array }) => {
    let left = layer.width, right = -1, top = layer.height, bottom = -1;
    for (let y = 0; y < layer.height; y++) for (let x = 0; x < layer.width; x++) {
      const i = (y * layer.width + x) * 4;
      if (layer.data[i + 3]! < 250 || layer.data[i]! > 128) continue;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    return { corners: [0, layer.width - 1, (layer.height - 1) * layer.width, layer.width * layer.height - 1].map(p => layer.data[p * 4 + 3]),
      offCentre: Math.max(Math.abs(left + right + 1 - layer.width), Math.abs(top + bottom + 1 - layer.height)) };
  };

  type Asked = Awaited<ReturnType<typeof shopPhoto>>;
  /** Sends a request and says how Ask answered it: a draft on the photo, or the sentence that says why not. */
  const answered = async (ask: Asked, text: string): Promise<'drafted' | string> => {
    expect(ask.h.session.client.dispatch({ type: 'submit', text, context: ask.view().inputContext }).code).toBe('accepted');
    await waitForState(() => {
      const { execution, publicationReview, refusal } = ask.view();
      expect(execution === 'idle' || execution === 'awaiting-choice').toBe(true);
      expect(refusal !== null || publicationReview !== null).toBe(true);
    });
    return ask.view().refusal === null ? 'drafted' : ask.h.session.subjectBackground!.getFailure!() ?? `no reason given (${ask.view().refusal})`;
  };
  const keepDraft = async (ask: Asked) => expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
  /** What Flatten Image and Continue From This Photo leave: one photo layer holding the picture as it was shown. */
  const flatten = async (ask: Asked) => {
    const document = useEditorStore.getState().document!, shown = ask.h.composite(document);
    ask.h.layerStore.set('flat', shown);
    useEditorStore.getState().setDocument({ ...document, layers: [createRasterLayer({ id: 'flat', name: 'Background', width: shown.width, height: shown.height })], activeLayerId: 'flat' });
    expect(await ask.h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
  };
  /** The share of pixels that differ enough to see. Colors under fully clear pixels are not part of the picture. */
  const farApart = (a: ReturnType<Asked['h']['composite']>, b: ReturnType<Asked['h']['composite']>) => {
    expect([a.width, a.height]).toEqual([b.width, b.height]);
    let far = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      const alpha = [a.data[i + 3]!, b.data[i + 3]!];
      if (Math.abs(alpha[0]! - alpha[1]!) > 24 || Math.max(...alpha) > 24 && [0, 1, 2].some(c => Math.abs(a.data[i + c]! - b.data[i + c]!) * Math.min(...alpha) / 255 > 24)) far++;
    }
    return far / (a.data.length / 4);
  };
  /** The draft as the person sees it: a crop is shown as a frame over the whole photo, and what lies in the frame is kept. */
  const shownDraft = (ask: Asked) => {
    const shown = ask.h.composite(ask.h.shownPreview() ?? useEditorStore.getState().document!), frame = creativeAssignmentDraftCropFrameV1(ask.view().currentDraft!.graph);
    if (!frame) return shown;
    const { x, y, width, height } = buildGeometryKeepOperationV1(shown, frame, null);
    return { width, height, data: cropTopLeftRgba8(shown.data, shown.width, shown.height, x, y, width, height) };
  };
  const cornerPixels = ({ width, height, data }: ReturnType<Asked['h']['composite']>) =>
    [0, width - 1, (height - 1) * width, width * height - 1].map(p => [...data.subarray(p * 4, p * 4 + 4)]);

  return { findProduct, shopPhoto, largePixels, largeProduct, seeThrough, answered, keepDraft, flatten, farApart, shownDraft, cornerPixels };
}
