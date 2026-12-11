import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImageModelRequest, GeneralImageTaskInput, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';

// Spies on the production path: every decode of a source asset, every runLayerProgramFlow call's working source, and
// the program task the controller builds (for its held-raster hook and to swap the input between runs).
const probe = vi.hoisted(() => ({
  decodes: [] as unknown[],
  flows: [] as { data: Uint8Array; sha: string }[],
  tasks: [] as { heldWorkingSource?: () => unknown }[],
  swapInput: null as ((input: unknown) => unknown) | null,
}));

vi.mock('@/lib/automation/generalImage/pixels', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/pixels')>();
  return {
    ...actual,
    decodeGeneralImagePixels: (pixels: Parameters<typeof actual.decodeGeneralImagePixels>[0]) => {
      // Only decodes made by the program task itself (runLayerProgram); the scene builder decodes once per session.
      const caller = new Error().stack?.split('\n')[2] ?? '';
      if (caller.includes('generalImageProgramTask.ts')) probe.decodes.push(pixels);
      return actual.decodeGeneralImagePixels(pixels);
    },
  };
});

vi.mock('./layerProgramFlow', async importOriginal => {
  const actual = await importOriginal<typeof import('./layerProgramFlow')>();
  return {
    ...actual,
    runLayerProgramFlow: (input: Parameters<typeof actual.runLayerProgramFlow>[0]) => {
      probe.flows.push({ data: input.workingSource.data, sha: input.sourceSha256 });
      return actual.runLayerProgramFlow(input);
    },
  };
});

vi.mock('./generalImageProgramTask', async importOriginal => {
  const actual = await importOriginal<typeof import('./generalImageProgramTask')>();
  return {
    ...actual,
    createGeneralImageProgramTask: ((worker, canvas, options, ports) => {
      let swapped = null as unknown;
      const wrapped = {
        ...ports,
        input: () => (swapped ?? ports.input()) as ReturnType<typeof ports.input>,
        consumePendingDirection: (run: number) => {
          const consumed = ports.consumePendingDirection(run);
          if (consumed && probe.swapInput) swapped = probe.swapInput(ports.input());
          return consumed;
        },
      };
      const task = actual.createGeneralImageProgramTask(worker, canvas, options, wrapped);
      probe.tasks.push(task);
      return task;
    }) as typeof actual.createGeneralImageProgramTask,
  };
});

const { createGeneralImageTaskController } = await import('./generalImageTaskController');

function photo(id: string, shade: number): GeneralImageAsset {
  const width = 48, height = 32;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([shade + (i % 40), 90, 120, 255], i);
  return { id, name: 'Photo', role: 'source', ...encodeGeneralImagePixels(width, height, data)! };
}

/** One Ask task whose first plan turn is held until a direction is sent; every plan turn answers with a question. */
function task(source: GeneralImageAsset) {
  probe.decodes.length = 0; probe.flows.length = 0; probe.tasks.length = 0; probe.swapInput = null;
  let release = null as (() => void) | null;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const plans: GeneralImageModelRequest[] = [];
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
    if (request.role === 'planner' && request.layerProgram) {
      plans.push(request);
      if (plans.length === 1) await hold;
    }
    return generalImageTestTurn(request, { kind: 'question', question: 'Which part should change?', options: [] });
  });
  const binding = { documentId: 'doc', revision: 1, generation: 1 };
  const canvas = { publish: vi.fn(), capture: async () => ({ binding, asset: source, sourceKey: 'source' }) } as unknown as GeneralImageCanvasPort;
  const worker: GeneralImageWorkerPort = {
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  };
  const controller = createGeneralImageTaskController(worker, canvas, {});
  onTestFinished(() => controller.dispose());
  const input = (asset: GeneralImageAsset): GeneralImageTaskInput => ({
    goal: 'Make the photo look clean.', assets: [asset], binding, sharePreviews: false, requireInitialPlan: true,
    sourceKey: 'source', maxImageCostMicros: 0, maxModelCostMicros: 1_200_000,
  });
  return { controller, plans, input, release: () => release!() };
}

// The controller copies the input's assets, so a source decode is matched by its id and bytes, not by object.
const sourceDecodes = (asset: GeneralImageAsset, rgbaBase64 = asset.rgbaBase64) => probe.decodes
  .filter(pixels => (pixels as GeneralImageAsset).id === asset.id && (pixels as GeneralImageAsset).rgbaBase64 === rgbaBase64).length;
const held = () => {
  const hook = probe.tasks.at(-1)!.heldWorkingSource;
  return typeof hook === 'function' ? hook() : 'no hook';
};

/** Runs a task, sends a direction while its first plan turn is out, and waits for the re-run to finish. */
async function runWithDirection(source: GeneralImageAsset, swap?: (input: GeneralImageTaskInput) => GeneralImageTaskInput) {
  const t = task(source);
  if (swap) probe.swapInput = input => swap(input as GeneralImageTaskInput);
  const started = t.controller.start(t.input(source));
  await vi.waitFor(() => expect(t.plans).toHaveLength(1));
  const heldMidRun = held();
  expect(t.controller.steer('Keep the blue panel as it is.')).toMatch(/queued|replaced/);
  t.release();
  await started;
  return { ...t, heldMidRun };
}

describe('a mid-run direction re-runs on the decoded source it already holds', () => {
  it('decodes and hashes the same source once and hands both runs the same raster and sha256', async () => {
    const source = photo('source', 40);
    const t = await runWithDirection(source);
    console.log(`[rerunSource] same source: plans=${t.plans.length} flows=${probe.flows.length} sourceDecodes=${sourceDecodes(source)} sameData=${probe.flows[0]?.data === probe.flows[1]?.data} sameSha=${probe.flows[0]?.sha === probe.flows[1]?.sha} heldAfter=${String(held())}`);
    expect(t.plans).toHaveLength(2);
    expect(probe.flows).toHaveLength(2);
    expect(sourceDecodes(source)).toBe(1);
    expect(probe.flows[1]!.data).toBe(probe.flows[0]!.data);
    expect(probe.flows[1]!.sha).toBe(probe.flows[0]!.sha);
    // Held while the run was in flight, released once it ended.
    expect((t.heldMidRun as { raster: { data: Uint8Array } }).raster.data).toBe(probe.flows[0]!.data);
    expect(held()).toBeNull();
  });
});

describe('any other source decodes fresh', () => {
  it('a re-run on a different source object (a Keep or a restored base) with the same bytes', async () => {
    const source = photo('source', 40);
    const moved: GeneralImageAsset = { ...source, id: 'kept-base' };
    await runWithDirection(source, input => ({ ...input, assets: [moved] }));
    console.log(`[rerunSource] moved base: flows=${probe.flows.length} decodes=${sourceDecodes(source)}+${sourceDecodes(moved)}`);
    expect(probe.flows).toHaveLength(2);
    expect(sourceDecodes(source)).toBe(1);
    expect(sourceDecodes(moved)).toBe(1);
    expect(probe.flows[1]!.data).not.toBe(probe.flows[0]!.data);
    expect(probe.flows[1]!.sha).toBe(probe.flows[0]!.sha);
    expect(held()).toBeNull();
  });

  it('a re-run on a new photo', async () => {
    const source = photo('source', 40);
    const other = photo('other', 80);
    await runWithDirection(source, input => ({ ...input, assets: [other] }));
    expect(probe.flows).toHaveLength(2);
    expect(sourceDecodes(other)).toBe(1);
    expect(probe.flows[1]!.sha).not.toBe(probe.flows[0]!.sha);
  });

  it('a new task on the same source', async () => {
    const source = photo('source', 40);
    const t = task(source);
    t.release();
    await t.controller.start(t.input(source));
    await t.controller.start(t.input(source));
    console.log(`[rerunSource] new task: flows=${probe.flows.length} decodes=${sourceDecodes(source)} held=${String(held())}`);
    expect(probe.flows).toHaveLength(2);
    expect(sourceDecodes(source)).toBe(2);
    expect(probe.flows[1]!.data).not.toBe(probe.flows[0]!.data);
    expect(held()).toBeNull();
  });
});
