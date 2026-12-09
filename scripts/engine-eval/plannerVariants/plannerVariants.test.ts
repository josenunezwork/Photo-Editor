import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GeneralImageModelRequest, GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { projectAgyRequest, type AgyCliProjectedRequest } from '../../generalImageWorker/agyCliProtocol';
import { armBProjection, loadVariant, rebuildFirstTurn, runPlannerReplay, type PlannerBackend } from '../plannerReplay';
import { NEUTRAL_HINT_REWRITES, neutralizeHints, projection as neutralProjection } from './neutralHints';
import { SHUFFLE_SEED, projection as shuffledProjection, seededPermutation, shuffleOperationsMetadata } from './shuffledOps';

// Synthetic bank only: the pixels are generated here under os.tmpdir().
const W = 96, H = 64;
let root = '';
let bank = '';
let request = null as GeneralImageModelRequest | null;

function syntheticPng(): Uint8Array {
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    const x = i % W, y = Math.floor(i / W);
    const dot = x > 60 && x < 72 && y > 20 && y < 34;
    data[i * 4] = dot ? 200 : y < 32 ? 140 : 170;
    data[i * 4 + 1] = dot ? 40 : y < 32 ? 135 : 160;
    data[i * 4 + 2] = dot ? 40 : y < 32 ? 125 : 150;
    data[i * 4 + 3] = 255;
  }
  return encodeRgba8Png({ width: W, height: H, data });
}

const program = {
  programId: 'p', queries: [{ id: 'q-mark', query: { kind: 'find', noun: 'red dot', count: 'one' } }],
  pre: [{ id: 'l-remove', kind: 'patch', where: { part: 'q-mark' }, source: { inpaint: 'lama' }, detail: 'none' }],
  reframe: null, post: [], attempts: [],
};

async function addCapture(id: string): Promise<void> {
  const dir = join(bank, 'runs', id);
  await mkdir(join(dir, 'programs'), { recursive: true });
  await writeFile(join(dir, 'source.png'), syntheticPng());
  await writeFile(join(dir, 'programs', '1.json'), JSON.stringify(program));
  await writeFile(join(bank, 'runs', `${id}.json`), JSON.stringify({
    schemaVersion: 1, captureKind: 'live-task', runKey: id, taskId: 'live-task', prompt: 'Remove the red dot.',
    approvedArea: 'engine-finds-it', workingWidth: W, workingHeight: H, sourceFile: `runs/${id}/source.png`,
    capturedReplay: { programTurnIndex: 1, programs: [{ turnIndex: 1, mode: 'plan', file: `runs/${id}/programs/1.json` }] },
  }));
}

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'planner-variants-')));
  bank = join(root, 'bank');
  await mkdir(join(bank, 'runs'), { recursive: true });
  await addCapture('cap-a');
  await addCapture('cap-b');
  const rebuilt = await rebuildFirstTurn(bank, 'cap-a', new AbortController().signal);
  if (!rebuilt.ok) throw new Error(rebuilt.reason);
  request = { ...rebuilt.turn.request, routingPolicyId: 'policy-1', maxModelCostMicros: 1000 };
});
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

const texts = (projected: AgyCliProjectedRequest) => projected.promptBlocks.map(block => block.type === 'text' ? block.text : `image:${block.data.length}`);
const changedBlocks = (a: AgyCliProjectedRequest, b: AgyCliProjectedRequest) => texts(a).flatMap((text, at) => text === texts(b)[at] ? [] : [at]);

describe('neutralHints', () => {
  it('rewrites every evaluative Source sentence of a real plan prompt and nothing else', () => {
    const main = projectAgyRequest(request!);
    const variant = neutralProjection(main);
    const changed = changedBlocks(main, variant);
    expect(changed).toHaveLength(1);
    const before = texts(main)[changed[0]!]!;
    const after = texts(variant)[changed[0]!]!;
    for (const [from, to] of NEUTRAL_HINT_REWRITES) {
      expect(before).toContain(from);
      expect(after).not.toContain(from);
      expect(after).toContain(to);
    }
    for (const word of ['Prefer a', 'operation first', 'Reserve generation', 'Generate only if', 'start with']) expect(after).not.toContain(word);
    // The outpaint recipe and the scoping sentence are facts, not preferences: they stay byte-identical.
    expect(after).toContain('Keep the area tight with where and protect unchanged products, people and details with grounded mattes.');
    expect(after).toContain('For outpaint use frame.expand');
    expect(variant.systemAppend).toBe(main.systemAppend);
    expect(variant.stableMetadata).toBe(main.stableMetadata);
  });

  it('refuses a prompt that no longer carries the sentences, instead of replaying main under its name', () => {
    expect(() => neutralizeHints('Compile the request into one LayerProgram.')).toThrow(/exactly once/u);
    const [first] = NEUTRAL_HINT_REWRITES[0]!;
    expect(() => neutralizeHints(`${first} ${first}`)).toThrow(/exactly once/u);
    const main = projectAgyRequest({ ...request!, imageServicesAllowed: false });
    expect(() => neutralProjection(main)).toThrow(/missing/u);
  });
});

describe('shuffledOps', () => {
  it('permutes only the operations menu of a real plan prompt, the same way every time', () => {
    const main = projectAgyRequest(request!);
    const variant = shuffledProjection(main);
    const changed = changedBlocks(main, variant);
    expect(changed).toHaveLength(1);
    const before = JSON.parse(texts(main)[changed[0]!]!) as Record<string, Record<string, unknown>>;
    const after = JSON.parse(texts(variant)[changed[0]!]!) as Record<string, Record<string, unknown>>;
    expect(after).toEqual(before);
    expect(Object.keys(after)).toEqual(Object.keys(before));
    const names = Object.keys(before.operations!);
    expect(names.length).toBeGreaterThan(3);
    expect(Object.keys(after.operations!)).not.toEqual(names);
    expect([...Object.keys(after.operations!)].sort()).toEqual([...names].sort());
    expect(texts(shuffledProjection(main))).toEqual(texts(variant));
    expect(variant.stableMetadata).toBe(texts(variant)[changed[0]!]);
    expect(variant.systemAppend).toBe(main.systemAppend);
  });

  it('draws a seeded permutation that never equals the input order', () => {
    const items = ['a', 'b', 'c', 'd', 'e'];
    expect(seededPermutation(items, SHUFFLE_SEED)).toEqual(seededPermutation(items, SHUFFLE_SEED));
    expect(seededPermutation(items, SHUFFLE_SEED)).not.toEqual(items);
    for (let seed = 0; seed < 50; seed += 1) expect(seededPermutation(['x', 'y'], `s${seed}`)).toEqual(['y', 'x']);
    expect(() => shuffleOperationsMetadata('{"mode":"plan"}')).toThrow(/operations/u);
    expect(() => shuffleOperationsMetadata('{ "operations": {} }')).toThrow(/round-trip/u);
  });
});

describe('non-removal goals', () => {
  // The goalbank study (tone, reframe, backdrop goals) reads a null as "wording/order does not matter": that only
  // holds if both variants still rewrite those prompts instead of throwing or changing nothing.
  const goals = ['Warm up the colours of the photo slightly.', 'Crop to a square centred on the product.', 'Replace the background behind the product with plain white.'];
  it('rewrites the hint sentences and the operations order of tone, reframe and backdrop plan prompts', () => {
    for (const goal of goals) {
      const sent = { ...request!, goal, requirements: [{ id: 'req-1', text: goal, status: 'open' as const }] };
      const main = projectAgyRequest(sent);
      expect(texts(main).some(text => text.includes(goal))).toBe(true);
      const neutral = neutralProjection(main);
      expect(changedBlocks(main, neutral)).toHaveLength(1);
      const after = texts(neutral)[changedBlocks(main, neutral)[0]!]!;
      for (const [from, to] of NEUTRAL_HINT_REWRITES) { expect(after).not.toContain(from); expect(after).toContain(to); }
      const shuffled = shuffledProjection(main);
      expect(changedBlocks(main, shuffled)).toHaveLength(1);
    }
  });
});

describe('plannerReplay --variant wiring', () => {
  it('loads both modules as projection variants and rewrites arm B prompts only', async () => {
    for (const file of ['neutralHints.ts', 'shuffledOps.ts']) {
      const loaded = await loadVariant(resolve(__dirname, file));
      expect(loaded.projection).toBeTypeOf('function');
      const hook = armBProjection(loaded)!;
      const seen: { arm: 'A' | 'B'; changed: boolean }[] = [];
      // A backend that projects as the agy backend does and applies the hook as its projectionVariant option.
      const backend: PlannerBackend = {
        async status() {
          return { provider: 'agy-cli', model: 'gemini-4-hydrogen-low', providerReady: true,
            modelRouting: { policyId: 'policy-1', routine: { model: 'gemini-4-hydrogen-low', maxCostMicrosPerCall: 1000 } } } as unknown as Awaited<ReturnType<PlannerBackend['status']>>;
        },
        async propose(sent: GeneralImageModelRequest) {
          const main = projectAgyRequest(sent);
          const projected = hook(main, sent);
          seen.push({ arm: sent.goal === request!.goal && projected === main ? 'A' : 'B', changed: changedBlocks(main, projected).length > 0 });
          return { proposal: { kind: 'layer-program-plan', intent: [], queries: [], pre: [], reframe: null, post: [], summary: 's' } as unknown as GeneralImageProposal, receipt: { usage: { estimatedCostMicros: 0 } } as never };
        },
      };
      const { summary } = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 2, concurrency: 1, backend, variant: loaded.request });
      expect(summary.variant).toBe(true);
      expect(seen).toHaveLength(8);
      expect(seen.filter(call => call.changed)).toHaveLength(4);
      expect(seen.filter(call => call.arm === 'A' && !call.changed)).toHaveLength(4);
    }
  });

  it('leaves the backend hook unset for a variant without a projection', () => {
    expect(armBProjection(null)).toBeNull();
    expect(armBProjection({ request: sent => sent, projection: null })).toBeNull();
  });
});
