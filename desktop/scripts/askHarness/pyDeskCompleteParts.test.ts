import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { PICTURE_HOLD_USD, PICTURE_USD } from '@/lib/automation/askChain/picturePrice';
import { NotSent, type PaintAsk, type Painted, type Pixels } from '@/lib/automation/askChain/types';

import { lacksDesk } from '../pydesk/lockedPython';
import { openPyDesk } from '../pydesk/pyDesk';
import {
  buildCompletePartsPlan,
  completePartsTool,
  newCompletePartsGateState,
  type CompletePartsPlan,
  type PictureRoad,
} from './pyDeskCompleteParts';
import { cliPictureRoad, terminalPictureConsent } from '../ask/askPictureRoad';

const on = new AbortController().signal;

const picture = (width = 64, height = 64, fill = 120): { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray<ArrayBuffer> } => ({
  width,
  height,
  data: new Uint8ClampedArray(width * height * 4).fill(fill),
});

const painted = (width = 64, height = 64, usd = 0.06): Painted => ({
  patch: { width, height, data: new Uint8ClampedArray(width * height * 4).fill(80) } as Pixels,
  placed: 'unknown',
  shift: 0,
  usd,
  isNew: true,
});

const callArgs = (over: Record<string, unknown> = {}) => ({
  pieces: ['the black suitcase', 'the blue backpack'],
  hasGround: false,
  sheetWords: 'Complete the missing hidden parts.',
  groundWords: '',
  attempt: 1,
  ...over,
});

describe('completePartsTool consent, price/hold, cap, person guard, and availability', () => {
  it('leaves hidden areas clear with zero calls when nothing is set up', async () => {
    const tool = completePartsTool(undefined);
    const call = tool(callArgs(), [{ width: 64, height: 64 }]);
    expect(call).not.toBeNull();
    const reply = await call!.make([picture()], on);
    expect(reply.value).toMatchObject({ available: false, agreed: false });
    expect(reply.blocks).toEqual([]);
    expect(reply.isOpen).toBe(true);
  });

  it('never sends before an explicit yes, and sends zero calls when declined or when no consent handler exists', async () => {
    const paint = vi.fn<NonNullable<PictureRoad['paint']>>(() => Promise.resolve(painted()));
    const order: string[] = [];

    // 1. No agree handler -> never sends silently.
    const noConsent = completePartsTool({ paint });
    const resNoHandler = await noConsent(callArgs(), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(resNoHandler.value).toMatchObject({ available: true, agreed: false });
    expect(paint).not.toHaveBeenCalled();

    // 2. User says no -> zero calls to paint, disclosure still told before refusal.
    const seenPlans: CompletePartsPlan[] = [];
    const declined = completePartsTool({
      paint,
      agree: (plan) => { seenPlans.push(plan); order.push('agree-no'); return Promise.resolve(false); },
    });
    const resNo = await declined(callArgs(), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(resNo.value).toMatchObject({ available: true, agreed: false });
    expect(paint).not.toHaveBeenCalled();
    expect(seenPlans).toHaveLength(1);
    expect(seenPlans[0]).toMatchObject({
      pictures: 1,
      pieces: ['the black suitcase', 'the blue backpack'],
      hasGround: false,
      to: 'Google (Gemini)',
      aboutUsd: PICTURE_USD,
      mostUsd: PICTURE_HOLD_USD,
    });
    expect(seenPlans[0]!.summary).toContain('1 picture');
    expect(seenPlans[0]!.summary).toContain('Google (Gemini)');
    expect(seenPlans[0]!.summary).toContain('the black suitcase');

    // 3. User says yes -> agree runs strictly BEFORE paint.
    paint.mockImplementation(() => { order.push('paint'); return Promise.resolve(painted()); });
    const approved = completePartsTool({
      paint,
      agree: () => { order.push('agree-yes'); return Promise.resolve(true); },
    });
    const resYes = await approved(callArgs(), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(resYes.value).toMatchObject({ available: true, agreed: true });
    expect(order).toEqual(['agree-no', 'agree-yes', 'paint']);
  });

  it('holds the exact price told in the disclosure while in flight and settles on return', async () => {
    const state = newCompletePartsGateState();
    const observedHolds: number[] = [];
    let toldMostUsd = -1;

    const paint = vi.fn<NonNullable<PictureRoad['paint']>>((ask: PaintAsk) => {
      observedHolds.push(state.heldUsd);
      expect(ask.asDrawn).toBe(true);
      expect(ask.whole).toBe(true);
      return Promise.resolve(painted(ask.part.width, ask.part.height, 0.06));
    });

    const tool = completePartsTool({
      paint,
      agree: (plan) => { toldMostUsd = plan.mostUsd; return Promise.resolve(true); },
    }, state);

    // 2 pictures: sheet + ground -> price told = 2 * PICTURE_HOLD_USD ($0.20), exact amount held before call #1.
    const args = callArgs({ hasGround: true, groundWords: 'Fill the hidden ground.' });
    const res = await tool(args, [{ width: 64, height: 64 }, { width: 80, height: 60 }])!.make([picture(64, 64), picture(80, 60)], on);
    expect(res.value).toMatchObject({ available: true, agreed: true, usd: 0.12 });
    expect(toldMostUsd).toBe(Math.round(2 * PICTURE_HOLD_USD * 100) / 100);
    expect(observedHolds[0]).toBe(toldMostUsd);
    expect(observedHolds[1]).toBe(PICTURE_HOLD_USD);
    expect(state.heldUsd).toBe(0);
    expect(state.spentUsd).toBe(0.12);
    expect(state.pictures).toBe(2);
  });

  it('enforces dollar cap, picture count cap, and counts retries and sent failures', async () => {
    // 1. Dollar cap of $0.15 refuses a 2-picture batch ($0.20 hold) BEFORE asking or sending.
    const agree = vi.fn(() => Promise.resolve(true));
    const paint = vi.fn<NonNullable<PictureRoad['paint']>>(() => Promise.resolve(painted(64, 64, 0.07)));
    const state = newCompletePartsGateState();
    const tool = completePartsTool({ paint, agree, agreed: { pictures: 2, usd: 0.15 } }, state);

    const two = await tool(callArgs({ hasGround: true, groundWords: 'Fill ground.' }), [{ width: 64, height: 64 }, { width: 64, height: 64 }])!.make([picture(), picture()], on);
    expect(two.value).toMatchObject({ available: true, agreed: false });
    expect(String(two.value.why)).toContain('cap');
    expect(agree).not.toHaveBeenCalled();
    expect(paint).not.toHaveBeenCalled();

    // 2. A 1-picture batch ($0.10 hold) fits under $0.15 and settles at $0.07.
    const one = await tool(callArgs(), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(one.value).toMatchObject({ available: true, agreed: true });
    expect(paint).toHaveBeenCalledTimes(1);

    // 3. A retry (attempt=2) would need $0.07 + $0.10 = $0.17 > $0.15 cap -> refused BEFORE agree/paint!
    const retry = await tool(callArgs({ attempt: 2 }), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(retry.value).toMatchObject({ available: true, agreed: false });
    expect(String(retry.value.why)).toContain('cap');
    expect(paint).toHaveBeenCalledTimes(1);

    // 4. Picture count cap and sent-error counting: a failed sent call counts against the cap, NotSent does not.
    const state2 = newCompletePartsGateState();
    const paintErr = vi.fn<NonNullable<PictureRoad['paint']>>()
      .mockRejectedValueOnce(new NotSent('Not connected.'))
      .mockRejectedValueOnce(Object.assign(new Error('Provider error after send.'), { usd: 0.07 }));
    const tool2 = completePartsTool({ paint: paintErr, agree: () => Promise.resolve(true), agreed: { pictures: 1, usd: 0.5 } }, state2);

    const unsent = await tool2(callArgs(), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(unsent.value).toMatchObject({ agreed: true });
    expect(state2.pictures).toBe(0);
    expect(state2.spentUsd).toBe(0);

    const sentFail = await tool2(callArgs({ attempt: 2 }), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(sentFail.value).toMatchObject({ agreed: true });
    expect(state2.pictures).toBe(1);
    expect(state2.spentUsd).toBe(0.07);

    // Now picture cap (1) is exhausted -> next retry is blocked!
    const blocked = await tool2(callArgs({ attempt: 3 }), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(blocked.value).toMatchObject({ agreed: false });
    expect(String(blocked.value.why)).toContain('Cap reached');
    expect(paintErr).toHaveBeenCalledTimes(2);
  });

  it('refuses pieces naming a person on the TS gate too before consent or send', async () => {
    const agree = vi.fn(() => Promise.resolve(true));
    const paint = vi.fn<NonNullable<PictureRoad['paint']>>(() => Promise.resolve(painted()));
    const tool = completePartsTool({ paint, agree });

    const reply = await tool(callArgs({ pieces: ["woman's hand"] }), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(reply.value).toMatchObject({ available: true, agreed: false });
    expect(String(reply.value.why)).toContain('person');
    expect(agree).not.toHaveBeenCalled();
    expect(paint).not.toHaveBeenCalled();
  });

  it('supports Ask existing agy picture road with $0 billed, 1K note, and picture cap; reports agy unavailable in standalone CLI', async () => {
    const plan = buildCompletePartsPlan(['the black suitcase'], false, { by: 'agy' });
    expect(plan).toMatchObject({ isPlan: true, aboutUsd: 0, mostUsd: 0, to: 'your Antigravity plan' });
    expect(plan.summary).toContain('Antigravity');
    expect(plan.summary).toContain('1K');

    const road = await cliPictureRoad({
      googleKey: null,
      isAgyRequested: true,
      folder: '/tmp/unused',
      capUsd: 0.5,
      agree: () => Promise.resolve(true),
    });
    expect(road.paint).toBeUndefined();
    expect(road.unavailableWhy).toContain('Antigravity');

    const said: string[] = [];
    const headlessConsent = terminalPictureConsent({ mostUsd: null, yes: false }, null, { say: (s) => { said.push(s); }, row: () => undefined });
    expect(await headlessConsent(plan)).toBe(false);
    expect(said.join(' ')).toContain('Nobody sits at a terminal');
  });

  it.skipIf(lacksDesk() !== null)('runs end-to-end across the locked Python desk with consent, hold, and bit-exact solid pixels', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'partsfill-desk-'));
    const state = newCompletePartsGateState();
    const seenPlans: CompletePartsPlan[] = [];
    let holdDuringPaint = -1;
    const paint = vi.fn<NonNullable<PictureRoad['paint']>>((ask: PaintAsk) => {
      holdDuringPaint = state.heldUsd;
      // Stand-in reply: replace mint-green marker pixels with blue [45, 80, 175] on the sheet.
      const out = new Uint8ClampedArray(ask.part.data);
      for (let i = 0; i < out.length; i += 4) {
        if (Math.abs(out[i]! - 152) < 25 && Math.abs(out[i + 1]! - 236) < 25 && Math.abs(out[i + 2]! - 168) < 25) {
          out[i] = 45; out[i + 1] = 80; out[i + 2] = 175; out[i + 3] = 255;
        }
      }
      return Promise.resolve({ patch: { width: ask.part.width, height: ask.part.height, data: out }, placed: 'unknown', shift: 0, usd: 0.06, isNew: true });
    });
    const no = (): Promise<never> => Promise.reject(new Error('not used'));
    const desk = await openPyDesk({
      folder,
      tools: {
        name: 'partsfill-e2e',
        find: (photo, { words }) => {
          const { height, width } = photo;
          const make = (x0: number, y0: number, x1: number, y1: number) => {
            const m = new Uint8Array(width * height);
            for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) m[y * width + x] = 255;
            return { value: { things: [{ box: [x0, y0, x1, y1], color: 'blue', sure: true, why: '', partOf: null }] }, masks: [m] };
          };
          if (words === 'red bar') return Promise.resolve(make(35, 25, 115, 160));
          if (words === 'blue box') return Promise.resolve(make(50, 40, 175, 145));
          return Promise.resolve({ value: { things: [] }, masks: [] });
        },
        cutout: no,
        more: {
          edge: () => ({ args: {}, make: () => Promise.resolve({ value: { by: 'mask', why: '', isPassing: false }, blocks: [] }), sizes: () => [] }),
          complete_parts: completePartsTool({
            paint,
            agree: (plan) => { seenPlans.push(plan); return Promise.resolve(true); },
          }, state),
        },
        close: () => undefined,
      },
    });
    try {
      const cell = await desk.run(`
import numpy as np, cg
H, W = 180, 220
yy, xx = np.mgrid[:H, :W].astype(np.float32)
img = np.zeros((H, W, 4), np.uint8)
img[..., 0] = np.clip(95 + 22 * np.sin(yy / 11.0), 0, 255)
img[..., 1] = np.clip(135 + 18 * np.cos(xx / 13.0), 0, 255)
img[..., 2] = 110
img[..., 3] = 255
img[40:145, 50:175, :3] = [45, 80, 175]
img[25:160, 35:115, :3] = [210, 45, 40]
parts = cg.parts(img, ['red bar', 'blue box', 'the rest'])
solid = parts[1].img[..., 3] == 255
orig_solid = parts[1].img[solid].copy()
done = cg.complete_parts(parts)
assert done[1].ai_filled, done[1].why
assert 'part made by AI' in done[1].name
assert np.array_equal(done[1].img[solid], orig_solid)
print('E2E_OK', done[1].name, int((done[1].img[40:145, 50:115, 3] == 255).sum()))
`);
      expect(cell.why).toBeNull();
      expect(cell.ok).toBe(true);
      expect(cell.printed).toContain('E2E_OK blue box (part made by AI)');
      expect(seenPlans).toHaveLength(1);
      expect(holdDuringPaint).toBe(seenPlans[0]!.mostUsd);
      expect(state.heldUsd).toBe(0);
      expect(state.spentUsd).toBe(0.06);
      expect(paint).toHaveBeenCalledTimes(1);
    } finally {
      await desk.close();
      await rm(folder, { recursive: true, force: true });
    }
  });
});
