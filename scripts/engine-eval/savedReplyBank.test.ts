import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildReplyBank, nodeIo, serializeBank, type BankIo } from './savedReplyBank';

// Synthetic receipts only: every fixture is written here under os.tmpdir().
const planReply = {
  kind: 'layer-program-plan',
  intent: [{ id: 'i1', say: 'Brighten the product.', layerId: 'tone' }],
  queries: [{ id: 'person', query: { kind: 'person-selection', regionKey: 'r1' } }],
  pre: [{ id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } }],
  reframe: null,
  post: [],
  summary: 'SECRET-GOAL-TEXT brighten.',
};
const refusedReply = {
  ...planReply,
  pre: [{ id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'not-an-op', params: {}, opacity: 1 } }],
  summary: 'Refused one.',
};
const diffReply = {
  kind: 'layer-program-diff',
  intent: [{ id: 'i1', say: 'Also brighten.', layerId: 'tone' }],
  queries: [],
  removeLayerIds: ['old'],
  upsertPre: planReply.pre,
  reframe: null,
  keepReframe: true,
  upsertPost: [],
  summary: 'Diff one.',
};
const heldReply = { ...planReply, summary: 'Held-out reply.' };
const critic = {
  findings: [{ layerId: 'tone', primitive: 'seam', about: 'where', result: 'fail', box: null, note: 'Edge shows.', preExisting: false, matchesControl: false }],
};
const entry = (text: string, truncated = false) => ({
  startMs: 1, role: 'planner', route: 'agy', model: 'm', kind: 'layer-program-plan', text, truncated, grades: [],
  request: { mode: 'plan', previews: [{ dataUrl: 'data:image/png;base64,AAAA' }] },
});

let root = '';
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'reply-bank-')));
  await mkdir(join(root, 'run', 'heldout'), { recursive: true });
  await writeFile(join(root, 'run', 'plan.json'), JSON.stringify({ proposal: planReply }));
  await writeFile(join(root, 'run', 'model-outputs.json'), JSON.stringify([
    entry(JSON.stringify({ proposal: planReply })),
    entry(JSON.stringify(planReply).slice(0, 40), true),
    { ...entry(JSON.stringify(critic)), role: 'critic' },
  ]));
  await writeFile(join(root, 'run', 'admission.json'), JSON.stringify({ allowed: false, reasons: ['unknown pick 3'], kind: 'layer-program-plan' }));
  await writeFile(join(root, 'run', 'refused.jsonl'), `${JSON.stringify(refusedReply)}\n${JSON.stringify({ proposal: diffReply })}\n`);
  await writeFile(join(root, 'run', 'heldout', 'other.json'), JSON.stringify(heldReply));
  await writeFile(join(root, 'run', 'preview.png'), Buffer.from([137, 80, 78, 71]));
  await writeFile(join(root, 'run', 'reply.json.gz'), Buffer.from([31, 139]));
});
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

function recordingIo(): { io: BankIo; listed: string[]; read: string[] } {
  const listed: string[] = [];
  const read: string[] = [];
  return {
    listed,
    read,
    io: {
      listDir: async path => { listed.push(path); return nodeIo.listDir(path); },
      readText: async (path, max) => { read.push(path); return nodeIo.readText(path, max); },
    },
  };
}

describe('saved reply bank', () => {
  it('classifies before counting, dedupes wrappers and skips held-out and image paths', async () => {
    const { io, listed, read } = recordingIo();
    const bank = await buildReplyBank(root, io);
    const planners = bank.rows.filter(row => row.class === 'planner');
    expect(planners).toHaveLength(3);
    // Two plan-mode replies (the wrapped copy deduped) plus the diff reply; the held-out reply is absent.
    expect(planners.filter(row => row.kind === 'layer-program-plan')).toHaveLength(2);
    expect(planners.find(row => row.parsed === true && row.kind === 'layer-program-plan')!.seen).toBe(2);
    expect(bank.totals.unique.truncated).toBe(1);
    expect(bank.totals.unique.admission).toBe(1);
    expect(bank.totals.unique.critic).toBe(1);
    expect(bank.planner.refusedByParser).toBe(1);
    expect(bank.totals.wrappers.occurrences).toBe(3);

    const refused = planners.find(row => row.parsed === false)!;
    expect(refused.refusal).toEqual(expect.any(String));
    const admitted = planners.find(row => row.parsed === true && row.kind === 'layer-program-plan')!;
    expect(admitted.admission).toMatchObject({ off: 'admitted', on: 'admitted' });
    expect(admitted.schema).toEqual({ off: true, on: true });
    const diff = planners.find(row => row.kind === 'layer-program-diff')!;
    expect(diff.admission).toMatchObject({ off: 'unknown', on: 'unknown' });
    expect(diff.schema).toEqual({ off: null, on: null });

    const criticRow = bank.rows.find(row => row.class === 'critic')!;
    expect(criticRow).toMatchObject({ parsed: true, findings: 1 });
    expect(bank.rows.find(row => row.class === 'admission')).toMatchObject({ savedAllowed: false, savedReasons: 1 });

    expect(bank.usage.plan!['query.kind']).toMatchObject({ 'person-selection': 2 });
    expect(bank.gaps.query).toContain('auto-people');
    expect(bank.gaps.query).not.toContain('person-selection');
    expect(bank.gaps.adjust).toContain('vignette');
    expect(bank.gaps.adjust).not.toContain('exposure');

    for (const path of read) expect(path).toMatch(/\.(?:json|jsonl|txt)$/u);
    for (const path of [...read, ...listed]) expect(path).not.toMatch(/heldout/u);
    expect(read).toHaveLength(4);
    const text = serializeBank(bank);
    expect(text).not.toContain('SECRET-GOAL-TEXT');
    expect(text).not.toContain('base64');
  });

  it('gives byte-identical output on two runs', async () => {
    const first = serializeBank(await buildReplyBank(root, recordingIo().io));
    const second = serializeBank(await buildReplyBank(root, recordingIo().io));
    expect(second).toBe(first);
  });

  it('refuses photo fixture and .artifacts roots', async () => {
    await expect(buildReplyBank('/x/tests/fixtures/photos/smb', recordingIo().io)).rejects.toThrow(/photo fixture/u);
    await expect(buildReplyBank('/x/.artifacts/run', recordingIo().io)).rejects.toThrow(/\.artifacts/u);
  });
});
