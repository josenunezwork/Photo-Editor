/** The books, the rests and the yes around a picture drawn through agy. The service itself is played here; chainAgy.heavy.test.ts runs all of it. */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { paintKey } from '@/lib/automation/generalImage/chainClient';
import type { AgyImageService } from './agyImageService';
import { asked, body, clearDesk, desk, engine, net, openDesk, png, scene } from './chainAgy.testHarness';
import { ImageServiceFailure, markImageNoRoomRefusal, markImageQuotaRefusal } from './imageServiceFailure';

beforeEach(openDesk);
afterEach(clearDesk);

const drawing = () => Promise.resolve({ bytes: new Uint8Array(Buffer.from(png(scene(false)), 'base64')), mimeType: 'image/png' });
function service(answer: () => ReturnType<AgyImageService['draw']> = drawing) {
  const draw = vi.fn(answer);
  return { draw, agy: { status: () => Promise.resolve({ model: 'gemini-nano-banana-3', executionRevision: 'played' }), usable: () => Promise.resolve(true), draw } as unknown as AgyImageService };
}
const failing = (mark?: (failure: ImageServiceFailure) => void) => () => { const failure = new ImageServiceFailure(mark ? 'rate' : 'invalid', 'sent'); mark?.(failure); return Promise.reject(failure); };

it('draws at no cost and writes down agy as the one that got it; the picture is found again, also after a restart', async () => {
  const { agy, draw } = service(), first = engine({ agy }), wrote = vi.spyOn(first.ledger, 'recordImageEscalation');
  expect((await first.call('GET', 'can')).body).toMatchObject({ paint: true, by: 'agy' });
  expect(await first.paint()).toMatchObject({ status: 200, body: { usd: 0, isNew: true, placed: 'known' } });
  expect(wrote.mock.calls[0]![0]).toMatchObject({ recipient: 'agy-cli:image-generator', quotedMicros: 0, model: 'gemini-nano-banana-3' });
  expect(JSON.parse(await readFile(join(desk, 'chain-paint', `${await paintKey(asked)}.json`), 'utf8'))).toMatchObject({ state: 'answered', usd: 0 });
  expect(await first.paint()).toMatchObject({ status: 200, body: { usd: 0, isNew: false } });
  expect(await engine({ agy }).paint()).toMatchObject({ status: 200, body: { usd: 0 } });
  expect(draw).toHaveBeenCalledTimes(1);
});

it.each([['at a limit', failing(markImageQuotaRefusal), true], ['when Google is full', failing(markImageNoRoomRefusal), true], ['when no picture came', failing(), false]])('sends nothing a second time, and rests only where that helps: %s', async (_, answer, rests) => {
  const { agy, draw } = service(answer), { google, post } = net(), one = engine({ agy, google, maxCostMicros: 2_000_000, isAgyFirst: true });
  expect(await one.paint()).toMatchObject({ status: 409, body: { lost: true, usd: 0, ...(rests ? { refusal: true } : {}) } });
  expect(await one.paint()).toMatchObject({ status: 409, body: { lost: true, usd: 0 } });
  expect(await one.paint(body({}))).toMatchObject({ status: 409, body: { lost: true } });
  expect([draw.mock.calls.length, post.mock.calls.length]).toEqual([1, 0]);
  expect((await one.call('GET', 'can')).body.by).toBe(rests ? undefined : 'agy');
});

it('goes on when the page has stopped, and has the picture for whoever asks again', async () => {
  let open!: () => void;
  const gate = new Promise<void>((go) => { open = go; }), { agy, draw } = service(() => gate.then(drawing)), one = engine({ agy }), page = new AbortController();
  await one.call('POST', 'paint', body(), page.signal);
  page.abort();
  open();
  expect(await one.finished()).toMatchObject({ status: 200, body: { usd: 0 } });
  expect(draw).toHaveBeenCalledTimes(1);
});

it('never takes one service in place of the other: a refusal of Google only changes what the next wish is offered', async () => {
  const { agy, draw } = service(), { google, post } = net(), one = engine({ agy, google, maxCostMicros: 2_000_000 });
  expect((await one.call('GET', 'can')).body).not.toHaveProperty('by');
  expect(await one.paint(body({}))).toMatchObject({ status: 409, body: { refusal: true, usd: 0 } });
  expect([post.mock.calls.length, draw.mock.calls.length]).toEqual([1, 0]);
  expect((await one.call('GET', 'can')).body).toMatchObject({ paint: true, by: 'agy' });
  // Still Google by its key, as the person had agreed: refused at the door, and handed to nobody.
  expect(await one.paint(body({}))).toMatchObject({ status: 409, body: { say: expect.stringContaining('Google') as string } });
  expect([post.mock.calls.length, draw.mock.calls.length]).toEqual([1, 0]);
  expect(await one.paint()).toMatchObject({ status: 200, body: { usd: 0 } });
});

it('sends nothing where agy is not chosen, or in a shape its image tool refuses', async () => {
  expect(await engine({}).paint()).toMatchObject({ status: 409, body: { say: expect.stringContaining('switched off') as string } });
  const { agy, draw } = service(), one = engine({ agy });
  await one.call('POST', 'paint', body({ by: 'agy', shape: '5:4' }));
  const key = await paintKey({ ...asked, shape: '5:4' });
  await vi.waitFor(async () => { expect((await one.call('GET', `paint/${key}`)).body.say).toContain('does not draw in this shape'); });
  expect(draw).not.toHaveBeenCalled();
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
