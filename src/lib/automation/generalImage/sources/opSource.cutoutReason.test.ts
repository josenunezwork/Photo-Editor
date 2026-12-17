import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { readLocalFrameRequest, type LocalFrameRequest } from '@/lib/automation/generalImage/localFrameRequest';
import * as runner from '@/lib/automation/generalImage/localFrameRunner';
import type { LocalPhotoFrameFacts } from '@/lib/automation/generalImage/localFrameRunner';
import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { renderBackgroundLayerSource } from './opSource';
import { SourceUnavailableError } from './types';

// `LOCAL_FRAME_REFUSALS` is read through the namespace so this file still loads against main's runner (failing-first run).
const refusals = (runner as unknown as { LOCAL_FRAME_REFUSALS?: Readonly<Record<string, string>> }).LOCAL_FRAME_REFUSALS ?? {};
const { executeLocalPhotoFrame } = runner;
type Listener = (code: string, detail: string) => void;
const run = executeLocalPhotoFrame as unknown as (request: LocalFrameRequest, source: { width: number; height: number; data: Uint8Array },
  native: { width: number; height: number }, facts: LocalPhotoFrameFacts,
  options?: { sourceGrid?: boolean; literalPixelMargins?: boolean; onRefusal?: Listener }) => ReturnType<typeof executeLocalPhotoFrame>;

/** Rule 12 counter: refusal cells whose code reached the callback. */
const reached = new Map<string, number>();
const listen = (sink: string[]): Listener => code => { sink.push(code); reached.set(code, (reached.get(code) ?? 0) + 1); };

function photo(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = x >= width / 4 && x < width * 3 / 4 && y >= height / 4 && y < height * 3 / 4;
    data.set(inside ? [70, 32, 155, 255] : [240, 239, 238, 255], (y * width + x) * 4);
  }
  return data;
}

function crop(width: number, height: number): RgbCrop {
  return { width, height, roi: { x: 0, y: 0, width, height }, data: photo(width, height) };
}

/** A backdrop `where` matte: 255 on the backdrop, 0 on the subject block. */
function backdrop(width: number, height: number) {
  const alpha = new Uint8Array(width * height).fill(255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (x >= width / 4 && x < width * 3 / 4 && y >= height / 4 && y < height * 3 / 4) alpha[y * width + x] = 0;
  }
  return alpha;
}

const cutout = (params: Record<string, unknown> = {}) =>
  ({ op: 'cutout-background', params: { mode: 'solid', red: 255, green: 255, blue: 255, ...params } }) as unknown as Extract<Source, { op: string }>;
const replace = { op: 'replace-background', params: { mode: 'solid', red: 255, green: 255, blue: 255 } } as unknown as Extract<Source, { op: string }>;

function refusalMessage(render: () => unknown): string {
  try {
    render();
  } catch (error) {
    expect(error).toBeInstanceOf(SourceUnavailableError);
    return (error as Error).message;
  }
  throw new Error('expected a SourceUnavailableError');
}

const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

describe('op:cutout-background names why it could not render', () => {
  it('t3 shape: a whole-photo where leaves no subject, and the message says so', () => {
    const whole = new Uint8Array(48 * 40).fill(255);
    const message = refusalMessage(() => renderBackgroundLayerSource(cutout(), crop(48, 40), whole));
    expect(message).toContain('Cutout background could not render the subject matte:');
    expect(message).toContain('covers the whole area as backdrop');
  });

  it('an almost-whole where under a hard edge is the same empty-subject cause', () => {
    const nearly = new Uint8Array(48 * 40).fill(230);
    const message = refusalMessage(() => renderBackgroundLayerSource(cutout({ edgeSoftness: 0 }), crop(48, 40), nearly));
    expect(message).toContain('covers the whole area as backdrop');
  });

  it('replace-background gets the same cause', () => {
    const message = refusalMessage(() => renderBackgroundLayerSource(replace, crop(48, 40), new Uint8Array(48 * 40).fill(255)));
    expect(message).toContain('Background replacement could not frame the subject matte:');
    expect(message).toContain('covers the whole area as backdrop');
  });

  it('a crop wider than the project limit names the placement range', () => {
    const width = 16_385, height = 1;
    const alpha = new Uint8Array(width).fill(255);
    alpha.fill(0, 6000, 9000);
    const message = refusalMessage(() => renderBackgroundLayerSource(cutout(), crop(width, height), alpha));
    expect(message).toContain(refusals['transform-out-of-range'] ?? 'transform-out-of-range');
  });

  it('a renderable matte gives the same pixels as main, with or without a listener', () => {
    const out = renderBackgroundLayerSource(cutout(), crop(48, 40), backdrop(48, 40));
    const replaced = renderBackgroundLayerSource(replace, crop(48, 40), backdrop(48, 40));
    // Hashes recorded from main's opSource/operationDeviceSkill/localFrameRunner (the failing-first run passes these).
    expect(sha(out.data)).toBe('d087fccd1f049cc2a0225f7c92aec07e04cc0e135ea07fb7da37cda10bb43ed1');
    expect(sha(replaced.data)).toBe('d087fccd1f049cc2a0225f7c92aec07e04cc0e135ea07fb7da37cda10bb43ed1');
  });
});

describe('executeLocalPhotoFrame refusal codes', () => {
  const base: LocalFrameRequest = { frame: false, square: false, ratio: null, size: null, margin: null, marginPixels: null, background: null };
  const white = readLocalFrameRequest('Put it on white.')!.background;

  function facts(width: number, height: number, matte: Uint8Array, data = photo(width, height), sourceAlphaCutout = false): LocalPhotoFrameFacts {
    return { matte, working: localMethodWorkingSource({ width, height, rgba: data }), workingAlpha: null, sourceAlphaCutout, refractiveTrimap: false };
  }
  const subject = (width: number, height: number, value = 255) => Uint8Array.from(backdrop(width, height), v => v ? 0 : value);

  const cells: ReadonlyArray<readonly [string, () => { request: LocalFrameRequest; width: number; height: number; facts: LocalPhotoFrameFacts; sourceGrid?: boolean; data?: Uint8Array }]> = [
    ['output-size', () => ({ request: { ...base, size: { width: 20_000, height: 10 }, background: white }, width: 48, height: 40, facts: facts(48, 40, subject(48, 40)) })],
    ['empty-matte', () => ({ request: { ...base, background: white }, width: 48, height: 40, facts: facts(48, 40, new Uint8Array(48 * 40)), sourceGrid: true })],
    ['margin-too-large', () => ({ request: { ...base, frame: true, margin: 0.5, background: white }, width: 48, height: 40, facts: facts(48, 40, subject(48, 40)) })],
    ['transform-out-of-range', () => {
      const matte = new Uint8Array(16_385); matte.fill(255, 6000, 9000);
      return { request: { ...base, background: white }, width: 16_385, height: 1, facts: facts(16_385, 1, matte), sourceGrid: true };
    }],
    ['no-padding-colour', () => {
      const data = photo(48, 40); data[3] = 0;
      return { request: { ...base, frame: true }, width: 48, height: 40, data, facts: facts(48, 40, subject(48, 40), data) };
    }],
    ['margins-unmeasured', () => ({ request: { ...base, frame: true, background: white }, width: 48, height: 40, facts: facts(48, 40, subject(48, 40, 64)) })],
  ];

  it.each(cells)('%s reaches the listener and has a plain sentence', (code, make) => {
    const { request, width, height, facts: f, sourceGrid, data } = make();
    const codes: string[] = [];
    const source = { width, height, data: data ?? photo(width, height) };
    expect(run(request, source, { width, height }, f, { sourceGrid, onRefusal: listen(codes) })).toBeNull();
    expect(codes).toEqual([code]);
    expect(refusals[code]).toMatch(/^[a-z].{20,140}\.$/u);
    // Without a listener the same input still refuses.
    expect(run(request, source, { width, height }, f, { sourceGrid })).toBeNull();
  });

  it('a renderable frame never calls the listener and is deep-equal to the call without one', () => {
    for (const request of [{ ...base, background: white }, { ...base, frame: true, background: white }, { ...base, frame: true, size: { width: 64, height: 64 }, background: white }]) {
      const codes: string[] = [];
      const source = { width: 48, height: 40, data: photo(48, 40) };
      const with_ = run(request, source, { width: 48, height: 40 }, facts(48, 40, subject(48, 40)), { onRefusal: listen(codes) });
      const without = run(request, source, { width: 48, height: 40 }, facts(48, 40, subject(48, 40)));
      expect(with_).not.toBeNull();
      expect(with_).toEqual(without);
      expect(codes).toEqual([]);
    }
  });

  it('counts the refusal codes that reached the listener (rule 12)', () => {
    const counts = Object.fromEntries([...reached].sort());
    console.info('[cutoutReason] refusal codes reached', JSON.stringify(counts));
    for (const code of ['empty-matte', 'transform-out-of-range', 'output-size', 'margin-too-large', 'no-padding-colour', 'margins-unmeasured']) {
      expect(reached.get(code) ?? 0).toBeGreaterThan(0);
    }
  });
});
