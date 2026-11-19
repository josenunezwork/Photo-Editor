import { describe, expect, it } from 'vitest';

import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import {
  buildCapabilityDefinition,
  CAPABILITY_HARD_CEILINGS,
  CAPABILITY_RUNTIME_ID,
  CAPABILITY_SANDBOX_ERROR_MESSAGES,
  CAPABILITY_STD_REVISION,
  CAPABILITY_STD_REVISION_V1,
  CAPABILITY_VERDICT_REASONS,
  CapabilitySandboxError,
  classifyCapabilityRuntimeError,
  computeCapabilitySourceDigest,
  decodeCapabilityBinaryReplyFrame,
  effectiveCapabilityMemoryBytes,
  encodeCapabilityBinaryReplyFrame,
  isCapabilityReadyBinaryFrame,
  parseCapabilityDefinition,
  parseCapabilityDefinitionJson,
  PROJECT_CAPABILITY_SCHEMA,
  sha256BytesSync,
  sha256Utf8Sync,
  validateCapabilityOutput,
  validateMaskOutput,
  validateWorkerReplyEnvelope,
} from './capabilityProtocol';
import {
  CORNER_LOGO_CAPABILITY,
  makeProbeCapabilityDefinition,
  RED_OVERLAY_CAPABILITY,
  SAMPLE_MEASUREMENT_CAPABILITY,
  SAMPLE_VERDICT_CAPABILITY,
} from './capabilityTestFixtures';

describe('capabilityProtocol SHA-256 parity with WebCrypto', () => {
  it('matches WebCrypto across empty, ASCII, multibyte UTF-8, and multi-block lengths', async () => {
    const vectors = [
      '',
      'abc',
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(64),
      'a'.repeat(1000),
      'Studio Square × Café — “Custom Step” … 1000 × 1000 px',
    ];
    for (const text of vectors) {
      expect(sha256Utf8Sync(text)).toBe(await sha256Text(text));
      expect(sha256Utf8Sync(text, PROJECT_CAPABILITY_SCHEMA)).toBe(
        await sha256Text(text, { domain: PROJECT_CAPABILITY_SCHEMA }),
      );
    }

    const binary = new Uint8Array(257);
    for (let i = 0; i < binary.length; i += 1) binary[i] = (i * 73) & 0xff;
    expect(sha256BytesSync(binary)).toBe(await sha256Bytes(binary));
    expect(sha256BytesSync(binary, 'test-domain')).toBe(await sha256Bytes(binary, { domain: 'test-domain' }));
    expect(() => sha256BytesSync(binary, 'bad\u0000domain')).toThrow(/NUL/);
  });
});

describe('parseCapabilityDefinition and parseCapabilityDefinitionJson', () => {
  it('round-trips valid mask, set-summary, measurement, and verdict definitions', () => {
    for (const def of [
      CORNER_LOGO_CAPABILITY,
      RED_OVERLAY_CAPABILITY,
      SAMPLE_MEASUREMENT_CAPABILITY,
      SAMPLE_VERDICT_CAPABILITY,
    ]) {
      const json = JSON.stringify(def);
      const parsedFromJson = parseCapabilityDefinitionJson(json);
      expect(parsedFromJson).toEqual(def);
      expect(Object.isFrozen(parsedFromJson)).toBe(true);
      expect(Object.isFrozen(parsedFromJson?.limits)).toBe(true);
      expect(Object.isFrozen(parsedFromJson?.selfTests)).toBe(true);
    }
  });

  it('detaches parsed records so caller mutations after parsing have zero effect', () => {
    const raw = JSON.parse(JSON.stringify(RED_OVERLAY_CAPABILITY)) as Record<string, unknown>;
    const parsed = parseCapabilityDefinition(raw);
    expect(parsed).not.toBeNull();
    (raw.limits as Record<string, unknown>).maxFuel = 999_999_999;
    ((raw.selfTests as Array<Record<string, unknown>>)[0]!.rgba as number[])[0] = 0;
    expect(parsed?.limits.maxFuel).toBe(RED_OVERLAY_CAPABILITY.limits.maxFuel);
    expect(parsed?.selfTests[0]?.rgba[0]).toBe(255);
  });

  it('rejects unknown keys, missing keys, getters, symbols, and non-plain prototypes', () => {
    const base = JSON.parse(JSON.stringify(RED_OVERLAY_CAPABILITY)) as Record<string, unknown>;
    expect(parseCapabilityDefinition({ ...base, extraKey: 1 })).toBeNull();

    const missingDesc = { ...base };
    delete missingDesc.description;
    expect(parseCapabilityDefinition(missingDesc)).toBeNull();

    const withLimitExtra = {
      ...base,
      limits: { ...(base.limits as Record<string, unknown>), extra: 1 },
    };
    expect(parseCapabilityDefinition(withLimitExtra)).toBeNull();

    const withGetter = { ...base };
    Object.defineProperty(withGetter, 'name', {
      get() {
        return 'Ignore Red Overlay Text';
      },
      enumerable: true,
    });
    expect(parseCapabilityDefinition(withGetter)).toBeNull();

    const withSym = { ...base, [Symbol('secret')]: 1 };
    expect(parseCapabilityDefinition(withSym)).toBeNull();

    const nonPlain = Object.assign(Object.create({ inherited: true }), base);
    expect(parseCapabilityDefinition(nonPlain)).toBeNull();
  });

  it('rejects tampered sourceDigest or contentDigest', () => {
    const tamperedSource = {
      ...JSON.parse(JSON.stringify(RED_OVERLAY_CAPABILITY)),
      source: 'function run(photo, std) { return std.u8(photo.width * photo.height); }',
    };
    expect(parseCapabilityDefinition(tamperedSource)).toBeNull();

    const tamperedContent = {
      ...JSON.parse(JSON.stringify(RED_OVERLAY_CAPABILITY)),
      description: 'Modified description without recomputing contentDigest.',
    };
    expect(parseCapabilityDefinition(tamperedContent)).toBeNull();
  });

  it('enforces size caps, ceiling bounds, and stage/kind invariants', () => {
    // Oversized raw JSON string rejected before JSON.parse
    const hugeJson = `{"pad":"${'x'.repeat(CAPABILITY_HARD_CEILINGS.maxUntrustedJsonBytes + 16)}"}`;
    expect(parseCapabilityDefinitionJson(hugeJson)).toBeNull();
    expect(parseCapabilityDefinitionJson('')).toBeNull();
    expect(parseCapabilityDefinitionJson('{invalid-json')).toBeNull();

    // Exceeding hard resource ceilings
    expect(() =>
      makeProbeCapabilityDefinition('function run(p, s) { return s.u8(p.width * p.height); }', {
        limits: {
          maxCodeBytes: CAPABILITY_HARD_CEILINGS.maxCodeBytes + 1,
          maxMemoryBytes: 8 * 1024 * 1024,
          maxFuel: 100_000,
          maxMilliseconds: 200,
        },
      }),
    ).toThrow();

    expect(() =>
      makeProbeCapabilityDefinition('function run(p, s) { return s.u8(p.width * p.height); }', {
        limits: {
          maxCodeBytes: 4096,
          maxMemoryBytes: CAPABILITY_HARD_CEILINGS.maxMemoryBytes + 1,
          maxFuel: 100_000,
          maxMilliseconds: 200,
        },
      }),
    ).toThrow();

    expect(() =>
      makeProbeCapabilityDefinition('function run(p, s) { return s.u8(p.width * p.height); }', {
        limits: {
          maxCodeBytes: 4096,
          maxMemoryBytes: 8 * 1024 * 1024,
          maxFuel: CAPABILITY_HARD_CEILINGS.maxFuel + 1,
          maxMilliseconds: 200,
        },
      }),
    ).toThrow();

    expect(() =>
      makeProbeCapabilityDefinition('function run(p, s) { return s.u8(p.width * p.height); }', {
        limits: {
          maxCodeBytes: 4096,
          maxMemoryBytes: 8 * 1024 * 1024,
          maxFuel: 100_000,
          maxMilliseconds: CAPABILITY_HARD_CEILINGS.maxMilliseconds + 1,
        },
      }),
    ).toThrow();

    // Source exceeds declared maxCodeBytes
    expect(() =>
      makeProbeCapabilityDefinition(
        `function run(photo, std) { /* ${'a'.repeat(500)} */ return std.u8(photo.width * photo.height); }`,
        {
          limits: {
            maxCodeBytes: 128,
            maxMemoryBytes: 8 * 1024 * 1024,
            maxFuel: 100_000,
            maxMilliseconds: 200,
          },
        },
      ),
    ).toThrow();

    // Stage / outputKind mismatch
    expect(() =>
      makeProbeCapabilityDefinition('function run(p, s) { return s.u8(p.width * p.height); }', {
        stage: 'pre-check',
        outputKind: 'exclusion-mask',
      }),
    ).toThrow();

    // Missing setReducerSource on photo-and-set-summary or unexpected setReducerSource on photo-rgba8
    expect(() =>
      makeProbeCapabilityDefinition('function run(p, s) { return s.u8(p.width * p.height); }', {
        inputKind: 'photo-and-set-summary',
      }),
    ).toThrow();
    expect(() =>
      makeProbeCapabilityDefinition('function run(p, s) { return s.u8(p.width * p.height); }', {
        inputKind: 'photo-rgba8',
        setReducerSource: 'function reduceSet(r, s) { return s.u8(4); }',
      }),
    ).toThrow();

    // Self-test count and contradiction checks
    expect(() =>
      makeProbeCapabilityDefinition('function run(p, s) { return s.u8(p.width * p.height); }', {
        selfTests: [],
      }),
    ).toThrow();
    expect(() =>
      makeProbeCapabilityDefinition('function run(p, s) { return s.u8(p.width * p.height); }', {
        selfTests: [
          {
            name: 'contradictory-indices',
            width: 4,
            height: 4,
            rgba: new Array<number>(4 * 4 * 4).fill(255),
            expectNonZeroMin: 0,
            expectNonZeroMax: 4,
            mustStayZeroIndices: [5],
            mustMaskIndices: [5],
          },
        ],
      }),
    ).toThrow();
  });
});

describe('input-proportional memory bound and output / envelope validators', () => {
  it('bounds effective memory by input raster size: 64 MiB ceiling up to 4 MP, 96 MiB ceiling above 4 MP', () => {
    const small16x16Bytes = 16 * 16 * 4;
    const smallCap = effectiveCapabilityMemoryBytes(96 * 1024 * 1024, small16x16Bytes, 16 * 16);
    expect(smallCap).toBe(CAPABILITY_HARD_CEILINGS.baseMemoryFloorBytes + small16x16Bytes * 8);
    expect(smallCap).toBeLessThan(5 * 1024 * 1024);

    const photo1000x1000Bytes = 1000 * 1000 * 4;
    const medCap = effectiveCapabilityMemoryBytes(32 * 1024 * 1024, photo1000x1000Bytes, 1_000_000);
    expect(medCap).toBe(32 * 1024 * 1024);

    // At exactly 4 MP (2000x2000), ceiling stays 64 MiB even when declared limit is 96 MiB.
    const fourMpBytes = 2000 * 2000 * 4;
    expect(effectiveCapabilityMemoryBytes(96 * 1024 * 1024, fourMpBytes, 4_000_000)).toBe(64 * 1024 * 1024);

    // Above 4 MP (4000x3000 = 12 MP), ceiling rises to 96 MiB (still bounded by declared limit).
    const huge12MpBytes = 4000 * 3000 * 4;
    expect(effectiveCapabilityMemoryBytes(96 * 1024 * 1024, huge12MpBytes, 12_000_000)).toBe(96 * 1024 * 1024);
    expect(effectiveCapabilityMemoryBytes(64 * 1024 * 1024, huge12MpBytes, 12_000_000)).toBe(64 * 1024 * 1024);
  });

  it('keeps capability-std-v1 definitions working with distinct v1 source digests alongside capability-std-v2', () => {
    const src = 'function run(photo, std) { return std.u8(photo.width * photo.height); }';
    const v1Def = buildCapabilityDefinition({
      schema: PROJECT_CAPABILITY_SCHEMA,
      capabilityId: 'cap-rev1-compat',
      version: 1,
      name: 'Rev 1 Compatible',
      description: 'Validates revision 1 std compatibility.',
      runtime: CAPABILITY_RUNTIME_ID,
      stdRevision: CAPABILITY_STD_REVISION_V1,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.25 },
      limits: { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 100_000, maxMilliseconds: 200 },
      source: src,
      selfTests: [{
        name: 'empty',
        width: 2,
        height: 2,
        rgba: new Array<number>(16).fill(255),
        expectNonZeroMin: 0,
        expectNonZeroMax: 0,
      }],
    });
    const parsedV1 = parseCapabilityDefinition(v1Def);
    expect(parsedV1).not.toBeNull();
    expect(parsedV1?.stdRevision).toBe(CAPABILITY_STD_REVISION_V1);
    const v2Digest = computeCapabilitySourceDigest({
      runtime: CAPABILITY_RUNTIME_ID,
      stdRevision: CAPABILITY_STD_REVISION,
      source: src,
    });
    expect(parsedV1?.sourceDigest).not.toBe(v2Digest);
  });

  it('allows subject-mask maxChangedFraction up to 0.80 while keeping exclusion-mask strictly capped at 0.25', () => {
    const src = 'function run(photo, std) { return std.u8(photo.width * photo.height); }';
    const baseTest = [{
      name: 'empty',
      width: 2,
      height: 2,
      rgba: new Array<number>(16).fill(255),
      expectNonZeroMin: 0,
      expectNonZeroMax: 0,
    }];

    // subject-mask with maxChangedFraction 0.65 parses and validates a 28.5% product matte.
    const subjDef = buildCapabilityDefinition({
      schema: PROJECT_CAPABILITY_SCHEMA,
      capabilityId: 'cap-subject-set-matte',
      version: 1,
      name: 'Subject Set Matte',
      description: 'Keeps multi-piece products covering up to 65% of the frame.',
      runtime: CAPABILITY_RUNTIME_ID,
      stdRevision: CAPABILITY_STD_REVISION,
      stage: 'post-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'subject-mask',
      regionBound: { scope: 'full-frame', maxChangedFraction: 0.65 },
      limits: { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 100_000, maxMilliseconds: 200 },
      source: src,
      selfTests: baseTest,
    });
    expect(parseCapabilityDefinition(subjDef)?.regionBound?.maxChangedFraction).toBe(0.65);

    const benchMask = new Uint8Array(100 * 100);
    benchMask.fill(255, 0, 2850); // 28.5% coverage (matching 28-ADA_locker_benches1)
    const subjOut = validateCapabilityOutput(subjDef, benchMask.buffer, 100, 100);
    expect(subjOut.ok).toBe(true);
    if (subjOut.ok && subjOut.value.kind === 'subject-mask') {
      expect(subjOut.value.changedFraction).toBeCloseTo(0.285, 6);
    }

    // subject-mask above 0.80 is still rejected.
    expect(() =>
      buildCapabilityDefinition({
        schema: PROJECT_CAPABILITY_SCHEMA,
        capabilityId: 'cap-subject-too-broad',
        version: 1,
        name: 'Too Broad Subject',
        description: 'Exceeds subject ceiling.',
        runtime: CAPABILITY_RUNTIME_ID,
        stdRevision: CAPABILITY_STD_REVISION,
        stage: 'post-subject',
        inputKind: 'photo-rgba8',
        outputKind: 'subject-mask',
        regionBound: { scope: 'full-frame', maxChangedFraction: 0.81 },
        limits: { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 100_000, maxMilliseconds: 200 },
        source: src,
        selfTests: baseTest,
      }),
    ).toThrow();

    // Guard: exclusion-mask with maxChangedFraction 0.30 (> 0.25) MUST remain rejected.
    expect(() =>
      buildCapabilityDefinition({
        schema: PROJECT_CAPABILITY_SCHEMA,
        capabilityId: 'cap-exclusion-too-broad',
        version: 1,
        name: 'Too Broad Exclusion',
        description: 'Attempts to breach exclusion changed-fraction cap.',
        runtime: CAPABILITY_RUNTIME_ID,
        stdRevision: CAPABILITY_STD_REVISION,
        stage: 'pre-subject',
        inputKind: 'photo-rgba8',
        outputKind: 'exclusion-mask',
        regionBound: { scope: 'full-frame', maxChangedFraction: 0.30 },
        limits: { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 100_000, maxMilliseconds: 200 },
        source: src,
        selfTests: baseTest,
      }),
    ).toThrow();
    expect(
      validateMaskOutput(benchMask, 100, 100, { scope: 'full-frame', maxChangedFraction: 0.30 }, true).ok,
    ).toBe(false);
  });

  it('validates mask, measurement, and verdict outputs for exact type, length, range, and region', () => {
    // Binary exclusion-mask rejects intermediate alpha values such as 128
    const nonBinary = new Uint8Array(10 * 10);
    nonBinary[0] = 128;
    expect(validateMaskOutput(nonBinary, 10, 10, { scope: 'full-frame', maxChangedFraction: 0.25 }, true)).toEqual({
      ok: false,
      reason: 'invalid-mask-value: 128 at (0,0)',
    });

    // Corners, border-band, and exterior-only geometric checks
    const centerDot = new Uint8Array(20 * 20);
    centerDot[10 * 20 + 10] = 255;
    expect(validateMaskOutput(centerDot, 20, 20, { scope: 'corners', maxChangedFraction: 0.25 })).toEqual({
      ok: false,
      reason: 'outside-declared-region: (10,10) outside corners',
    });
    expect(validateMaskOutput(centerDot, 20, 20, { scope: 'border-band', maxChangedFraction: 0.25 })).toEqual({
      ok: false,
      reason: 'outside-declared-region: (10,10) outside border-band',
    });
    expect(validateMaskOutput(centerDot, 20, 20, { scope: 'exterior-only', maxChangedFraction: 0.25 })).toEqual({
      ok: false,
      reason: 'outside-declared-region: interior-island outside exterior-only',
    });

    // Measurement rejects wrong byte length, NaN, and out-of-range floats
    expect(validateCapabilityOutput(SAMPLE_MEASUREMENT_CAPABILITY, new Float64Array([10]).buffer, 8, 8)).toEqual({
      ok: false,
      reason: 'invalid-output-shape',
    });
    expect(validateCapabilityOutput(SAMPLE_MEASUREMENT_CAPABILITY, new Float64Array([NaN, 0]).buffer, 8, 8)).toEqual({
      ok: false,
      reason: 'non-finite-measurement: index 0',
    });
    expect(validateCapabilityOutput(SAMPLE_MEASUREMENT_CAPABILITY, new Float64Array([300, 0]).buffer, 8, 8)).toEqual({
      ok: false,
      reason: 'measurement-out-of-range: index 0 (300 outside [0, 255])',
    });
    const okMeas = validateCapabilityOutput(SAMPLE_MEASUREMENT_CAPABILITY, new Float64Array([120.5, 4]).buffer, 8, 8);
    expect(okMeas.ok).toBe(true);

    // Verdict rejects wrong length, pass outside {0, 1}, and reasonCode outside 0..15
    expect(validateCapabilityOutput(SAMPLE_VERDICT_CAPABILITY, new Uint8Array([1, 0, 0]).buffer, 8, 8)).toEqual({
      ok: false,
      reason: 'invalid-output-shape',
    });
    expect(validateCapabilityOutput(SAMPLE_VERDICT_CAPABILITY, new Uint8Array([2, 0]).buffer, 8, 8)).toEqual({
      ok: false,
      reason: 'invalid-verdict-pass: 2',
    });
    expect(validateCapabilityOutput(SAMPLE_VERDICT_CAPABILITY, new Uint8Array([0, 99]).buffer, 8, 8)).toEqual({
      ok: false,
      reason: 'invalid-verdict-reason: 99',
    });
    expect(validateCapabilityOutput(SAMPLE_VERDICT_CAPABILITY, new Uint8Array([1, 3]).buffer, 8, 8)).toEqual({
      ok: false,
      reason: 'invalid-verdict-pass-reason: 3',
    });
    const okVerdict = validateCapabilityOutput(SAMPLE_VERDICT_CAPABILITY, new Uint8Array([0, 1]).buffer, 8, 8);
    expect(okVerdict).toEqual({
      ok: true,
      value: {
        kind: 'verdict',
        pass: false,
        reasonCode: 1,
        reasonText: CAPABILITY_VERDICT_REASONS[1],
      },
    });
  });

  it('rejects malformed or rogue Worker reply envelopes', () => {
    const buf = new Uint8Array(16).buffer;
    expect(validateWorkerReplyEnvelope({ id: 1, ok: true, kind: 'exclusion-mask', buffer: buf, usedBytes: 16, fuelRemaining: 10 }, 1, 'exclusion-mask', 1024).valid).toBe(true);
    expect(validateWorkerReplyEnvelope({ id: 2, ok: true, kind: 'exclusion-mask', buffer: buf, usedBytes: 16, fuelRemaining: 10 }, 1, 'exclusion-mask', 1024).valid).toBe(false);
    expect(validateWorkerReplyEnvelope({ id: 1, ok: true, kind: 'exclusion-mask', buffer: buf, usedBytes: 16, fuelRemaining: 10, extra: 'leak' }, 1, 'exclusion-mask', 1024).valid).toBe(false);
    expect(validateWorkerReplyEnvelope({ id: 1, ok: true, kind: 'exclusion-mask', buffer: [1, 2, 3], usedBytes: 16, fuelRemaining: 10 }, 1, 'exclusion-mask', 1024).valid).toBe(false);
    expect(validateWorkerReplyEnvelope({ id: 1, ok: true, kind: 'exclusion-mask', buffer: buf, usedBytes: 2048, fuelRemaining: 10 }, 1, 'exclusion-mask', 1024).valid).toBe(false);
  });

  it('keeps model-facing sandbox errors to fixed codes and plain sentences while isolating debug detail', () => {
    const oom = new CapabilitySandboxError(
      'capability-out-of-memory',
      'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory at /Users/dev/app.ts:42',
    );
    expect(oom.code).toBe('capability-out-of-memory');
    expect(oom.message).toBe(`capability-out-of-memory: ${CAPABILITY_SANDBOX_ERROR_MESSAGES['capability-out-of-memory']}`);
    expect(oom.message).not.toMatch(/FATAL ERROR|heap limit|\/Users|app\.ts/i);
    expect(oom.toModelError()).toEqual({
      code: 'capability-out-of-memory',
      message: CAPABILITY_SANDBOX_ERROR_MESSAGES['capability-out-of-memory'],
    });
    expect(oom.localDebugDetail).toContain('FATAL ERROR');

    expect(classifyCapabilityRuntimeError('FATAL ERROR: Reached heap limit - JavaScript heap out of memory')).toBe('capability-out-of-memory');
    expect(classifyCapabilityRuntimeError("Unexpected token ';'", { phase: 'init' })).toBe('capability-vm-compile-failed');
    expect(classifyCapabilityRuntimeError('Maximum call stack size exceeded')).toBe('capability-stack-overflow');
    expect(classifyCapabilityRuntimeError('capability-sandbox-blocked:fetch')).toBe('capability-sandbox-blocked');
    expect(classifyCapabilityRuntimeError('outside-declared-region: (10,10) outside corners')).toBe('capability-outside-declared-region');
    expect(classifyCapabilityRuntimeError('invalid-output-shape')).toBe('capability-invalid-output-shape');
    expect(classifyCapabilityRuntimeError('capability-stray-stderr')).toBe('capability-stray-output');
  });

  it('caps browser frame replies to a single length-checked ArrayBuffer before deserialising', () => {
    // Ready frame must be an exact 4-byte "CAPR" ArrayBuffer
    const validReady = new Uint8Array([0x43, 0x41, 0x50, 0x52]).buffer;
    expect(isCapabilityReadyBinaryFrame(validReady)).toBe(true);
    expect(isCapabilityReadyBinaryFrame({ ready: true })).toBe(false);
    expect(isCapabilityReadyBinaryFrame(new Uint8Array([0x43, 0x41, 0x50, 0x52]))).toBe(false);
    expect(isCapabilityReadyBinaryFrame(new Uint8Array([0x43, 0x41, 0x50, 0x52, 0]).buffer)).toBe(false);

    // Non-ArrayBuffer messages are rejected immediately before any JSON decode
    for (const nonBuffer of [{ id: 1, ok: true }, 'raw-string', [1, 2, 3], new Uint8Array(16), null, undefined]) {
      const dec = decodeCapabilityBinaryReplyFrame(nonBuffer, 1024);
      expect(dec.ok).toBe(false);
      if (!dec.ok) {
        expect(dec.code).toBe('capability-invalid-worker-message');
      }
    }

    // Oversized ArrayBuffer rejected by byteLength cap BEFORE reading or decoding header JSON
    const oversized = new ArrayBuffer(8 + 4096 + 257);
    const overDec = decodeCapabilityBinaryReplyFrame(oversized, 256);
    expect(overDec.ok).toBe(false);
    if (!overDec.ok) {
      expect(overDec.code).toBe('capability-reply-too-large');
    }

    // Truncated or trailing-byte frames rejected fail-closed
    expect(decodeCapabilityBinaryReplyFrame(new ArrayBuffer(4), 1024).ok).toBe(false);
    const validPayload = new Uint8Array([10, 20, 30, 40]);
    const validFrame = encodeCapabilityBinaryReplyFrame(
      { id: 77, ok: true, kind: 'exclusion-mask', usedBytes: 4, fuelRemaining: 99 },
      validPayload.buffer,
    );
    const trailing = new Uint8Array(validFrame.byteLength + 1);
    trailing.set(new Uint8Array(validFrame), 0);
    expect(decodeCapabilityBinaryReplyFrame(trailing.buffer, 1024).ok).toBe(false);

    // Valid single-ArrayBuffer frame decodes header and exact detached payload bytes
    const okDec = decodeCapabilityBinaryReplyFrame(validFrame, 1024);
    expect(okDec.ok).toBe(true);
    if (okDec.ok) {
      expect(okDec.header).toEqual({ id: 77, ok: true, kind: 'exclusion-mask', usedBytes: 4, fuelRemaining: 99 });
      expect(Array.from(new Uint8Array(okDec.payload))).toEqual([10, 20, 30, 40]);
    }
  });
});
