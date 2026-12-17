import { describe, expect, it } from 'vitest';
import { parseGeneralImageLayerProgramReply } from '@/lib/automation/generalImage/layerProgramContract';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { rectMatteAlpha } from '@/lib/automation/generalImage/matteExpr';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { runSource } from '@/lib/automation/generalImage/sources/runSource';
import type { GeneralImageAsset, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { bindRecordedToPhotoV1, compileRecordedV1 } from '@/lib/automation/recorded/recordedCompile';
import { buildRecordedStepContextV1, type RecordedContextDocumentV1 } from '@/lib/automation/recorded/recordedStepContext';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';
import { projectRememberedLayerProgram } from './generalImageRememberedProgram';
import * as flow from './layerProgramFlow';

const S = 64;
const RECT = { left: 2500, top: 2500, right: 5000, bottom: 7500 };

const atlas: PartAtlas = {
  workingSize: { width: S, height: S }, nativeSize: { width: S, height: S },
  getMask: () => null, isReliable: () => false, listPicks: () => [], listParts: () => [], getPartMeta: () => null,
};
const document: RecordedContextDocumentV1 = {
  width: S, height: S,
  layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: S, height: S } }],
} as RecordedContextDocumentV1;

const boxed = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'relative-box', of: 'canvas', x0: 0.25, y0: 0.25, x1: 0.5, y1: 0.75 }, status: 'decided',
} as unknown as RecordedStepV1;
const automation: RecordedAutomationV1 = {
  schema: 'recorded-automation-v1', id: 'automation-1', name: 'Test', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps: [boxed],
};

function boundBoxProgram(): LayerProgram {
  const bound = bindRecordedToPhotoV1(compileRecordedV1(automation), {
    sourceSha256: 'b'.repeat(64), atlas, context: buildRecordedStepContextV1(document, null, atlas),
  });
  expect(bound.layerProgram?.pre[0]?.where).toEqual({ rect: RECT });
  return bound.layerProgram!;
}

type Reparse = (candidate: LayerProgram, base: LayerProgram) => LayerProgram | null;
const reparse = (candidate: LayerProgram, base: LayerProgram): LayerProgram | null =>
  ((flow as unknown as { reparseHostLayerProgram?: Reparse }).reparseHostLayerProgram ?? (() => null))(candidate, base);

function scene(): Raster {
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const o = (y * S + x) * 4;
    data[o] = 60 + x; data[o + 1] = 80 + y; data[o + 2] = (x * 3 + y * 5) % 200; data[o + 3] = 255;
  }
  return { width: S, height: S, data };
}

function noopWorker(): GeneralImageWorkerPort {
  const unused = async (): Promise<never> => { throw new Error('Unexpected worker call'); };
  return { status: unused, propose: unused, imageEdit: unused, experiment: unused, cancel: unused };
}

async function run(program: LayerProgram, viaWorker: boolean) {
  const working = scene();
  const asset: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(S, S, working.data)! };
  const sources = viaWorker
    ? createGeneralImageProgramWorkerSources(noopWorker(), {
      source: asset, workingBytes: working.data, nativeSize: { width: S, height: S }, assets: [asset], layerSources: [],
      sceneModel: null, taskId: 'rect-flow', signal: AbortSignal.timeout(60_000),
      dispatchGenerativeSource: async () => { throw new Error('No paid call.'); },
    })
    : runSource;
  const result = await executeLayerProgram({
    program, atlas, target: 'preview', workingSource: working, nativeSource: working,
    cache: createLayerRenderCache(), resolveMatte: flow.adaptResolveMatteForRunner(), runSource: sources,
  });
  return { before: working, after: result.raster };
}

describe('recorded box program through the flow re-parses (rec-rectworker)', () => {
  it('survives the remembered projection and the host re-parse, then runs on the worker with exact pixels', async () => {
    const projected = projectRememberedLayerProgram(boundBoxProgram(), 'task-1', 'Brighten the product');
    expect(projected).not.toBeNull();
    expect(projected!.pre[0]!.where).toEqual({ rect: RECT });
    const repaired = { ...projected!, attempts: [] };
    expect(reparse(repaired, projected!)).not.toBeNull();

    const main = await run(projected!, false);
    const worker = await run(projected!, true);
    expect(Buffer.from(worker.after.data).equals(Buffer.from(main.after.data))).toBe(true);
    const alpha = rectMatteAlpha(RECT, { width: S, height: S }, { x: 0, y: 0, width: S, height: S });
    let inside = 0, outside = 0;
    for (let i = 0; i < S * S; i++) {
      const changed = [0, 1, 2].some(c => worker.after.data[i * 4 + c] !== worker.before.data[i * 4 + c]);
      if (changed && alpha[i] === 0) outside++;
      if (changed && alpha[i] === 255) inside++;
    }
    expect(outside).toBe(0);
    expect(inside).toBe(alpha.filter(a => a === 255).length);
  });

  it('a rect never enters a program whose base carried none (model-authored plans)', () => {
    const projected = projectRememberedLayerProgram(boundBoxProgram(), 'task-1', 'Brighten the product');
    expect(projected).not.toBeNull();
    const rectFree = { ...projected!, pre: [{ ...projected!.pre[0]!, where: { part: 'product' } }] } as LayerProgram;
    expect(reparse(rectFree, rectFree)).not.toBeNull();
    expect(reparse(projected!, rectFree)).toBeNull();
  });

  it('a model reply carrying rect is still refused', () => {
    const plan = (where: unknown) => ({ kind: 'layer-program-plan', intent: [], queries: [], summary: 'Brighten.', reframe: null, post: [],
      pre: [{ id: 'a', kind: 'adjust', where, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } }] });
    expect(parseGeneralImageLayerProgramReply(plan({ part: 'product' }))).not.toBeNull();
    expect(parseGeneralImageLayerProgramReply(plan({ rect: RECT }))).toBeNull();
  });
});
