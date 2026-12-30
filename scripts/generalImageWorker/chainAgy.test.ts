import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PaintAsk, Pixels } from '@/lib/automation/askChain/types';
import { packedHole, paintKey } from '@/lib/automation/generalImage/chainClient';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { playedAgy } from './agyPlayed.testHarness';
import { createChainRoutes, type ChainMeans } from './chainService';
import { createGeminiInteractions } from './geminiImageService';
import { createInMemoryImageReservationLedger } from './imageReservationLedger';
import { createPaidImageCallRunner } from './paidImageCall';

vi.mock('./nativeProgram', () => ({ isNativeProgram: () => Promise.resolve(true) }));

const W = 160, H = 128;
function scene(hasDisc: boolean): Pixels {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const v = 125 + 26 * Math.sin(x / 11 + y / 23) + 18 * Math.sin(y / 8 - x / 31) + ((Math.floor(x / 23) * 3 + Math.floor(y / 17) * 2) % 7 < 2 ? -38 : 0);
    data.set(hasDisc && Math.hypot(x - 80, y - 64) < 18 ? [30, 60, 190, 255] : [v + 12, v, v - 14, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}
const png = ({ data, height, width }: Pixels): string => Buffer.from(encodeRgba8PngFastBytes({ width, height, data: new Uint8Array(data) })).toString('base64');
const hole = Uint8Array.from({ length: W * H }, (_, p) => (Math.abs(p % W - 80) < 24 && Math.abs(Math.floor(p / W) - 64) < 24 ? 1 : 0));
const asked: PaintAsk = { part: scene(true), hole, words: 'Take the blue disc away.', shape: '5:4', attempt: 1 };
const body = (more: object = { by: 'agy' }) => ({ part: png(asked.part), hole: Buffer.from(packedHole(hole)).toString('base64'), words: asked.words, shape: asked.shape, attempt: 1, ...more });
const picture = (name: string): string => `fs.writeFileSync(path.join(folder, '${name}'), Buffer.from('${png(scene(false))}', 'base64'));`;
const DONE = `${picture('edit_1.png')} reply(path.join(folder, 'edit_1.png'));`;

let desk = '';
const roots: string[] = [];
beforeEach(async () => { desk = await mkdtemp(join(tmpdir(), 'chain-agy-')); });
afterEach(async () => { for (const root of [desk, ...roots.splice(0)]) await rm(root, { recursive: true, force: true }); });

async function played(...how: Parameters<typeof playedAgy>) { const agy = await playedAgy(...how); roots.push(agy.root); return agy; }
/** An engine over the same folder: a second one is that engine after a restart. */
function engine(means: Partial<ChainMeans>) {
  const ledger = createInMemoryImageReservationLedger(), routes = createChainRoutes({ means: { claude: null, google: 'off', maxCostMicros: 1, ...means }, ledgerPath: join(desk, 'image-reservations.json'), ledger: () => ledger, calls: createPaidImageCallRunner(() => ledger), slot: () => Promise.resolve(() => undefined) });
  const call = async (method: string, path: string, given?: unknown, signal = new AbortController().signal): Promise<{ status: number; body: Record<string, unknown> }> => {
    let got = { status: 0, body: {} };
    await routes.serve(method, `/v1/chain/${path}`, { signal, live: () => true, setDeadline: () => undefined, read: () => Promise.resolve(given), send: (status, said) => { got = { status, body: said as object }; } });
    return got;
  };
  const finished = async () => { const key = await paintKey(asked); for (;;) { const got = await call('GET', `paint/${key}`); if (got.status !== 202) return got; await new Promise((next) => { setTimeout(next, 10); }); } };
  return { call, finished, ledger, paint: async (given = body()) => { const at = await call('POST', 'paint', given); return at.status === 202 ? finished() : at; } };
}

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

it('goes on when the page has stopped, and has the picture for whoever asks again', async () => {
  const agy = await played(`setTimeout(() => { ${DONE} }, 200);`), one = engine({ agy: agy.service }), page = new AbortController();
  await one.call('POST', 'paint', body(), page.signal);
  page.abort();
  expect(await one.finished()).toMatchObject({ status: 200, body: { usd: 0 } });
  expect(await agy.calls()).toHaveLength(1);
});

const net = (status = 429) => { const post = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: { code: status, message: 'monthly spending cap' } }), { status }))); return { post, google: createGeminiInteractions('made-up-key-1234567890', post as unknown as typeof fetch) }; };
it('never takes one service in place of the other: a refusal of Google only changes what the next wish is offered', async () => {
  const agy = await played(DONE), { google, post } = net(), one = engine({ agy: agy.service, google, maxCostMicros: 2_000_000 });
  expect((await one.call('GET', 'can')).body).not.toHaveProperty('by');
  expect(await one.paint(body({}))).toMatchObject({ status: 409, body: { refusal: true, usd: 0 } });
  expect([post.mock.calls.length, (await agy.calls()).length]).toEqual([1, 0]);
  expect((await one.call('GET', 'can')).body).toMatchObject({ paint: true, by: 'agy' });
  // Still Google by its key, as the person had agreed: refused at the door, and handed to nobody.
  expect(await one.paint(body({}))).toMatchObject({ status: 409, body: { say: expect.stringContaining('Google') as string } });
  expect([post.mock.calls.length, (await agy.calls()).length]).toEqual([1, 0]);
  expect(await one.paint()).toMatchObject({ status: 200, body: { usd: 0 } });
});

it('sends nothing where agy is not chosen, signed out, of another version, or the words name a file', async () => {
  expect(await engine({}).paint()).toMatchObject({ status: 409, body: { say: expect.stringContaining('switched off') as string } });
  for (const [agy, say] of [[await played(DONE, false), 'not signed in'], [await played(DONE, true, true, '1.6.6'), '1.6.6 hasn’t been checked']] as const) {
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

it('an engine that has only a key sends nothing by it of a question that was agreed for agy, whatever lies on its disk', async () => {
  const { google, post } = net(200), means = { google, maxCostMicros: 2_000_000 }, key = await paintKey(asked), kept = join(desk, 'chain-paint', `${key}.json`);
  await mkdir(join(desk, 'chain-paint'), { recursive: true });
  await writeFile(kept, '{}');
  expect(await engine(means).paint()).toMatchObject({ status: 409, body: { lost: true, usd: 0 } });
  await rm(kept);
  expect(await engine(means).paint()).toMatchObject({ status: 409, body: { say: expect.stringContaining('switched off') as string } });
  expect(post).not.toHaveBeenCalled();
});

it('writes down agy as the one that got it, and no money', async () => {
  const agy = await played(DONE), one = engine({ agy: agy.service }), wrote = vi.spyOn(one.ledger, 'recordImageEscalation');
  await one.paint();
  expect(wrote.mock.calls[0]![0]).toMatchObject({ recipient: 'agy-cli:image-generator', quotedMicros: 0, model: 'gemini-nano-banana-3' });
  expect(JSON.parse(await readFile(join(desk, 'chain-paint', `${await paintKey(asked)}.json`), 'utf8'))).toMatchObject({ state: 'answered', usd: 0 });
});
