import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { layCard } from './askCards.harness';
import { askCards } from './askCards';
import { tellFailed } from './askFailed';
import type { PhotoRow } from './askHands';
import { standIn, stateOf, type StandIn } from './askHands.harness';
import { openRecord, type RunFile } from './askRecord';
import { askReview } from './askReview';
import type { Item, Listed } from './askReviewServer';
import { askRunRecipe } from './askRunRecipe';
import { Sentence } from './askWords';

const made: StandIn[] = [];
afterEach(() => { for (const { here } of made.splice(0)) rmSync(here, { recursive: true, force: true }); });
const RUN = { is: 'run', name: 'white-4x5', front: null, given: 'photos', out: 'out/white', project: 'shop/creative-gates', sets: [], dryRun: false, json: false } as const, REVIEW = { is: 'review', out: 'out/white', json: false } as const;
const runOf = (here: string, out = 'out/white'): RunFile => JSON.parse(readFileSync(join(here, out, 'run.json'), 'utf8')) as RunFile;
async function change(here: string, name: string, over: Partial<PhotoRow>): Promise<void> {
  const { asked, looked, photos } = runOf(here), record = await openRecord(join(here, 'out/white'), join(here, 'photos'), photos.map((one) => one.name), asked, looked);
  await record.add({ ...photos.find((one) => one.name === name)!, ...over });
  await record.close();
}
/** A finished run, and a person before its page who does this. */
async function shop(photos: number, person: (address: string) => Promise<void>): Promise<StandIn & { readonly review: (over?: Partial<StandIn['hands']>) => ReturnType<typeof askReview> }> {
  const one = standIn({ photos });
  made.push(one);
  await askRunRecipe(RUN, one.hands);
  one.said.length = 0;
  return { ...one, review: async (over = {}) => {
    let done: Promise<void> = Promise.resolve();
    const counts = await askReview(REVIEW, { ...one.hands, openPage: (address) => { done = person(address).finally(() => post(address, 'end', {})); }, ...over });
    await done;
    return counts;
  } };
}
const post = (address: string, what: string, body: object, headers: Record<string, string> = {}): Promise<Response> => fetch(address + what, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: new URL(address).origin, ...headers }, body: JSON.stringify(body) });
const listOf = async (address: string): Promise<Listed[]> => ((await (await fetch(`${address}list`)).json()) as { all: Listed[] }).all;
const say = (address: string, n: number, isYes: boolean, words = ''): Promise<Response> => post(address, 'say', { n, isYes, words });

it('shows what is to look at first, writes a yes as accepted by a person and a no as left with their words, and the same command and the cards go by it', async () => {
  const seen: Listed[][] = [], one = await shop(3, async (address) => {
    seen.push(await listOf(address));
    await Promise.all([say(address, 0, true), say(address, 1, false, '  the rim\nis gone ')]);
    seen.push(await listOf(address));
  }), { asked, hands, here, review, said } = one;
  await change(here, 'mug.jpg', { state: 'check', why: 'Its rim is ragged.' });
  const photos = stateOf(join(here, 'photos')), lies = stateOf(join(here, 'out/white')).filter((line) => !/^(?:run\.json|\.ask)/u.test(line));
  expect(await review()).toEqual({ good: 1, check: 0, left: 1, accepted: 1 });
  expect(seen.map((all) => all.map(({ isAnswered, name, state }) => [name, state, isAnswered]))).toEqual([[['mug.jpg', 'check', false], ['jar.jpg', 'good', false], ['more-1.jpg', 'good', false]], [['mug.jpg', 'accepted', true], ['jar.jpg', 'left', true], ['more-1.jpg', 'good', false]]]);
  expect(runOf(here).photos.map(({ name, state, was, why }) => ({ name, state, was, why }))).toEqual([{ name: 'jar.jpg', state: 'left', why: 'the rim is gone', was: { state: 'good', why: '' } }, { name: 'more-1.jpg', state: 'good', why: '', was: undefined }, { name: 'mug.jpg', state: 'accepted', why: '', was: { state: 'check', why: 'Its rim is ragged.' } }]);
  expect(said.at(-1)).toBe('A person said yes to 1 and no to 1; 1 has no answer yet. 1 good, 1 accepted by a person, 1 left.');
  expect([stateOf(join(here, 'photos')), stateOf(join(here, 'out/white')).filter((line) => !/^(?:run\.json|\.ask)/u.test(line))]).toEqual([photos, lies]);
  // The run typed again keeps the answers and makes nothing.
  const before = asked.recipes.length;
  expect(await askRunRecipe(RUN, hands)).toEqual({ good: 1, check: 0, left: 1, accepted: 1 });
  expect(asked.recipes.length).toBe(before);
  said.length = 0;
  tellFailed({ is: 'failed', out: 'out/white', json: false }, hands);
  expect(said).toEqual([expect.stringMatching(/^jar\.jpg: left, and jar\.\w+ is not to be used\. the rim is gone$/u), expect.stringMatching(/^1 photo of 3 failed/u)]);
  layCard(here);
  expect(await askCards({ is: 'cards', card: 'card.psd', list: 'rows.csv', photos: 'out/white', out: 'out/cards', sizes: [], json: false }, hands)).toEqual({ good: 1, check: 0, left: 1 });
  expect(runOf(here, 'out/cards').photos.map(({ name, state, why }) => [name, state, why])).toEqual([['M1', 'good', ''], ['J2', 'left', 'A person said no to jar.jpg: the rim is gone']]);
});

it('a changed mind counts, what code had said stays, and an answered photo comes last the next time', async () => {
  const turns = [async (address: string): Promise<void> => { await say(address, 0, true); await say(address, 0, false, 'no'); await say(address, 0, true); }, async (address: string): Promise<void> => { expect((await listOf(address)).map(({ name }) => name)).toEqual(['mug.jpg', 'jar.jpg']); }];
  const { here, review } = await shop(2, (address) => turns.shift()!(address));
  await review();
  expect(runOf(here).photos[0]).toMatchObject({ name: 'jar.jpg', state: 'accepted', was: { state: 'good', why: '' } });
  await review();
});

/** A request as it is written here, with a host of its own: `fetch` sets that itself. */
const raw = (address: string, path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<{ readonly status: number; readonly body: string }> => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(address);
  request({ hostname, port, path, method, headers }, (response) => { let body = ''; response.setEncoding('latin1').on('data', (part: string) => { body += part; }).on('end', () => { resolve({ status: response.statusCode ?? 0, body }); }); }).on('error', reject).end();
});
it('gives nothing to a request without its word, from another page or under another name, and no file but those of the record', async () => {
  let old = '';
  const { here, review } = await shop(2, async (address) => {
    const { host, pathname, port } = new URL(address), word = pathname.slice(1, -1), other = `${word.startsWith('A') ? 'B' : 'A'}${word.slice(1)}`;
    old = address;
    expect([host.startsWith('127.0.0.1:'), word.length >= 32]).toEqual([true, true]);
    for (const path of ['/', '/list', '/photo/0', `/${other}/list`, `/${word.slice(0, -1)}/list`, `/${word}x/list`, '//list', `/?${word}`]) expect([path, await raw(address, path)]).toEqual([path, { status: 404, body: '' }]);
    for (const path of ['../run.json', 'photo/../../run.json', 'photo/..%2f..%2frun.json', 'photo/-1', 'photo/9', 'photo/0x0', 'photo/0/0', 'photo/', 'photo', 'result/0', 'result/0/7', 'result/0/0/0', 'result/2/0', 'run.json', '.ask/asked.json', 'item/99', 'list/1']) expect([path, (await raw(address, `/${word}/${path}`)).status]).toEqual([path, 404]);
    // A page on the net that has its own name lead to this Mac, and one that asks from beside.
    expect((await raw(address, `/${word}/list`, { Host: `shop.example:${port}` })).status).toBe(404);
    expect((await raw(address, `/${word}/list`, { Host: `localhost:${port}` })).status).toBe(404);
    expect((await raw(address, `/${word}/photo/0`, { 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
    for (const headers of [{ Origin: 'https://shop.example' } as Record<string, string>, { Origin: 'null' }, { 'Content-Type': 'text/plain' }]) expect((await post(address, 'say', { n: 0, isYes: true, words: '' }, headers)).status).toBe(403);
    for (const body of [{ n: 0 }, { n: '0', isYes: true, words: '' }, { n: 0, isYes: 'yes', words: '' }, { n: 0, isYes: true, words: 'x'.repeat(9000) }]) expect((await post(address, 'say', body)).status).toBe(400);
    expect((await post(address, 'say', { n: 0.5, isYes: true, words: '' })).status).toBe(404);
    expect((await raw(address, `/${word}/list`, {}, 'DELETE')).status).toBe(405);
    // The other addresses of this Mac do not answer.
    const others = Object.values(networkInterfaces()).flat().flatMap((one) => (one && !one.internal && one.family === 'IPv4' ? [one.address] : []));
    expect(await Promise.all(others.map((own) => Promise.race([raw(`http://${own}:${port}/`, `/${word}/list`).then(() => 'open', () => 'closed'), new Promise((resolve) => { setTimeout(resolve, 300, 'closed'); })])))).toEqual(others.map(() => 'closed'));
    const page = await fetch(address), text = await page.text(), policy = page.headers.get('content-security-policy')!;
    expect(policy).toMatch(/^default-src 'none'; img-src 'self' data:; style-src 'nonce-[^']+'; script-src 'nonce-[^']+'; connect-src 'self'; /u);
    expect([text.match(/(?:src|href)="(?!data:,)[^"]*"/gu), /https?:/u.test(text), page.headers.get('access-control-allow-origin'), page.headers.get('cache-control')]).toEqual([null, false, null, 'no-store']);
    expect((await fetch(`${address}photo/0`)).headers.get('content-type')).toBe('image/jpeg');
  });
  const before = runOf(here);
  await review();
  expect(runOf(here)).toEqual(before);
  await expect(fetch(`${old}list`)).rejects.toThrow();
});

it('follows no name and no link out of the two folders, whatever a record says', async () => {
  const { here, review } = await shop(2, async (address) => { for (const path of ['photo/1', 'result/0/0', 'result/1/0']) expect([path, (await fetch(address + path)).status]).toEqual([path, 404]); });
  mkdirSync(join(here, 'mine')); writeFileSync(join(here, 'mine/mug.jpg'), readFileSync(join(here, 'photos/mug.jpg')));
  await change(here, 'mug.jpg', { files: ['../../mine/mug.jpg'], of: '../mine/mug.jpg' });
  symlinkSync(join(here, 'mine/mug.jpg'), join(here, 'out/white/link.jpg'));
  await change(here, 'jar.jpg', { files: ['link.jpg'] });
  await review();
});

it('marks the place of a doubt that the check knew or that the mask shows, and says none where there is none', async () => {
  const items: Item[] = [], { here, review } = await shop(2, async (address) => { for (const n of [0, 1]) items.push(await (await fetch(`${address}item/${n.toString()}`)).json() as Item); });
  await change(here, 'mug.jpg', { state: 'check', why: 'A flat patch still has the color of the old ground; it is softer than in its photo.', marks: [{ why: 'a flat patch still has the color of the old ground', at: { left: 0.1, top: 0.2, right: 0.3, bottom: 0.4 } }] });
  await review();
  expect(items[0]).toMatchObject({ isSame: true, photo: { name: 'mug.jpg', width: 240, height: 180 }, doubts: [{ say: 'A flat patch still has the color of the old ground', at: [{ left: 0.1, top: 0.2 }] }, { say: 'it is softer than in its photo', at: [] }] });
  expect(items[1]?.doubts).toEqual([]);
});

it('goes on past a picture that cannot be opened, names it with why, and does not count it as good', async () => {
  const got: number[] = [], one = await shop(3, async (address) => { for (const n of [0, 1, 2]) got.push((await fetch(`${address}item/${n.toString()}`)).status); });
  writeFileSync(join(one.here, 'out/white', runOf(one.here).photos.find(({ name }) => name === 'jar.jpg')!.files[0]!), 'no picture');
  expect(await one.review()).toEqual({ good: 2, check: 1, left: 0 });
  expect([got.sort(), one.said.join('\n')]).toEqual([[200, 200, 404], expect.stringMatching(/jar\.jpg could not be looked at\. What was made of it, .* cannot be read\./u)]);
});

it('ends with the command, and says so where there is nothing to look through', async () => {
  const { halt, hands, here, review, said } = await shop(1, () => Promise.resolve());
  await review({ openPage: () => { halt.abort(); } });
  expect(said.at(-1)).toMatch(/^A person said yes to 0 and no to 0; 1 has no answer yet\./u);
  // The record is free again.
  await change(here, 'mug.jpg', { state: 'left', why: 'It stopped.', files: [] });
  await expect(askReview(REVIEW, hands)).rejects.toThrow(/made no picture/u);
  await expect(askReview({ ...REVIEW, out: 'photos' }, hands)).rejects.toThrow(Sentence);
});

it('tells what is said of the whole set once, on the page too, and a person who has answered for every photo is done with it', async () => {
  const pages: unknown[] = [], ofSet = ['The sizes of these do not match.'], one = await shop(2, async (address) => { const set = async (): Promise<void> => { pages.push(((await (await fetch(`${address}list`)).json()) as { ofSet: unknown }).ofSet); }; await set(); await say(address, 0, true); await set(); await say(address, 1, true); await set(); });
  for (const name of ['mug.jpg', 'jar.jpg']) await change(one.here, name, { ofSet });
  expect(await one.review()).toEqual({ good: 0, check: 0, left: 0, accepted: 2 });
  expect([pages, one.said.filter((line) => line.includes(ofSet[0]!)).length]).toEqual([[ofSet, ofSet, []], 1]);
});
