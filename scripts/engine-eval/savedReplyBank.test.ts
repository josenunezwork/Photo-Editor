import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildReplyBank, captureCensus, nodeIo, serializeBank, type BankIo } from './savedReplyBank';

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
const opReply = {
  ...planReply,
  pre: [
    { id: 'rm', kind: 'patch', where: { pick: 1 }, source: { op: 'remove-mark', params: { left: 1, top: 1, right: 2, bottom: 2 } }, detail: 'none' },
    { id: 'fl', kind: 'patch', where: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' },
  ],
  summary: 'Op reply.',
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
  await writeFile(join(root, 'run', 'ops.json'), JSON.stringify({ proposal: opReply }));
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
    expect(planners).toHaveLength(4);
    // Two plan-mode replies (the wrapped copy deduped) plus the diff reply; the held-out reply is absent.
    expect(planners.filter(row => row.kind === 'layer-program-plan')).toHaveLength(3);
    expect(planners.filter(row => row.parsed === true && row.kind === 'layer-program-plan').map(row => row.seen).sort()).toEqual([1, 2]);
    expect(bank.totals.unique.truncated).toBe(1);
    expect(bank.totals.unique.admission).toBe(1);
    expect(bank.totals.unique.critic).toBe(1);
    expect(bank.planner.refusedByParser).toBe(1);
    expect(bank.totals.wrappers.occurrences).toBe(3);

    const refused = planners.find(row => row.parsed === false)!;
    expect(refused.refusal).toEqual(expect.any(String));
    const admitted = planners.find(row => row.seen === 2)!;
    expect(admitted.admission).toMatchObject({ off: 'admitted', on: 'admitted' });
    expect(admitted.schema).toEqual({ off: true, on: true });
    const diff = planners.find(row => row.kind === 'layer-program-diff')!;
    expect(diff.admission).toMatchObject({ off: 'unknown', on: 'unknown' });
    expect(diff.schema).toEqual({ off: null, on: null });

    const criticRow = bank.rows.find(row => row.class === 'critic')!;
    expect(criticRow).toMatchObject({ parsed: true, findings: 1 });
    expect(bank.rows.find(row => row.class === 'admission')).toMatchObject({ savedAllowed: false, savedReasons: 1 });

    expect(bank.usage.plan!['query.kind']).toMatchObject({ 'person-selection': 3 });
    expect(bank.gaps.query).toContain('auto-people');
    expect(bank.gaps.query).not.toContain('person-selection');
    expect(bank.gaps.adjust).toContain('vignette');
    expect(bank.gaps.adjust).not.toContain('exposure');

    expect(bank.kindUse.op).toEqual({ 'remove-mark': 1 });
    expect(bank.kindUse.sourceKind).toEqual({ 'op:remove-mark': 1, 'fill:match-ring': 1 });
    expect(bank.offered.op).toContain('studio-shadow');
    expect(bank.gaps.op).toContain('studio-shadow');
    expect(bank.gaps.op).not.toContain('remove-mark');
    expect(bank.gaps.sourceKind).toContain('inpaint:lama');
    expect(bank.gaps.sourceKind).toContain('generative');
    expect(bank.gaps.sourceKind).not.toContain('op:remove-mark');
    expect(bank.gaps.sourceKind).not.toContain('fill:match-ring');
    expect(bank.captures).toBeUndefined();

    for (const path of read) expect(path).toMatch(/\.(?:json|jsonl|txt)$/u);
    for (const path of [...read, ...listed]) expect(path).not.toMatch(/heldout/u);
    expect(read).toHaveLength(5);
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

describe('captures census', () => {
  let caps = '';
  beforeAll(async () => {
    caps = await realpath(await mkdtemp(join(tmpdir(), 'reply-captures-')));
    const layer = (id: string, part: string) => ({ id, kind: 'patch', where: { part }, source: { inpaint: 'donor' }, detail: 'none' });
    const q = (id: string, noun: string) => ({ id, query: { kind: 'find', noun, count: 'one' } });
    // Run A: "SECRET-NOUN-ONE" finds nothing (layer l1 skipped and dropped), "found thing" finds a mask.
    await mkdir(join(caps, 'a'), { recursive: true });
    await writeFile(join(caps, 'a', 'programs.json'), JSON.stringify([
      { seconds: 1, layers: [layer('l1', 'q-miss'), layer('l2', 'q-hit')], queries: [q('q-miss', 'SECRET-NOUN-ONE'), q('q-hit', 'found thing')] },
      { seconds: 2, layers: [layer('l2', 'q-hit')], queries: [q('q-miss', 'SECRET-NOUN-ONE'), q('q-hit', 'found thing')] },
    ]));
    await writeFile(join(caps, 'a', 'grounding-evidence.json'), JSON.stringify([
      { index: 0, kind: 'text', text: 'SECRET-NOUN-ONE', box: null, masks: [] },
      { index: 1, kind: 'text', text: 'found thing', box: null, masks: [{ file: 'm.png', area: 5 }] },
      { index: 2, kind: 'Weird Kind!', text: 'SECRET weird kind!', masks: [] },
      { provider: 'p', prompts: ['SECRET-PROMPT'], files: [] },
    ]));
    // Run B: a query with no evidence text of the same wording.
    await mkdir(join(caps, 'b'), { recursive: true });
    await writeFile(join(caps, 'b', 'programs.json'), JSON.stringify([{ layers: [layer('x', 'q-b')], queries: [q('q-b', 'SECRET-NOUN-TWO')] }]));
    // A capture-layout folder records no grounding; a heldout folder is never entered.
    await mkdir(join(caps, 'c', 'programs'), { recursive: true });
    await writeFile(join(caps, 'c', 'source.png'), Buffer.from([1]));
    await writeFile(join(caps, 'c', 'programs', '1.json'), JSON.stringify({
      programId: 'p', intent: [], queries: [q('qq', 'SECRET-NOUN-THREE')], reframe: { kind: 'crop' }, post: [],
      pre: [
        { id: 'a', kind: 'patch', where: { part: 'qq' }, source: { op: 'studio-shadow', params: {} }, detail: 'none' },
        { id: 'b', kind: 'patch', where: { part: 'qq' }, source: { inpaint: 'lama' }, detail: 'none' },
        { id: 'c', kind: 'adjust', where: { part: 'qq' }, node: { type: 'exposure', params: {}, opacity: 1 } },
      ],
    }));
    await mkdir(join(caps, 'heldout'), { recursive: true });
    await writeFile(join(caps, 'heldout', 'programs.json'), JSON.stringify([{ layers: [layer('h', 'q')], queries: [q('q', 'HELD')] }]));
  });
  afterAll(async () => { if (caps) await rm(caps, { recursive: true, force: true }); });

  it('counts zero-mask finds and skipped-grounding layers without leaking text', async () => {
    const { io, listed } = recordingIo();
    const bank = await buildReplyBank(root, io, caps);
    const census = bank.captures!;
    expect(census).toMatchObject({
      runFolders: 2, captureFolders: 1, withPrograms: 2, withEvidence: 1, evidenceEntries: 3, zeroMaskEntries: 2,
      findQueries: 3, findQueriesAllZero: 1, findQueriesNoEvidence: 1, skippedGroundingLayers: 1, skippedAndDropped: 1, layers: 3,
    });
    expect(census.programs).toBe(1);
    expect(census.programUsage['source.op']).toEqual({ 'studio-shadow': 1 });
    expect(census.programUsage['source.kind']).toEqual({ 'op:studio-shadow': 1, 'inpaint:lama': 1 });
    expect(census.programUsage['query.kind']).toEqual({ find: 1 });
    expect(census.programGaps.op).not.toContain('studio-shadow');
    expect(census.programGaps.op).toContain('remove-mark');
    expect(census.programGaps.sourceKind).not.toContain('inpaint:lama');
    expect(census.programGaps.sourceKind).toContain('inpaint:donor');
    expect(census.programGaps.query).not.toContain('find');
    expect(census.programGaps.reframe).not.toContain('crop');
    expect(census.programGaps.adjust).not.toContain('exposure');
    expect(census.zeroMaskByKind).toEqual({ other: 1, text: 1 });
    for (const path of listed) expect(path).not.toMatch(/heldout/u);
    const text = serializeBank(bank);
    for (const secret of ['SECRET', 'found thing', 'HELD']) expect(text).not.toContain(secret);
  });

  it('refuses holdout, heldout, photo and .artifacts capture roots', async () => {
    for (const bad of ['/x/holdout/runs', '/x/heldout', '/x/tests/fixtures/photos/smb', '/x/.artifacts/runs']) {
      await expect(captureCensus(bad, recordingIo().io)).rejects.toThrow();
      await expect(buildReplyBank(root, recordingIo().io, bad)).rejects.toThrow();
    }
  });
});
