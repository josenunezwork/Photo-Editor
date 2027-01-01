/** The finer edge comes where the networks can draw it now. Everywhere else the mask comes back as it was, and the answer says so. */
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { CutReport } from '@/lib/automation/cutTool/cutReport';

import { canTestDesk, deskEnv } from '../../pydesk/lockedPython';
import { drawIn, suits, type Drawn, type EdgeHost } from './edgeHost';
import { helperIn } from './edgeNetworks';
import { doubtsLeft, edgeName, finerEdge } from './finerEdge';

const SIDE = 300, signal = new AbortController().signal;
/** A red ball on green, and a mask that is a little too large for it. */
const far = (p: number): number => Math.hypot(p % SIDE - 150, Math.floor(p / SIDE) - 150), photo: Pixels = { width: SIDE, height: SIDE, data: Uint8ClampedArray.from({ length: SIDE * SIDE * 4 }, (_, n) => (n % 4 === 3 ? 255 : (far(n >> 2) < 77 ? [200, 40, 30] : [40, 160, 60])[n % 4]!)) };
const MASK = Uint8Array.from({ length: SIDE * SIDE }, (_, p) => Math.round(255 * Math.min(1, Math.max(0, 80.5 - far(p))))), BAND = MASK.map((_, p) => Number(Math.abs(far(p) - 80) < 9));
const drawn = (change: (made: Uint8Array) => void = () => undefined): Drawn => { const made = MASK.map((value, p) => (BAND[p] ? 77 : value)); change(made); return { made, band: BAND }; };
const mac = (own: Partial<EdgeHost> = {}): EdgeHost => ({ lacks: () => null, isSound: () => true, freeBytes: () => Promise.resolve(16e9), others: () => Promise.resolve(0), draw: () => Promise.resolve(drawn()), ...own });
const lacking = (what: ReturnType<EdgeHost['lacks']>) => (): typeof what => what;
const never = (): Promise<never> => Promise.reject(new Error('Nobody is asked.'));

afterEach(() => { vi.useRealTimers(); });

it('takes the edge that the networks drew, and says so', async () => {
  expect(await finerEdge(photo, MASK, signal, { host: mac() })).toEqual({ mask: drawn().made, by: 'networks', why: expect.stringContaining('networks') as string, isPassing: false });
});

it.each([
  ['need a Mac with', { lacks: lacking('mac'), draw: never }, false],
  ['need the Python of the desk', { lacks: lacking('desk'), draw: never }, false],
  ['are not on this Mac', { lacks: lacking('networks'), draw: never }, false],
  ['are damaged', { isSound: () => false, draw: never }, true],
  ['another large model', { others: () => Promise.resolve(1), draw: never }, true],
  ['too little free memory', { freeBytes: () => Promise.resolve(5e9), draw: never }, true],
  ['saw something else', { draw: () => Promise.resolve(null) }, false],
  ['gave no answer', { draw: () => Promise.reject(new Error('It ended by itself.')) }, true],
  ['gave no answer', { freeBytes: () => Promise.reject(new Error('The system does not say.')), draw: never }, true],
  ['gave no answer', { draw: () => Promise.resolve(drawn((made) => { made[150 * SIDE + 150] = 254; })) }, true],
  ['gave no answer', { draw: () => Promise.resolve({ made: new Uint8Array(MASK.length), band: BAND.map(() => 1) }) }, true],
] as const)('gives the mask back as it was where they %s', async (why, own, isPassing) => {
  const given = MASK.slice(), got = await finerEdge(photo, given, signal, { host: mac(own) });
  expect(got).toMatchObject({ by: 'mask', why: expect.stringContaining(why) as string, isPassing });
  expect(got.mask).toBe(given);
  expect(given).toEqual(MASK);
});

it('takes back what was said of the old rim once there is a new one, and keeps what speaks against the thing itself', () => {
  const report: CutReport = { by: 'finder', box: { left: 0, top: 0, right: 9, bottom: 9 }, cutOff: [], touches: [], pieces: 1, loose: 0, holes: 0, unsureInside: 0, filled: 0, soft: 0.05, ragged: 1.2, raggedAt: { left: 0, top: 5, right: 9, bottom: 9 }, rim: { bitten: 0.02, beyond: 0.02, open: 0.05, short: 0.05 }, faint: 0, adrift: [], isRimShared: false, isLeftOut: false, beside: 0, empty: { side: 'top', share: 0 }, past: { side: 'top', share: 0 }, agrees: 1, unclear: 0, unclearAt: [], refilled: [], either: [], foot: null, doubt: 0.5 };
  expect(doubtsLeft({ report, thing: 'shoe' })).toMatchObject({ use: 'yes', say: [] });
  const still = doubtsLeft({ report: { ...report, filled: 0.06, agrees: 0.9 }, thing: 'shoe' });
  expect([still.use, still.say.length, still.say.join(' ')]).toEqual(['look', 2, expect.stringMatching(/opening.* 90 %/u)]);
});

it('asks nobody about a mask without a thing', async () => {
  expect(await finerEdge(photo, MASK.map((value) => value >> 2), signal, { host: mac({ draw: never }) })).toMatchObject({ by: 'mask', why: '', isPassing: false });
});

it('asks for more memory for a larger photo', async () => {
  const free = mac({ freeBytes: () => Promise.resolve(6.5e9) }), large = { width: 8000, height: 6000, data: new Uint8ClampedArray(4) };
  expect((await finerEdge(photo, MASK, signal, { host: free })).by).toBe('networks');
  expect((await finerEdge(large, new Uint8Array(48_000_000).fill(255), signal, { host: free })).why).toContain('too little free memory');
});

it('waits until the caller’s own model has left the memory, and not for long', async () => {
  vi.useFakeTimers();
  let loaded = 1;
  const host = mac({ others: () => Promise.resolve(loaded) }), asked = async (makeRoom: () => void): Promise<string> => { const made = finerEdge(photo, MASK, signal, { host, makeRoom }); await vi.advanceTimersByTimeAsync(20_000); return (await made).by; };
  expect(await asked(() => undefined)).toBe('mask');
  expect(await asked(() => { setTimeout(() => { loaded = 0; }, 800); })).toBe('networks');
});

it('draws one photo after the other', async () => {
  let now = 0, most = 0;
  const host = mac({ draw: async () => { now += 1; most = Math.max(most, now); await new Promise((done) => { setTimeout(done, 5); }); now -= 1; return drawn(); } });
  await Promise.all([1, 2, 3].map(() => finerEdge(photo, MASK, signal, { host })));
  expect(most).toBe(1);
});

it('ends where the person ends it, and the next photo still gets its edge', async () => {
  const stop = new AbortController(), host = mac({ draw: () => { stop.abort(); return Promise.reject(new Error('It was ended.')); } });
  await expect(finerEdge(photo, MASK, stop.signal, { host })).rejects.toThrow('abort');
  expect((await finerEdge(photo, MASK, signal, { host: mac() })).by).toBe('networks');
});

it('does not let a photo that waits for others hold up the Stop', async () => {
  const stop = new AbortController(), ended = AbortSignal.abort();
  let go = (): void => undefined;
  const first = finerEdge(photo, MASK, signal, { host: mac({ draw: () => new Promise((done) => { go = () => { done(drawn()); }; }) }) }), waits = finerEdge(photo, MASK, stop.signal, { host: mac({ draw: never }) });
  stop.abort();
  await expect(waits).rejects.toThrow('abort');
  await expect(finerEdge(photo, MASK, ended, { host: mac({ draw: never }) })).rejects.toThrow('abort');
  go();
  expect((await first).by).toBe('networks');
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
    const host = mac({ draw: (...given) => drawIn(folder, ...given) }), { by, mask } = await finerEdge(photo, MASK, signal, { host }), at = (x: number): number | undefined => mask[150 * SIDE + x];
    expect([by, at(150), at(224), at(229), at(290)]).toEqual(['networks', 255, 255, 0, 0]);
    expect(readFileSync(join(folder, 'asked'), 'utf8').trim().split('\n')).toEqual(['PermissionError', `outline ${3 * 4 * 1024 ** 2}`, 'rest', `strands ${4 * 4 * 1024 ** 2}`]);
    helper('#!/bin/sh\nexit 1\n');
    await expect(drawIn(folder, photo, MASK, signal)).rejects.toThrow();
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
