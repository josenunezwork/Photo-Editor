import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLEAN_PLATE, PAID_CUTOUT, qualityStanding } from '@/lib/run/quality/choice';
import { QUALITY_AGENT_LINE, qualityWordsDigest } from '@/lib/run/quality/words';
import { hash } from '../catalogue/identity';
import { openCleanPlateLedger } from '../catalogue/generatedCleanPlateSpend';
import { openPaidOutlineLedger } from '../catalogue/paidOutlineSpend';
import type { SingleCallPayload, SingleCallReply } from '../engine-eval/imggenCoreFlowPilot';
import { readSpendRecords, spendCallKey, spendRunKey } from '../spendTotal/read';
import { recordSpend } from '../spendTotal/record';
import { askQualityInTerminal, personAtTerminal } from './askInTerminal';
import { folderPlace, qualityChoiceDirectory, saveQualityChoice } from './choiceStore';
import { maySend } from './maySend';
import { cropLines, cropRecord, endedCropRecord, openCropDoor } from './cropDoor';
import { askBeforeSending, openPaidDoor, type AskOptions, type PaidDoorOptions, type PaidReply } from './paidDoor';
import { openFilesUnder } from './openFiles.testFixture';
import { lookForPeople, type PeopleLook } from './peopleBeforeSending';
import { sentPhotos } from './sentPhotos';

let root: string, directory: string, folder: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'quality-')); directory = join(root, 'choices'); folder = join(root, 'photos');
  await mkdir(folder);
});
// A run closes its spending record at its end; here the end is the end of the test.
const ledgers: { close(): Promise<void> }[] = [];
const closing = <T extends { close(): Promise<void> }>(ledger: T): T => { ledgers.push(ledger); return ledger; };
afterEach(async () => {
  for (const ledger of ledgers.splice(0)) await ledger.close();
  const left = openFilesUnder(root);
  await rm(root, { recursive: true, force: true });
  expect(left).toEqual([]);
});

const yes = async (limitMicros = 2_000_000, at = folder) => saveQualityChoice(directory, await folderPlace(at), { quality: 'best', limitMicros });
const no = async (at = folder) => saveQualityChoice(directory, await folderPlace(at), { quality: 'this-mac', limitMicros: 2_000_000 });
const may = async (at = folder, typedLimitMicros?: number) => maySend({ directory, place: await folderPlace(at), use: PAID_CUTOUT, ...(typedLimitMicros === undefined ? {} : { typedLimitMicros }) });

describe('the saved answer', () => {
  it('is no yes until somebody answers, and none for a copied, renamed or remade folder', async () => {
    expect(qualityChoiceDirectory()).toBeNull();
    expect(await may()).toEqual({ ok: false, why: 'nobody-chose' });
    await yes();
    expect(await may()).toMatchObject({ ok: true, by: 'saved', limitMicros: 2_000_000 });
    await writeFile(join(folder, 'later.jpg'), 'x');
    expect(await may()).toMatchObject({ ok: true });
    const file = join(directory, (await readdir(directory))[0]!);
    expect((await stat(file)).mode & 0o077).toBe(0);

    const copy = join(root, 'copy');
    await cp(folder, copy, { recursive: true });
    expect(await may(copy)).toEqual({ ok: false, why: 'nobody-chose' });
    await rename(folder, join(root, 'renamed'));
    expect(await may(join(root, 'renamed'))).toEqual({ ok: false, why: 'nobody-chose' });
    await mkdir(folder);
    expect(await may()).toEqual({ ok: false, why: 'nobody-chose' });
  });

  it('reads a damaged file as "nobody may send" for its own folder only, and a new answer repairs it', async () => {
    const other = join(root, 'other'); await mkdir(other);
    await yes();
    const [file] = await readdir(directory);
    await yes(1_000_000, other);
    await writeFile(join(directory, file!), '{"v":1,"quality":"be');
    expect(await may()).toEqual({ ok: false, why: 'choice-unreadable' });
    // Typed flags may not stand in for it: it may have been a no.
    expect(await may(folder, 500_000)).toEqual({ ok: false, why: 'choice-unreadable' });
    expect(await may(other)).toMatchObject({ ok: true });
    await yes();
    expect(await may()).toMatchObject({ ok: true });
  });

  it('is void when the words, the service or the kind of thing sent change; a no is not', async () => {
    const place = await folderPlace(folder), at = '2026-12-23T12:00:00.000Z';
    const saved = { v: 1, at, place, quality: 'best', service: 'google-gemini', sends: ['whole-photo-1mp'], limitMicros: 2_000_000, words: 'w1' };
    const now = { place, use: PAID_CUTOUT, words: 'w1' };
    expect(qualityStanding(saved, now).standing).toBe('best');
    for (const change of [{ words: 'w0' }, { service: 'someone-else' }, { sends: ['crop'] }]) expect(qualityStanding({ ...saved, ...change }, now).standing).toBe('none');
    expect(qualityStanding({ ...saved, quality: 'this-mac', words: 'w0' }, now).standing).toBe('this-mac');
    for (const broken of [{ v: 2 }, { limitMicros: -1 }, { limitMicros: '2' }, { quality: 'yes' }, { place: null }]) expect(qualityStanding({ ...saved, ...broken }, now).standing).toBe('unreadable');
  });

  it('lets a typed cap lower the limit, never raise it, and never overrule a no', async () => {
    expect(await may(folder, 3_000_000)).toEqual({ ok: true, by: 'typed', limitMicros: 3_000_000 });
    await yes();
    expect(await may(folder, 500_000)).toMatchObject({ ok: true, limitMicros: 500_000 });
    expect(await may(folder, 500_000_000)).toEqual({ ok: false, why: 'above-saved-limit', savedMicros: 2_000_000 });
    await no();
    expect(await may(folder, 500_000)).toMatchObject({ ok: false, why: 'this-mac-only' });
  });
});

describe('the question', () => {
  const ask = async (typed: string, early = '') => {
    const input = new PassThrough(), output = new PassThrough();
    let shown = '';
    output.on('data', chunk => { shown += String(chunk); });
    if (early) input.write(early);
    const answer = askQualityInTerminal({ folder: 'photos', limitMicros: 2_000_000, onePhotoMicros: 135_000, input, output, drainMs: 5 });
    await vi.waitFor(() => expect(shown).toContain('Type yes'));
    input.end(typed);
    return { answer: await answer, shown };
  };

  it('takes only a typed word for a yes: not Return, a number, an amount or keys typed before it was shown', async () => {
    expect((await ask('yes\n')).answer).toEqual({ quality: 'best', limitMicros: 2_000_000 });
    expect((await ask('mac\n')).answer).toEqual({ quality: 'this-mac' });
    for (const typed of ['', '\n\n', '1\n', '2\n', 'y\n', '$5\n']) expect((await ask(typed)).answer, JSON.stringify(typed)).toBeNull();
    expect((await ask('', 'yes\n')).answer).toBeNull();
    expect((await ask('')).shown).toContain(QUALITY_AGENT_LINE);
  });

  it('repeats another limit back, asks twice for a high one, and refuses one no photo fits in', async () => {
    const { answer, shown } = await ask('$5\nyes\n');
    expect(answer).toEqual({ quality: 'best', limitMicros: 5_000_000 });
    expect(shown).toContain('The limit is now $5.00');
    expect((await ask('$500\nyes\n')).answer).toEqual({ quality: 'best', limitMicros: 2_000_000 });
    expect((await ask('$500\n$500\nyes\n')).answer).toEqual({ quality: 'best', limitMicros: 500_000_000 });
    expect((await ask('$0.05\nyes\n')).answer).toEqual({ quality: 'best', limitMicros: 2_000_000 });
  });

  it('takes a coding agent or a build server for nobody, also in a terminal', () => {
    const terminal = [{ isTTY: true }, { isTTY: true }];
    expect(personAtTerminal({}, terminal)).toBe(true);
    expect(personAtTerminal({}, [{ isTTY: true }, {}])).toBe(false);
    for (const name of ['CLAUDECODE', 'AI_AGENT', 'CI']) expect(personAtTerminal({ [name]: '1' }, terminal)).toBe(false);
  });
});

describe('the door', () => {
  const bytes = new TextEncoder().encode('a photo'), sha256 = hash(bytes), HOLD = 100;
  const setup = async (options: Partial<PaidDoorOptions> = {}, look: () => Promise<PeopleLook> = async () => 'clear') => {
    await mkdir(join(root, 'out'), { recursive: true });
    const ledger = closing(await openPaidOutlineLedger(join(root, 'out', 'spend-ledger.jsonl'), 1_000_000, null));
    const send = vi.fn(async () => ({ httpStatus: 200, body: null }));
    const door = openPaidDoor({ directory, place: await folderPlace(folder), use: PAID_CUTOUT, people: { look }, unattended: false, photos: null, record: { folder: join(root, 'out'), shared: null }, send, ...options });
    const go = (photo = bytes, id = hash(photo)) => door({ bytes: photo, sha256: id, body: {} as never, worstCaseMicros: HOLD, ledger });
    return { go, send, ledger };
  };

  it('sends nothing without a yes, with a person or a doubt, or for other bytes than it was told', async () => {
    const without = await setup();
    expect(await without.go()).toEqual({ sent: false, why: 'choice-changed' });
    await yes();
    for (const [look, why] of [['person-or-unsure', 'person-or-unsure'], ['check-failed', 'people-check-failed']] as const) {
      const { go, send, ledger } = await setup({}, async () => look);
      expect(await go()).toEqual({ sent: false, why });
      expect([send.mock.calls.length, ledger.committedMicros()]).toEqual([0, 0]);
    }
    const { go, send } = await setup();
    expect(await go(bytes, 'f'.repeat(64))).toEqual({ sent: false, why: 'source-changed' });
    expect(send).not.toHaveBeenCalled();
    expect(await go()).toMatchObject({ sent: true });
    expect(without.send).not.toHaveBeenCalled();
  });

  it('stops when the answer is taken back while it looks for people', async () => {
    await yes();
    const { go, send, ledger } = await setup({}, async () => { await no(); return 'clear'; });
    expect(await go()).toEqual({ sent: false, why: 'choice-changed' });
    expect([send.mock.calls.length, ledger.committedMicros()]).toEqual([0, 0]);
  });

  it('gives the last of the limit to one photo, also when two ask at once', async () => {
    await yes(HOLD + 50);
    const { go, send } = await setup();
    const answers = await Promise.all([go(), go(new TextEncoder().encode('another'))]);
    expect(answers.map(answer => answer.sent)).toEqual([true, false]);
    expect(answers[1]).toEqual({ sent: false, why: 'spend-cap' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the shared record knows spending that the folder’s own record lost', async () => {
    await yes();
    await mkdir(join(root, 'out'));
    const shared = join(root, 'spending'), run = spendRunKey(join(root, 'out'));
    await recordSpend(join(shared, 'uncapped-spend.jsonl'), { event: 'reserved', tool: 'paid-outline', run, call: spendCallKey('paid-outline', run, sha256, 1, 't'), micros: 70, reservedMicros: 70 });
    const { go, send } = await setup({ record: { folder: join(root, 'out'), shared } });
    expect(await go()).toEqual({ sent: false, why: 'spending-record-missing' });
    expect(send).not.toHaveBeenCalled();
    await mkdir(join(shared, 'image-reservations.json'));
    expect(await (await setup({ record: { folder: join(root, 'out'), shared } })).go()).toEqual({ sent: false, why: 'spending-record-unreadable' });
  });

  it('goes on after a stop between the two spending records, and closes the hold that was left open', async () => {
    await yes();
    const out = join(root, 'out'), shared = join(root, 'spending'), log = join(shared, 'uncapped-spend.jsonl'), path = join(out, 'spend-ledger.jsonl');
    await mkdir(out);
    const stopped = await openPaidOutlineLedger(path, 1_000_000, log);
    await stopped.reserve('earlier', 90); await stopped.settle('earlier', 40, 'actual'); await stopped.close();
    // As if the run was stopped before the charge was shared: the shared record has the hold of 90 and no end.
    const [hold] = (await readFile(log, 'utf8')).split('\n').filter(Boolean);
    await writeFile(log, hold + '\n');
    const ledger = await openPaidOutlineLedger(path, 1_000_000, null), send = vi.fn(async () => ({ httpStatus: 200, body: null }));
    const door = openPaidDoor({ directory, place: await folderPlace(folder), use: PAID_CUTOUT, people: { look: async () => 'clear' }, unattended: false, photos: null, record: { folder: out, shared }, send });
    expect(await door({ bytes, sha256, body: {} as never, worstCaseMicros: HOLD, ledger })).toMatchObject({ sent: true });
    expect((await readSpendRecords(shared, { receipts: false })).calls).toMatchObject([{ reservedMicros: 90, chargedMicros: 40 }]);
    await ledger.close();
  });
});

describe('photos that left before', () => {
  const bytes = new TextEncoder().encode('a photo'), sha256 = hash(bytes);
  const open = async (name: string, options: Partial<PaidDoorOptions> = {}, reply: () => Promise<PaidReply> = async () => ({ httpStatus: 200, body: null })) => {
    const out = join(root, name); await mkdir(out, { recursive: true });
    const ledger = closing(await openPaidOutlineLedger(join(out, 'spend-ledger.jsonl'), 1_000_000, null)), send = vi.fn(reply), photos = sentPhotos(join(root, 'sent'), PAID_CUTOUT.sends);
    const door = openPaidDoor({ directory, place: await folderPlace(folder), use: PAID_CUTOUT, people: { look: async () => 'clear' }, unattended: false, photos, record: { folder: out, shared: null }, send, ...options });
    return { send, photos, go: () => door({ bytes, sha256, body: {} as never, worstCaseMicros: 100, ledger }) };
  };

  it('does not send one again after a call without a clear answer, from no output folder, until the person answers again', async () => {
    await yes();
    expect(await (await open('one', {}, async () => { throw new Error('lost'); })).go()).toEqual({ sent: true, reply: null });
    for (const again of ['one', 'two']) expect(await (await open(again)).go()).toEqual({ sent: false, why: 'no-clear-answer-before' });
    // A typed cap is no answer to the question, and neither is one nobody gave since.
    expect(await (await open('three', { typedLimitMicros: 500_000 })).go()).toEqual({ sent: false, why: 'no-clear-answer-before' });
    await new Promise(resolve => setTimeout(resolve, 5));
    await yes();
    expect(await (await open('four')).go()).toMatchObject({ sent: true });
  });

  it('sends one once without a person: not again after an answer, and to one of two runs at the same moment', async () => {
    await yes();
    const both = await Promise.all([open('one', { unattended: true }), open('two', { unattended: true })]);
    const answers = await Promise.all(both.map(run => run.go()));
    expect(answers.filter(answer => answer.sent)).toHaveLength(1);
    expect(answers).toContainEqual({ sent: false, why: 'sent-before' });
    await both[0]!.photos.answered(sha256, join(root, 'one'));
    expect(await (await open('three', { unattended: true })).go()).toEqual({ sent: false, why: 'sent-before' });
    expect(await (await open('three')).go()).toMatchObject({ sent: true });
    // Without a record of what left before, "only once" cannot be kept.
    expect(await (await open('four', { unattended: true, photos: null })).go()).toEqual({ sent: false, why: 'spending-record-unreadable' });
  });

  it('counts a photo as sent before whichever way it left, whole or as a crop', async () => {
    await yes();
    const [whole, crop] = [PAID_CUTOUT, CLEAN_PLATE].map(use => sentPhotos(join(root, 'sent'), use.sends)) as [ReturnType<typeof sentPhotos>, ReturnType<typeof sentPhotos>];
    await crop.leaving(sha256, 'crops', true);
    await crop.answered(sha256, 'crops');
    const alone = await open('one', { unattended: true });
    expect([await alone.go(), alone.send.mock.calls.length]).toEqual([{ sent: false, why: 'sent-before' }, 0]);
    expect(await whole.leaving(sha256, 'one', true)).toBeNull();
    expect(await readdir(join(root, 'sent'))).toHaveLength(1);
    // A person may still send it, and that takes nothing from the crop's own note.
    expect(await (await open('two')).go()).toMatchObject({ sent: true });
    expect(await crop.read(sha256)).toMatchObject({ state: 'answered' });
    const other = 'a'.repeat(64), both = await Promise.all([whole.leaving(other, 'one', true), crop.leaving(other, 'two', true)]);
    expect(both.filter(Boolean).length).toBeLessThan(2);
  });

  it('tells a run nobody watches that a photo got no clear answer, until the person answers again', async () => {
    await yes();
    await (await open('one', {}, async () => { throw new Error('lost'); })).go();
    expect(await (await open('two', { unattended: true })).go()).toEqual({ sent: false, why: 'no-clear-answer-before' });
    await new Promise(resolve => setTimeout(resolve, 5));
    await yes();
    // The new answer lets a person send it from a terminal, and never a run nobody watches.
    expect(await (await open('three', { unattended: true })).go()).toEqual({ sent: false, why: 'sent-before' });
  });

  it('forgets a call that never left, and takes a damaged note for a call without a clear answer', async () => {
    await yes();
    expect(await (await open('one', { unattended: true }, async () => ({ httpStatus: 0, body: null }))).go()).toMatchObject({ sent: true, reply: { httpStatus: 0 } });
    expect(await readdir(join(root, 'sent'))).toEqual([]);
    expect(await (await open('two', { unattended: true })).go()).toMatchObject({ sent: true });
    const [note] = await readdir(join(root, 'sent'));
    await writeFile(join(root, 'sent', note!), '{"v":1,');
    expect(await (await open('three')).go()).toEqual({ sent: false, why: 'no-clear-answer-before' });
  });
});

describe('crops for a clean plate', () => {
  const PAYLOAD = { provider: 'gemini', imageSize: '1K', model: 'm' } as unknown as SingleCallPayload, ID = 'v2-catalogue-mask-0001';
  const reply: SingleCallReply = { ok: true, chargedMicros: 40_000, costStatus: 'actual' };
  const open = async (options: Partial<AskOptions> = {}, look: PeopleLook = 'clear') => {
    const out = await mkdtemp(join(root, 'out-')), path = join(root, 'original.jpg');
    await writeFile(path, 'a photo');
    const photos = sentPhotos(join(root, 'sent'), CLEAN_PLATE.sends);
    const ask = askBeforeSending({ directory, place: await folderPlace(folder), use: CLEAN_PLATE, unattended: false, people: { look: async () => look }, photos, record: { folder: out, tool: 'clean-plate', shared: null }, ...options });
    const door = openCropDoor({ folder: out, ask, answered: photos.answered }), ledger = closing(await openCleanPlateLedger(join(out, 'spend-ledger.jsonl'), 3_000_000, null));
    const leaves = door.photo({ name: 'a.jpg', path, sha256: hash(await readFile(path)) });
    const next = async (send: () => Promise<SingleCallReply>) => {
      await writeFile(join(root, 'next.jpg'), 'another photo');
      return ledger.generate('v2-catalogue-mask-0002', 100_000, PAYLOAD, send, { leaves: door.photo({ name: 'next.jpg', path: join(root, 'next.jpg'), sha256: hash(Buffer.from('another photo')) }) });
    };
    return { door, ledger, leaves, next, go: (send: () => Promise<SingleCallReply>, attempt: 1 | 2 = 1) => ledger.generate(ID, 100_000, PAYLOAD, send, { attempt, leaves }) };
  };

  it('leave only after a yes that names crops, within its limit and past the people check', async () => {
    const send = vi.fn(async () => reply), place = await folderPlace(folder);
    const none = await open();
    expect([await none.go(send), none.leaves.why]).toEqual([null, 'choice-changed']);
    // A yes to whole photos only, as an answer to other words would be, is no yes to crops.
    await yes();
    expect(qualityStanding({ ...JSON.parse(await readFile(join(directory, (await readdir(directory))[0]!), 'utf8')) as object, sends: ['whole-photo-1mp'] }, { place, use: CLEAN_PLATE, words: await qualityWordsDigest('folder') }).standing).toBe('none');
    await yes(50_000);
    const small = await open();
    expect([await small.go(send), small.leaves.why, small.ledger.snapshot().attempted]).toEqual([null, 'spend-cap', 0]);
    await yes();
    const person = await open({}, 'person-or-unsure');
    expect([await person.go(send), [...person.door.kept]]).toEqual([null, [['a.jpg', 'person-or-unsure']]]);
    expect(send).not.toHaveBeenCalled();
    const good = await open();
    expect(await good.go(send)).toMatchObject({ micros: 40_000 });
    expect(cropRecord({ choice: 'best', line: '' }, good.door, good.ledger.snapshot(), 0)).toMatchObject({ sent: ['a.jpg'], spentMicros: 40_000, kept: {} });
  });

  it.each([
    ['is busy', { ok: false, chargedMicros: 0, costStatus: 'no-charge-reported', errorReason: 'gemini-http-429' }, '(429), so sending stopped', 0],
    ['gives a picture without a price', { ok: true, chargedMicros: 0, costStatus: 'upper-bound' }, 'could not be read', 100_000],
  ] as const)('stop when Google %s, and say so', async (_name, answer, words, micros) => {
    await yes();
    const { door, ledger, go, next } = await open(), send = vi.fn(async () => reply);
    expect(await go(async () => answer)).toMatchObject({ micros });
    expect([await next(send), send.mock.calls.length]).toEqual([null, 0]);
    const record = cropRecord({ choice: 'best', line: '', limitMicros: 2_000_000 }, door, ledger.snapshot(), 1);
    expect(record).toMatchObject({ sent: ['a.jpg'], notTried: 1 });
    expect(cropLines(record).join('\n')).toContain(words);
  });

  const RECORD = { choice: 'best', line: '', limitMicros: 2_000_000 } as const, ALL = ['a.jpg', 'next.jpg', 'c.jpg', 'd.jpg'];

  it('never tell a person to run the same command again, since it needs a new output folder', async () => {
    await yes();
    const said = async (answer: SingleCallReply | Error) => {
      const { door, ledger, go } = await open();
      await go(async () => { if (answer instanceof Error) throw answer; return answer; });
      return cropLines(cropRecord(RECORD, door, ledger.snapshot(), 2)).join('\n');
    };
    const refused = (errorReason: string, fatalBillingOrAuth = true): SingleCallReply => ({ ok: false, chargedMicros: 0, costStatus: 'no-charge-reported', errorReason, fatalBillingOrAuth });
    for (const answer of [refused('missing-gemini-key'), refused('gemini-http-403'), refused('gemini-http-429', false), { ...reply, chargedMicros: 200_000 }]) {
      const text = await said(answer);
      expect(text).toContain('with a new output folder');
      expect(text).not.toMatch(/same command|what is left of the limit/u);
      // What a new folder costs is said wherever something was sent.
      if (!text.includes('nothing was sent')) expect(text).toContain('starts a new limit');
    }
    expect(await said({ ...reply, chargedMicros: 200_000 })).toContain('One photo cost more than expected, so sending stopped.');
  });

  it('count every photo a run that ended early did not try, and say why', async () => {
    const photos = { all: ALL, done: ['a.jpg'] };
    await yes(50_000);
    const small = await open();
    await small.next(async () => reply);
    const limit = endedCropRecord(RECORD, small.door, small.ledger.snapshot(), photos, 'spend-cap');
    expect(limit).toMatchObject({ kept: { 'next.jpg': 'spend-cap' }, overLimit: 2 });
    expect(cropLines(limit).join('\n')).toContain('limit was reached. 3 photos were not sent');

    await yes();
    const changed = await open();
    await changed.go(async () => reply);
    await no();
    await changed.next(async () => reply);
    const back = endedCropRecord(RECORD, changed.door, changed.ledger.snapshot(), photos, 'choice-changed'), text = cropLines(back).join('\n');
    expect(back).toMatchObject({ kept: { 'next.jpg': 'choice-changed' }, notTried: 2 });
    expect(back).not.toHaveProperty('overLimit');
    expect(text).toContain('2 more photos were not tried.');
    expect(text).toContain('The choice was changed during the run.');
    // Who took the yes back is not told how to send the rest.
    expect(text).not.toContain('run it again');

    await yes();
    const refused = await open();
    await refused.go(async () => ({ ok: false, chargedMicros: 0, costStatus: 'no-charge-reported', errorReason: 'gemini-http-403', fatalBillingOrAuth: true }));
    expect(endedCropRecord(RECORD, refused.door, refused.ledger.snapshot(), photos)).toMatchObject({ notTried: 3 });

    // The pilot's last call stopped the folder, so the continuation finds a record that lets nothing out.
    const earlier = endedCropRecord(RECORD, (await open()).door, refused.ledger.snapshot(), { all: ALL, done: [] });
    expect(cropLines(earlier)).toContain('An earlier call of this output folder stopped its sending.');
    expect(endedCropRecord(RECORD, refused.door, refused.ledger.snapshot(), { all: ['a.jpg'], done: ['a.jpg'] })).not.toHaveProperty('notTried');
  });

  it('say when Google rejected the request or its answer could not be used, and not when a second try gave a picture', async () => {
    await yes();
    const LINE = 'Google’s answer for 1 photo could not be used.', empty: SingleCallReply = { ...reply, ok: false, errorReason: 'gemini-invalid-envelope', errorClass: 'invalid-envelope', finishReason: 'NO_IMAGE' };
    const lines = ({ door, ledger }: Awaited<ReturnType<typeof open>>) => cropLines(cropRecord(RECORD, door, ledger.snapshot(), 0));
    const rejected = await open();
    await rejected.go(async () => ({ ok: false, chargedMicros: 0, costStatus: 'no-charge-reported', errorReason: 'gemini-http-400' }));
    expect(lines(rejected)).toContain(LINE);
    const twice = await open();
    await twice.go(async () => empty);
    expect(lines(twice)).toContain(LINE);
    expect(await twice.go(async () => reply, 2)).not.toBeNull();
    expect(lines(twice)).not.toContain(LINE);
    // The picture came, and did not fit the photo.
    twice.leaves.unusable();
    expect(lines(twice)).toContain(LINE);
    // A refused account has its own line, as in a release.
    const account = await open();
    await account.go(async () => ({ ok: false, chargedMicros: 0, costStatus: 'no-charge-reported', errorReason: 'gemini-http-403', fatalBillingOrAuth: true }));
    expect(lines(account)).not.toContain(LINE);
  });

  it('count as sent only when they left, and stop after a call without a clear answer', async () => {
    await yes();
    const noKey = await open();
    await noKey.go(async () => { throw Object.assign(new Error('ended'), { code: 1, stderr: 'no key' }); });
    expect([noKey.door.sent.size, noKey.ledger.snapshot().settledMicros]).toEqual([0, 0]);
    expect(await readdir(join(root, 'sent'))).toEqual([]);
    const lost = await open(), send = vi.fn(async () => reply);
    await lost.go(async () => { throw new Error('socket'); });
    expect([lost.door.sent.size, lost.door.unclearMicros()]).toEqual([1, 100_000]);
    const next = await open();
    expect([await next.go(send), next.leaves.why]).toEqual([null, 'no-clear-answer-before']);
    expect(send).not.toHaveBeenCalled();
  });
});

it('keeps a photo here for any sign of a person, a hand or an animal, and only then asks the second model', async () => {
  const source = { width: 4, height: 4, rgba: new Uint8Array(64).fill(255) };
  const answers = (seen: string | null, detectedCount = 1) => vi.fn(async (request: { text?: string }) => ({ masks: request.text === seen ? [{}] : [], detectedCount: request.text === seen ? detectedCount : 0 }));
  const look = (mask: Uint8Array | null, segment: ReturnType<typeof answers>) => lookForPeople(source, { segmentPeople: async () => mask, segmenter: { segment: segment as never } });
  const silent = answers(null);
  expect(await look(null, silent)).toBe('clear');
  expect(silent.mock.calls.map(([request]) => request.text)).toEqual(['person', 'hand', 'face', 'animal']);
  expect(await look(Uint8Array.from({ length: 16 }, (_, i) => i === 7 ? 1 : 0), answers(null))).toBe('person-or-unsure');
  for (const seen of ['person', 'hand', 'face', 'animal']) expect(await look(null, answers(seen))).toBe('person-or-unsure');
  await expect(look(null, vi.fn(async () => { throw new Error('timeout'); }) as never)).rejects.toThrow('timeout');
});
