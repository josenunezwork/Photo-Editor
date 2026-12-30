/** Ask's pictures through the whole of the agy service: a played agy with the real process, gate and check afterwards. */
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { paintKey } from '@/lib/automation/generalImage/chainClient';
import { playedAgy } from './agyPlayed.testHarness';
import { asked, body, clearDesk, desk, engine, net, openDesk, png, scene } from './chainAgy.testHarness';

vi.mock('./nativeProgram', () => ({ isNativeProgram: () => Promise.resolve(true) }));

const picture = (name: string): string => `fs.writeFileSync(path.join(folder, '${name}'), Buffer.from('${png(scene(false))}', 'base64'));`;
const DONE = `${picture('edit_1.png')} reply(path.join(folder, 'edit_1.png'));`;
const roots: string[] = [];
beforeEach(openDesk);
afterEach(async () => { await clearDesk(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function played(...how: Parameters<typeof playedAgy>) { const agy = await playedAgy(...how); roots.push(agy.root); return agy; }

it('draws through agy at no cost, and finds the picture again without asking twice, also after a restart', async () => {
  const agy = await played(DONE), first = engine({ agy: agy.service });
  expect((await first.call('GET', 'can')).body).toMatchObject({ paint: true, by: 'agy' });
  expect(await first.paint()).toMatchObject({ status: 200, body: { usd: 0, isNew: true, placed: 'known' } });
  expect(await first.paint()).toMatchObject({ status: 200, body: { usd: 0, isNew: false } });
  expect(await engine({ agy: agy.service }).paint()).toMatchObject({ status: 200, body: { usd: 0 } });
  expect(await agy.calls()).toHaveLength(1);
});

it.each([
  ['the plan is used up', `process.stderr.write('AGY_ERROR: {"status":"RESOURCE_EXHAUSTED","error_code":429}\\n'); process.exitCode = 1;`, { refusal: true, lost: true }, /reached a limit/u, true],
  ['Google is full', `process.stderr.write('AGY_ERROR: {"status":"UNAVAILABLE","error_code":503}\\n'); process.exitCode = 1;`, { refusal: true, lost: true }, /no room for images/u, true],
  ['it made two pictures', `${picture('edit_1.png')} ${picture('edit_2.png')} reply('done');`, { lost: true }, /may count in your plan/u, false],
  ['it made none', `reply('done');`, { lost: true }, /may count in your plan/u, false],
  ['it was killed', `process.kill(process.pid, 'SIGKILL');`, { lost: true }, /may count in your plan/u, false],
])('sends nothing a second time and names no price when %s', async (_, program, flags, say, rests) => {
  const agy = await played(program), { google, post } = net(), one = engine({ agy: agy.service, google, maxCostMicros: 2_000_000, isAgyFirst: true });
  const got = await one.paint(), tries = (await agy.calls()).length;
  expect(got).toMatchObject({ status: 409, body: { ...flags, usd: 0, say: expect.stringMatching(say) as string } });
  expect(JSON.stringify(got.body)).not.toMatch(/counts as paid|\$/u);
  // The very question is over for every service: a picture of it may have left.
  expect(await one.paint()).toMatchObject({ status: 409, body: { lost: true, usd: 0 } });
  expect(await one.paint(body({}))).toMatchObject({ status: 409, body: { lost: true } });
  expect((await agy.calls()).length).toBe(tries);
  expect(post).not.toHaveBeenCalled();
  expect((await one.call('GET', 'can')).body.by).toBe(rests ? undefined : 'agy');
});

it('ends the wish\'s pictures when one may have left without its check', async () => {
  const agy = await played(DONE, true, false);
  expect(await engine({ agy: agy.service }).paint()).toMatchObject({ status: 409, body: { refusal: true, lost: true, say: expect.stringContaining('without the usual check') as string } });
});

it('sends nothing where agy is signed out, of another version, or the words name a file', async () => {
  for (const [agy, say] of [[await played(DONE, false), 'not signed in'], [await played(DONE, true, true, '1.7.0'), '1.7.0 hasn’t been checked']] as const) {
    const one = engine({ agy: agy.service });
    expect((await one.call('GET', 'can')).body).toMatchObject({ paint: false, say: expect.stringContaining(say) as string });
    expect(await one.paint()).toMatchObject({ status: 409, body: { say: expect.stringContaining(say) as string } });
    expect(await agy.calls()).toHaveLength(0);
  }
  const agy = await played(DONE), words = 'Lay /etc/secret.png over it.', one = engine({ agy: agy.service });
  await one.call('POST', 'paint', body({ by: 'agy', words }));
  const key = await paintKey({ ...asked, words });
  await vi.waitFor(async () => { expect((await one.call('GET', `paint/${key}`)).body.say).toContain('names a file'); });
  expect(await agy.calls()).toHaveLength(0);
  expect((await readdir(join(desk, 'chain-paint'))).filter((name) => name === `${key}.json`)).toEqual([]);
});
