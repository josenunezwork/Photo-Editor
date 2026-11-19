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

function makePhoto(id: string, markColor: [number, number, number] | null): CapabilityNamedPhoto {
  const width = 32;
  const height = 32;
  const rgba = new Uint8Array(width * height * 4).fill(255);
  for (let y = 8; y < 22; y += 1) {
    for (let x = 8; x < 22; x += 1) {
      const p = (y * width + x) * 4;
      rgba[p] = 145;
      rgba[p + 1] = 145;
      rgba[p + 2] = 145;
      rgba[p + 3] = 255;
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

function makeStandardMaskSplit() {
  const samples = [
    {
      photo: makePhoto('sample-blue-1', [20, 40, 200]),
      expected: {
        kind: 'mask' as const,
        mustCoverBoxes: [{ x: 26, y: 28, width: 6, height: 4 }],
        mustStayClearBoxes: [{ x: 8, y: 8, width: 14, height: 14 }],
      },
    },
    {
      photo: makePhoto('sample-clean-2', null),
      expected: {
        kind: 'mask' as const,
        expectEmpty: true,
      },
    },
  ];
  const heldOut = [
    {
      photo: makePhoto('heldout-blue-1', [30, 50, 190]),
      expected: {
        kind: 'mask' as const,
        mustCoverBoxes: [{ x: 26, y: 28, width: 6, height: 4 }],
        mustStayClearBoxes: [{ x: 8, y: 8, width: 14, height: 14 }],
      },
    },
    {
      photo: makePhoto('heldout-clean-2', null),
      expected: {
        kind: 'mask' as const,
        expectEmpty: true,
      },
    },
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
          // Forbidden `fetch` + string literal violates compiler policy.
          return { source: 'function run(photo, std, summary) { fetch("https://example.com"); return std.u8(photo.width * photo.height); }' };
        }
        return { source: GOOD_BLUE_CORNER };
      },
    });

    expect(result.status).toBe('proven');
    expect(result.proof.attemptsUsed).toBe(2);
    expect(result.attempts.map((a) => a.outcome)).toEqual(['refused', 'proven']);
    expect(requests).toHaveLength(2);
    expect(requests[0]!.languageReference).toBe(CAPABILITY_LANGUAGE_REFERENCE);
    expect(requests[0]!.previousAttempt).toBeNull();
    expect(requests[1]!.previousAttempt?.outcome).toBe('compile-error');
    expect(requests[1]!.previousAttempt?.compileError?.unit).toBe('run');
    expect(result.proof.samples).toHaveLength(2);
    expect(result.proof.heldOut).toHaveLength(2);
    expect(result.proof.samples[0]!.fuelUsed).toBeGreaterThan(0);
    expect(result.proof.samples[0]!.timeMs).toBeGreaterThanOrEqual(0);
  });

  it('ends as not-proven when a program fits samples but fails held-out, and never leaks held-out info to the author', async () => {
    const samples = [
      {
        photo: makePhoto('sample-blue-1', [20, 40, 200]),
        expected: {
          kind: 'mask' as const,
          mustCoverBoxes: [{ x: 26, y: 28, width: 6, height: 4 }],
          mustStayClearBoxes: [{ x: 8, y: 8, width: 14, height: 14 }],
        },
      },
    ];
    const heldOut = [
      {
        // Held-out photo has NO blue badge; a blind box-filler overfits samples and fails held-out!
        photo: makePhoto('secret-heldout-clean-99', null),
        expected: {
          kind: 'mask' as const,
          expectEmpty: true,
        },
      },
    ];

    const requests: CapabilityAuthorRequest[] = [];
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
      openSandbox: createVmSandboxFactory(),
      author: async (req) => {
        requests.push(req);
        return { source: blindCornerFiller };
      },
    });

    expect(result.status).toBe('not-proven');
    expect(result.saved).toBeNull();
    // Held-out failure stops immediately with no retry!
    expect(result.proof.attemptsUsed).toBe(1);
    expect(requests).toHaveLength(1);
    expect(result.attempts).toHaveLength(1);
    expect(result.attempts[0]!.outcome).toBe('held-out-failed');
    expect(result.proof.samples[0]!.passed).toBe(true);
    expect(result.proof.heldOut[0]!.passed).toBe(false);

    // Verify held-out IDs, digests, pixels, and scores never appeared in any author request.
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
    // Local debug detail is never leaked to the author.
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

    // Now opt in to shareThumbnails: true -> ONLY sample thumbnails appear, never held-out!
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
    expect(serializeSavedCapability(a.saved!)).toBe(serializeSavedCapability(b.saved!));
  });

  it('supports measure and verdict tasks end-to-end and verifies their proofs', async () => {
    const openSandbox = createVmSandboxFactory();
    const darkPhoto = makePhoto('dark-1', null);
    darkPhoto.rgba.fill(20);
    for (let i = 0; i < 32 * 32; i += 1) darkPhoto.rgba[i * 4 + 3] = 255;

    const brightPhoto = makePhoto('bright-1', null);
    brightPhoto.rgba.fill(240);
    for (let i = 0; i < 32 * 32; i += 1) brightPhoto.rgba[i * 4 + 3] = 255;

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

    const mRes = await authorCapability({
      task: {
        kind: 'measure',
        sentence: 'Measure the mean red channel value.',
        measurementSpec: { count: 1, min: 0, max: 255 },
      },
      samples: [{ photo: darkPhoto, expected: { kind: 'measure', min: [18], max: [22] } }],
      heldOut: [{ photo: brightPhoto, expected: { kind: 'measure', min: [238], max: [242] } }],
      openSandbox,
      author: async () => ({ source: measureSource }),
    });
    expect(mRes.status).toBe('proven');
    const mVer = await verifyCapabilityProof(
      mRes.saved!,
      {
        samples: [{ photo: darkPhoto, expected: { kind: 'measure', min: [18], max: [22] } }],
        heldOut: [{ photo: brightPhoto, expected: { kind: 'measure', min: [238], max: [242] } }],
      },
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

    const vRes = await authorCapability({
      task: {
        kind: 'verdict',
        sentence: 'Reject very dark frames as blank placeholders.',
      },
      samples: [{ photo: darkPhoto, expected: { kind: 'verdict', pass: false, allowedReasonCodes: [14] } }],
      heldOut: [{ photo: brightPhoto, expected: { kind: 'verdict', pass: true } }],
      openSandbox,
      author: async () => ({ source: verdictSource }),
    });
    expect(vRes.status).toBe('proven');
    const vVer = await verifyCapabilityProof(
      vRes.saved!,
      {
        samples: [{ photo: darkPhoto, expected: { kind: 'verdict', pass: false, allowedReasonCodes: [14] } }],
        heldOut: [{ photo: brightPhoto, expected: { kind: 'verdict', pass: true } }],
      },
      { openSandbox },
    );
    expect(vVer.valid).toBe(true);
  });
});
