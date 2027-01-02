/** The finer edge comes where the networks can draw it now. Everywhere else the mask comes back as it was, and the answer says so. */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { readCut, saidOfLine, saidOfRim, withRimShared, type CutReport } from '@/lib/automation/cutTool/cutReport';
import { viewOf } from '@/lib/automation/cutTool/small';

import { canTestDesk, deskEnv } from '../../pydesk/lockedPython';
import { inTurn, type LargeModel } from '../largeModels';
import { drawIn, drawWarm, edgeName, endEdgeWorker, lacksRoom, restEdgeWorker, suits, thisMac, type Drawn, type EdgeHost } from './edgeHost';
import { helperIn } from './edgeNetworks';
import { finerEdge, redrawn, seenAlike, stillSaid } from './finerEdge';

/** Nobody waits in truth. */
const clock = vi.hoisted(() => ({ now: 0 }));
vi.mock('node:timers/promises', () => ({ setTimeout: (ms: number, _: unknown, { signal }: { signal: AbortSignal }) => Promise.resolve().then(() => { signal.throwIfAborted(); clock.now += ms; }) }));

const SIDE = 300, signal = new AbortController().signal;
/** A red ball on green, and a mask that is a little too large for it. */
const far = (p: number): number => Math.hypot(p % SIDE - 150, Math.floor(p / SIDE) - 150), photo: Pixels = { width: SIDE, height: SIDE, data: Uint8ClampedArray.from({ length: SIDE * SIDE * 4 }, (_, n) => (n % 4 === 3 ? 255 : (far(n >> 2) < 77 ? [200, 40, 30] : [40, 160, 60])[n % 4]!)) };
const MASK = Uint8Array.from({ length: SIDE * SIDE }, (_, p) => Math.round(255 * Math.min(1, Math.max(0, 80.5 - far(p))))), BAND = MASK.map((_, p) => Number(Math.abs(far(p) - 80) < 9));
const drawn = (change: (made: Uint8Array) => void = () => undefined): Drawn => { const made = MASK.map((value, p) => (BAND[p] ? 77 : value)); change(made); return { made, band: BAND, isSame: true }; };
const mac = (own: Partial<EdgeHost> = {}): EdgeHost => ({ lacks: () => null, isSound: () => true, freeBytes: () => 16e9, others: () => Promise.resolve(0), draw: () => Promise.resolve(drawn()), ...own });
const lacking = (what: ReturnType<EdgeHost['lacks']>) => (): typeof what => what;
const never = (): Promise<never> => Promise.reject(new Error('Nobody is asked.'));

it('takes the edge that the networks drew, and says so', async () => {
  expect(await finerEdge(photo, MASK, signal, { host: mac() })).toEqual({ mask: drawn().made, by: 'networks', why: expect.stringContaining('networks') as string, isPassing: false, isSame: true });
});

it.each([
  ['need a Mac with', { lacks: lacking('mac'), draw: never }, false],
  ['need the Python of the desk', { lacks: lacking('desk'), draw: never }, false],
  ['are not on this Mac', { lacks: lacking('networks'), draw: never }, false],
  ['are damaged', { isSound: () => false, draw: never }, true],
  ['another large model', { others: () => Promise.resolve(1), draw: never }, true],
  ['too little free memory', { freeBytes: () => 5e9, draw: never }, true],
  ['saw something else', { draw: () => Promise.resolve(null) }, false],
  ['gave no answer', { draw: () => Promise.reject(new Error('It ended by itself.')) }, true],
  ['gave no answer', { others: () => Promise.reject(new Error('The system does not say.')), draw: never }, true],
  ['gave no answer', { draw: () => Promise.resolve(drawn((made) => { made[150 * SIDE + 150] = 254; })) }, true],
  ['gave no answer', { draw: () => Promise.resolve({ made: new Uint8Array(MASK.length), band: BAND.map(() => 1), isSame: true }) }, true],
] as const)('gives the mask back as it was where they %s', async (why, own, isPassing) => {
  const given = MASK.slice(), got = await finerEdge(photo, given, signal, { host: mac(own) });
  expect(got).toMatchObject({ by: 'mask', why: expect.stringContaining(why) as string, isPassing, isSame: false });
  expect(got.mask).toBe(given);
  expect(given).toEqual(MASK);
});

it('takes back what was said of the old rim once there is a new one, and keeps what speaks against the thing itself', () => {
  const report: CutReport = { by: 'finder', box: { left: 0, top: 0, right: 9, bottom: 9 }, cutOff: [], touches: [], pieces: 1, loose: 0, holes: 0, unsureInside: 0, filled: 0, soft: 0.05, ragged: 1.2, raggedAt: { left: 0, top: 5, right: 9, bottom: 9 }, rim: { bitten: 0.02, beyond: 0.02, open: 0.05, short: 0.05 }, isRimShared: false, isLeftOut: false, beside: 0, empty: { side: 'top', share: 0 }, past: { side: 'top', share: 0 }, agrees: 1, unclear: 0, unclearAt: [], refilled: [], either: [], foot: null, faint: 0, adrift: [], doubt: 0.5 };
  expect(redrawn({ report, thing: 'shoe' })).toMatchObject({ use: 'yes', say: [], report: { raggedAt: null } });
  const still = redrawn({ report: { ...report, filled: 0.06, agrees: 0.9 }, thing: 'shoe' });
  expect([still.use, still.say.length, still.say.join(' ')]).toEqual(['look', 2, expect.stringMatching(/opening.* 90 %/u)]);
  // Whether what is solid is a hole is no question where a third one sees the same thing. What is open may be a pale part all the same, thin parts and filled gaps are finer than it can tell apart, and that two looks differ still is a question.
  const open = { report: { ...report, filled: 0.06, faint: 0.6, unclear: 2, unclearAt: ['at the left'], refilled: ['at the right'], adrift: ['at the top'], either: ['in the middle'], agrees: 0.9 }, thing: 'shoe' };
  expect([redrawn(open).say.length, seenAlike(open).say]).toEqual([7, ['was filled in', 'Its thin parts', 'hangs free in an opening', ' 90 %', 'It is open in the middle'].map((part) => expect.stringContaining(part) as string)]);
  // A set has only the words of the report.
  const { say } = withRimShared(report, 'shoe');
  expect([say.length, saidOfRim(`The photo is small. ${say.join(' ')} ${still.say.join(' ')}`)]).toEqual([3, say]);
});

it('keeps what the cutter said of the line of the old rim as long as the finished one lies there still', () => {
  const all = { left: 0, top: 0, right: SIDE, bottom: SIDE }, lineOf = (cover: Uint8Array): readonly string[] => saidOfLine(readCut({ by: 'finder', view: viewOf(photo, all), cover, area: all, asked: all, thing: 'ball', agrees: 1, filled: 0, isLeftOut: false, loose: 0, ends: [], touches: [] }).say.join(' '));
  /** At its right a strip of the ground came along, or one of it is gone. */
  const ball = (by = 0): Uint8Array => MASK.map((_, p) => (far(p) < 77 + (p % SIDE > 190 ? by : 0) ? 255 : 0)), wide = lineOf(ball(8)), narrow = lineOf(ball(-8));
  expect([wide.join(' '), narrow.join(' '), lineOf(ball())]).toEqual([expect.stringContaining('a strip of the ground'), expect.stringContaining('a piece may be bitten off'), []]);
  for (const [said, made, still] of [[wide, 8, wide], [wide, 0, []], [narrow, -8, narrow], [narrow, 0, []], [[], 8, []]] as const) expect(stillSaid(`The photo is small. ${said.join(' ')}`, photo, ball(made))).toEqual(still);
  expect(stillSaid(wide.join(' '), photo, new Uint8Array(SIDE * SIDE))).toEqual([]);
  // Tufts have no line that could miss an edge.
  const tufted = (tuft: number): Uint8Array => MASK.map((_, p) => (far(p) < 77 ? 255 : p < SIDE * 150 && far(p) < 96 && Math.floor(Math.atan2(Math.floor(p / SIDE) - 150, p % SIDE - 150) * 40) % 2 === 0 ? tuft : 0));
  expect([tufted(255), tufted(128)].map((made) => stillSaid(wide.join(' '), photo, made))).toEqual([wide, []]);
});

it('asks nobody about a mask without a thing', async () => {
  expect(await finerEdge(photo, MASK.map((value) => value >> 2), signal, { host: mac({ draw: never }) })).toMatchObject({ by: 'mask', why: '', isPassing: false });
});

it('asks for more memory for a larger photo', async () => {
  const free = mac({ freeBytes: () => 6.5e9 }), large = { width: 8000, height: 6000, data: new Uint8ClampedArray(4) };
  expect((await finerEdge(photo, MASK, signal, { host: free })).by).toBe('networks');
  expect((await finerEdge(large, new Uint8Array(48_000_000).fill(255), signal, { host: free })).why).toContain('too little free memory');
});

it('comes in once the cutter of this process has left the memory, and looks for room only then', async () => {
  let isThere = false;
  const cutter: LargeModel = { rest: async () => { await new Promise((done) => { setTimeout(done, 5); }); isThere = false; }, end: () => undefined }, host = mac({ others: () => Promise.resolve(Number(isThere)) });
  const cut = inTurn(cutter, () => { isThere = true; return Promise.resolve(); }, signal), edge = finerEdge(photo, MASK, signal, { host });
  await cut;
  expect((await edge).by).toBe('networks');
});

it('draws one photo after the other', async () => {
  let now = 0, most = 0;
  const host = mac({ draw: async () => { now += 1; most = Math.max(most, now); await new Promise((done) => { setTimeout(done, 5); }); now -= 1; return drawn(); } });
  await Promise.all([1, 2, 3].map(() => finerEdge(photo, MASK, signal, { host })));
  expect(most).toBe(1);
});

it('waits for room as long as a desk has patience for all its photos together, and lets others have their turn meanwhile', async () => {
  const from = clock.now, patience = { left: 10_000 }, leaves = { in: 7000 }, time = (): number => clock.now - from, host = mac({ others: () => Promise.resolve(Number(time() < leaves.in)) });
  const waits = finerEdge(photo, MASK, signal, { host, patience }), beside = inTurn({ rest: () => Promise.resolve(), end: () => undefined }, () => Promise.resolve(time()), signal);
  expect([(await waits).by, patience.left, await beside < 7000]).toEqual(['networks', 1000, true]);
  leaves.in = Infinity;
  expect([await finerEdge(photo, MASK, signal, { host, patience }), patience.left]).toMatchObject([{ by: 'mask', isPassing: true }, 0]);
  // Nobody waits any more, and whoever has no patience never did.
  for (const how of [{ host, patience }, { host }]) expect((await finerEdge(photo, MASK, signal, how)).by).toBe('mask');
  expect(time()).toBe(10_000);
});

it('ends its waiting where the person ends it', async () => {
  const stop = new AbortController(), host = mac({ others: () => { if (clock.now > 50_000) stop.abort(); return Promise.resolve(1); } });
  await expect(finerEdge(photo, MASK, stop.signal, { host, patience: { left: Infinity } })).rejects.toThrow('abort');
});

it('ends where the person ends it, and the next photo still gets its edge', async () => {
  const stop = new AbortController(), host = mac({ draw: () => { stop.abort(); return Promise.reject(new Error('It was ended.')); } });
  await expect(finerEdge(photo, MASK, stop.signal, { host })).rejects.toThrow('abort');
  expect((await finerEdge(photo, MASK, signal, { host: mac() })).by).toBe('networks');
});

it('asks nothing for a photo that was ended while it waited for the one before', async () => {
  const stop = new AbortController(), draw = vi.fn(mac().draw), first = finerEdge(photo, MASK, signal, { host: mac({ draw: () => { stop.abort(); return Promise.resolve(drawn()); } }) }), waits = finerEdge(photo, MASK, stop.signal, { host: mac({ draw }) });
  await expect(waits).rejects.toThrow('abort');
  await expect(finerEdge(photo, MASK, AbortSignal.abort(), { host: mac({ draw }) })).rejects.toThrow('abort');
  expect([(await first).by, draw.mock.calls.length]).toEqual(['networks', 0]);
});

it('hands on whose mask it is, and whether its openings are settled', async () => {
  const draw = vi.fn(mac().draw);
  for (const how of [{}, { isOwn: true }, { isSettled: true }]) await finerEdge(photo, MASK, signal, { host: mac({ draw }), ...how });
  expect(draw.mock.calls.map(([{ isOwn, isSettled }]) => [isOwn, isSettled])).toEqual([[false, false], [true, false], [false, true]]);
});

it('has a name only where the networks are here', () => {
  expect([edgeName({ lacks: () => 'networks' }), edgeName({ lacks: () => null })]).toEqual([null, expect.stringMatching(/^fine edge \w{12}$/u)]);
});

it('names a command only on a Mac where it can help', async () => {
  const told = async (lacks: 'mac' | 'networks'): Promise<boolean> => (await finerEdge(photo, MASK, signal, { host: mac({ lacks: () => lacks }) })).why.includes('npm run');
  expect([await told('mac'), await told('networks')]).toEqual([false, true]);
  const own = { arch: 'arm64', memory: 16 * 1024 ** 3, platform: 'darwin', system: '24.0.0' };
  expect([own, { ...own, memory: 8 * 1024 ** 3 }, { ...own, arch: 'x64' }, { ...own, system: '23.6.0' }, { ...own, platform: 'linux' }].map(suits)).toEqual([true, false, false, false, false]);
});

/** In the place of the networks: both see the ball as it is. It writes down what it was asked, and whether it could reach anybody. */
const MADE_UP = `import json, socket, sys, numpy as np
def note(*words): print(*words, file=open(sys.argv[1] + '/asked', 'a'))
try: socket.create_connection(('127.0.0.1', 9), 1); note('open')
except OSError as error: note(type(error).__name__)
y, x = np.mgrid[:1024, :1024]
def ball(at, scale): return np.clip(77.5 - np.hypot(x - at, y - at) * scale, 0, 1).astype(np.float32).tobytes()
for line in iter(sys.stdin.buffer.readline, b''):
    said = json.loads(line); got = [len(sys.stdin.buffer.read(size)) for size in said.get('bytes', [])]
    note(said['is'], *got)
    made = {'outline': lambda: [ball(512, 225 / 1024)], 'strands': lambda: [ball(112, 1)], 'rest': lambda: []}[said['is']]()
    sys.stdout.buffer.write(json.dumps({'is': 'made', 'bytes': [len(one) for one in made]}).encode() + b'\\n' + b''.join(made)); sys.stdout.buffer.flush()
`;
it.runIf(canTestDesk())('goes through the rules in a process of its own that reaches nobody, one network in memory at a time', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'finer-edge-')), helper = (text: string): void => { writeFileSync(helperIn(folder), text); chmodSync(helperIn(folder), 0o700); };
  try {
    helper(`#!${join(deskEnv(), 'bin/python')}\n${MADE_UP}`);
    const host = mac({ draw: (...given) => drawIn(folder, ...given) }), { by, isSame, mask } = await finerEdge(photo, MASK, signal, { host }), at = (x: number): number | undefined => mask[150 * SIDE + x];
    expect([by, isSame, at(150), at(224), at(229), at(290)]).toEqual(['networks', true, 255, 255, 0, 0]);
    expect(readFileSync(join(folder, 'asked'), 'utf8').trim().split('\n')).toEqual(['PermissionError', `outline ${3 * 4 * 1024 ** 2}`, 'rest', `strands ${4 * 4 * 1024 ** 2}`]);
    // A card with the ball on it, which a program drew: the networks see the ball alone.
    const card = MASK.map((_, p) => (Math.abs(p % SIDE - 150) < 85 && Math.abs(Math.floor(p / SIDE) - 150) < 85 ? 255 : 0));
    expect([await drawIn(folder, { photo, mask: card, isOwn: true, isSettled: false }, signal), (await drawIn(folder, { photo, mask: card, isOwn: false, isSettled: false }, signal))?.made.length]).toEqual([null, card.length]);
    helper('#!/bin/sh\nexit 1\n');
    await expect(drawIn(folder, { photo, mask: MASK, isOwn: false, isSettled: false }, signal)).rejects.toThrow();
    // One that hangs and does not listen ends with the Stop, too.
    helper('#!/bin/sh\necho $$ > "$1/pid.part" && mv "$1/pid.part" "$1/pid"\nexec /bin/sleep 600\n');
    const stop = new AbortController(), asked = finerEdge(photo, MASK, stop.signal, { host });
    await vi.waitUntil(() => existsSync(join(folder, 'pid')), 30_000);
    stop.abort();
    await expect(asked).rejects.toThrow('abort');
    const pid = Number(readFileSync(join(folder, 'pid'), 'utf8'));
    await vi.waitUntil(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, 10_000);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

it.runIf(canTestDesk())('keeps the memory guard and cross-process lock honest across warm and rested fine-edge turns', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'finer-edge-warm-')), askedPath = join(folder, 'asked');
  const python = join(deskEnv(), 'bin/python');
  const isLocked = (): boolean => execFileSync(python, ['-c', 'import fcntl, os, sys\nfd = os.open(sys.argv[1], os.O_RDWR | os.O_CREAT, 0o600)\ntry:\n    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)\n    print("free")\nexcept BlockingIOError:\n    print("locked")\nfinally:\n    os.close(fd)', join(folder, 'in-use')], { encoding: 'utf8' }).trim() === 'locked';
  const asked = (): string[] => readFileSync(askedPath, 'utf8').trim().split('\n').map((line) => line.split(' ')[0]!);
  const others = vi.spyOn(thisMac, 'others').mockResolvedValue(0);
  let free = 6.0e9;
  const freeBytes = vi.spyOn(thisMac, 'freeBytes').mockImplementation(() => free);
  try {
    writeFileSync(helperIn(folder), `#!${python}\n${MADE_UP}`);
    chmodSync(helperIn(folder), 0o700);
    // Above cold (5.7 GB) but below both-networks (6.7 GB): rests both networks and releases the cross-process lock.
    expect(await lacksRoom(MASK.length, thisMac)).toBeNull();
    expect((await drawWarm(folder, { photo, mask: MASK, isOwn: false, isSettled: false }, signal))?.isSame).toBe(true);
    expect(asked()).toEqual(['PermissionError', 'outline', 'rest', 'strands', 'rest']);
    expect(isLocked()).toBe(false);
    // Because both networks were rested, a later photo still needs cold headroom.
    free = 2.5e9;
    expect(await lacksRoom(MASK.length, thisMac)).toBe('full');
    free = 3.6e9;
    expect(await lacksRoom(MASK.length, thisMac)).toBe('full');
    // With room for both networks, keep=true keeps them loaded and holds the cross-process lock until rested.
    free = 7.5e9;
    expect(await lacksRoom(MASK.length, thisMac)).toBeNull();
    const beforeKeep = asked().length;
    expect((await drawWarm(folder, { photo, mask: MASK, isOwn: false, isSettled: false }, signal))?.isSame).toBe(true);
    expect(asked().slice(beforeKeep)).toEqual(['PermissionError', 'outline', 'strands']);
    expect(isLocked()).toBe(true);
    // Resting the warm worker kills it and releases the cross-process lock.
    await restEdgeWorker();
    expect(isLocked()).toBe(false);
    // Even after synchronous endEdgeWorker(), restEdgeWorker() and lacksRoom() wait until the exiting process releases its lock.
    expect((await drawWarm(folder, { photo, mask: MASK, isOwn: false, isSettled: false }, signal))?.isSame).toBe(true);
    expect(isLocked()).toBe(true);
    endEdgeWorker();
    await restEdgeWorker();
    expect(isLocked()).toBe(false);
    expect((await drawWarm(folder, { photo, mask: MASK, isOwn: false, isSettled: false }, signal))?.isSame).toBe(true);
    expect(isLocked()).toBe(true);
    let lockedWhenOthersChecked = true;
    others.mockImplementationOnce(async () => { lockedWhenOthersChecked = isLocked(); return 0; });
    endEdgeWorker();
    expect(await lacksRoom(MASK.length, thisMac)).toBeNull();
    expect(lockedWhenOthersChecked).toBe(false);
    // An early 'other' response keeps only 'outline' loaded (and locked), so 3.6 GB is not enough to keep 'strands' too.
    free = 7.5e9;
    const card = MASK.map((_, p) => (Math.abs(p % SIDE - 150) < 85 && Math.abs(Math.floor(p / SIDE) - 150) < 85 ? 255 : 0));
    expect(await drawWarm(folder, { photo, mask: card, isOwn: true, isSettled: false }, signal)).toBeNull();
    expect(isLocked()).toBe(true);
    free = 3.6e9;
    expect(await lacksRoom(MASK.length, thisMac)).toBeNull();
    const beforeHalf = asked().length;
    expect((await drawWarm(folder, { photo, mask: MASK, isOwn: false, isSettled: false }, signal))?.isSame).toBe(true);
    expect(asked().slice(beforeHalf)).toEqual(['outline', 'rest', 'strands', 'rest']);
    expect(isLocked()).toBe(false);
  } finally {
    await restEdgeWorker();
    others.mockRestore();
    freeBytes.mockRestore();
    rmSync(folder, { recursive: true, force: true });
  }
});

it.runIf(canTestDesk())('ref-holds the warm worker while restEdgeWorker waits for it to exit', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'finer-edge-rest-'));
  const python = join(deskEnv(), 'bin/python');
  try {
    writeFileSync(helperIn(folder), `#!${python}\n${MADE_UP}`);
    chmodSync(helperIn(folder), 0o700);
    const { build } = await import('esbuild');
    const bundle = join(folder, 'edgeHost.mjs');
    await build({ entryPoints: [join(import.meta.dirname, 'edgeHost.ts')], bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile: bundle, logLevel: 'warning', define: { 'import.meta.dirname': JSON.stringify(join(import.meta.dirname, '../../pydesk')) } });
    const runner = join(folder, 'check.mjs');
    writeFileSync(runner, `import { drawWarm, restEdgeWorker } from ${JSON.stringify(bundle)};
const SIDE = 300, far = (p) => Math.hypot(p % SIDE - 150, Math.floor(p / SIDE) - 150);
const photo = { width: SIDE, height: SIDE, data: Uint8ClampedArray.from({ length: SIDE * SIDE * 4 }, (_, n) => (n % 4 === 3 ? 255 : (far(n >> 2) < 77 ? [200, 40, 30] : [40, 160, 60])[n % 4])) };
const mask = Uint8Array.from({ length: SIDE * SIDE }, (_, p) => Math.round(255 * Math.min(1, Math.max(0, 80.5 - far(p)))));
await drawWarm(${JSON.stringify(folder)}, { photo, mask, isOwn: false, isSettled: false }, new AbortController().signal);
await restEdgeWorker();
console.log('RESTED_CLEANLY');
`);
    const out = execFileSync(process.execPath, [runner], { encoding: 'utf8' });
    expect(out.trim()).toBe('RESTED_CLEANLY');
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
