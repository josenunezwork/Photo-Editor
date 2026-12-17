import { describe, expect, it } from 'vitest';

import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Request, type Sam31Response, type Sam31TextRequest } from '@/lib/segmentation/sam31Protocol';
import { METHOD_SAM_VERSION, type MethodSamRequest, type MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import {
  ARMS, answerDigest, armOrder, armPrompts, buildReport, countingPort, formatReport, frameSource, makeFrame, methodSamSize, quantile,
  refuseHeldOutPath, runArm, sampleRss, stats, type ArmSample, type BenchRunner,
} from './measure';

const small = { width: 48, height: 36 };

function answer(request: Sam31Request, encode = 0): Sam31Response {
  const text = request.mode === 'text' ? request.text : 'box';
  const mask = Buffer.from(Uint8Array.from({ length: request.source.width * request.source.height }, (_, i) => (i + text.length) % 3 ? 0 : 255)).toString('base64');
  return { version: SAM31_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256, width: request.source.width, height: request.source.height,
    modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: request.mode,
    masks: [{ alpha8Base64: mask, score: 0.5 + text.length / 100, scoreKind: 'detector-confidence' }], detectedCount: 1, hasMore: false,
    elapsedMs: { encode, decode: 10 } };
}

/** A fake runner whose clock advances 10 ms per prompt in the child and 3 ms per line of IPC. */
function fakeRunner(clock: { t: number }) {
  const lines: string[][] = [];
  const runner: BenchRunner = {
    async segment(request) { lines.push([request.mode === 'text' ? request.text : 'interactive']); clock.t += 13; return answer(request); },
    async segmentTextBatch(requests: readonly Sam31TextRequest[]) { lines.push(requests.map(request => request.text)); clock.t += 3 + 10 * requests.length; return requests.map(request => answer(request)); },
  };
  return { runner, lines };
}

describe('stats', () => {
  it('interpolates quantiles and reports the spread', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(stats([5, 1, 3])).toEqual({ n: 3, median: 3, min: 1, max: 5, p10: 1.4, p90: 4.6 });
    expect(stats([]).median).toBeNaN();
  });
});

describe('frames', () => {
  it('matches the size a 12 MP photo reaches SAM at, under the Method pixel cap', () => {
    const size = methodSamSize();
    expect(size).toEqual({ width: 2364, height: 1773 });
    expect(size.width * size.height).toBeLessThanOrEqual(4_194_304);
  });
  it('is deterministic per index, opaque, and covers every backdrop', () => {
    const a = makeFrame(4, small), b = makeFrame(4, small);
    expect(Buffer.from(a.rgba).equals(Buffer.from(b.rgba))).toBe(true);
    expect(a.rgba.filter((_, i) => i % 4 === 3).every(value => value === 255)).toBe(true);
    expect(new Set([0, 1, 2].map(index => makeFrame(index, small).backdrop))).toEqual(new Set(['plain', 'gradient', 'textured']));
    expect(frameSource(a).sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('arms on a fake runner', () => {
  it('asks serial prompts one line each and batched prompts in one line, in the same order', async () => {
    const clock = { t: 0 }, { runner, lines } = fakeRunner(clock);
    const source = frameSource(makeFrame(0, small));
    const options = { now: () => clock.t, sampleMemory: false };
    const serial = await runArm(runner, source, 'serial3', 0, 0, options);
    const batch = await runArm(runner, source, 'batch3', 0, 0, options);
    expect(lines).toEqual([['person'], ['animal'], ['bottle'], ['person', 'animal', 'bottle']]);
    expect(serial.wallMs).toBe(39);
    expect(batch.wallMs).toBe(33);
    expect(serial.childMs).toBe(30);
    expect(serial.answerDigests).toEqual(batch.answerDigests);
    expect(armPrompts('batch2')).toEqual(['person', 'animal']);
  });
  it('alternates which mode runs first', () => {
    expect(armOrder(0, 0)[0]).toBe('serial2');
    expect(armOrder(1, 0)[0]).toBe('batch2');
    expect(armOrder(0, 1)[0]).toBe('batch2');
    expect([...armOrder(3, 2)].sort()).toEqual([...ARMS].sort());
  });
  it('digests differ when a mask or score differs', () => {
    const request = { version: SAM31_VERSION, requestId: 'a', source: frameSource(makeFrame(0, small)), mode: 'text', text: 'person' } as const;
    const base = answer(request);
    expect(answerDigest(base)).toBe(answerDigest({ ...base }));
    expect(answerDigest({ ...base, masks: [{ ...base.masks[0]!, score: 0.1 }] })).not.toBe(answerDigest(base));
  });
});

describe('report', () => {
  const sample = (arm: ArmSample['arm'], frame: number, wallMs: number, childMs: number, digest = 'x'): ArmSample =>
    ({ arm, frame, repeat: 0, wallMs, childMs, childEncodeMs: 0, parentDecodeMs: 1, answerDigests: [digest], peakRssMiB: arm.startsWith('batch') ? 120 : 100 });
  it('pairs serial and batched arms per frame and counts mismatched answers', () => {
    const samples = [sample('serial2', 0, 100, 80), sample('batch2', 0, 90, 80), sample('serial3', 0, 150, 120), sample('batch3', 0, 140, 121, 'y'),
      sample('serial2', 1, 110, 80), sample('batch2', 1, 100, 80), sample('serial3', 1, 160, 120), sample('batch3', 1, 150, 120)];
    const report = buildReport(samples, small, [{ frame: 0, text: 3, interactive: 1, samMs: 400, route: 'sam31-box' }, { frame: 1, text: 0, interactive: 0, samMs: 0, route: 'contrast' }]);
    expect(report.frames).toBe(2);
    expect(report.saved2.median).toBe(10);
    expect(report.savedParent3.median).toBe(10.5);
    expect(report.batch3OverSerial2.median).toBe(40);
    expect(report.answersEqual).toEqual({ compared: 4, mismatched: 1 });
    expect(report.arms.batch2.peakRssMiB).toBe(120);
    expect(report.counting).toMatchObject({ photos: 2, reachedSam: 1, text: { median: 3 }, interactive: { median: 1 } });
    const text = formatReport(report);
    expect(text).toContain('answers byte-equal: 3/4');
    expect(text).toContain('1/2 photos reached SAM');
  });
});

describe('counting port and helpers', () => {
  it('counts requests by kind and the time spent waiting', async () => {
    let t = 0;
    const counter = countingPort({ async segment(request: MethodSamRequest) { t += 5; return { ...answer({ ...request, version: SAM31_VERSION } as Sam31Request), version: METHOD_SAM_VERSION } as MethodSamResponse; } }, () => t);
    const source = frameSource(makeFrame(0, small));
    const signal = new AbortController().signal;
    await counter.port.segment({ version: METHOD_SAM_VERSION, requestId: 'a', source, mode: 'text', text: 'person' }, signal);
    await counter.port.segment({ version: METHOD_SAM_VERSION, requestId: 'b', source, mode: 'interactive', prompts: { foreground: [], background: [], box: [[0, 0], [1, 1]] } }, signal);
    expect(counter.tally).toEqual({ text: 1, interactive: 1, samMs: 10 });
    counter.reset();
    expect(counter.tally).toEqual({ text: 0, interactive: 0, samMs: 0 });
  });
  it('keeps the peak of sampled RSS and refuses held-out paths', async () => {
    const readings = [100 * 1024, 300 * 1024, 200 * 1024];
    const sampler = sampleRss(1, 0, async () => readings.shift() ?? null);
    await new Promise(done => setTimeout(done, 20));
    expect(await sampler.stop()).toBe(300);
    expect(await sampleRss(undefined).stop()).toBeNull();
    expect(() => refuseHeldOutPath('/x/heldout/y')).toThrow();
    expect(refuseHeldOutPath('/x/out')).toBe('/x/out');
  });
});
