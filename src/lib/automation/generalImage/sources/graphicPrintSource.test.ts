import { beforeEach, describe, expect, it } from 'vitest';
import type { RgbaImage } from '@/lib/marketplace/types';
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { assetSourcePlugin } from './assetSource';
import { alphaBounds } from '@/lib/automation/generalImage/graphicFidelity';
import { clearGraphicPrintMemo, countOutsideMaskChanges, GRAPHIC_PRINT_MAX_CALLS, GRAPHIC_PRINT_OUTGREW_OUTLINE, graphicPrintNote, printGraphicOverLocal, type GraphicPrintOutcome } from './graphicPrintSource';
import { SourceUnavailableError, type GenerativeSourceRequest, type SourceExecutionContext } from './types';

// A crop that is not a canvas size (an odd-sized window of a larger photo), a transparent two-ink mark drawn here.
const W = 733, H = 517;
const NAVY = [0x1b, 0x2a, 0x4a] as const, ORANGE = [0xf2, 0x8c, 0x28] as const;
const GLYPHS = ['X...X', 'X..X.', 'X.X..', 'XX...', 'X.X..', 'X..X.', 'X...X'];

function mark(): RgbaImage {
  const width = 340, height = 100, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let ink: readonly number[] | null = null;
    if (Math.abs(x - 50) / 19 + Math.abs(y - 50) / 30 <= 1) ink = ORANGE;
    else if (Math.hypot(x - 50, y - 50) >= 35 && Math.hypot(x - 50, y - 50) <= 44) ink = NAVY;
    else for (let g = 0; g < 4; g++) {
      const col = Math.floor((x - 108 - g * 60) / 10), row = Math.floor((y - 15) / 10);
      if (col >= 0 && col < 5 && row >= 0 && row < 7 && GLYPHS[(row + g) % 7]![col] === 'X') ink = NAVY;
    }
    if (ink) data.set([ink[0]!, ink[1]!, ink[2]!, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

function surface(colour: readonly number[]): RgbCrop {
  const data = new Uint8Array(W * H * 4);
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4, shade = 0.9 + 0.1 * x / W, n = (rand() - 0.5) * 8;
    for (let c = 0; c < 3; c++) data[o + c] = Math.max(0, Math.min(255, Math.round(colour[c]! * shade + n)));
    data[o + 3] = 255;
  }
  return { width: W, height: H, data, roi: { x: 211, y: 97, width: W, height: H } };
}

const SOURCE: Source = { asset: 'logo', fit: 'mark', finish: 'print' };
const BEIGE = [196, 170, 132] as const;
const full = () => new Uint8Array(W * H).fill(255);
const ring = () => new Uint8Array(W * H);

type Reply = (request: GenerativeSourceRequest, local: RgbCrop) => RgbCrop | Promise<RgbCrop>;

/** Runs the real asset Source. `reply` plays the paid port; the on-device placement comes from a run without one. */
async function run(options: { colour?: readonly number[]; reply?: Reply; ctx?: Partial<SourceExecutionContext> } = {}) {
  const asset = mark();
  const base = surface(options.colour ?? BEIGE);
  const resolveAsset = () => asset;
  const local = await assetSourcePlugin.execute(SOURCE, base, full(), ring(), { resolveAsset });
  const requests: GenerativeSourceRequest[] = [];
  const notes: string[] = [], used: boolean[] = [];
  const result = await assetSourcePlugin.execute(SOURCE, base, full(), ring(), {
    resolveAsset,
    allowGraphicPrint: true,
    noteGraphicPrint: (note, shown) => { notes.push(note); used.push(shown); },
    ...(options.reply ? { runGenerative: async (request: GenerativeSourceRequest) => { requests.push(request); return options.reply!(request, local); } } : {}),
    ...options.ctx,
  });
  return { base, local, result, requests, notes, used };
}

/** What the paid port hands back: the reply inside the outline, the photo outside it (the runtime's own lock). */
function locked(request: GenerativeSourceRequest, painted: Uint8Array): RgbCrop {
  const data = new Uint8Array(request.rgbCrop.data);
  for (let i = 0; i < request.alpha.length; i++) if (request.alpha[i]) data.set(painted.subarray(i * 4, i * 4 + 3), i * 4);
  return { width: W, height: H, roi: { ...request.rgbCrop.roi }, data };
}
const faithful: Reply = (request, local) => locked(request, local.data);
/** The same print with its inks pushed toward yellow-green: plausible ink, wrong colours. */
const recoloured: Reply = (request, local) => {
  const painted = new Uint8Array(local.data);
  for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    if (painted[o] === request.rgbCrop.data[o] && painted[o + 1] === request.rgbCrop.data[o + 1] && painted[o + 2] === request.rgbCrop.data[o + 2]) continue;
    painted[o] = Math.min(255, painted[o + 2]! + 40); painted[o + 1] = Math.min(255, painted[o + 1]! + 70); painted[o + 2] = Math.round(painted[o + 2]! / 3);
  }
  return locked(request, painted);
};

beforeEach(() => { clearGraphicPrintMemo(); });

describe('paid graphic print behind the on-device placement', () => {
  it('returns the on-device placement, byte for byte, when there is no paid port', async () => {
    const { local, result, notes } = await run();
    expect(Buffer.from(result.data).equals(Buffer.from(local.data))).toBe(true);
    expect(result.flatAsset ?? result.surfaceAsset).toBeDefined();
    expect(notes).toEqual([]);
  });

  it('stays off unless the task switched it on: a paid port alone never sends the graphic', async () => {
    const asset = mark(), base = surface(BEIGE);
    let calls = 0;
    const off: SourceExecutionContext = { resolveAsset: () => asset, runGenerative: async request => { calls++; return request.rgbCrop; } };
    const local = await assetSourcePlugin.execute(SOURCE, base, full(), ring(), { resolveAsset: () => asset });
    const result = await assetSourcePlugin.execute(SOURCE, base, full(), ring(), off);
    expect(calls).toBe(0);
    expect(result.data).toEqual(local.data);
    const outcomes: GraphicPrintOutcome[] = [];
    // The hook refuses on its own too, with real ink in hand (the Source's gate is not the only one).
    const ink = new Uint8Array(W * H * 4);
    for (let y = 200; y < 260; y++) for (let x = 250; x < 450; x++) ink.set([NAVY[0], NAVY[1], NAVY[2], 255], (y * W + x) * 4);
    await printGraphicOverLocal({ assetId: 'logo', asset, rgbCrop: base, alpha: full(), ring: ring(), local, renderInk: () => ({ width: W, height: H, data: ink }), ctx: off, onOutcome: o => { outcomes.push(o); } });
    expect(outcomes.map(o => o.kind)).toEqual(['not-offered']);
    expect(calls).toBe(0);
  });

  it('sends one call with the ink outline as the write zone and shows the print only inside it', async () => {
    const { base, local, result, requests, notes } = await run({ reply: faithful });
    expect(requests).toHaveLength(1);
    const request = requests[0]!;
    expect(request).toMatchObject({ cropOnly: true, patchKind: 'add-integrate', graphicPrint: true, refs: ['logo'] });
    expect(request.prompt).toContain('Do not enlarge the graphic');
    // The outline is the ink grown by a few pixels: larger than the ink, far smaller than the crop.
    const inkBox = alphaBounds(request.softZone!.core, W, H)!, outlineBox = alphaBounds(request.alpha, W, H)!;
    expect(outlineBox.height - inkBox.height).toBeLessThanOrEqual(2 * 8 + 2);
    expect(outlineBox.height - inkBox.height).toBeGreaterThanOrEqual(2 * 3);
    const outline = request.alpha.reduce((n, v) => n + (v ? 1 : 0), 0), ink = request.softZone!.core.reduce((n, v) => n + (v ? 1 : 0), 0);
    expect(ink).toBeGreaterThan(1000);
    expect(outline).toBeGreaterThan(ink);
    expect(outline).toBeLessThan(W * H / 6);
    expect(request.softZone!.core.every((v, i) => !v || request.alpha[i] === 255)).toBe(true);
    // Shown: the print, with every byte outside the outline equal to the pre-paid crop.
    expect(countOutsideMaskChanges(base.data, result.data as Uint8Array, request.alpha)).toBe(0);
    expect(Buffer.from(result.data).equals(Buffer.from(base.data))).toBe(false);
    // Keep must apply these pixels, so no on-device replay descriptor rides along; the placement box does.
    expect(result.surfaceAsset).toBeUndefined();
    expect(result.flatAsset).toBeUndefined();
    expect(result.placedAssetBox).toEqual(local.flatAsset?.placedBox ?? local.surfaceAsset?.placedBox);
    expect(notes).toEqual(['The graphic was printed by the image model and matches your graphic.']);
  });

  it('ignores whatever a reply holds outside the outline', async () => {
    const vandal: Reply = (request, local) => {
      const reply = locked(request, local.data);
      const data = reply.data as Uint8Array;
      // Far from the outline (beyond the ring the judge reads), so only the lock stands between it and the photo.
      for (let y = 0; y < 30; y++) for (let x = 0; x < 30; x++) data.set([255, 0, 255], (y * W + x) * 4);
      return reply;
    };
    const { base, result, requests } = await run({ reply: vandal });
    expect(countOutsideMaskChanges(base.data, result.data as Uint8Array, requests[0]!.alpha)).toBe(0);
    expect((result.data as Uint8Array)[0]).toBe(base.data[0]);
  });

  it('spends nothing when the ink is too close to the surface colour', async () => {
    const { local, result, requests, notes } = await run({ colour: [0x1e, 0x2c, 0x4c], reply: faithful });
    expect(requests).toHaveLength(0);
    expect(Buffer.from(result.data).equals(Buffer.from(local.data))).toBe(true);
    expect(result.flatAsset ?? result.surfaceAsset).toBeDefined();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('nothing was sent');
  });

  it('retries once after a rejected print and shows the second when it passes', async () => {
    let call = 0;
    const { base, result, requests, notes } = await run({ reply: (request, local) => (call++ === 0 ? recoloured : faithful)(request, local) });
    expect(requests).toHaveLength(2);
    expect(countOutsideMaskChanges(base.data, result.data as Uint8Array, requests[0]!.alpha)).toBe(0);
    expect(result.flatAsset).toBeUndefined();
    expect(notes[0]).toContain('A first print was charged and discarded');
    // The second request is not a repeat: same outline and graphic, plus what the first reply got wrong (its colours).
    expect(requests[1]!.prompt).toBe(`${requests[0]!.prompt} A previous attempt changed the ink colours. Use the ink colours listed above exactly, with the same hue and saturation as the reference, whatever the surface colour is.`);
    expect(Buffer.from(requests[1]!.alpha).equals(Buffer.from(requests[0]!.alpha))).toBe(true);
    expect(requests[1]!.refs).toEqual(requests[0]!.refs);
  });

  it('counts a reply the service charged and refused, and asks again for a smaller print', async () => {
    const spilled = () => {
      const error = new SourceUnavailableError('source:generative', 'The image service could not complete the request.');
      Object.defineProperty(error, 'replyCharged', { value: true });
      Object.defineProperty(error, 'replyRefusal', { value: GRAPHIC_PRINT_OUTGREW_OUTLINE });
      return error;
    };
    // First reply refused after the call (larger than its outline), second accepted.
    let call = 0;
    const rescued = await run({ reply: (request, local) => { if (call++ === 0) throw spilled(); return faithful(request, local); } });
    expect(rescued.requests).toHaveLength(2);
    expect(rescued.requests[1]!.prompt).toContain('larger than its outline, or painted over the gaps in it. Draw every part smaller');
    expect(rescued.notes).toEqual(['The graphic was printed by the image model and matches your graphic. A first print was charged and discarded.']);
    expect(rescued.used).toEqual([true]);
    // Rejected, then refused after the call: two prints were charged, and the note says two.
    clearGraphicPrintMemo();
    call = 0;
    const both = await run({ reply: (request, local) => { if (call++ === 1) throw spilled(); return recoloured(request, local); } });
    expect(both.requests).toHaveLength(GRAPHIC_PRINT_MAX_CALLS);
    expect(Buffer.from(both.result.data).equals(Buffer.from(both.local.data))).toBe(true);
    expect(both.notes).toEqual(['The image model’s print did not match your graphic closely enough (its colors differed; its size or outline differed), so the on-device placement is shown. 2 paid prints were charged and discarded.']);
    expect(both.used).toEqual([false]);
    // Refused twice after the call: still two calls at most, both charged.
    clearGraphicPrintMemo();
    const twice = await run({ reply: () => { throw spilled(); } });
    expect(twice.requests).toHaveLength(GRAPHIC_PRINT_MAX_CALLS);
    expect(twice.notes[0]).toContain('2 paid prints were charged and discarded');
  });

  it('does not retry, or blame the print, when a charged reply was refused for another reason', async () => {
    // Declined by the provider, blocked, or changed product details: the same request would meet the same refusal.
    const charged = (reason?: string) => {
      const error = new SourceUnavailableError('source:generative', 'The image service could not complete the request.');
      Object.defineProperty(error, 'replyCharged', { value: true });
      if (reason) Object.defineProperty(error, 'replyRefusal', { value: reason });
      return error;
    };
    for (const reason of [undefined, 'overlay-structure-changed', 'misaligned-candidate']) {
      clearGraphicPrintMemo();
      const { local, result, requests, notes } = await run({ reply: () => { throw charged(reason); } });
      expect(requests).toHaveLength(1);
      expect(Buffer.from(result.data).equals(Buffer.from(local.data))).toBe(true);
      expect(notes).toEqual(['The image model’s print could not be used here, so the on-device placement is shown. One paid reply was charged and discarded.']);
    }
    // After a judged rejection, such a refusal is still counted, and only the judged fault is named.
    clearGraphicPrintMemo();
    let call = 0;
    const after = await run({ reply: (request, local) => { if (call++ === 1) throw charged(); return recoloured(request, local); } });
    expect(after.requests).toHaveLength(2);
    expect(after.notes).toEqual(['The image model’s print did not match your graphic closely enough (its colors differed), so the on-device placement is shown. 2 paid prints were charged and discarded.']);
  });

  it('never buys a third print: two rejections keep the on-device placement and say so', async () => {
    const { local, result, requests, notes } = await run({ reply: recoloured });
    expect(requests).toHaveLength(GRAPHIC_PRINT_MAX_CALLS);
    expect(Buffer.from(result.data).equals(Buffer.from(local.data))).toBe(true);
    expect(result.flatAsset ?? result.surfaceAsset).toBeDefined();
    expect(notes).toEqual(['The image model’s print did not match your graphic closely enough (its colors differed), so the on-device placement is shown. 2 paid prints were charged and discarded.']);
  });

  it('does not ask twice when the paid port refuses before any reply', async () => {
    const { local, result, requests, notes } = await run({ reply: () => { throw new SourceUnavailableError('source:generative', 'not within the spending limit'); } });
    expect(requests).toHaveLength(1);
    expect(Buffer.from(result.data).equals(Buffer.from(local.data))).toBe(true);
    expect(notes[0]).toContain('could not be used');
  });

  it('pays once for the same layer run twice', async () => {
    const asset = mark(), base = surface(BEIGE);
    let calls = 0;
    const ctx: SourceExecutionContext = { resolveAsset: () => asset, allowGraphicPrint: true, runGenerative: async request => { calls++; return recoloured(request, await assetSourcePlugin.execute(SOURCE, base, full(), ring(), { resolveAsset: () => asset })); } };
    const first = await assetSourcePlugin.execute(SOURCE, base, full(), ring(), ctx);
    const second = await assetSourcePlugin.execute(SOURCE, base, full(), ring(), ctx);
    expect(calls).toBe(GRAPHIC_PRINT_MAX_CALLS);
    expect(Buffer.from(first.data).equals(Buffer.from(second.data))).toBe(true);
  });

  it('is not offered for a decal finish or beside a mark replacement', async () => {
    const asset = mark(), base = surface(BEIGE);
    let calls = 0;
    const runGenerative = async (request: GenerativeSourceRequest) => { calls++; return request.rgbCrop; };
    await assetSourcePlugin.execute({ asset: 'logo', fit: 'mark', finish: 'decal' }, base, full(), ring(), { resolveAsset: () => asset, runGenerative });
    const local = await assetSourcePlugin.execute(SOURCE, base, full(), ring(), { resolveAsset: () => asset });
    const outcomes: GraphicPrintOutcome[] = [];
    const kept = await printGraphicOverLocal({ assetId: 'logo', asset, rgbCrop: base, alpha: full(), ring: ring(), local, renderInk: () => null,
      ctx: { runGenerative, markReplace: { oldMarkAlpha: new Uint8Array(W * H) } }, onOutcome: outcome => { outcomes.push(outcome); } });
    expect(calls).toBe(0);
    expect(kept).toBe(local);
    expect(outcomes[0]!.kind).toBe('not-offered');
    expect(graphicPrintNote(outcomes[0]!)).toBeNull();
  });

  it('counts every changed byte group outside the outline and none inside it', () => {
    const before = new Uint8Array(12).fill(10), after = new Uint8Array(12).fill(10);
    const mask = new Uint8Array([255, 0, 0]);
    after[0] = 99; // inside the outline
    expect(countOutsideMaskChanges(before, after, mask)).toBe(0);
    after[5] = 11; after[10] = 12;
    expect(countOutsideMaskChanges(before, after, mask)).toBe(2);
  });
});
