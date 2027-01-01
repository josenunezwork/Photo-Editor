import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { blank, cut, sized } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';

import { decodeGeminiJpeg } from '../../../scripts/generalImageWorker/geminiJpegDecode';
import { readGeminiJpegGeometry } from '../../../scripts/generalImageWorker/geminiJpegGeometry';
import { grown, placeOf, playedPainter, playedPlan, savedFirst, seeded, type MadeTruth, type PlayedReply } from './playedPainter';
import { isNearTruth, scoreAgainstTruth } from './truthScore';

const WIDE = 320, HIGH = 240, THING = { left: 60, top: 90, right: 120, bottom: 150 };
/** A ground with something to hold on to everywhere, and a red square laid on it. */
function made(): MadeTruth {
  const truth = blank(WIDE, HIGH), next = seeded('ground'), net = Array.from({ length: 21 * 16 }, () => 70 + next() * 110);
  for (let y = 0; y < HIGH; y += 1) for (let x = 0; x < WIDE; x += 1) { const u = x / 16, v = y / 16, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, at = (y * WIDE + x) * 4, tone = (net[j * 21 + i]! * (1 - a) + net[j * 21 + i + 1]! * a) * (1 - b) + (net[(j + 1) * 21 + i] ?? 100) * (1 - a) * b + (net[(j + 1) * 21 + i + 1] ?? 100) * a * b; truth.data.set([tone, tone * 0.9, tone * 0.8, 255], at); }
  const photo: Pixels = { ...truth, data: truth.data.slice() }, thing = blank(WIDE, HIGH), raw = new Uint8Array(WIDE * HIGH);
  for (let y = THING.top; y < THING.bottom; y += 1) for (let x = THING.left; x < THING.right; x += 1) { const p = y * WIDE + x; raw[p] = 255; photo.data.set([210, 20, 20, 255], p * 4); thing.data.set([210, 20, 20, 255], p * 4); }
  return { made: { kind: 'remove', at: [0, 0], thing: 'box|cube' }, photo, truth, thing, other: null, differs: grown(raw, WIDE, 3) };
}
const ask = (part: Pixels, words: string) => ({ png: encodeRgba8PngFastBytes({ width: part.width, height: part.height, data: new Uint8Array(part.data) }), width: part.width, height: part.height, words, shape: '4:3', key: 'k', others: [], whole: true }), stop = new AbortController().signal;

it('answers a question about the made thing with the truth, says that it was played, and is the same again', async () => {
  const truth = made(), told: PlayedReply[] = [], send = playedPainter({ truth, by: 'google', sort: 'usual', seed: '1', onPlayed: (one) => { told.push(one); }, onNone: () => undefined });
  const [one, again] = await Promise.all([send(ask(truth.photo, 'Take the box away.'), stop), send(ask(truth.photo, 'Take the box away.'), stop)]), bytes = one.image!.bytes, size = readGeminiJpegGeometry(bytes);
  if (!size) throw new Error('No size can be read from the reply.');
  expect(Buffer.from(bytes).equals(Buffer.from(again.image!.bytes))).toBe(true);
  expect(one.usd).toBe(0);
  expect(JSON.parse(Buffer.from(one.raw).toString())).toMatchObject({ played: true });
  expect(told[0]).toMatchObject({ by: 'google', sort: 'usual', miss: null });
  const back = sized({ ...size, data: new Uint8ClampedArray(await decodeGeminiJpeg(bytes, size.width, size.height, stop, '1K')) }, truth.truth), score = scoreAgainstTruth(back, truth)!;
  expect(isNearTruth(score), JSON.stringify(score)).toBe(true);
  // No cleaner than a real one: hardly a pixel is the truth's own.
  expect(back.data.filter((value, at) => at % 4 !== 3 && value === truth.truth.data[at]).length).toBeLessThan(back.data.length * 0.4);
});

it('has no picture where no truth is known: other things, and other photos', async () => {
  const truth = made(), why: string[] = [], send = playedPainter({ truth, by: 'agy', sort: 'good', seed: '1', onPlayed: () => { throw new Error('played'); }, onNone: (one) => { why.push(one); } });
  await expect(send(ask(truth.photo, 'Take the lamp away.'), stop)).rejects.toMatchObject({ notSent: true, message: 'there is no image model here.' });
  const other = blank(WIDE, HIGH), next = seeded('another');
  for (let at = 0; at < other.data.length; at += 1) other.data[at] = at % 4 === 3 ? 255 : next() * 255;
  await expect(send(ask(other, 'Take the box away.'), stop)).rejects.toMatchObject({ notSent: true });
  expect(why).toHaveLength(2);
});

it('makes nothing up past the sides of the truth', async () => {
  const { photo, truth } = made(), wider: MadeTruth = { made: { kind: 'wider', at: [0, 0], thing: 'photo|ground' }, photo: cut(photo, { left: 0, top: 0, right: 220, bottom: HIGH }), truth, thing: null, other: null, differs: new Uint8Array(WIDE * HIGH).fill(255) }, why: string[] = [];
  const frame = (left: number): Pixels => { const out = blank(WIDE, HIGH); out.data.fill(255); for (let y = 0; y < HIGH; y += 1) out.data.set(wider.photo.data.subarray(y * 220 * 4, (y + 1) * 220 * 4), (y * WIDE + left) * 4); return out; };
  const send = playedPainter({ truth: wider, by: 'google', sort: 'good', seed: '1', onPlayed: () => undefined, onNone: (one) => { why.push(one); } });
  expect((await send(ask(frame(0), 'Let the ground go on.'), stop)).image).not.toBeNull();
  await expect(send(ask(frame(50), 'Let the ground go on.'), stop)).rejects.toMatchObject({ notSent: true });
  expect(why[0]).toContain('% of it lies past');
});

it('gives a saved real reply first, and only for the same question', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'saved-reply-')), told: string[] = [], body = Buffer.from('pictureraw'), part = made().photo;
  try {
    writeFileSync(join(folder, 'k.reply'), Buffer.concat([Buffer.from(`${JSON.stringify({ usd: 0.1, mimeType: 'image/jpeg', picture: 7, sha256: createHash('sha256').update(body).digest('hex') })}\n`), body]));
    const send = savedFirst([folder], (key) => { told.push(key); }, null), got = await send(ask(part, 'Take the box away.'), stop);
    expect([Buffer.from(got.image!.bytes).toString(), Buffer.from(got.raw).toString(), got.usd]).toEqual(['picture', 'raw', 0]);
    await expect(send({ ...ask(part, 'Take the box away.'), key: 'other' }, stop)).rejects.toMatchObject({ notSent: true });
    expect(told).toEqual(['k']);
  } finally { rmSync(folder, { recursive: true }); }
});

it('finds the photo in a part of it and in a larger frame', () => {
  const { photo } = made(), part = placeOf(photo, cut(photo, { left: 40, top: 30, right: 240, bottom: 180 }))!, frame = blank(WIDE + 90, HIGH);
  frame.data.fill(128);
  for (let y = 0; y < HIGH; y += 1) frame.data.set(photo.data.subarray(y * WIDE * 4, (y + 1) * WIDE * 4), (y * frame.width + 50) * 4);
  const larger = placeOf(photo, frame)!;
  expect([part.tx, part.ty, larger.tx, larger.ty].map((n) => Math.round(n))).toEqual([-40, -30, 50, 0]);
});

it('goes wrong as often as real ones did', () => {
  const plans = Array.from({ length: 2000 }, (_, n) => playedPlan(`many ${n.toString()}`, 'mixed')), share = (sort: string): number => plans.filter((one) => one.sort === sort).length / plans.length;
  expect(share('bad')).toBeGreaterThan(0.09);
  expect(share('bad')).toBeLessThan(0.15);
  expect(plans.every(({ miss, sort }) => (miss !== null) === (sort === 'bad'))).toBe(true);
});

it('tells the truth from the photo as it was and from a gray patch', () => {
  const truth = made(), patch: Pixels = { ...truth.truth, data: truth.truth.data.slice() };
  for (let y = THING.top; y < THING.bottom; y += 1) for (let x = THING.left; x < THING.right; x += 1) patch.data.set([200, 200, 200, 255], (y * WIDE + x) * 4);
  expect(scoreAgainstTruth(truth.truth, truth)).toMatchObject({ place: 0, rest: 0, outside: 0, join: 0, detail: 1 });
  expect(scoreAgainstTruth(truth.photo, truth)!.rest).toBeGreaterThan(0.9);
  expect(isNearTruth(scoreAgainstTruth(patch, truth)!)).toBe(false);
});

// A played picture taken for a paid one would be a lie to the person who pays: nothing that ships may reach it.
it('is reached by the bench alone', () => {
  const root = join(import.meta.dirname, '..', '..', '..'), found = execFileSync('git', ['ls-files', '-z', '--', 'src', 'desktop/src', 'scripts', 'desktop/scripts'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').length;
  expect(found).toBeGreaterThan(1000);
  let users = '';
  try { users = execFileSync('git', ['grep', '-lE', 'playedPainter|askHarness/runRoad', '--', 'src/**/*.ts', 'src/**/*.tsx', 'desktop/src', 'scripts', 'desktop/scripts/*.mjs'], { cwd: root, encoding: 'utf8' }); } catch (error) { if ((error as { status?: number }).status !== 1) throw error; }
  expect(users).toBe('');
});
