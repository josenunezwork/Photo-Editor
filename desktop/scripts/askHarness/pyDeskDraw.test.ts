/** A place on drawn boards, filled at the real desk with a played model; when cg.clear asks that model; and what cg hears where there is none. */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import { VIEW_SIZE } from '@/lib/fill/holeView';

import type { DeskPicture } from '../pydesk/deskToolsPort';
import { canTestDesk } from '../pydesk/lockedPython';
import { openPyDesk } from '../pydesk/pyDesk';
import { drawTool, type PlaceDrawer } from './pyDeskDraw';
import { clearTool, judgeTool } from './pyDeskFill';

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

/** Each row of the place goes on from both ends with what is seen of that row, mirrored, the one fading into the other: boards, joints and grain, and no cut. */
const rows: PlaceDrawer['draw'] = (of) => {
  const out = of.slice();
  for (let y = 0; y < VIEW_SIZE; y += 1) {
    const isSeen = (x: number): boolean => x >= 0 && x < VIEW_SIZE && of[(y * VIEW_SIZE + x) * 4 + 3]! > 0, pixel = (x: number): Uint8ClampedArray => of.subarray((y * VIEW_SIZE + x) * 4, (y * VIEW_SIZE + x) * 4 + 4);
    for (let x = 0; x < VIEW_SIZE; x += 1) {
      if (isSeen(x)) continue;
      let left = x, right = x;
      while (left >= 0 && !isSeen(left)) left -= 1;
      while (right < VIEW_SIZE && !isSeen(right)) right += 1;
      const before = 2 * left - x + 1, behind = 2 * right - x - 1, sides = [[left, before, right - x], [right, behind, x - left]].filter(([rim]) => isSeen(rim!)).map(([rim, far, part]) => ({ of: pixel(isSeen(far!) ? far! : rim!), part: part! }));
      const all = sides.reduce((sum, { part }) => sum + part, 0);
      if (all) out.set([0, 1, 2, 3].map((c) => sides.reduce((sum, side) => sum + side.of[c]! * side.part, 0) / all), (y * VIEW_SIZE + x) * 4);
    }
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

it.runIf(canTestDesk())('is asked by cg.clear where the first way shows on uneven ground, and never on plain ground, whatever the mask is like', async () => {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'py-draw-'))), bowl = resolve(import.meta.dirname, '../../../src/ui/hub/samples/sample-product-bowl.jpg');
  let asked = 0;
  // Both tools ask one and the same model whether it is here. The chain of the app gets nothing out of it here, so each view that it draws was asked for by cg.
  const more = { clear: clearTool({ isHere: () => true, draw: no }), draw: drawTool({ isHere: () => true, draw: (of, signal) => { asked += 1; return rows(of, signal); } }, room), judge: judgeTool };
  const desk = await openPyDesk({ folder: at, photos: [bowl], tools: { name: 'played', find: no, cutout: no, more, close: () => undefined } });
  const print = async (code: string): Promise<unknown> => { const { printed, why } = await desk.run(code); expect(why).toBeNull(); return JSON.parse(printed.trim().split('\n').at(-1)!); };
  try {
    // The whole mask, and one that leaves a third of the bowl standing.
    expect(await print(`
import json
bowl = cv2.resize(cg.open('sample-product-bowl.jpg'), None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA)
tone = cv2.cvtColor(bowl[..., :3].astype(np.float32) / 255, cv2.COLOR_RGB2LAB)[..., 1:]
_, parts, stats, _ = cv2.connectedComponentsWithStats((np.linalg.norm(tone - np.median(tone[:20].reshape(-1, 2), 0), axis=2) > 14).astype(np.uint8))
thing = cv2.morphologyEx((parts == 1 + stats[1:, 4].argmax()).astype(np.float32), cv2.MORPH_CLOSE, np.ones((25, 25)))
part = thing.copy(); part[:, int(np.quantile(np.nonzero(thing)[1], 0.67)):] = 0
print(json.dumps([cg.clear(bowl, one, shadow=shadow).ok for one in (thing, part) for shadow in (True, False)]))`)).toEqual([true, false, false, false]);
    expect(asked).toBe(0);
    // A pole in front of boards: the kit lays its light there, and the joints end at it.
    expect(await print(`
dice = np.random.default_rng(1)
tone = np.where(np.arange(400) % 60 < 4, 40, 130 + 15 * (np.arange(400) // 60 % 3))[:, None] + cv2.GaussianBlur(dice.normal(0, 30, (400, 500)), (0, 0), sigmaX=4, sigmaY=0.7)
boards = np.dstack([np.clip(tone * by, 0, 255) for by in (1.1, 1, 0.8)] + [np.full((400, 500), 255)]).astype(np.uint8)
pole = np.zeros((400, 500)); pole[:, 240:256] = 1
photo = boards.copy(); photo[pole > 0, :3] = (40, 70, 160)
made = cg.clear(photo, pole, shadow=False)
print(json.dumps([made.ok, 'fill model of the app drew' in made.why, bool(made.changed[:, :230].any() or made.changed[:, 266:].any())]))`)).toEqual([true, true, false]);
    expect(asked).toBeGreaterThan(0);
  } finally { await desk.close(); rmSync(at, { recursive: true, force: true }); }
}, 60_000);
