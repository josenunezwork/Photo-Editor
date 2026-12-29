import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QUALITY_BEFORE, QUALITY_REFUSED } from '@/lib/run/quality/words';
import type { PeopleLook } from '../quality/peopleBeforeSending';
import type { ChoosePorts } from '../quality/choose';
import { folderPlace, saveQualityChoice } from '../quality/choiceStore';
import { classCascadeSending } from './classCascadePaid';
import { NANO_BANANA_3_OUTLINE_PRICING } from './paidOutlineSpend';
import { parseReleaseArgs, planCatalogueRelease, releaseSummaryText, runCatalogueRelease, type ReleaseOptions } from './release';
import { drawnRelease, drawnSecondOutline } from './releaseOutline.testFixture';
import { recordReleaseDecisions } from './releaseDecisions';
import { chooseReleaseQuality, photosThatStay, plannedReleaseQuality, releaseQualityLines, runReleaseOutlines } from './releaseQuality';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
const RESERVE = NANO_BANANA_3_OUTLINE_PRICING.reserve('gemini-nano-banana-3')!;

/** A release of drawn photos on a computer where a person sits at the terminal, nothing is missing, and Google is a stand-in. */
async function world(photos: readonly string[]) {
  const release = await drawnRelease(photos); roots.push(release.root);
  const directory = join(release.root, 'choices'), said: string[] = [];
  const ask = vi.fn<ChoosePorts['ask']>(async (_folder, limitMicros) => ({ quality: 'best', limitMicros }));
  const ports = { directory, person: () => true, missing: async () => null, ask, log: line => { said.push(line); } } satisfies ChoosePorts;
  const people = { look: vi.fn(async (): Promise<PeopleLook> => 'clear'), close: async () => undefined };
  const run = async (options: Partial<ReleaseOptions> = {}, other: Partial<ChoosePorts> = {}) => {
    release.provider.sent.length = said.length = 0;
    return start(options, other);
  };
  const start = async (options: Partial<ReleaseOptions> = {}, other: Partial<ChoosePorts> = {}) => {
    const all = { input: release.input, out: release.out, ...options };
    const quality = await chooseReleaseQuality(all, { ...ports, ...other });
    return runCatalogueRelease({ ...all, quality, recursive: false }, { ...release.ports, secondOutlines: async () => [second.model],
      outline: asked => runReleaseOutlines(asked, { people, send: body => google.send(body), shared: null, sentPhotos: join(release.root, 'sent') }) });
  };
  const google = { send: release.provider.send }, second = { model: drawnSecondOutline([]).model };
  return { ...release, sent: release.provider.sent, directory, ports, ask, people, run, start, said, google, second };
}

it('sends nothing before the first yes, asks once, and then sends only within the limit', async () => {
  const { run, ask, sent, said } = await world(['a.png', 'b.png']);
  expect(await run({}, { person: () => false })).toMatchObject({ localOnly: true, providerRequests: 0, quality: { choice: 'this-mac', line: QUALITY_BEFORE.nobodyChose } });
  await run({}, { ask: async () => null });
  await run({}, { missing: async () => 'people-check' });
  expect([sent, ask.mock.calls.length]).toEqual([[], 0]);

  const report = await run({}, { ask: async () => ({ quality: 'best', limitMicros: RESERVE + 10 }) });
  expect(sent).toEqual(['a.png']);
  expect(said[0]).toContain('up to $0.14 to Google');
  // A picture made with Google's help is a draft to look at, never a release.
  expect(report).toMatchObject({ complete: true, released: 0, held: 2, quality: { choice: 'best' } });
  expect(report.rows.map(row => row.draft?.stage)).toEqual(['outline', undefined]);
  expect(releaseQualityLines(report.paidOutline!, report.rows)).toEqual([
    '1 photo was sent to Google in this run. $0.04 of $0.14 spent for this output folder.', '1 photo has a picture made with Google’s help. Look at each one.',
    'The $0.14 limit was reached. 1 photo was not sent and stays held.']);
  await run();
  expect([sent, ask.mock.calls.length]).toEqual([[], 0]);
  // The summary leaves the outline's own codes to those sentences.
  expect(releaseSummaryText(report, 'r')).not.toContain('paid');
  // The person raises it, and the same folder goes on.
  await run({ qualityFlag: 'ask' }, { ask: async () => ({ quality: 'best', limitMicros: 2_000_000 }) });
  expect(sent).toEqual(['b.png']);
});

it('keeps the paid pictures when a later run stays on this Mac, and says in a dry run that photos may be sent', async () => {
  const { run, sent, input, directory, out } = await world(['a.png', 'b.png']);
  const first = await run({}, { ask: async () => ({ quality: 'best', limitMicros: RESERVE + 10 }) });
  const local = await run({ qualityFlag: 'mac' });
  expect(local).toMatchObject({ providerRequests: 0, quality: { choice: 'this-mac' } });
  expect(local.quality).not.toHaveProperty('sent');
  expect(local.rows[0]!.draft).toEqual(first.rows[0]!.draft);
  expect(sent).toEqual([]);
  expect(await plannedReleaseQuality({ input }, directory)).toEqual({ saved: 'best', limitMicros: RESERVE + 10, mayBeSent: true });
  expect(await planCatalogueRelease({ input, out, plannedQuality: await plannedReleaseQuality({ input }, directory) })).toMatchObject({ localOnly: false, quality: { saved: 'best' } });
});

describe('a run nobody watches', () => {
  const nobody = { person: () => false };

  it('uses the saved yes within its limit, reports it, and sends only what never left before, from any output folder', async () => {
    const { run, sent, root, ask, put, directory, input } = await world(['a.png', 'b.png']);
    await saveQualityChoice(directory, await folderPlace(input), { quality: 'best', limitMicros: RESERVE + 10 });
    const saved = await readdir(directory);
    const first = await run({}, nobody);
    expect(sent).toEqual(['a.png']);
    expect(first.quality).toMatchObject({ choice: 'best', unattended: true, savedYes: { folder: 'in', limitMicros: RESERVE + 10 }, sent: ['a.png'], spentMicros: first.paidOutline!.spend.thisRunMicros });
    // A schedule with a fresh output folder every night has a fresh limit every night. What it bought is not bought again.
    const second = await run({ out: join(root, 'night-2') }, nobody);
    expect([sent, second.quality!.sent]).toEqual([['b.png'], ['b.png']]);
    await rm(join(root, 'night-2'), { recursive: true }); await rm(join(root, 'out'), { recursive: true });
    expect((await run({ out: join(root, 'night-3') }, nobody)).paidOutline).toMatchObject({ sent: 0, photos: [{ reason: 'sent-before' }, { reason: 'sent-before' }] });
    await put('c.png');
    await run({ out: join(root, 'night-4') }, nobody);
    expect(sent).toEqual(['c.png']);
    expect([ask.mock.calls.length, await readdir(directory)]).toEqual([0, saved]);
  });

  it('never asks, never saves, and never uses a yes to older words', async () => {
    const { run, sent, ask, directory, input } = await world(['a.png']);
    for (const options of [{}, { qualityFlag: 'ask' as const }]) expect(await run(options, nobody)).toMatchObject({ localOnly: true, quality: { choice: 'this-mac' } });
    expect(await readdir(directory).catch(() => [])).toEqual([]);
    await saveQualityChoice(directory, await folderPlace(input), { quality: 'best', limitMicros: 2_000_000 });
    const [file] = await readdir(directory), path = join(directory, file!);
    const choice = JSON.parse(await readFile(path, 'utf8')) as object;
    const older = JSON.stringify({ ...choice, words: 'f'.repeat(64) });
    await writeFile(path, older);
    expect(await run({}, nobody)).toMatchObject({ localOnly: true, quality: { line: QUALITY_BEFORE.nobodyChose } });
    expect(await readFile(path, 'utf8')).toBe(older);
    await writeFile(path, JSON.stringify(choice));
    expect(await run({ qualityFlag: 'ask' }, nobody)).toMatchObject({ localOnly: true, quality: { line: QUALITY_BEFORE.nobodyToAsk } });
    await expect(chooseReleaseQuality({ input, recursive: true }, { directory, ...nobody, missing: async () => null, ask, log: () => undefined })).resolves.toMatchObject({ record: { line: QUALITY_BEFORE.recursive } });
    expect([sent, ask.mock.calls.length]).toEqual([[], 0]);
  });

  it('shares one limit with another run on the same output folder at the same time', async () => {
    const { start, sent, directory, input } = await world(['a.png', 'b.png', 'c.png']);
    await saveQualityChoice(directory, await folderPlace(input), { quality: 'best', limitMicros: RESERVE + 10 });
    // The output folder's lock turns at least one away, so the two never read its spending record side by side.
    await Promise.allSettled([start({}, nobody), start({}, nobody)]);
    await start({}, nobody);
    expect(sent).toHaveLength(1);
  });
});

it('does not send a photo with no clear answer from a new output folder until the person answers again', async () => {
  const { run, sent, google, provider, root } = await world(['a.png']);
  google.send = async body => { await provider.send(body); throw new Error('lost'); };
  const lost = await run();
  expect([sent, lost.paidOutline!.unknown]).toEqual([['a.png'], 1]);
  google.send = provider.send;
  // A run that stays here says nothing about a new folder sending it again: it would not.
  const spoken = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await run({ qualityFlag: 'mac' });
  expect(spoken.mock.calls.flat().join('\n')).not.toContain('Paid outline:');
  spoken.mockRestore();
  const alone = await run({ out: join(root, 'alone') }, { person: () => false });
  expect(releaseQualityLines(alone.paidOutline!, alone.rows, alone.quality).join('\n')).toMatch(/no clear answer and may have cost.*--quality ask/u);
  for (const name of ['out', 'new']) {
    const again = await run({ out: join(root, name) });
    expect(sent).toEqual([]);
    expect(again.paidOutline).toMatchObject({ unknown: 1, photos: [{ status: 'outcome-unknown', earlier: true }] });
  }
  await run({ qualityFlag: 'ask' });
  expect(sent).toEqual(['a.png']);
});

it('counts and says only what is true when Google is not set up, refuses the account or is busy', async () => {
  const { run, google } = await world(['a.png', 'b.png']);
  const lines = async (httpStatus: number) => {
    google.send = async () => ({ httpStatus, body: null });
    const report = await run();
    return { report, text: releaseQualityLines(report.paidOutline!, report.rows, report.quality).join('\n') };
  };
  const none = await lines(0);
  expect(none.report).toMatchObject({ providerRequests: 0, providerSpend: 0, quality: { sent: [] } });
  expect(none.text).toContain('Google is not set up');
  expect(none.text).not.toContain('sent to Google');
  for (const status of [403, 429]) {
    const { report, text } = await lines(status);
    expect(report).toMatchObject({ providerRequests: 1, providerSpend: 0, quality: { sent: ['a.png'] } });
    expect(text).toContain(`(${status})`);
  }
});

it('says that the full hold was counted when the price it cannot read is that of the last photo', async () => {
  const { run, google, provider } = await world(['a.png']);
  google.send = async body => { const reply = await provider.send(body); return { ...reply, body: { ...reply.body as object, usage: { total_input_tokens: 'many' } } }; };
  const report = await run();
  expect(report.paidOutline).toMatchObject({ photos: [{ status: 'admitted', costUnread: true }], spend: { ledgerMicros: RESERVE } });
  expect(releaseQualityLines(report.paidOutline!, report.rows)).toContain('What Google charged for one photo could not be read. The full amount held for it counts, and sending stopped.');
  // A later run asks for no price and says nothing of one.
  const again = await run();
  expect(releaseQualityLines(again.paidOutline!, again.rows).join('\n')).not.toContain('could not be read');
});

it('names the held photos that were never offered, and the typed flag that allowed the sending', () => {
  const held = (source: string, more: object = {}) => ({ source, status: 'held', prepareReasons: ['segmentation:fail'], methodReasons: ['not-separated'], ...more });
  const paid = { model: 'm', revision: 'r', eligible: 1, sent: 1, admitted: 1, refused: 0, failed: 0, cached: 0, notSent: 0,
    spend: { capMicros: 2_000_000, reservePerPhotoMicros: RESERVE, thisRunMicros: 1, ledgerMicros: 1 }, photos: [{ source: 'offered', status: 'admitted' as const, left: true as const }] };
  const rows = [held('offered'), held('drafted', { draft: { stage: 'method' } }), held('person', { prepareReasons: ['people-unchecked'] }), held('scene'), { ...held('fine'), status: 'released' }];
  const text = releaseQualityLines(paid, rows, { choice: 'typed-for-this-run', line: '', typedFlag: '--paid-outline' }).join('\n');
  for (const name of ['drafted', 'person', 'scene']) expect(text).toContain(`“${name}”`);
  expect(text).not.toMatch(/“(?:offered|fine)”/u);
  expect(text).toContain('--paid-outline');
});

it('sends after a finished "On this Mac only" release is changed to Best quality', async () => {
  const { run, sent } = await world(['a.png']);
  await run({}, { ask: async () => ({ quality: 'this-mac' }) });
  expect(await run()).toMatchObject({ quality: { choice: 'this-mac' }, localOnly: true });
  expect(sent).toEqual([]);
  // `--quality mac` is for one run and answers for nobody.
  await run({ qualityFlag: 'ask' });
  expect(sent).toEqual(['a.png']);
  expect(await run({ qualityFlag: 'mac' })).toMatchObject({ quality: { line: QUALITY_BEFORE.thisRun } });
  expect(await run()).toMatchObject({ quality: { choice: 'best' } });
});

it('refuses typed flags that would overrule the saved answer, and says so where nothing is saved', async () => {
  const { run, sent, said, ask } = await world(['a.png', 'b.png']);
  const typed = await run({ paidOutlineCapMicros: RESERVE + 10 }, { person: () => false });
  expect([typed.quality?.choice, sent, ask.mock.calls.length]).toEqual(['typed-for-this-run', ['a.png'], 0]);
  expect(said[0]).toContain('--paid-outline was typed');
  await run({}, { ask: async () => ({ quality: 'best', limitMicros: 1_000_000 }) });
  await expect(run({ paidOutlineCapMicros: 500_000_000 })).rejects.toThrow(QUALITY_REFUSED.aboveLimit(1_000_000));
  await run({ qualityFlag: 'ask' }, { ask: async () => ({ quality: 'this-mac' }) });
  await expect(run({ paidOutlineCapMicros: 500_000 })).rejects.toThrow(QUALITY_REFUSED.thisMac);
  expect(sent).toEqual([]);
});

it('keeps photos that may show a person here, and does not pay for a photo again in another output folder', async () => {
  const { run, sent, people, root } = await world(['a.png', 'b.png']);
  people.look.mockResolvedValueOnce('person-or-unsure');
  const report = await run();
  expect(sent).toEqual(['b.png']);
  expect(report.paidOutline).toMatchObject({ keptHere: 1, photos: [{ source: 'a.png', status: 'kept-here', reason: 'person-or-unsure' }, { source: 'b.png', status: 'admitted' }] });
  expect(releaseQualityLines(report.paidOutline!, report.rows)).toContain('1 photo may show a person, or could not be checked, and stayed on this Mac.');
  people.look.mockResolvedValue('check-failed');
  const again = await run({ out: join(root, 'out-2') });
  expect(sent).toEqual([]);
  expect(again.rows[1]!.draft?.stage).toBe('outline');
  expect(again.paidOutline).toMatchObject({ cached: 1, spend: { ledgerMicros: 0 } });
});

it('leaves alone photos this computer made a picture of, and those a stage saw a person in', () => {
  const row = (source: string, more: object = {}) => ({ source, status: 'held', prepareReasons: ['segmentation:fail'], methodReasons: ['not-separated'], ...more });
  const { finished, people } = photosThatStay([row('plain'), row('poor-cut-out', { draft: { stage: 'prepare' } }), row('other-hold', { draft: { stage: 'prepare' }, prepareReasons: ['fill:fail'] }),
    row('second-try', { draft: { stage: 'second-outline' } }), row('person', { prepareReasons: ['people-unchecked'] }), row('room', { prepareReasons: ['room-scene:lifestyle-source'] }), row('ground', { prepareReasons: ['room-scene:ground-not-plain'] })]);
  expect([...finished]).toEqual(['other-hold', 'second-try']);
  expect([...photosThatStay([row('poor-cut-out', { draft: { stage: 'prepare' } })], ['poor-cut-out']).finished]).toEqual(['poor-cut-out']);
  expect([...people]).toEqual(['person', 'room', 'ground']);
});

it('sends only what the free second model made no picture of, and nothing a person accepted, also when that model is gone', async () => {
  const { run, sent, second, out } = await world(['a.png', 'b.png']);
  second.model = drawnSecondOutline(['a.png']).model;
  const report = await run();
  expect(sent).toEqual(['b.png']);
  expect(report.rows.map(row => row.draft?.stage)).toEqual(['second-outline', 'outline']);
  expect(releaseQualityLines(report.paidOutline!, report.rows)).toContain('Held and not offered to Google, because this Mac made a picture that needs your look: “a.png”.');
  const { source, sourceSha256, draft } = report.rows[0]!;
  await recordReleaseDecisions(out, [{ source, decision: 'accept', sourceSha256, pictures: draft!.outputs.map(item => item.sha256), decidedAt: '2026-01-01T00:00:00.000Z' }]);
  second.model = drawnSecondOutline([]).model;
  const later = await run();
  expect(sent).toEqual([]);
  expect(later.rows.map(row => row.draft)).toEqual(report.rows.map(row => row.draft));
});

it('shows the picture already paid for in another output folder before one of the second model', async () => {
  const { run, sent, second, root } = await world(['a.png']);
  await run();
  second.model = drawnSecondOutline(['a.png']).model;
  const again = await run({ out: join(root, 'out-2') });
  expect(sent).toEqual([]);
  expect(again.rows[0]).toMatchObject({ paidOutline: true, draft: { stage: 'outline' } });
});

it('has no flag that gives a yes, and none at all while the choice is switched off', () => {
  const args = (...more: string[]) => ['--in', 'p', '--out', 'r', ...more];
  expect(() => parseReleaseArgs(args('--quality', 'mac'), false)).toThrow('--quality');
  expect(parseReleaseArgs(args('--quality', 'mac'), true)).toMatchObject({ qualityFlag: 'mac' });
  expect(() => parseReleaseArgs(args('--quality', 'best'), true)).toThrow('--quality is ask');
  expect(() => parseReleaseArgs(args('--quality', 'ask', '--paid-outline', '--spend-cap', '2'), true)).toThrow('cannot be combined');
});

describe('the class cascade', () => {
  const FLAGS = { classCascade: true, paid: false, noPaid: false, spendCap: undefined, paidBatch: false } as const;

  it('works as before while the choice is off', async () => {
    const { input, ports } = await world([]);
    expect(await classCascadeSending(input, FLAGS, false, ports)).toEqual({ spendCap: '3' });
    expect(await classCascadeSending(input, { ...FLAGS, noPaid: true }, false, ports)).toEqual({});
    expect(await classCascadeSending(input, { ...FLAGS, paidBatch: true }, false, ports)).toEqual({ spendCap: '3' });
  });

  it('asks the same rule as a release once the choice is on', async () => {
    const { input, ports, directory } = await world([]), nobody = { ...ports, person: () => false };
    const place = await folderPlace(input), go = (flags: Partial<Parameters<typeof classCascadeSending>[1]> = {}) => classCascadeSending(input, { ...FLAGS, ...flags }, true, nobody);
    expect(await go()).toEqual({ quality: { choice: 'this-mac', line: QUALITY_BEFORE.nobodyChose } });
    // Typed flags count where nobody has chosen, for this run.
    expect(await go({ paid: true })).toMatchObject({ spendCap: '3.000000', quality: { choice: 'typed-for-this-run', typedFlag: '--paid' } });
    expect(await go({ spendCap: '1' })).toMatchObject({ spendCap: '1.000000', quality: { typedFlag: '--spend-cap' } });
    await expect(go({ paidBatch: true })).rejects.toThrow(QUALITY_REFUSED.batch);
    // A saved limit holds for them too, and the command's own $3 holds for a higher one.
    await saveQualityChoice(directory, place, { quality: 'best', limitMicros: 2_000_000 });
    for (const flags of [{}, { paid: true }]) expect(await go(flags)).toMatchObject({ spendCap: '2.000000', quality: { choice: 'best', unattended: true } });
    expect(await go({ spendCap: '0.5' })).toMatchObject({ spendCap: '0.500000' });
    await expect(go({ spendCap: '2.5' })).rejects.toThrow(QUALITY_REFUSED.aboveLimit(2_000_000));
    await saveQualityChoice(directory, place, { quality: 'best', limitMicros: 9_000_000 });
    expect(await go()).toMatchObject({ spendCap: '3.000000', quality: { limitMicros: 3_000_000, savedYes: { limitMicros: 9_000_000 } } });
    await saveQualityChoice(directory, place, { quality: 'this-mac', limitMicros: 2_000_000 });
    expect(await go()).toMatchObject({ quality: { choice: 'this-mac' } });
    expect(await go()).not.toHaveProperty('door');
    for (const flags of [{ paid: true }, { spendCap: '1' }]) await expect(go(flags)).rejects.toThrow(QUALITY_REFUSED.thisMac);
    expect(await go({ noPaid: true })).toEqual({});
  });
});
