import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PICTURE_USD } from '@/lib/automation/askChain/picturePrice';
import { NoAnswer, NotSent, type PaintAsk, type Painted, type Pixels } from '@/lib/automation/askChain/types';

import { askByKey, Lanes, WishPurse, type KeyDeps } from '../../../scripts/claudeKey/claudeByKey';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { lacksDesk } from '../pydesk/lockedPython';
import { openPyDesk } from '../pydesk/pyDesk';
import { cliPictureRoad, openChainPicturePainter, terminalPictureConsent } from '../ask/askPictureRoad';
import { standIn } from '../ask/askHands.harness';
import { askPython } from '../ask/askPython';
import { askedIn } from '../ask/askWords';
import {
  buildCompletePartsPlan,
  completePartsTool,
  newCompletePartsGateState,
  pictureCallBoundMicros,
  type CompletePartsPlan,
  type PictureRoad,
} from './pyDeskCompleteParts';
import { lettersInBox } from './pyDeskLetters';
import { moreTools } from './pyDeskToolsMore';

const on = new AbortController().signal;
const FAKE_GOOGLE_KEY = 'AIzaSyTestPartsFillKey00000000000000000';
const FAKE_CLAUDE_KEY = 'sk-ant-test-partsfill-0000';

afterEach(() => {
  vi.restoreAllMocks();
});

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

const boundUsd = (width: number, height: number, words: string): number =>
  Math.round((pictureCallBoundMicros(width, height, words)! / 1e6) * 1e6) / 1e6;

describe('completePartsTool consent, price/hold, shared purse, cap, state, person guard, and availability', () => {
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

    // 2. User says no -> zero calls to paint, disclosure tells the true upper bound before refusal.
    const seenPlans: CompletePartsPlan[] = [];
    const declined = completePartsTool({
      paint,
      agree: (plan) => { seenPlans.push(plan); order.push('agree-no'); return Promise.resolve(false); },
    });
    const args = callArgs();
    const expectedBound = boundUsd(64, 64, args.sheetWords);
    const resNo = await declined(args, [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(resNo.value).toMatchObject({ available: true, agreed: false });
    expect(resNo.isOpen).toBe(true);
    expect(paint).not.toHaveBeenCalled();
    expect(seenPlans).toHaveLength(1);
    expect(seenPlans[0]).toMatchObject({
      pictures: 1,
      pieces: ['the black suitcase', 'the blue backpack'],
      hasGround: false,
      to: 'Google (Gemini)',
      aboutUsd: PICTURE_USD,
      mostUsd: expectedBound,
    });
    expect(seenPlans[0]!.summary).toContain('1 picture');
    expect(seenPlans[0]!.summary).toContain('Google (Gemini)');
    expect(seenPlans[0]!.summary).toContain('the black suitcase');

    // 3. User says yes -> agree runs strictly BEFORE paint, and successful reply is cacheable (isOpen not set).
    paint.mockImplementation(() => { order.push('paint'); return Promise.resolve(painted()); });
    const approved = completePartsTool({
      paint,
      agree: () => { order.push('agree-yes'); return Promise.resolve(true); },
    });
    const resYes = await approved(args, [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(resYes.value).toMatchObject({ available: true, agreed: true });
    expect(resYes.isOpen).toBeUndefined();
    expect(order).toEqual(['agree-no', 'agree-yes', 'paint']);
  });

  it('holds the exact true upper bound told in the disclosure while in flight and settles on return', async () => {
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

    const args = callArgs({ hasGround: true, groundWords: 'Fill the hidden ground.' });
    const b1 = boundUsd(64, 64, args.sheetWords);
    const b2 = boundUsd(80, 60, args.groundWords);
    const expectedTotalBound = Math.round((b1 + b2) * 1e6) / 1e6;

    const res = await tool(args, [{ width: 64, height: 64 }, { width: 80, height: 60 }])!.make([picture(64, 64), picture(80, 60)], on);
    expect(res.value).toMatchObject({ available: true, agreed: true, usd: 0.12 });
    expect(toldMostUsd).toBe(expectedTotalBound);
    expect(observedHolds[0]).toBe(expectedTotalBound);
    expect(observedHolds[1]).toBe(b2);
    expect(state.heldUsd).toBe(0);
    expect(state.spentUsd).toBe(0.12);
    expect(state.pictures).toBe(2);
  });

  it('enforces dollar cap against the true upper bound, picture cap, and counts lost/unconfirmed answers at the bound', async () => {
    const args = callArgs();
    const b1 = boundUsd(64, 64, args.sheetWords);

    // 1. Dollar cap below the true call bound ($0.15 < ~$0.54) refuses BEFORE asking or sending.
    const agree = vi.fn(() => Promise.resolve(true));
    const paint = vi.fn<NonNullable<PictureRoad['paint']>>(() => Promise.resolve(painted(64, 64, 0.07)));
    const state = newCompletePartsGateState();
    const toolLow = completePartsTool({ paint, agree, agreed: { pictures: 2, usd: 0.15 } }, state);

    const blockedLow = await toolLow(args, [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(blockedLow.value).toMatchObject({ available: true, agreed: false });
    expect(String(blockedLow.value.why)).toContain('cap');
    expect(agree).not.toHaveBeenCalled();
    expect(paint).not.toHaveBeenCalled();

    // 2. Cap of $0.60 allows 1 call (~$0.54 bound), settles at $0.07, and refuses a retry when $0.07 + ~$0.54 > $0.60.
    const stateTight = newCompletePartsGateState();
    const toolTight = completePartsTool({ paint, agree, agreed: { pictures: 2, usd: 0.6 } }, stateTight);
    const one = await toolTight(args, [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(one.value).toMatchObject({ available: true, agreed: true });
    expect(paint).toHaveBeenCalledTimes(1);

    const retry = await toolTight(callArgs({ attempt: 2 }), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(retry.value).toMatchObject({ available: true, agreed: false });
    expect(String(retry.value.why)).toContain('cap');
    expect(paint).toHaveBeenCalledTimes(1);

    // 3. NotSent costs $0 and refunds slot; lost answer (`isLost: true`, `usd: 0`) and unconfirmed drop count at FULL BOUND (not $0 or $0.07).
    const purse = new WishPurse(2.0);
    const state2 = newCompletePartsGateState();
    const paintErr = vi.fn<NonNullable<PictureRoad['paint']>>()
      .mockRejectedValueOnce(new NotSent('Not connected.'))
      .mockRejectedValueOnce(Object.assign(new NoAnswer('Lost reply.'), { isLost: true, usd: 0 }))
      .mockRejectedValueOnce(new Error('Connection dropped after send.'));
    const tool2 = completePartsTool({
      paint: paintErr,
      agree: () => Promise.resolve(true),
      agreed: { pictures: 2, usd: 2.0 },
      purse,
    }, state2);

    const unsent = await tool2(args, [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(unsent.value).toMatchObject({ agreed: true });
    expect(state2.pictures).toBe(0);
    expect(state2.spentUsd).toBe(0);
    expect(purse.spentUsd).toBe(0);

    const lost = await tool2(callArgs({ attempt: 2 }), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(lost.value).toMatchObject({ agreed: true });
    expect(state2.pictures).toBe(1);
    expect(state2.spentUsd).toBe(b1);
    expect(purse.spentUsd).toBeCloseTo(b1, 6);

    const unconfirmed = await tool2(callArgs({ attempt: 3 }), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(unconfirmed.value).toMatchObject({ agreed: true });
    expect(state2.pictures).toBe(2);
    expect(state2.spentUsd).toBeCloseTo(b1 * 2, 6);
    expect(purse.spentUsd).toBeCloseTo(b1 * 2, 6);

    // Picture cap (2) is now exhausted -> attempt 4 blocked before paint!
    const blockedCap = await tool2(callArgs({ attempt: 4 }), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(blockedCap.value).toMatchObject({ agreed: false });
    expect(String(blockedCap.value.why)).toContain('Cap reached');
    expect(paintErr).toHaveBeenCalledTimes(3);
  });

  it('shares one WishPurse between writer and pictures in BOTH directions, holds included', async () => {
    const args = callArgs();
    const b1 = boundUsd(64, 64, args.sheetWords);
    const capUsd = Math.round((b1 + 0.05) * 100) / 100; // Room for 1 picture bound + $0.05, NOT picture + big writer call.
    const purse = new WishPurse(capUsd);
    const state = newCompletePartsGateState();

    // While picture is in flight, purse.leftUsd is reduced by the exact bound hold.
    let leftDuringPaint = -1;
    const paint = vi.fn<NonNullable<PictureRoad['paint']>>(() => {
      leftDuringPaint = purse.leftUsd;
      // Settle near the bound so almost nothing remains for Claude.
      return Promise.resolve(painted(64, 64, capUsd - 0.005));
    });
    const tool = completePartsTool({
      paint,
      purse,
      agreed: { pictures: 6, usd: capUsd },
      agree: () => Promise.resolve(true),
    }, state);

    const res = await tool(args, [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(res.value).toMatchObject({ available: true, agreed: true });
    expect(leftDuringPaint).toBeCloseTo(capUsd - b1, 6);
    expect(purse.leftUsd).toBeCloseTo(0.005, 6);

    // Now the writer (askByKey) shares the SAME purse -> refused with 'limit' because only $0.005 remains!
    const writerFetch = vi.fn<KeyDeps['fetch']>(() => Promise.resolve(new Response('{}', { status: 404 })));
    const deps: KeyDeps = { address: 'http://127.0.0.1:1', fetch: writerFetch, lanes: new Lanes(), wait: () => Promise.resolve() };
    const writerRes = await askByKey(
      deps,
      FAKE_CLAUDE_KEY,
      { model: 'claude-sonnet-5-6', system: 'sys', content: [{ type: 'text', text: 'write a program' }] },
      purse,
      on,
      2000,
    );
    expect(writerRes).toEqual({ is: 'none', why: 'limit', usd: 0 });
    expect(writerFetch).not.toHaveBeenCalled();

    // Reverse direction: writer holds/spends part of a purse -> picture cannot exceed remaining purse.
    const purse2 = new WishPurse(0.7);
    const releaseWriter = purse2.hold(0.3);
    const paint2 = vi.fn<NonNullable<PictureRoad['paint']>>(() => Promise.resolve(painted()));
    const tool2 = completePartsTool({
      paint: paint2,
      purse: purse2,
      agreed: { pictures: 6, usd: 0.7 },
      agree: () => Promise.resolve(true),
    });
    // Only $0.40 left while writer holds $0.30 -> picture (~$0.54 bound) refused BEFORE sending.
    const blockedByHold = await tool2(args, [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(blockedByHold.value).toMatchObject({ agreed: false });
    expect(paint2).not.toHaveBeenCalled();
    releaseWriter(0.2); // Writer settles at $0.20 -> $0.50 left -> still < ~$0.54 -> still refused!
    const blockedBySpend = await tool2(args, [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(blockedBySpend.value).toMatchObject({ agreed: false });
    expect(paint2).not.toHaveBeenCalled();
  });

  it('keeps one state across reopened tools (redos/tries) and serializes concurrent consent (--twice)', async () => {
    const sharedState = newCompletePartsGateState();
    let agreeCalls = 0;
    const paint = vi.fn<NonNullable<PictureRoad['paint']>>(() => Promise.resolve(painted(64, 64, 0.06)));
    const road: PictureRoad = {
      paint,
      state: sharedState,
      agreed: { pictures: 2, usd: 2.0 },
      agree: () => { agreeCalls += 1; return Promise.resolve(true); },
    };

    // Simulate deskTools() reopened on a redo or second try with the same road: state MUST NOT reset!
    const toolA = completePartsTool(road);
    const toolB = completePartsTool(road);
    await toolA(callArgs({ attempt: 1 }), [{ width: 64, height: 64 }])!.make([picture()], on);
    await toolB(callArgs({ attempt: 2 }), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(sharedState.pictures).toBe(2);
    expect(sharedState.spentUsd).toBe(0.12);
    // 3rd call hits the shared picture cap (2)!
    const third = await toolB(callArgs({ attempt: 3 }), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(third.value).toMatchObject({ agreed: false });
    expect(paint).toHaveBeenCalledTimes(2);
    expect(agreeCalls).toBe(2);

    // Concurrent calls (--twice) sharing one state: serialized, and declining first blocks second without re-asking!
    const concState = newCompletePartsGateState();
    let activePrompts = 0;
    let maxActivePrompts = 0;
    let promptCount = 0;
    const concPaint = vi.fn<NonNullable<PictureRoad['paint']>>(() => Promise.resolve(painted()));
    const concRoad: PictureRoad = {
      paint: concPaint,
      state: concState,
      agree: async () => {
        promptCount += 1;
        activePrompts += 1;
        maxActivePrompts = Math.max(maxActivePrompts, activePrompts);
        await new Promise((r) => setTimeout(r, 20));
        activePrompts -= 1;
        return false; // Decline on the first prompt.
      },
    };
    const concTool = completePartsTool(concRoad);
    const [r1, r2] = await Promise.all([
      concTool(callArgs({ attempt: 1 }), [{ width: 64, height: 64 }])!.make([picture()], on),
      concTool(callArgs({ attempt: 2 }), [{ width: 64, height: 64 }])!.make([picture()], on),
    ]);
    expect(maxActivePrompts).toBe(1);
    expect(promptCount).toBe(1);
    expect(r1.value).toMatchObject({ agreed: false });
    expect(r2.value).toMatchObject({ agreed: false });
    expect(concPaint).not.toHaveBeenCalled();
  });

  it('sends nothing before a yes, tells what it holds and passes neither cap nor count, over redos, lost answers and a writer that spends beside it', async () => {
    let seed = 7;
    const random = (): number => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
    for (let wish = 0; wish < 60; wish += 1) {
      const mostUsd = 0.5 + random() * 3.5, purse = new WishPurse(mostUsd), state = newCompletePartsGateState();
      let yes = 0, told = 0, sent = 0, counted = 0, pictureUsd = 0, writerUsd = 0, saidNo = false;
      const road: PictureRoad = {
        purse, state, agreed: { pictures: 4, usd: mostUsd },
        agree: (plan) => {
          expect(saidNo).toBe(false);
          const isYes = random() > 0.1;
          if (isYes) { yes += plan.pictures; told = plan.mostUsd; } else saidNo = true;
          return Promise.resolve(isYes);
        },
        paint: async (ask) => {
          const bound = boundUsd(ask.part.width, ask.part.height, ask.words);
          sent += 1;
          expect(sent).toBeLessThanOrEqual(yes);
          expect(bound).toBeLessThanOrEqual(told + 1e-9);
          expect(mostUsd - purse.leftUsd - purse.spentUsd).toBeGreaterThanOrEqual(bound - 1e-6);
          expect(purse.leftUsd).toBeGreaterThanOrEqual(-1e-6);
          // The writer asks beside it, with what is left.
          const held = Math.min(Math.max(0, purse.leftUsd), random() * 0.3), settle = held > 0 ? purse.hold(held) : null;
          await Promise.resolve();
          if (settle) { settle(held); writerUsd += held; }
          const fate = random();
          if (fate < 0.2) throw new NotSent('busy');
          counted += 1;
          if (fate < 0.4) { pictureUsd += bound; throw Object.assign(new NoAnswer('lost'), { isLost: true, usd: fate < 0.3 ? 0.07 : 0 }); }
          if (fate < 0.5) { pictureUsd += bound; throw new TypeError('terminated'); }
          const usd = random() * bound;
          pictureUsd += usd;
          return painted(64, 64, usd);
        },
      };
      for (let redo = 1; redo <= 6; redo += 1) {
        const hasGround = random() > 0.5, given = [picture(), ...(hasGround ? [picture()] : [])];
        const ask = (): Promise<unknown> => completePartsTool(road)(callArgs({ attempt: redo, hasGround, groundWords: hasGround ? 'The ground.' : '' }), given)!.make(given, on);
        await (random() > 0.7 ? Promise.all([ask(), ask()]) : ask());
      }
      expect(counted).toBeLessThanOrEqual(4);
      expect(state.pictures).toBe(counted);
      expect(state.heldUsd).toBeCloseTo(0, 5);
      expect(state.spentUsd).toBeCloseTo(pictureUsd, 4);
      expect(purse.spentUsd).toBeCloseTo(pictureUsd + writerUsd, 4);
      expect(purse.spentUsd).toBeLessThanOrEqual(mostUsd + 1e-6);
    }
  });

  it('always asks at a terminal even with --yes, and requires --complete + --yes + --most when headless', async () => {
    const plan = buildCompletePartsPlan(['the black suitcase'], false, {});
    const said: string[] = [];
    const told = { say: (s: string) => { said.push(s); }, row: () => undefined };

    // 1. Terminal + --yes (and even + --complete): MUST still call terminal.ask!
    const askDecline = vi.fn(() => Promise.resolve('n'));
    const ttyYes = terminalPictureConsent({ mostUsd: null, yes: true }, { ask: askDecline }, told);
    expect(await ttyYes(plan)).toBe(false);
    expect(askDecline).toHaveBeenCalledTimes(1);

    const askApprove = vi.fn(() => Promise.resolve('y'));
    const ttyCompleteYes = terminalPictureConsent({ complete: true, mostUsd: 1.5, yes: true }, { ask: askApprove }, told);
    expect(await ttyCompleteYes(plan)).toBe(true);
    expect(askApprove).toHaveBeenCalledTimes(1);

    // 2. Headless + --yes --most 1.50 WITHOUT --complete -> REFUSED!
    const headlessNoFlag = terminalPictureConsent({ complete: false, mostUsd: 1.5, yes: true }, null, told);
    expect(await headlessNoFlag(plan)).toBe(false);

    // 3. Headless + --complete --yes WITHOUT --most -> REFUSED!
    const headlessNoMost = terminalPictureConsent({ complete: true, mostUsd: null, yes: true }, null, told);
    expect(await headlessNoMost(plan)).toBe(false);

    // 4. Headless + --complete --most 1.50 WITHOUT --yes -> REFUSED!
    const headlessNoYes = terminalPictureConsent({ complete: true, mostUsd: 1.5, yes: false }, null, told);
    expect(await headlessNoYes(plan)).toBe(false);

    // 5. Headless + --complete --yes --most 1.50 -> AGREED!
    const headlessAll = terminalPictureConsent({ complete: true, mostUsd: 1.5, yes: true }, null, told);
    expect(await headlessAll(plan)).toBe(true);

    // 6. CLI parser accepts --complete on `python --say` and rejects it on `--run/--show/--guide`.
    expect(askedIn(['python', '--in', 'a.jpg', '--out', 'out', '--say', 'fix', '--complete'])).toMatchObject({ is: 'python', complete: true });
    expect(askedIn(['python', '--in', 'a.jpg', '--out', 'out', '--say', 'fix'])).toMatchObject({ is: 'python', complete: false });
    expect(() => askedIn(['python', '--run', 'a.py', '--out', 'out', '--complete'])).toThrow(/asks nobody and spends nothing/u);
  });

  it('enforces maxCallMicros inside openChainPicturePainter (chainService) and settles missing-usage HTTP 200 within told bound', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'partsfill-chain-'));
    try {
      const fetchMock = vi.fn<typeof fetch>();
      vi.stubGlobal('fetch', fetchMock);

      // 1. Cap $0.15 -> chainService itself refuses a 2048x2048 call (~$0.55 bound) with 0 network calls!
      const tight = await openChainPicturePainter(FAKE_GOOGLE_KEY, join(folder, 'tight'), 150_000);
      try {
        const big = picture(2048, 2048, 120);
        await expect(tight.paint({
          part: big,
          hole: new Uint8Array(big.width * big.height).fill(1),
          words: 'Complete hidden pieces.',
          shape: '1:1',
          attempt: 1,
          whole: true,
          asDrawn: true,
        }, on)).rejects.toThrow(/more than the engine may spend/u);
        expect(fetchMock).not.toHaveBeenCalled();
      } finally {
        await tight.close();
      }

      // 2. Cap $0.60 with missing-usage HTTP 200 -> settled cost equals exact told bound <= capUsd!
      const small = picture(64, 64, 120);
      const replyPng = Buffer.from(encodeRgba8PngFastBytes({ width: 64, height: 64, data: new Uint8Array(small.data) })).toString('base64');
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
        model: 'gemini-nano-banana-3',
        outputs: [{ type: 'image', mime_type: 'image/png', data: replyPng }],
      }), { status: 200, headers: { 'content-type': 'application/json' } }));

      const purse = new WishPurse(0.6);
      const road = await cliPictureRoad({
        googleKey: FAKE_GOOGLE_KEY,
        folder: join(folder, 'ok'),
        capUsd: 0.6,
        purse,
        agree: () => Promise.resolve(true),
      });
      try {
        const tool = completePartsTool(road);
        const args = callArgs();
        const expectedBound = boundUsd(64, 64, args.sheetWords);
        const reply = await tool(args, [{ width: 64, height: 64 }])!.make([small], on);
        expect(reply.value).toMatchObject({ available: true, agreed: true });
        expect(road.state!.spentUsd).toBeCloseTo(expectedBound, 6);
        expect(road.state!.spentUsd).toBeLessThanOrEqual(0.6);
        expect(purse.spentUsd).toBeCloseTo(expectedBound, 6);
        expect(fetchMock).toHaveBeenCalledTimes(1);
      } finally {
        await road.close?.();
      }
    } finally {
      vi.unstubAllGlobals();
      await rm(folder, { recursive: true, force: true });
    }
  });

  it('stops before picture 2 in a 2-picture batch after a picture-1 overage (mock and real chainService) and keeps paid picture 1 on partial stop or error', async () => {
    const twoPicArgs = callArgs({ pieces: ['box'], hasGround: true, groundWords: 'Fill the hidden ground.' });
    const twoSpecs = [{ width: 64, height: 64 }, { width: 80, height: 60 }];

    // 1. Mock paint overage ($0.90 on $1.14 cap): picture 2 MUST NOT be dispatched, and paid picture 1 is returned!
    const purse1 = new WishPurse(1.14);
    const state1 = newCompletePartsGateState();
    const paint1 = vi.fn<NonNullable<PictureRoad['paint']>>(() => Promise.resolve(painted(64, 64, 0.9)));
    const tool1 = completePartsTool({
      paint: paint1,
      purse: purse1,
      state: state1,
      agreed: { pictures: 2, usd: 1.14 },
      remainingUsd: () => Math.max(0, purse1.leftUsd),
      agree: () => Promise.resolve(true),
    });
    const r1 = await tool1(twoPicArgs, twoSpecs)!.make([picture(64, 64), picture(80, 60)], on);
    expect(paint1).toHaveBeenCalledTimes(1);
    expect(state1.pictures).toBe(1);
    expect(state1.heldUsd).toBe(0);
    expect(state1.spentUsd).toBeCloseTo(0.9, 6);
    expect(purse1.spentUsd).toBeCloseTo(0.9, 6);
    expect(purse1.leftUsd).toBeCloseTo(0.24, 6);
    expect(r1.value).toMatchObject({ available: true, agreed: true, usd: 0.9 });
    expect((r1.value as { pictures: unknown[] }).pictures).toHaveLength(1);
    expect(r1.blocks).toHaveLength(1);
    expect(String((r1.value as { partialWhy?: string }).partialWhy)).toContain('spending cap');

    // 2. Real cliPictureRoad + openChainPicturePainter + chainService + WishPurse ($1.20 cap, 30,000 output tokens -> $0.9015 actual cost on picture 1):
    //    picture 2 MUST NOT be dispatched to Google, total spend stays <= $1.20, and picture 1 is returned!
    const folder = await mkdtemp(join(tmpdir(), 'partsfill-overage-'));
    try {
      const small = picture(64, 64, 120);
      const replyPng = Buffer.from(encodeRgba8PngFastBytes({ width: 64, height: 64, data: new Uint8Array(small.data) })).toString('base64');
      const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify({
        model: 'gemini-nano-banana-3',
        outputs: [{ type: 'image', mime_type: 'image/png', data: replyPng }],
        usage: {
          total_input_tokens: 1000,
          total_output_tokens: 30_000,
          total_thought_tokens: 0,
          output_tokens_by_modality: [{ modality: 'image', tokens: 30_000 }],
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } })));
      vi.stubGlobal('fetch', fetchMock);

      const purse2 = new WishPurse(1.2);
      const state2 = newCompletePartsGateState();
      const road2 = await cliPictureRoad({
        googleKey: FAKE_GOOGLE_KEY,
        folder,
        capUsd: 1.2,
        maxPictures: 2,
        purse: purse2,
        state: state2,
        remainingUsd: () => Math.max(0, purse2.leftUsd),
        agree: () => Promise.resolve(true),
      });
      try {
        const tool2 = completePartsTool(road2);
        const r2 = await tool2(twoPicArgs, twoSpecs)!.make([picture(64, 64), picture(80, 60)], on);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(state2.pictures).toBe(1);
        expect(state2.heldUsd).toBe(0);
        expect(state2.spentUsd).toBeLessThanOrEqual(1.2);
        expect(purse2.spentUsd).toBeLessThanOrEqual(1.2);
        expect(purse2.leftUsd).toBeGreaterThanOrEqual(0);
        expect(r2.value).toMatchObject({ available: true, agreed: true });
        expect((r2.value as { pictures: unknown[] }).pictures).toHaveLength(1);
        expect(r2.blocks).toHaveLength(1);
        expect(String((r2.value as { partialWhy?: string }).partialWhy)).toContain('spending cap');
      } finally {
        await road2.close?.();
      }
    } finally {
      vi.unstubAllGlobals();
      await rm(folder, { recursive: true, force: true });
    }

    // 3. Picture 2 error after picture 1 already succeeded and was paid: keeps picture 1 instead of discarding it!
    const state3 = newCompletePartsGateState();
    const paint3 = vi.fn<NonNullable<PictureRoad['paint']>>()
      .mockResolvedValueOnce(painted(64, 64, 0.06))
      .mockRejectedValueOnce(new NotSent('Ground call rejected before send.'));
    const tool3 = completePartsTool({
      paint: paint3,
      state: state3,
      agreed: { pictures: 2, usd: 1.5 },
      agree: () => Promise.resolve(true),
    });
    const r3 = await tool3(twoPicArgs, twoSpecs)!.make([picture(64, 64), picture(80, 60)], on);
    expect(paint3).toHaveBeenCalledTimes(2);
    expect(state3.pictures).toBe(1);
    expect(state3.spentUsd).toBe(0.06);
    expect(r3.value).toMatchObject({ available: true, agreed: true, usd: 0.06 });
    expect((r3.value as { pictures: unknown[] }).pictures).toHaveLength(1);
    expect(r3.blocks).toHaveLength(1);
    expect(String((r3.value as { partialWhy?: string }).partialWhy)).toContain('Ground call rejected');
  });

  it('refuses pieces naming a person (including underscore/digit names) on the TS gate before consent or send', async () => {
    const agree = vi.fn(() => Promise.resolve(true));
    const paint = vi.fn<NonNullable<PictureRoad['paint']>>(() => Promise.resolve(painted()));
    const tool = completePartsTool({ paint, agree });

    for (const bad of ["woman's hand", 'person_1', 'left_hand', 'woman_face', 'model_2', 'man_arm', 'human_body', 'person1', 'hand_left']) {
      const reply = await tool(callArgs({ pieces: [bad] }), [{ width: 64, height: 64 }])!.make([picture()], on);
      expect(reply.value, bad).toMatchObject({ available: true, agreed: false });
      expect(String(reply.value.why), bad).toContain('person');
    }
    expect(agree).not.toHaveBeenCalled();
    expect(paint).not.toHaveBeenCalled();

    // Common non-person compounds containing body-part substrings remain allowed.
    const okReply = await tool(callArgs({ pieces: ['handbag', 'footwear', 'armchair', 'backpack'] }), [{ width: 64, height: 64 }])!.make([picture()], on);
    expect(okReply.value).toMatchObject({ available: true, agreed: true });
    expect(paint).toHaveBeenCalledTimes(1);
  });

  it('discloses --complete in askPython opening sentence, enforces the disclosed picture cap, and shares one WishPurse + gate state', async () => {
    const one = standIn();
    try {
      const seenAskerPurses: (WishPurse | undefined)[] = [];
      let roadOpts: Parameters<NonNullable<typeof one.hands.pictureRoad>>[0] | null = null;
      const run = askPython(
        { is: 'python', given: 'photos/mug.jpg', out: 'out-c', wish: 'complete parts', relay: null, redo: null, complete: true, json: false, way: 'key', mostUsd: 1.5, yes: true },
        {
          ...one.hands,
          askerFor: (_way, _most, _desk, _paidBy, _effort, purse) => {
            seenAskerPurses.push(purse);
            return {
              asks: 1,
              trouble: () => null,
              cost: () => 'It cost nothing.',
              usd: () => 0,
              ask: () => Promise.reject(new NoAnswer('stop-after-wiring')),
            };
          },
          pictureRoad: (options) => {
            roadOpts = options;
            return Promise.resolve({ unavailableWhy: 'test' });
          },
        },
      );
      await run.catch(() => undefined);
      // Opening sentence was printed before running and names Google (Gemini), max picture count, and shared ceiling.
      expect(one.said[0]).toContain('--complete');
      expect(one.said[0]).toContain('Google (Gemini)');
      expect(one.said[0]).toContain('2 pictures');
      expect(one.said[0]).toContain('$1.50');
      // Same WishPurse instance shared between askerFor and pictureRoad, plus single wish state and exact disclosed maxPictures!
      expect(seenAskerPurses[0]).toBeInstanceOf(WishPurse);
      expect(roadOpts!.purse).toBe(seenAskerPurses[0]);
      expect(roadOpts!.state).toBeDefined();
      expect(roadOpts!.capUsd).toBe(1.5);
      expect(roadOpts!.maxPictures).toBe(2);
      // Headless agree callback approves ONLY because --complete + --yes + --most were all given.
      expect(await roadOpts!.agree(buildCompletePartsPlan(['box'], false, {}))).toBe(true);

      // Enforcing roadOpts.maxPictures via cliPictureRoad stops at 2 pictures even when each call settles at $0.06 (never 6)!
      const folder = await mkdtemp(join(tmpdir(), 'partsfill-cap-'));
      try {
        const realRoad = await cliPictureRoad({ ...roadOpts!, googleKey: FAKE_GOOGLE_KEY, folder });
        expect(realRoad.agreed).toEqual({ pictures: 2, usd: 1.5 });
        const cheapPaint = vi.fn<NonNullable<PictureRoad['paint']>>(() => Promise.resolve(painted(64, 64, 0.06)));
        const tool = completePartsTool({ ...realRoad, paint: cheapPaint });
        for (let attempt = 1; attempt <= 6; attempt += 1) {
          const r = await tool(callArgs({ attempt }), [{ width: 64, height: 64 }])!.make([picture()], on);
          if (attempt <= 2) {
            expect(r.value).toMatchObject({ available: true, agreed: true });
          } else {
            expect(r.value).toMatchObject({ available: true, agreed: false });
            expect(String(r.value.why)).toContain('Cap reached (2 pictures at most)');
          }
        }
        expect(cheapPaint).toHaveBeenCalledTimes(2);
        await realRoad.close?.();
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    } finally {
      await rm(one.here, { recursive: true, force: true });
    }

    // At --complete --yes --most 0.60: opening sentence promises up to 1 picture, and cap stops at 1 even if picture 1 settles at $0.04!
    const low = standIn();
    try {
      let lowOpts: Parameters<NonNullable<typeof low.hands.pictureRoad>>[0] | null = null;
      await askPython(
        { is: 'python', given: 'photos/mug.jpg', out: 'out-low', wish: 'complete parts', relay: null, redo: null, complete: true, json: false, way: 'key', mostUsd: 0.6, yes: true },
        {
          ...low.hands,
          askerFor: () => ({
            asks: 1,
            trouble: () => null,
            cost: () => 'It cost nothing.',
            usd: () => 0,
            ask: () => Promise.reject(new NoAnswer('stop-after-wiring')),
          }),
          pictureRoad: (options) => {
            lowOpts = options;
            return Promise.resolve({ unavailableWhy: 'test' });
          },
        },
      ).catch(() => undefined);
      expect(low.said[0]).toContain('1 picture');
      expect(lowOpts!.maxPictures).toBe(1);
      const cheapPaint = vi.fn<NonNullable<PictureRoad['paint']>>(() => Promise.resolve(painted(64, 64, 0.04)));
      const tool = completePartsTool({
        paint: cheapPaint,
        agreed: { pictures: lowOpts!.maxPictures!, usd: lowOpts!.capUsd },
        purse: lowOpts!.purse,
        state: lowOpts!.state,
        agree: lowOpts!.agree,
      });
      const first = await tool(callArgs({ attempt: 1 }), [{ width: 64, height: 64 }])!.make([picture()], on);
      expect(first.value).toMatchObject({ available: true, agreed: true });
      const second = await tool(callArgs({ attempt: 2 }), [{ width: 64, height: 64 }])!.make([picture()], on);
      expect(second.value).toMatchObject({ available: true, agreed: false });
      expect(String(second.value.why)).toContain('Cap reached (1 picture at most)');
      expect(cheapPaint).toHaveBeenCalledTimes(1);
    } finally {
      await rm(low.here, { recursive: true, force: true });
    }

    // Without --complete: opening sentence does NOT authorize Google completion, and headless agree refuses!
    const two = standIn();
    try {
      let roadOpts2: Parameters<NonNullable<typeof two.hands.pictureRoad>>[0] | null = null;
      await askPython(
        { is: 'python', given: 'photos/mug.jpg', out: 'out-no', wish: 'brighter', relay: null, redo: null, complete: false, json: false, way: 'key', mostUsd: 0.5, yes: true },
        {
          ...two.hands,
          askerFor: () => ({
            asks: 1,
            trouble: () => null,
            cost: () => 'It cost nothing.',
            usd: () => 0,
            ask: () => Promise.reject(new NoAnswer('stop-after-wiring')),
          }),
          pictureRoad: (options) => {
            roadOpts2 = options;
            return Promise.resolve({ unavailableWhy: 'test' });
          },
        },
      ).catch(() => undefined);
      expect(two.said[0]).not.toContain('Google (Gemini)');
      expect(await roadOpts2!.agree(buildCompletePartsPlan(['box'], false, {}))).toBe(false);
      // The ceiling stops a picture: the person hears it once, with the word that allows one, and nothing is sent.
      const paint = vi.fn<NonNullable<PictureRoad['paint']>>(() => Promise.resolve(painted(64, 64, 0.04)));
      const capped = completePartsTool({ paint, agreed: { pictures: 1, usd: roadOpts2!.capUsd }, purse: roadOpts2!.purse, state: roadOpts2!.state, agree: roadOpts2!.agree, onCapStop: roadOpts2!.onCapStop });
      for (const attempt of [1, 2]) expect((await capped(callArgs({ attempt }), [{ width: 64, height: 64 }])!.make([picture()], on)).value).toMatchObject({ agreed: false });
      expect(paint).not.toHaveBeenCalled();
      expect(two.said.filter((line) => line.startsWith('Hidden areas were not completed') && line.includes('--complete'))).toHaveLength(1);
    } finally {
      await rm(two.here, { recursive: true, force: true });
    }
  });

  it('never silently switches --helium agy to a paid Google API key even when GEMINI_API_KEY is set', async () => {
    const plan = buildCompletePartsPlan(['the black suitcase'], false, { by: 'agy' });
    expect(plan).toMatchObject({ isPlan: true, aboutUsd: 0, mostUsd: 0, to: 'your Antigravity plan' });
    expect(plan.summary).toContain('Antigravity');
    expect(plan.summary).toContain('1K');

    // Even WITH a Google API key present, isAgyRequested: true MUST NOT wire Google paid road!
    const roadWithKey = await cliPictureRoad({
      googleKey: FAKE_GOOGLE_KEY,
      isAgyRequested: true,
      folder: '/tmp/unused',
      capUsd: 1.0,
      agree: () => Promise.resolve(true),
    });
    expect(roadWithKey.paint).toBeUndefined();
    expect(roadWithKey.unavailableWhy).toContain('Antigravity');
  });

  it.skipIf(lacksDesk() !== null)('caches successful completion across locked Python desk replay (bringBack) and handedBy (no road)', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'partsfill-desk-'));
    const state = newCompletePartsGateState();
    const seenPlans: CompletePartsPlan[] = [];
    let holdDuringPaint = -1;
    const paint = vi.fn<NonNullable<PictureRoad['paint']>>((ask: PaintAsk) => {
      holdDuringPaint = state.heldUsd;
      const out = new Uint8ClampedArray(ask.part.data);
      for (let i = 0; i < out.length; i += 4) {
        if (Math.abs(out[i]! - 152) < 25 && Math.abs(out[i + 1]! - 236) < 25 && Math.abs(out[i + 2]! - 168) < 25) {
          out[i] = 45; out[i + 1] = 80; out[i + 2] = 175; out[i + 3] = 255;
        }
      }
      return Promise.resolve({ patch: { width: ask.part.width, height: ask.part.height, data: out }, placed: 'unknown', shift: 0, usd: 0.06, isNew: true });
    });
    const no = (): Promise<never> => Promise.reject(new Error('not used'));
    const letters = lettersInBox();
    const makeTools = (road?: PictureRoad) => ({
      name: 'partsfill-e2e',
      find: (photo: Pixels, { words }: { readonly words: string | null }) => {
        const { height, width } = photo;
        const make = (x0: number, y0: number, x1: number, y1: number) => {
          const m = new Uint8Array(width * height);
          for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) m[y * width + x] = x === x1 - 1 || y === y0 ? 110 : 255;
          return { value: { things: [{ box: [x0, y0, x1, y1], color: 'blue', sure: true, why: '', partOf: null }] }, masks: [m] };
        };
        if (words === 'red bar') return Promise.resolve(make(35, 25, 115, 160));
        if (words === 'blue box') return Promise.resolve(make(50, 40, 175, 145));
        return Promise.resolve({ value: { things: [] }, masks: [] });
      },
      cutout: no,
      more: {
        ...moreTools(letters),
        edge: () => ({ args: {}, make: () => Promise.resolve({ value: { by: 'mask', why: '', isPassing: false }, blocks: [] }), sizes: () => [] }),
        complete_parts: completePartsTool(road, road?.state),
      },
      close: () => undefined,
    });

    const road: PictureRoad = {
      paint,
      state,
      agreed: { pictures: 1, usd: 0.6 },
      agree: (plan) => { seenPlans.push(plan); return Promise.resolve(true); },
    };
    const cellCode = `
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
solid = (parts[1].img[..., 3] == 255) & (parts[1].img[..., :3] == img[..., :3]).all(-1)
orig_solid = parts[1].img[solid].copy()
done = cg.complete_parts(parts)
assert done[1].ai_filled, done[1].why
assert 'part made by AI' in done[1].name
assert np.array_equal(done[1].img[solid], orig_solid)
done.save('layers')
from psd_tools import PSDImage
def drawn(page):
    return np.array(page.composite(force=True).convert('RGB')).astype(int)
page = PSDImage.open('layers.psd')
assert done[0].seam is not None
assert np.abs(drawn(page) - img[..., :3]).max() <= 2, np.abs(drawn(page) - img[..., :3]).max()
alone = {one.name: one for one in page.descendants()}
alone['red bar with its seam'].visible = False
whole = done[1].img[..., 3] == 255
assert np.abs(drawn(page) - done[1].img[..., :3])[whole].max() <= 2
from PIL import Image
stack = Image.new('RGBA', (W, H))
for name in ('the_rest', 'blue_box_part_made_by_ai', 'red_bar_seam', 'red_bar'):
    stack.alpha_composite(Image.open(name + '.png').convert('RGBA'))
assert np.abs(np.array(stack)[..., :3].astype(int) - img[..., :3]).max() <= 2
print('E2E_OK', done[1].name, int((done[1].img[40:145, 50:115, 3] == 255).sum()))
`;
    const desk1 = await openPyDesk({ folder, tools: makeTools(road) });
    try {
      const cell = await desk1.run(cellCode);
      expect(cell.why).toBeNull();
      expect(cell.ok).toBe(true);
      expect(cell.printed).toContain('E2E_OK blue box (part made by AI)');
      expect(seenPlans).toHaveLength(1);
      expect(holdDuringPaint).toBe(seenPlans[0]!.mostUsd);
      expect(state.heldUsd).toBe(0);
      expect(state.spentUsd).toBe(0.06);
      expect(paint).toHaveBeenCalledTimes(1);
    } finally {
      await desk1.close();
    }

    // 1. Reopen the SAME desk (triggers bringBack() replay of Cell 1) -> MUST hit deskStore cache (no re-prompt, no re-paint, stays ai_filled=True)!
    const desk2 = await openPyDesk({ folder, tools: makeTools(road) });
    try {
      const checkCell = await desk2.run(`print('REPLAY_OK', done[1].ai_filled, done[1].name)`);
      expect(checkCell.why).toBeNull();
      expect(checkCell.printed).toContain('REPLAY_OK True blue box (part made by AI)');
      expect(seenPlans).toHaveLength(1);
      expect(paint).toHaveBeenCalledTimes(1);
      expect(state.pictures).toBe(1);
      expect(state.spentUsd).toBe(0.06);
    } finally {
      await desk2.close();
    }

    // 2. Re-run the program in a separate handedBy folder over the SAME store with road = undefined -> MUST keep AI completion!
    const handedFolder = join(folder, 'handed');
    const deskHanded = await openPyDesk({ folder: handedFolder, store: join(folder, 'store'), tools: makeTools(undefined) });
    try {
      const handedCell = await deskHanded.run(cellCode);
      expect(handedCell.why).toBeNull();
      expect(handedCell.ok).toBe(true);
      expect(handedCell.printed).toContain('E2E_OK blue box (part made by AI)');
      expect(paint).toHaveBeenCalledTimes(1);
    } finally {
      await deskHanded.close();
      await rm(folder, { recursive: true, force: true });
    }
  });
});
