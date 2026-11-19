import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

import {
  authorCapability,
  CAPABILITY_LANGUAGE_REFERENCE,
  type CapabilityAuthorRequest,
} from './capabilityAuthoring';
import {
  serializeSavedCapability,
  verifyCapabilityProof,
  type CapabilityNamedPhoto,
  type CapabilitySandboxFactory,
} from './capabilityProof';
import {
  CapabilitySandboxError,
  classifyCapabilityRuntimeError,
  validateCapabilityOutput,
  type CapabilityDefinition,
} from './capabilityProtocol';
import { buildCapabilityWorkerSource } from './capabilityWorkerSource';

function createVmSandboxFactory(): CapabilitySandboxFactory {
  return (def: CapabilityDefinition) => {
    const scriptSource = buildCapabilityWorkerSource(def, 'node');
    const runRaw = (
      opCode: 0 | 1,
      width: number,
      height: number,
      count: number,
      rgba: Uint8Array,
      summary?: Uint8Array,
    ) => {
      const start = performance.now();
      const context = vm.createContext(Object.create(null), {
        codeGeneration: { strings: false, wasm: false },
      });
      const entry = new vm.Script(scriptSource).runInContext(context, {
        timeout: def.limits.maxMilliseconds,
      }) as {
        alloc(rgbaBytes: number, summaryBytes: number): [ArrayBuffer, ArrayBuffer | null];
        exec(op: number, w: number, h: number, c: number): unknown[];
      };
      const [rgbaBuf, summaryBuf] = entry.alloc(rgba.byteLength, summary ? summary.byteLength : 0);
      new Uint8Array(rgbaBuf).set(rgba);
      if (summary && summaryBuf) new Uint8Array(summaryBuf).set(summary);
      const reply = entry.exec(opCode, width, height, count);
      const elapsedMs = performance.now() - start;
      if (reply[0] !== 1) {
        const raw = typeof reply[1] === 'string' ? reply[1] : 'capability-execution-error';
        throw new CapabilitySandboxError(classifyCapabilityRuntimeError(raw), raw);
      }
      const outBuf = reply[2] as ArrayBuffer;
      const copy = new Uint8Array(outBuf.byteLength);
      copy.set(new Uint8Array(outBuf));
      return {
        buffer: copy.buffer,
        usedBytes: reply[3] as number,
        fuelRemaining: reply[4] as number,
        elapsedMs,
      };
    };

    return {
      async reduceSet(rasters) {
        const res = runRaw(1, rasters.width, rasters.height, rasters.count, rasters.rgba);
        return {
          summary: new Uint8Array(res.buffer),
          elapsedMs: res.elapsedMs,
          usedBytes: res.usedBytes,
          fuelRemaining: res.fuelRemaining,
        };
      },
      async executePhoto(photo, summary) {
        const res = runRaw(0, photo.width, photo.height, 1, photo.rgba, summary);
        const validated = validateCapabilityOutput(def, res.buffer, photo.width, photo.height);
        if (!validated.ok) {
          throw new CapabilitySandboxError(classifyCapabilityRuntimeError(validated.reason), validated.reason);
        }
        return {
          result: validated.value,
          elapsedMs: res.elapsedMs,
          usedBytes: res.usedBytes,
          fuelRemaining: res.fuelRemaining,
        };
      },
      close() {
        // Per-call VM context requires no persistent teardown.
      },
    };
  };
}

/**
 * Generates a 32x32 photo with a visually distinct grey silhouette per `layout` so distinct held-out
 * photos stay well below the 0.90 near-duplicate correlation cutoff relative to samples.
 */
function makePhoto(
  id: string,
  layout: number,
  markColor: [number, number, number] | null,
): CapabilityNamedPhoto {
  const width = 32;
  const height = 32;
  const rgba = new Uint8Array(width * height * 4).fill(255);
  for (let y = 0; y < 24; y += 1) {
    for (let x = 0; x < 24; x += 1) {
      let inside = false;
      if (layout === 0) inside = x >= 2 && x < 12 && y >= 2 && y < 22;
      else if (layout === 1) inside = x >= 12 && x < 22 && y >= 2 && y < 22;
      else if (layout === 2) inside = x >= 2 && x < 22 && y >= 2 && y < 11;
      else if (layout === 3) inside = x >= 2 && x < 22 && y >= 13 && y < 22;
      else if (layout === 4) inside = ((x + y) % 6) < 3 && x >= 2 && y >= 2;
      else if (layout === 5) inside = ((x * 2 + y) % 8) < 4 && x >= 2 && y >= 2;
      else inside = ((x - y + 32) % 7) < 3 && x >= 2 && y >= 2;
      if (inside) {
        const p = (y * width + x) * 4;
        rgba[p] = 115;
        rgba[p + 1] = 115;
        rgba[p + 2] = 115;
        rgba[p + 3] = 255;
      }
    }
  }
  if (markColor) {
    for (let y = 28; y < 32; y += 1) {
      for (let x = 26; x < 32; x += 1) {
        const p = (y * width + x) * 4;
        rgba[p] = markColor[0];
        rgba[p + 1] = markColor[1];
        rgba[p + 2] = markColor[2];
        rgba[p + 3] = 255;
      }
    }
  }
  return { id, width, height, rgba };
}

function makeFlatTonePhoto(id: string, tone: number, layout: number): CapabilityNamedPhoto {
  const width = 32;
  const height = 32;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      let delta = 0;
      if (layout === 0 && x < 16) delta = 2;
      else if (layout === 1 && y < 16) delta = 2;
      else if (layout === 2 && ((x + y) & 4) === 0) delta = 2;
      else if (layout === 3 && x > 10 && y > 10) delta = 2;
      else if (layout === 4 && ((x * 2 + y) % 6) < 3) delta = 2;
      const v = Math.max(0, Math.min(255, tone + delta));
      rgba[p] = v;
      rgba[p + 1] = v;
      rgba[p + 2] = v;
      rgba[p + 3] = 255;
    }
  }
  return { id, width, height, rgba };
}

const GOOD_BLUE_CORNER = `
function run(photo, std, summary) {
  const w = photo.width;
  const h = photo.height;
  const rgba = photo.rgba;
  const out = std.u8(w * h);
  for (let y = 26; y < h; y++) {
    for (let x = 24; x < w; x++) {
      const i = y * w + x;
      const p = i * 4;
      if (rgba[p + 2] - rgba[p] >= 40) {
        out[i] = 255;
      }
    }
  }
  return out;
}
`.trim();

const POSITIVE_BOX_EXPECTED = {
  kind: 'mask' as const,
  mustCoverBoxes: [{ x: 26, y: 28, width: 6, height: 4 }],
  mustStayClearBoxes: [{ x: 2, y: 2, width: 20, height: 20 }],
};

const EMPTY_EXPECTED = {
  kind: 'mask' as const,
  expectEmpty: true,
};

function makeStandardMaskSplit() {
  const samples = [
    { photo: makePhoto('sample-blue-1', 0, [20, 40, 200]), expected: POSITIVE_BOX_EXPECTED },
    { photo: makePhoto('sample-clean-2', 1, null), expected: EMPTY_EXPECTED },
  ];
  const heldOut = [
    { photo: makePhoto('heldout-blue-1', 2, [30, 50, 190]), expected: POSITIVE_BOX_EXPECTED },
    { photo: makePhoto('heldout-clean-2', 3, null), expected: EMPTY_EXPECTED },
    { photo: makePhoto('heldout-blue-3', 4, [25, 45, 205]), expected: POSITIVE_BOX_EXPECTED },
  ];
  return { samples, heldOut };
}

describe('capabilityAuthoring', () => {
  it('retries after a compile policy error on attempt 1 and proves on attempt 2', async () => {
    const { samples, heldOut } = makeStandardMaskSplit();
    const requests: CapabilityAuthorRequest[] = [];
    const openSandbox = createVmSandboxFactory();

    const result = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask the blue corner badge while preserving the product.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut,
      openSandbox,
      author: async (req) => {
        requests.push(req);
        if (req.attempt === 1) {
          return { source: 'function run(photo, std, summary) { fetch("https://example.com"); return std.u8(photo.width * photo.height); }' };
        }
        return { source: GOOD_BLUE_CORNER };
      },
    });

    expect(result.status).toBe('proven');
    expect(result.proof.attemptsUsed).toBe(2);
    expect(result.proof.distinctHeldOut).toBe(3);
    expect(result.attempts.map((a) => a.outcome)).toEqual(['refused', 'proven']);
    expect(requests).toHaveLength(2);
    expect(requests[0]!.languageReference).toBe(CAPABILITY_LANGUAGE_REFERENCE);
    expect(requests[0]!.previousAttempt).toBeNull();
    expect(requests[1]!.previousAttempt?.outcome).toBe('compile-error');
    expect(requests[1]!.previousAttempt?.compileError?.unit).toBe('run');
    expect(result.proof.samples).toHaveLength(2);
    expect(result.proof.heldOut).toHaveLength(3);
    expect(result.proof.heldOut.every((r) => r.lookAlike === false)).toBe(true);
    expect(result.proof.samples[0]!.fuelUsed).toBeGreaterThan(0);
    expect(result.proof.samples[0]!.timeMs).toBeGreaterThanOrEqual(0);
  });

  it('ends as not-proven when a program fits samples but fails held-out, stops at the first held-out failure, and never leaks held-out info', async () => {
    const samples = [
      { photo: makePhoto('sample-blue-1', 0, [20, 40, 200]), expected: POSITIVE_BOX_EXPECTED },
    ];
    const heldOut = [
      { photo: makePhoto('secret-heldout-clean-99', 2, null), expected: EMPTY_EXPECTED },
      { photo: makePhoto('secret-heldout-blue-100', 3, [25, 45, 195]), expected: POSITIVE_BOX_EXPECTED },
      { photo: makePhoto('secret-heldout-clean-101', 4, null), expected: EMPTY_EXPECTED },
    ];

    const requests: CapabilityAuthorRequest[] = [];
    const executedHeldOutIds: string[] = [];
    const baseSandbox = createVmSandboxFactory();
    const trackingSandbox: CapabilitySandboxFactory = async (def) => {
      const inner = await baseSandbox(def);
      return {
        reduceSet: inner.reduceSet,
        async executePhoto(photo, summary) {
          const named = photo as CapabilityNamedPhoto;
          if (named.id && named.id.startsWith('secret-heldout-')) {
            executedHeldOutIds.push(named.id);
          }
          return inner.executePhoto(photo, summary);
        },
        close: inner.close,
      };
    };

    const blindCornerFiller = `
function run(photo, std, summary) {
  const w = photo.width;
  const h = photo.height;
  const out = std.u8(w * h);
  for (let y = 28; y < 32; y++) {
    for (let x = 26; x < 32; x++) {
      out[y * w + x] = 255;
    }
  }
  return out;
}
`.trim();

    const result = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask the blue badge in the bottom-right corner.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut,
      limits: { maxAttempts: 4 },
      openSandbox: trackingSandbox,
      author: async (req) => {
        requests.push(req);
        return { source: blindCornerFiller };
      },
    });

    expect(result.status).toBe('not-proven');
    expect(result.saved).toBeNull();
    expect(result.proof.attemptsUsed).toBe(1);
    expect(requests).toHaveLength(1);
    expect(result.attempts).toHaveLength(1);
    expect(result.attempts[0]!.outcome).toBe('held-out-failed');
    expect(result.proof.samples[0]!.passed).toBe(true);
    // Stopped immediately on first held-out failure: no later held-out photo ran!
    expect(executedHeldOutIds).toEqual(['secret-heldout-clean-99']);
    expect(result.proof.heldOut).toHaveLength(1);
    expect(result.proof.heldOut[0]!.passed).toBe(false);

    // Held-out IDs, digests, pixels, and scores never appeared in any author request.
    const serializedRequests = JSON.stringify(requests);
    expect(serializedRequests).not.toContain('secret-heldout-clean-99');
    expect(serializedRequests).not.toContain('heldOut');
    expect(serializedRequests).not.toContain(result.proof.heldOutPhotoDigests[0]!);
  });

  it('enforces the maxAttempts cap when candidates keep missing the sample score bar', async () => {
    const { samples, heldOut } = makeStandardMaskSplit();
    let calls = 0;
    const alwaysZero = 'function run(photo, std, summary) { return std.u8(photo.width * photo.height); }';

    const result = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask the blue corner badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut,
      limits: { maxAttempts: 3 },
      openSandbox: createVmSandboxFactory(),
      author: async () => {
        calls += 1;
        return { source: alwaysZero };
      },
    });

    expect(calls).toBe(3);
    expect(result.status).toBe('not-proven');
    expect(result.proof.attemptsUsed).toBe(3);
    expect(result.proof.heldOut).toEqual([]);
    expect(result.attempts.every((a) => a.outcome === 'sample-failed')).toBe(true);
  });

  it('refuses an attempt that exceeds fuel or time and continues the loop to prove a later attempt', async () => {
    const { samples, heldOut } = makeStandardMaskSplit();
    const feedbackSeen: Array<CapabilityAuthorRequest['previousAttempt']> = [];

    const fuelBurner = `
function run(photo, std, summary) {
  let acc = 0;
  while (1 === 1) {
    acc = (acc + 1) | 0;
  }
  return std.u8(photo.width * photo.height);
}
`.trim();

    const openSandboxBase = createVmSandboxFactory();
    let simulateTimeoutOnAttempt2 = true;
    const openSandbox: CapabilitySandboxFactory = async (def) => {
      const inner = await openSandboxBase(def);
      if (def.source.includes('acc = (acc + 2)') && simulateTimeoutOnAttempt2) {
        simulateTimeoutOnAttempt2 = false;
        return {
          reduceSet: inner.reduceSet,
          async executePhoto() {
            throw new CapabilitySandboxError('capability-deadline-exceeded', 'simulated-deadline');
          },
          close: inner.close,
        };
      }
      return inner;
    };

    const result = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask the blue corner badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut,
      limits: { maxAttempts: 4, maxFuel: 50_000, maxMilliseconds: 250 },
      openSandbox,
      author: async (req) => {
        feedbackSeen.push(req.previousAttempt);
        if (req.attempt === 1) return { source: fuelBurner };
        if (req.attempt === 2) {
          return { source: fuelBurner.replace('acc + 1', 'acc + 2') };
        }
        return { source: GOOD_BLUE_CORNER };
      },
    });

    expect(result.status).toBe('proven');
    expect(result.proof.attemptsUsed).toBe(3);
    expect(result.attempts.map((a) => a.outcome)).toEqual(['refused', 'refused', 'proven']);
    expect(feedbackSeen[1]?.runtimeError?.code).toBe('capability-fuel-exhausted');
    expect(feedbackSeen[2]?.runtimeError?.code).toBe('capability-deadline-exceeded');
    expect(JSON.stringify(feedbackSeen)).not.toContain('simulated-deadline');
  });

  it('never shares photo pixels by default, and shares only sample thumbnails (never held-out) when opted in', async () => {
    const { samples, heldOut } = makeStandardMaskSplit();
    const defaultRequests: CapabilityAuthorRequest[] = [];

    await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask the blue corner badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut,
      openSandbox: createVmSandboxFactory(),
      author: async (req) => {
        defaultRequests.push(req);
        return { source: GOOD_BLUE_CORNER };
      },
    });

    expect(defaultRequests).toHaveLength(1);
    expect('sampleThumbnails' in defaultRequests[0]!).toBe(false);
    expect(defaultRequests[0]!.sampleThumbnails).toBeUndefined();

    const optInRequests: CapabilityAuthorRequest[] = [];
    await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask the blue corner badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut,
      limits: { shareThumbnails: true, thumbnailMaxEdge: 16 },
      openSandbox: createVmSandboxFactory(),
      author: async (req) => {
        optInRequests.push(req);
        return { source: GOOD_BLUE_CORNER };
      },
    });

    expect(optInRequests).toHaveLength(1);
    const thumbs = optInRequests[0]!.sampleThumbnails;
    expect(thumbs).toBeDefined();
    expect(thumbs!.map((t) => t.photoId)).toEqual(['sample-blue-1', 'sample-clean-2']);
    expect(thumbs![0]!.width).toBe(16);
    expect(thumbs![0]!.height).toBe(16);
    expect(thumbs![0]!.rgba.byteLength).toBe(16 * 16 * 4);
    expect(thumbs!.some((t) => t.photoId.startsWith('heldout'))).toBe(false);
  });

  it('fails closed when the sandbox returns a wrong-size mask and never counts it as a pass', async () => {
    const { samples, heldOut } = makeStandardMaskSplit();
    const wrongSizeSource = 'function run(photo, std, summary) { return std.u8(16); }';

    const result = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask the blue corner badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut,
      limits: { maxAttempts: 2 },
      openSandbox: createVmSandboxFactory(),
      author: async () => ({ source: wrongSizeSource }),
    });

    expect(result.status).toBe('refused');
    expect(result.attempts.every((a) => a.outcome === 'refused')).toBe(true);
    expect(result.refusalReason).toBe('capability-invalid-output-shape');
  });

  it('produces deterministic proof bytes and digests across repeated runs on the same inputs', async () => {
    const { samples, heldOut } = makeStandardMaskSplit();
    const openSandbox = createVmSandboxFactory();
    const runOnce = () => authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask the blue corner badge.',
        capabilityId: 'cap-deterministic-proof',
        name: 'Mask Blue Corner Badge',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut,
      openSandbox,
      author: async () => ({ source: GOOD_BLUE_CORNER }),
    });

    const a = await runOnce();
    const b = await runOnce();

    expect(a.status).toBe('proven');
    expect(b.status).toBe('proven');
    expect(a.proofBytes).toEqual(b.proofBytes);
    expect(a.proof.proofDigest).toBe(b.proof.proofDigest);
    expect(a.proof.taskDigest).toBe(b.proof.taskDigest);
    expect(serializeSavedCapability(a.saved!)).toBe(serializeSavedCapability(b.saved!));
  });

  it('supports measure and verdict tasks end-to-end and verifies their proofs', async () => {
    const openSandbox = createVmSandboxFactory();
    const darkSample = makeFlatTonePhoto('dark-s1', 20, 0);
    const brightSample = makeFlatTonePhoto('bright-s2', 235, 1);
    const brightH1 = makeFlatTonePhoto('bright-h1', 238, 2);
    const darkH2 = makeFlatTonePhoto('dark-h2', 22, 3);
    const brightH3 = makeFlatTonePhoto('bright-h3', 230, 4);

    const measureSource = `
function run(photo, std, summary) {
  const n = photo.width * photo.height;
  const rgba = photo.rgba;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += rgba[i * 4];
  }
  const out = std.f64(1);
  out[0] = sum / n;
  return out;
}
`.trim();

    const mSamples = [
      { photo: darkSample, expected: { kind: 'measure' as const, min: [18], max: [26] } },
      { photo: brightSample, expected: { kind: 'measure' as const, min: [230], max: [245] } },
    ];
    const mHeldOut = [
      { photo: brightH1, expected: { kind: 'measure' as const, min: [230], max: [245] } },
      { photo: darkH2, expected: { kind: 'measure' as const, min: [18], max: [26] } },
      { photo: brightH3, expected: { kind: 'measure' as const, min: [225], max: [240] } },
    ];

    const measureTask = {
      kind: 'measure' as const,
      sentence: 'Measure the mean red channel value.',
      measurementSpec: { count: 1, min: 0, max: 255 },
    };
    const mRes = await authorCapability({
      task: measureTask,
      samples: mSamples,
      heldOut: mHeldOut,
      openSandbox,
      author: async () => ({ source: measureSource }),
    });
    expect(mRes.status).toBe('proven');
    const mVer = await verifyCapabilityProof(
      mRes.saved!,
      { samples: mSamples, heldOut: mHeldOut },
      measureTask,
      { openSandbox },
    );
    expect(mVer.valid).toBe(true);

    const verdictSource = `
function run(photo, std, summary) {
  const out = std.u8(2);
  if (photo.rgba[0] < 50) {
    out[0] = 0;
    out[1] = 14;
  } else {
    out[0] = 1;
    out[1] = 0;
  }
  return out;
}
`.trim();

    const vSamples = [
      { photo: darkSample, expected: { kind: 'verdict' as const, pass: false, allowedReasonCodes: [14] } },
      { photo: brightSample, expected: { kind: 'verdict' as const, pass: true } },
    ];
    const vHeldOut = [
      { photo: brightH1, expected: { kind: 'verdict' as const, pass: true } },
      { photo: darkH2, expected: { kind: 'verdict' as const, pass: false, allowedReasonCodes: [14] } },
      { photo: brightH3, expected: { kind: 'verdict' as const, pass: true } },
    ];

    const verdictTask = {
      kind: 'verdict' as const,
      sentence: 'Reject very dark frames as blank placeholders.',
    };
    const vRes = await authorCapability({
      task: verdictTask,
      samples: vSamples,
      heldOut: vHeldOut,
      openSandbox,
      author: async () => ({ source: verdictSource }),
    });
    expect(vRes.status).toBe('proven');
    const vVer = await verifyCapabilityProof(
      vRes.saved!,
      { samples: vSamples, heldOut: vHeldOut },
      verdictTask,
      { openSandbox },
    );
    expect(vVer.valid).toBe(true);
  });

  it('refuses cross-split digest overlap, fewer than 3 held-out or distinct held-out photos, look-alike-only positives, looser thresholds without a named policy, metadata leaks, and sandbox open errors', async () => {
    const openSandbox = createVmSandboxFactory();
    const { samples, heldOut } = makeStandardMaskSplit();

    // 1. Cross-split exact digest overlap is refused BEFORE any author call.
    let authorCalls = 0;
    const overlapRes = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut: [
        { photo: { ...samples[0]!.photo, id: 'renamed-copy', rgba: samples[0]!.photo.rgba.slice() }, expected: POSITIVE_BOX_EXPECTED },
        heldOut[1]!,
        heldOut[2]!,
      ],
      openSandbox,
      author: async () => {
        authorCalls += 1;
        return { source: GOOD_BLUE_CORNER };
      },
    });
    expect(overlapRes.status).toBe('refused');
    expect(overlapRes.refusalReason).toBe('sample-held-out-digest-overlap');
    expect(authorCalls).toBe(0);

    // 2. Fewer than 3 held-out photos is refused BEFORE any author call.
    const tooFewRes = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut: [heldOut[0]!, heldOut[1]!],
      openSandbox,
      author: async () => {
        authorCalls += 1;
        return { source: GOOD_BLUE_CORNER };
      },
    });
    expect(tooFewRes.status).toBe('refused');
    expect(tooFewRes.refusalReason).toBe('too-few-held-out-photos');
    expect(authorCalls).toBe(0);

    // 3. Near-duplicate held-out photo (correlation >= 0.90 to a sample) is marked lookAlike and excluded from distinctHeldOut.
    const lookAlikePhoto = makePhoto('heldout-lookalike', 0, [22, 42, 202]); // same layout=0 as samples[0], different badge color
    const withOneLookAlike = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut: [
        { photo: lookAlikePhoto, expected: POSITIVE_BOX_EXPECTED },
        heldOut[0]!,
        heldOut[1]!,
        heldOut[2]!,
      ],
      openSandbox,
      author: async () => ({ source: GOOD_BLUE_CORNER }),
    });
    expect(withOneLookAlike.status).toBe('proven');
    expect(withOneLookAlike.proof.heldOut[0]!.lookAlike).toBe(true);
    expect(withOneLookAlike.proof.distinctHeldOut).toBe(3);

    // When look-alikes reduce distinctHeldOut below 3, authoring refuses before calling author.
    const tooFewDistinct = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut: [
        { photo: lookAlikePhoto, expected: POSITIVE_BOX_EXPECTED },
        heldOut[0]!,
        heldOut[1]!,
      ],
      openSandbox,
      author: async () => {
        authorCalls += 1;
        return { source: GOOD_BLUE_CORNER };
      },
    });
    expect(tooFewDistinct.status).toBe('refused');
    expect(tooFewDistinct.refusalReason).toBe('too-few-distinct-held-out-photos');
    expect(tooFewDistinct.proof.distinctHeldOut).toBe(2);
    expect(authorCalls).toBe(0);

    // 4. When the ONLY held-out positive is a look-alike of a sample (while >= 3 distinct negatives exist),
    // the honest outcome is `not-proven` with reason "too few distinct held-out positives".
    const onlyLookAlikePos = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut: [
        { photo: lookAlikePhoto, expected: POSITIVE_BOX_EXPECTED },
        { photo: makePhoto('ho-neg-1', 2, null), expected: EMPTY_EXPECTED },
        { photo: makePhoto('ho-neg-2', 3, null), expected: EMPTY_EXPECTED },
        { photo: makePhoto('ho-neg-3', 4, null), expected: EMPTY_EXPECTED },
      ],
      openSandbox,
      author: async () => {
        authorCalls += 1;
        return { source: GOOD_BLUE_CORNER };
      },
    });
    expect(onlyLookAlikePos.status).toBe('not-proven');
    expect(onlyLookAlikePos.refusalReason).toBe('too few distinct held-out positives');
    expect(onlyLookAlikePos.proof.distinctHeldOut).toBe(3);
    expect(authorCalls).toBe(0);

    // 5. Held-out missing a negative control is refused.
    const noNegRes = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut: [
        { photo: makePhoto('ho-pos-1', 2, [25, 45, 200]), expected: POSITIVE_BOX_EXPECTED },
        { photo: makePhoto('ho-pos-2', 3, [25, 45, 200]), expected: POSITIVE_BOX_EXPECTED },
        { photo: makePhoto('ho-pos-3', 4, [25, 45, 200]), expected: POSITIVE_BOX_EXPECTED },
      ],
      openSandbox,
      author: async () => ({ source: GOOD_BLUE_CORNER }),
    });
    expect(noNegRes.status).toBe('refused');
    expect(noNegRes.refusalReason).toBe('held-out-missing-negative');

    // 6. Looser mask thresholds without an explicit named policy are refused before calling author.
    const looseRefused = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
        maskThresholds: { minCoverRequired: 0 },
      },
      samples,
      heldOut,
      openSandbox,
      author: async () => {
        authorCalls += 1;
        return { source: GOOD_BLUE_CORNER };
      },
    });
    expect(looseRefused.status).toBe('refused');
    expect(looseRefused.refusalReason).toBe('mask-thresholds-looser-than-default');
    expect(authorCalls).toBe(0);

    // 7. Extra enumerable/non-enumerable properties, getters, and typed arrays on boxes, regionBound, and measurementSpec never leak.
    const secretPixels = new Uint8Array([1, 2, 3, 4]);
    let boxGetterCalled = false;
    let boundGetterCalled = false;
    let specGetterCalled = false;

    const hostileBox = { x: 26, y: 28, width: 6, height: 4, rgba: secretPixels };
    Object.defineProperty(hostileBox, 'hidden', { enumerable: false, value: secretPixels });
    Object.defineProperty(hostileBox, 'trap', {
      enumerable: true,
      get() {
        boxGetterCalled = true;
        return secretPixels;
      },
    });
    const hostileBound = { scope: 'corners' as const, maxChangedFraction: 0.06, rgba: secretPixels };
    Object.defineProperty(hostileBound, 'hidden', { enumerable: false, value: secretPixels });
    Object.defineProperty(hostileBound, 'trap', {
      enumerable: true,
      get() {
        boundGetterCalled = true;
        return secretPixels;
      },
    });

    const maskRequests: CapabilityAuthorRequest[] = [];
    await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: hostileBound,
      },
      samples: [
        {
          photo: samples[0]!.photo,
          expected: {
            kind: 'mask',
            mustCoverBoxes: [hostileBox],
            mustStayClearBoxes: [{ x: 2, y: 2, width: 20, height: 20 }],
          },
        },
        samples[1]!,
      ],
      heldOut,
      limits: { maxAttempts: 1 },
      openSandbox,
      author: async (req) => {
        maskRequests.push(req);
        return { source: GOOD_BLUE_CORNER };
      },
    });
    expect(boxGetterCalled).toBe(false);
    expect(boundGetterCalled).toBe(false);
    expect(maskRequests).toHaveLength(1);
    const reqBound = maskRequests[0]!.task.regionBound as unknown as Record<string, unknown>;
    expect(Object.getOwnPropertyNames(reqBound).sort()).toEqual(['maxChangedFraction', 'scope']);
    const reqSampleExp = maskRequests[0]!.samples[0]!.expected;
    if (reqSampleExp.kind === 'mask') {
      const reqBox = reqSampleExp.mustCoverBoxes[0] as unknown as Record<string, unknown>;
      expect(Object.getOwnPropertyNames(reqBox).sort()).toEqual(['height', 'width', 'x', 'y']);
    }

    const hostileSpec = { count: 1, min: 0, max: 255, rgba: secretPixels };
    Object.defineProperty(hostileSpec, 'hidden', { enumerable: false, value: secretPixels });
    Object.defineProperty(hostileSpec, 'trap', {
      enumerable: true,
      get() {
        specGetterCalled = true;
        return secretPixels;
      },
    });
    const measureRequests: CapabilityAuthorRequest[] = [];
    await authorCapability({
      task: {
        kind: 'measure',
        sentence: 'Measure mean red.',
        measurementSpec: hostileSpec,
      },
      samples: [{ photo: makeFlatTonePhoto('ms1', 20, 0), expected: { kind: 'measure', min: [0], max: [255] } }],
      heldOut: [
        { photo: makeFlatTonePhoto('mh1', 50, 1), expected: { kind: 'measure', min: [0], max: [255] } },
        { photo: makeFlatTonePhoto('mh2', 120, 2), expected: { kind: 'measure', min: [0], max: [255] } },
        { photo: makeFlatTonePhoto('mh3', 200, 3), expected: { kind: 'measure', min: [0], max: [255] } },
      ],
      limits: { maxAttempts: 1 },
      openSandbox,
      author: async (req) => {
        measureRequests.push(req);
        return { source: 'function run(photo, std, summary) { const o = std.f64(1); o[0] = 100; return o; }' };
      },
    });
    expect(specGetterCalled).toBe(false);
    expect(measureRequests).toHaveLength(1);
    const reqSpec = measureRequests[0]!.task.measurementSpec as unknown as Record<string, unknown>;
    expect(Object.getOwnPropertyNames(reqSpec).sort()).toEqual(['count', 'max', 'min']);

    // 8. Rejecting sandbox factory returns refused without rejecting.
    const rejectingSandbox: CapabilitySandboxFactory = async () => {
      throw new Error('cannot-open-sandbox');
    };
    const openFailRes = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut,
      openSandbox: rejectingSandbox,
      author: async () => ({ source: GOOD_BLUE_CORNER }),
    });
    expect(openFailRes.status).toBe('refused');
    expect(openFailRes.refusalReason).toBe('sandbox-open-failed');
  });

  it('refuses exact duplicates within held-out or samples before any author call and counts distinctHeldOut by held-out similarity families', async () => {
    const openSandbox = createVmSandboxFactory();
    const { samples, heldOut } = makeStandardMaskSplit();

    // 1. Three exact copies of one photo under three held-out IDs MUST be refused before any author call.
    let authorCalls = 0;
    const dupHeldOutRes = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut: [
        { photo: { ...heldOut[0]!.photo, id: 'dup-h1', rgba: heldOut[0]!.photo.rgba.slice() }, expected: POSITIVE_BOX_EXPECTED },
        { photo: { ...heldOut[0]!.photo, id: 'dup-h2', rgba: heldOut[0]!.photo.rgba.slice() }, expected: POSITIVE_BOX_EXPECTED },
        { photo: { ...heldOut[1]!.photo, id: 'dup-h3', rgba: heldOut[1]!.photo.rgba.slice() }, expected: EMPTY_EXPECTED },
      ],
      openSandbox,
      author: async () => {
        authorCalls += 1;
        return { source: GOOD_BLUE_CORNER };
      },
    });
    expect(dupHeldOutRes.status).toBe('refused');
    expect(authorCalls).toBe(0);

    // 2. Exact duplicate inside samples MUST be refused before any author call.
    const dupSampleRes = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples: [
        samples[0]!,
        { photo: { ...samples[0]!.photo, id: 'dup-s2', rgba: samples[0]!.photo.rgba.slice() }, expected: POSITIVE_BOX_EXPECTED },
      ],
      heldOut,
      openSandbox,
      author: async () => {
        authorCalls += 1;
        return { source: GOOD_BLUE_CORNER };
      },
    });
    expect(dupSampleRes.status).toBe('refused');
    expect(authorCalls).toBe(0);

    // 3. Two near-duplicate held-out photos of EACH OTHER (not exact copies, not look-alikes of samples)
    // count as ONE similarity family toward distinctHeldOut. With only 1 other distinct held-out photo,
    // total distinct held-out families is 2 < 3 -> refused before any author call.
    const nearCopyOfH0 = heldOut[0]!.photo.rgba.slice();
    nearCopyOfH0[0] = 240; // tiny 1-pixel tweak: different digest, correlation ~0.999 with heldOut[0]
    const twoFamiliesRes = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut: [
        heldOut[0]!,
        { photo: { ...heldOut[0]!.photo, id: 'near-copy-h0', rgba: nearCopyOfH0 }, expected: POSITIVE_BOX_EXPECTED },
        heldOut[1]!,
      ],
      openSandbox,
      author: async () => {
        authorCalls += 1;
        return { source: GOOD_BLUE_CORNER };
      },
    });
    expect(twoFamiliesRes.status).toBe('refused');
    expect(twoFamiliesRes.proof.distinctHeldOut).toBe(2);
    expect(authorCalls).toBe(0);

    // 4. With 3 distinct held-out similarity families across 4 rows ({h0, near-copy-h0}, {h1}, {h2}),
    // authoring succeeds and reports distinctHeldOut === 3 (families, NOT 4 rows).
    const threeFamiliesRes = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut: [
        heldOut[0]!,
        { photo: { ...heldOut[0]!.photo, id: 'near-copy-h0', rgba: nearCopyOfH0 }, expected: POSITIVE_BOX_EXPECTED },
        heldOut[1]!,
        heldOut[2]!,
      ],
      openSandbox,
      author: async () => ({ source: GOOD_BLUE_CORNER }),
    });
    expect(threeFamiliesRes.status).toBe('proven');
    expect(threeFamiliesRes.proof.heldOut).toHaveLength(4);
    expect(threeFamiliesRes.proof.distinctHeldOut).toBe(3);

    // 5. Shifted look-alike copies (±20 px on a 1000x1000 canvas, scaled to ±1 px on 32x32 -> ±3 thumb px)
    // collapse into ONE family in authoring and verification, refusing before any author call.
    const shiftPhotoX = (p: CapabilityNamedPhoto, id: string, dx: number): CapabilityNamedPhoto => {
      const out = new Uint8Array(p.width * p.height * 4).fill(255);
      for (let y = 0; y < p.height; y += 1) {
        for (let x = 0; x < p.width; x += 1) {
          const sx = x - dx;
          if (sx >= 0 && sx < p.width) {
            const d = (y * p.width + x) * 4;
            const s = (y * p.width + sx) * 4;
            out[d] = p.rgba[s]!;
            out[d + 1] = p.rgba[s + 1]!;
            out[d + 2] = p.rgba[s + 2]!;
            out[d + 3] = p.rgba[s + 3]!;
          }
        }
      }
      return { id, width: p.width, height: p.height, rgba: out };
    };
    const shiftedLeft = shiftPhotoX(heldOut[0]!.photo, 'h0-shift-left', -1);
    const shiftedRight = shiftPhotoX(heldOut[0]!.photo, 'h0-shift-right', 1);
    let shiftedAuthorCalls = 0;
    const shiftedRes = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples,
      heldOut: [
        heldOut[0]!,
        { photo: shiftedLeft, expected: POSITIVE_BOX_EXPECTED },
        { photo: shiftedRight, expected: POSITIVE_BOX_EXPECTED },
        heldOut[1]!,
      ],
      openSandbox,
      author: async () => {
        shiftedAuthorCalls += 1;
        return { source: GOOD_BLUE_CORNER };
      },
    });
    expect(shiftedRes.status).toBe('refused');
    expect(shiftedRes.refusalReason).toBe('too-few-distinct-held-out-photos');
    expect(shiftedRes.proof.distinctHeldOut).toBe(2);
    expect(shiftedAuthorCalls).toBe(0);
  });
});
