/** A place on drawn boards, filled at the real desk with a played model; and what cg hears where there is no model. */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import { VIEW_SIZE } from '@/lib/fill/holeView';

import type { DeskPicture } from '../pydesk/deskToolsPort';
import { canTestDesk } from '../pydesk/lockedPython';
import { openPyDesk } from '../pydesk/pyDesk';
import { drawTool, type PlaceDrawer } from './pyDeskDraw';

const size = { width: VIEW_SIZE, height: VIEW_SIZE }, view: DeskPicture = { ...size, data: new Uint8ClampedArray(VIEW_SIZE * VIEW_SIZE * 4).fill(90) }, stop = new AbortController().signal;
const GB = 2 ** 30, room = () => Promise.resolve({ level: 'normal' as const, freeBytes: 64 * GB });
const answer = async (drawer: PlaceDrawer | null, memory: Parameters<typeof drawTool>[1] = room): Promise<unknown> => (await drawTool(drawer, memory)({ mb: 700 }, [size])!.make([view], stop)).value.why;
const no = (): Promise<never> => Promise.reject(new Error('Not asked here.'));

afterEach(() => { vi.useRealTimers(); });

it('takes one view of the right size, and tells where nothing came of it', async () => {
  expect([drawTool(null)({ mb: 1 }, [{ width: 400, height: 300 }]), drawTool(null)({ mb: 1 }, []), drawTool(null)({ mb: 1, size: 3 }, [size]), drawTool(null)({}, [size]), drawTool(null)({ mb: NaN }, [size])]).toEqual(Array(5).fill(null));
  expect(await answer({ isHere: () => true, draw: (of) => Promise.resolve(of) })).toBeNull();
  expect([await answer(null), await answer({ isHere: () => false, draw: no })]).toEqual(Array(2).fill('The model that draws a place is not on this Mac.'));
  const silent = 'The model that draws a place did not answer.';
  expect([await answer({ isHere: () => true, draw: no }), await answer({ isHere: () => true, draw: () => Promise.resolve(null) }), await answer({ isHere: () => true, draw: () => Promise.resolve(new Uint8ClampedArray(8)) })]).toEqual(Array(3).fill(silent));
  vi.useFakeTimers();
  const late = answer({ isHere: () => true, draw: () => new Promise(() => undefined) });
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await late).toBe(silent);
});

it('asks no model where the Mac has no memory to spare for it', async () => {
  const short = 'This Mac is short of memory.', drawer: PlaceDrawer = { isHere: () => true, draw: no };
  expect(await answer(drawer, () => Promise.resolve({ level: 'warning', freeBytes: 64 * GB }))).toBe(short);
  expect(await answer(drawer, () => Promise.resolve({ level: 'normal', freeBytes: 1.5 * GB }))).toBe(short);
  expect(await answer({ ...drawer, draw: (of) => Promise.resolve(of) }, () => Promise.resolve({ level: 'normal', freeBytes: 1.8 * GB }))).toBeNull();
});

/** Each row of the place in the mean color of what is seen of that row: boards and joints go on, and the grain is missing. */
const rows: PlaceDrawer['draw'] = (of) => {
  const out = of.slice();
  for (let y = 0; y < VIEW_SIZE; y += 1) {
    const sum = [0, 0, 0]; let many = 0;
    for (let at = y * VIEW_SIZE * 4, end = at + VIEW_SIZE * 4; at < end; at += 4) if (of[at + 3]) { many += 1; for (let c = 0; c < 3; c += 1) sum[c]! += of[at + c]!; }
    for (let at = y * VIEW_SIZE * 4, end = at + VIEW_SIZE * 4; at < end; at += 4) { if (!of[at + 3]) for (let c = 0; c < 3; c += 1) out[at + c] = sum[c]! / Math.max(1, many); out[at + 3] = 255; }
  }
  return Promise.resolve(out);
};

it.runIf(canTestDesk())('fills a place at the desk so that joints go on and nothing outside changes, and gives None without the model', async () => {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'py-draw-')));
  let isHere = true;
  const desk = await openPyDesk({ folder: at, tools: { name: 'played', find: no, cutout: no, more: { draw: drawTool({ isHere: () => isHere, draw: rows }, room) }, close: () => undefined } });
  try {
    const { printed, why } = await desk.run(`
from cg import groundfill
dice = np.random.default_rng(1)
tone = np.where(np.arange(700) % 120 < 6, 40, 130 + 15 * (np.arange(700) // 120 % 3))[:, None] + cv2.GaussianBlur(dice.normal(0, 60, (700, 900)), (0, 0), sigmaX=6, sigmaY=0.7)
photo = np.dstack([np.clip(tone * by, 0, 255) for by in (1.1, 1, 0.8)] + [np.full((700, 900), 255)]).astype(np.uint8)
mask = np.zeros((700, 900)); cv2.ellipse(mask, (450, 350), (290, 210), 0, 0, 360, 1, -1)
hidden = photo.copy(); hidden[mask > 0, :3] = (250, 0, 250)
made = groundfill.filled(hidden, mask).out
near = cv2.dilate(mask, np.ones((9, 9))) > 0
joints = np.zeros_like(near); joints[[y for y in range(150, 550) if y % 120 in (2, 3)], 300:600] = True
print((made[~near] == hidden[~near]).all(), made[joints][:, 1].mean() < 70, 110 < made[mask > 0][:, 1].mean() < 160)`);
    expect([why, printed.trim()]).toEqual([null, 'True True True']);
    isHere = false;
    // Of another photo: what was drawn once is kept.
    expect((await desk.run('print(groundfill.filled(hidden[:, ::-1], mask))')).printed.trim()).toBe('None');
  } finally { await desk.close(); rmSync(at, { recursive: true, force: true }); }
}, 60_000);
