import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GeneralImageModelRequest, GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { projectAgyRequest } from '../../generalImageWorker/agyCliProtocol';
import { loadVariant, rebuildFirstTurn, runPlannerReplay, type PlannerBackend } from '../plannerReplay';
import { analyse, asReplayPlanner, counters, relabelSummary, effectiveOpKinds, loadDonorBank, pickInjection, taskFamily, withInjection, type DonorCapture } from './withMemory';

// Synthetic bank only: the pixels are generated here under os.tmpdir().
const W = 96, H = 64;
const GOAL = 'Remove the red dot.';
let root = '';
let bank = '';
let request = null as GeneralImageModelRequest | null;

function syntheticPng(): Uint8Array {
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    const x = i % W, y = Math.floor(i / W);
    const dot = x > 60 && x < 72 && y > 20 && y < 34;
    data[i * 4] = dot ? 200 : 150; data[i * 4 + 1] = dot ? 40 : 140; data[i * 4 + 2] = dot ? 40 : 130; data[i * 4 + 3] = 255;
  }
  return encodeRgba8Png({ width: W, height: H, data });
}

const inpaint = (queryId: string) => ({
  programId: 'p', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
  queries: [{ id: queryId, query: { kind: 'find', noun: 'red dot', count: 'one' } }],
  pre: [{ id: 'l-remove', kind: 'patch', where: { part: queryId }, source: { inpaint: 'lama' }, detail: 'none' }],
  reframe: null, post: [], intent: [{ id: 'i1', layerId: 'l-remove', say: 'Remove the dot.' }], attempts: [],
});
// Production refuses a remembered generative patch: this donor must be skipped.
const generative = {
  ...inpaint('q-gen'),
  pre: [{ id: 'l-gen', kind: 'patch', where: { part: 'q-gen' }, source: { generative: { prompt: 'clean wall' } }, detail: 'none' }],
  intent: [{ id: 'i1', layerId: 'l-gen', say: 'Generate.' }],
};

async function addCapture(id: string, program: unknown, goal = GOAL): Promise<void> {
  const dir = join(bank, 'runs', id);
  await mkdir(join(dir, 'programs'), { recursive: true });
  await writeFile(join(dir, 'source.png'), syntheticPng());
  await writeFile(join(dir, 'programs', '1.json'), JSON.stringify(program));
  await writeFile(join(bank, 'runs', `${id}.json`), JSON.stringify({
    schemaVersion: 1, captureKind: 'live-task', runKey: id, taskId: 'live-task', prompt: goal, sourceSha256: 'b'.repeat(64),
    approvedArea: 'engine-finds-it', workingWidth: W, workingHeight: H, sourceFile: `runs/${id}/source.png`,
    capturedReplay: { programTurnIndex: 1, programs: [{ turnIndex: 1, mode: 'plan', file: `runs/${id}/programs/1.json` }] },
  }));
}

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'with-memory-')));
  bank = join(root, 'bank');
  await mkdir(join(bank, 'runs'), { recursive: true });
  await addCapture('cap-a', inpaint('q-a'));
  await addCapture('cap-b', generative);
  await addCapture('cap-c', inpaint('q-c'));
  await addCapture('cap-x', inpaint('q-x'), 'Remove the blue line.');
  await writeFile(join(bank, 'manifest.json'), JSON.stringify({ captures: ['cap-a', 'cap-b', 'cap-c', 'cap-x'].map(captureId => ({ captureId })) }));
  const rebuilt = await rebuildFirstTurn(bank, 'cap-a', new AbortController().signal);
  if (!rebuilt.ok) throw new Error(rebuilt.reason);
  request = { ...rebuilt.turn.request, routingPolicyId: 'policy-1', maxModelCostMicros: 1000 };
});
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

const promptText = (sent: GeneralImageModelRequest) => projectAgyRequest(sent).promptBlocks.map(block => block.type === 'text' ? block.text : '').join('\n');

describe('withMemory donors', () => {
  it('groups removals by goal and other goals by edit kind', () => {
    expect(taskFamily('Remove the red dot.')).toBe(taskFamily('  remove the RED dot. '));
    expect(taskFamily('Remove the red dot.')).not.toBe(taskFamily('Remove the blue line.'));
    expect(taskFamily('Crop to a square centred on the shoe.')).toBe('crop-square');
    expect(taskFamily('Crop tighter around the backpack, leaving a comfortable margin around it.')).toBe('reframe');
    expect(taskFamily('Put the mug on a clean plain white backdrop.')).toBe('backdrop');
    expect(taskFamily('Neutralise the warm colour cast so the dial looks white.')).toBe('colour-cast');
    expect(taskFamily('Warm the photo up a little.')).toBe('warm');
  });

  it('never donates a capture its own program, skips donors production cannot bind, and stays in the family', async () => {
    const donors = await loadDonorBank(bank);
    expect(donors.map(entry => entry.captureId)).toEqual(['cap-a', 'cap-b', 'cap-c', 'cap-x']);
    const pick = (id: string) => pickInjection(donors, id, `planner-replay-${id}`, donors.find(entry => entry.captureId === id)!.goal, 'b'.repeat(64));
    // cap-a: next in rotation is cap-b (generative, refused by projectRememberedLayerProgram), so cap-c.
    expect(pick('cap-a')?.donorId).toBe('cap-c');
    expect(pick('cap-c')?.donorId).toBe('cap-a');
    expect(pick('cap-b')?.donorId).toBe('cap-c');
    // The only member of its family: no memory, as production sends none.
    expect(pick('cap-x')).toBeNull();
    const only = donors.filter(entry => entry.captureId === 'cap-a');
    expect(pickInjection(only, 'cap-a', 'planner-replay-cap-a', GOAL, 'b'.repeat(64))).toBeNull();
  });

  it('sends the donor in the shape production binds: remembered ids, the auto-people query, remembered-edit info', async () => {
    const donors = await loadDonorBank(bank);
    const injection = pickInjection(donors, 'cap-a', request!.taskId!, GOAL, 'b'.repeat(64))!;
    const program = injection.startingProgram;
    expect(program.programId).toBe(request!.taskId);
    expect(program.sourceSha256).toBe('b'.repeat(64));
    expect(program.pre.map(layer => layer.id)).toEqual(['remembered-layer-1']);
    expect(program.queries.map(entry => [entry.id, entry.query.kind])).toEqual([['remembered-part-1', 'auto-people'], ['remembered-part-2', 'find']]);
    expect(injection.startingProgramInfo).toMatchObject({ templateId: 'remembered-edit', name: 'Remembered edit' });
  });
});

describe('withMemory arm B request', () => {
  it('puts the starting program into the projected plan prompt (arm A has none)', async () => {
    const donors = await loadDonorBank(bank);
    const injection = pickInjection(donors, 'cap-a', request!.taskId!, GOAL, 'b'.repeat(64));
    const armB = withInjection(request!, injection);
    const main = promptText(request!);
    const memory = promptText(armB);
    expect(main).not.toContain('startingProgram');
    expect(memory).toContain('A proven near-match startingProgram from program memory is already bound');
    expect(memory).toContain('remembered-layer-1');
    expect(armB.layerProgram?.mode).toBe('plan');
    expect(withInjection(request!, null)).toBe(request);
  });

  it('runs through plannerReplay --variant: every arm-B call carries memory, arm A never does', async () => {
    process.env.WITH_MEMORY_BANK = bank;
    try {
      const loaded = await loadVariant(resolve(__dirname, 'withMemory.ts'));
      const seen: { memory: boolean }[] = [];
      const diff = { kind: 'layer-program-diff', intent: [], queries: [], upsertPre: [], upsertPost: [], removeLayerIds: [], reframe: null, keepReframe: true, summary: 's' };
      const backend: PlannerBackend = {
        async status() {
          return { provider: 'agy-cli', model: 'gemini-4-hydrogen-low', providerReady: true,
            modelRouting: { policyId: 'policy-1', routine: { model: 'gemini-4-hydrogen-low', maxCostMicrosPerCall: 1000 } } } as unknown as Awaited<ReturnType<PlannerBackend['status']>>;
        },
        async propose(sent: GeneralImageModelRequest) {
          const memory = Boolean(sent.layerProgram?.startingProgram);
          seen.push({ memory });
          return { proposal: diff as unknown as GeneralImageProposal, receipt: { usage: { estimatedCostMicros: 0 } } as never };
        },
      };
      const before = counters.injected;
      const { attempts } = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-c', 'cap-x'], repeats: 1, concurrency: 1, backend, variant: loaded.request });
      // cap-a and cap-c get a donor; cap-x has none (sent unchanged).
      expect(seen.filter(call => call.memory)).toHaveLength(2);
      expect(counters.injected - before).toBe(2);
      // An empty diff keeps the donor: its effective program agrees with the donor on arm B only.
      const donors = await loadDonorBank(bank);
      const analysis = analyse(donors, attempts.map(attempt => ({ ...attempt, signature: attempt.signature ? { ...attempt.signature, opKinds: [...attempt.signature.opKinds], sourceKinds: [...attempt.signature.sourceKinds] } : null })));
      expect(analysis.injected).toBe(2);
      expect(analysis.arms.B.donorAgreement).toBe(1);
      expect(analysis.arms.A.donorAgreement).toBe(0);
      expect(analysis.arms.B.opKinds['patch:inpaint']).toBe(2);
    } finally {
      delete process.env.WITH_MEMORY_BANK;
    }
  });

  it('scores a diff on the program it leaves, a plan as is', () => {
    const donor: DonorCapture = { captureId: 'cap-a', goal: GOAL, family: taskFamily(GOAL), sourceSha256: 'b'.repeat(64), program: inpaint('q-a') };
    const injection = pickInjection([donor, { ...donor, captureId: 'cap-z' }], 'cap-z', 'planner-replay-cap-z', GOAL, 'b'.repeat(64))!;
    const removeAll = { kind: 'layer-program-diff', intent: [], queries: [], upsertPre: [], upsertPost: [], removeLayerIds: ['remembered-layer-1'], reframe: null, keepReframe: true, summary: 's' };
    expect(effectiveOpKinds(removeAll, injection.startingProgram)).toEqual([]);
    expect(effectiveOpKinds({ ...removeAll, removeLayerIds: [] }, injection.startingProgram)).toEqual(['patch:inpaint']);
  });
});

describe('withMemory study planner (claude-cli under the replay identity)', () => {
  it('asReplayPlanner: a claude-cli backend passes runPlannerReplay\'s planner check, keeps its policy id, and relabelSummary names the real planner', async () => {
    let calls = 0;
    const claude: PlannerBackend = {
      async status() {
        return { provider: 'claude-cli', model: 'claude-sonnet-5-5', providerReady: true,
          modelRouting: { policyId: 'claude-policy', plannerProvider: 'claude-cli', plannerAdapterRevision: 'claude-cli-stream-json-v1',
            routine: { model: 'claude-sonnet-5-5', maxCostMicrosPerCall: 1000 } } } as unknown as Awaited<ReturnType<PlannerBackend['status']>>;
      },
      async propose(sent: GeneralImageModelRequest) {
        calls += 1;
        expect(sent.routingPolicyId).toBe('claude-policy');
        const diff = { kind: 'layer-program-diff', intent: [], queries: [], upsertPre: [], upsertPost: [], removeLayerIds: [], reframe: null, keepReframe: true, summary: 's' };
        return { proposal: diff as unknown as GeneralImageProposal, receipt: { usage: { estimatedCostMicros: 0 } } as never };
      },
    };
    // Unwrapped, the replay refuses a non-agy planner before any call.
    await expect(runPlannerReplay({ bank, captureIds: ['cap-a'], repeats: 1, concurrency: 1, backend: claude })).rejects.toThrow(/runs only agy-cli/);
    expect(calls).toBe(0);
    const { summary } = await runPlannerReplay({ bank, captureIds: ['cap-a'], repeats: 1, concurrency: 1, backend: asReplayPlanner(claude), maxSpendMicros: 10_000 });
    expect(calls).toBe(1);
    expect(summary.provider).toBe('agy-cli');
    const labelled = relabelSummary(summary, 'claude-cli', 'claude-sonnet-5-5');
    expect(labelled.provider).toBe('claude-cli');
    expect(labelled.model).toBe('claude-sonnet-5-5');
    expect(labelled.studyPlanner).toMatch(/not the production agy Hydrogen planner/);
  });
});
