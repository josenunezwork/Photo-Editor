import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

import { authorCapability } from './capabilityAuthoring';
import {
  CAPABILITY_RUNTIME_DIGEST,
  computeCapabilityPhotoDigest,
  computeCapabilityProofDigest,
  computeCapabilityRuntimeDigest,
  containsCredentialShapedString,
  encodeCapabilityProofBytes,
  MAX_SAVED_CAPABILITY_JSON_BYTES,
  parseSavedCapability,
  parseSavedCapabilityJson,
  serializeSavedCapability,
  verifyCapabilityProof,
  type CapabilityNamedPhoto,
  type CapabilitySandboxFactory,
} from './capabilityProof';
import {
  CAPABILITY_HARD_CEILINGS,
  CAPABILITY_RUNTIME_ID,
  CAPABILITY_STD_REVISION,
  CapabilitySandboxError,
  classifyCapabilityRuntimeError,
  computeCapabilitySourceDigest,
  validateCapabilityOutput,
  type CapabilityDefinition,
} from './capabilityProtocol';
import { buildCapabilityWorkerSource } from './capabilityWorkerSource';

/** Runs real compiled `buildCapabilityWorkerSource(def, 'node')` inside an isolated `node:vm` context. */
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
        // Nothing persistent to close for per-call VM contexts.
      },
    };
  };
}

function makeCornerSquarePhoto(id: string, markR: number, markG: number, markB: number): CapabilityNamedPhoto {
  const width = 32;
  const height = 32;
  const rgba = new Uint8Array(width * height * 4).fill(255);
  // Neutral grey product in centre.
  for (let y = 8; y < 22; y += 1) {
    for (let x = 8; x < 22; x += 1) {
      const p = (y * width + x) * 4;
      rgba[p] = 140;
      rgba[p + 1] = 140;
      rgba[p + 2] = 140;
      rgba[p + 3] = 255;
    }
  }
  // Coloured mark in bottom-right corner (26..31, 28..31).
  for (let y = 28; y < 32; y += 1) {
    for (let x = 26; x < 32; x += 1) {
      const p = (y * width + x) * 4;
      rgba[p] = markR;
      rgba[p + 1] = markG;
      rgba[p + 2] = markB;
      rgba[p + 3] = 255;
    }
  }
  return { id, width, height, rgba };
}

const VALID_BLUE_CORNER_SOURCE = `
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

async function authorProvenSampleFixture() {
  const sample1 = makeCornerSquarePhoto('s1', 20, 40, 180);
  const sample2 = makeCornerSquarePhoto('s2', 25, 45, 190);
  const held1 = makeCornerSquarePhoto('h1', 30, 50, 200);
  const samples = [
    {
      photo: sample1,
      expected: {
        kind: 'mask' as const,
        mustCoverBoxes: [{ x: 26, y: 28, width: 6, height: 4 }],
        mustStayClearBoxes: [{ x: 8, y: 8, width: 14, height: 14 }],
      },
    },
    {
      photo: sample2,
      expected: {
        kind: 'mask' as const,
        mustCoverBoxes: [{ x: 26, y: 28, width: 6, height: 4 }],
        mustStayClearBoxes: [{ x: 8, y: 8, width: 14, height: 14 }],
      },
    },
  ];
  const heldOut = [
    {
      photo: held1,
      expected: {
        kind: 'mask' as const,
        mustCoverBoxes: [{ x: 26, y: 28, width: 6, height: 4 }],
        mustStayClearBoxes: [{ x: 8, y: 8, width: 14, height: 14 }],
      },
    },
  ];

  const openSandbox = createVmSandboxFactory();
  const authored = await authorCapability({
    task: {
      kind: 'mask',
      sentence: 'Mask the blue corner badge while keeping the grey product clear.',
      capabilityId: 'cap-blue-corner-test',
      name: 'Mask Blue Corner Badge',
      regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
    },
    samples,
    heldOut,
    author: async () => ({ source: VALID_BLUE_CORNER_SOURCE }),
    openSandbox,
  });
  return { authored, samples, heldOut, openSandbox };
}

describe('capabilityProof', () => {
  it('computes a deterministic 64-hex runtime digest and photo digests', () => {
    expect(CAPABILITY_RUNTIME_DIGEST).toMatch(/^[a-f0-9]{64}$/);
    expect(computeCapabilityRuntimeDigest()).toBe(CAPABILITY_RUNTIME_DIGEST);

    const p1 = makeCornerSquarePhoto('p1', 20, 40, 180);
    const d1 = computeCapabilityPhotoDigest(p1);
    const d2 = computeCapabilityPhotoDigest(makeCornerSquarePhoto('p1', 20, 40, 180));
    const d3 = computeCapabilityPhotoDigest(makeCornerSquarePhoto('p1', 21, 40, 180));
    expect(d1).toMatch(/^[a-f0-9]{64}$/);
    expect(d1).toBe(d2);
    expect(d1).not.toBe(d3);
  });

  it('round-trips a proven saved capability and verifies it as valid', async () => {
    const { authored, samples, heldOut, openSandbox } = await authorProvenSampleFixture();
    expect(authored.status).toBe('proven');
    expect(authored.saved).not.toBeNull();

    const json = serializeSavedCapability(authored.saved!);
    const reparsed = parseSavedCapabilityJson(json);
    expect(reparsed).not.toBeNull();
    expect(reparsed!.sourceDigest).toBe(authored.sourceDigest);
    expect(reparsed!.proof.proofDigest).toBe(authored.proof.proofDigest);
    expect(encodeCapabilityProofBytes(reparsed!.proof)).toEqual(authored.proofBytes);

    const verified = await verifyCapabilityProof(reparsed!, { samples, heldOut }, { openSandbox });
    expect(verified.status).toBe('valid');
    expect(verified.valid).toBe(true);
    expect(verified.reasons).toEqual([]);

    // Also verifies when passed a flat ordered photo array.
    const flatVerified = await verifyCapabilityProof(
      reparsed!,
      [samples[0]!.photo, samples[1]!.photo, heldOut[0]!.photo],
      { openSandbox },
    );
    expect(flatVerified.status).toBe('valid');
    expect(flatVerified.valid).toBe(true);
  });

  it('returns stale on a one-byte source change (both un-forged and with forged digests)', async () => {
    const { authored, samples, heldOut, openSandbox } = await authorProvenSampleFixture();
    const saved = authored.saved!;

    // 1. One-byte edit to source without updating digests.
    const editedSource = saved.source.replace('>= 40', '>= 41');
    expect(editedSource.length).toBe(saved.source.length);
    const resEdited = await verifyCapabilityProof(
      { ...saved, source: editedSource },
      { samples, heldOut },
      { openSandbox },
    );
    expect(resEdited.status).toBe('stale');
    expect(resEdited.valid).toBe(false);
    expect(resEdited.reasons).toContain('source-digest-mismatch');

    // 2. Attacker changes threshold (making output differ) AND recomputes sourceDigest & proofDigest.
    const forgedSource = saved.source.replace('>= 40', '>= 99');
    const forgedSourceDigest = computeCapabilitySourceDigest({
      runtime: CAPABILITY_RUNTIME_ID,
      stdRevision: CAPABILITY_STD_REVISION,
      source: forgedSource,
    });
    const forgedProofNoDigest = {
      ...saved.proof,
      sourceDigest: forgedSourceDigest,
    };
    const forgedProof = {
      ...forgedProofNoDigest,
      proofDigest: computeCapabilityProofDigest(forgedProofNoDigest),
    };
    const resForged = await verifyCapabilityProof(
      { ...saved, source: forgedSource, sourceDigest: forgedSourceDigest, proof: forgedProof },
      { samples, heldOut },
      { openSandbox },
    );
    // Changing >= 40 to >= 99 still masks blue (180-20=160 >= 99), so test a threshold that changes output:
    const outputChangingSource = saved.source.replace('>= 40', '>= 250');
    const changedSourceDigest = computeCapabilitySourceDigest({
      runtime: CAPABILITY_RUNTIME_ID,
      stdRevision: CAPABILITY_STD_REVISION,
      source: outputChangingSource,
    });
    const changedProofBase = { ...saved.proof, sourceDigest: changedSourceDigest };
    const changedProof = {
      ...changedProofBase,
      proofDigest: computeCapabilityProofDigest(changedProofBase),
    };
    const resOutputMismatch = await verifyCapabilityProof(
      { ...saved, source: outputChangingSource, sourceDigest: changedSourceDigest, proof: changedProof },
      { samples, heldOut },
      { openSandbox },
    );
    expect(resForged.status).toBe('valid'); // identical output & fuel & score when logic behaves identically
    expect(resOutputMismatch.status).toBe('stale');
    expect(resOutputMismatch.reasons).toContain('output-digest-mismatch');
    expect(resOutputMismatch.reasons).toContain('score-mismatch');
  });

  it('returns stale on a runtime digest change and on a swapped photo', async () => {
    const { authored, samples, heldOut, openSandbox } = await authorProvenSampleFixture();
    const saved = authored.saved!;

    // Runtime digest changed.
    const resRuntime = await verifyCapabilityProof(saved, { samples, heldOut }, {
      openSandbox,
      expectedRuntimeDigest: '0'.repeat(64),
    });
    expect(resRuntime.status).toBe('stale');
    expect(resRuntime.valid).toBe(false);
    expect(resRuntime.reasons).toContain('runtime-digest-mismatch');

    // Swapped photo (even a 1-byte pixel difference in held-out photo).
    const mutatedHeldRgba = heldOut[0]!.photo.rgba.slice();
    mutatedHeldRgba[0] = mutatedHeldRgba[0]! ^ 1;
    const swappedHeldOut = [
      {
        photo: { ...heldOut[0]!.photo, rgba: mutatedHeldRgba },
        expected: heldOut[0]!.expected,
      },
    ];
    const resSwapped = await verifyCapabilityProof(
      saved,
      { samples, heldOut: swappedHeldOut },
      { openSandbox },
    );
    expect(resSwapped.status).toBe('stale');
    expect(resSwapped.valid).toBe(false);
    expect(resSwapped.reasons).toContain('photo-set-mismatch');
  });

  it('strict parser refuses unknown keys, oversized payloads, and credential-shaped strings', async () => {
    const { authored } = await authorProvenSampleFixture();
    const saved = authored.saved!;
    const validObj = JSON.parse(serializeSavedCapability(saved)) as Record<string, unknown>;

    expect(parseSavedCapability(validObj)).not.toBeNull();

    // Unknown top-level key refused.
    expect(parseSavedCapability({ ...validObj, extraKey: true })).toBeNull();

    // Unknown nested key in proof refused.
    const proofWithExtra = { ...(validObj.proof as Record<string, unknown>), unexpectedField: 1 };
    expect(parseSavedCapability({ ...validObj, proof: proofWithExtra })).toBeNull();

    // Oversized raw JSON refused before parsing.
    const oversized = ' '.repeat(MAX_SAVED_CAPABILITY_JSON_BYTES + 16);
    expect(parseSavedCapabilityJson(oversized)).toBeNull();

    // Limits exceeding hard ceilings refused.
    const badLimits = {
      ...(validObj.proof as Record<string, unknown>),
      limits: {
        maxCodeBytes: CAPABILITY_HARD_CEILINGS.maxCodeBytes + 1,
        maxMemoryBytes: 8 * 1024 * 1024,
        maxFuel: 100_000,
        maxMilliseconds: 250,
      },
    };
    expect(parseSavedCapability({ ...validObj, proof: badLimits })).toBeNull();

    // Credential-shaped strings refused across metadata, source, and raw JSON.
    expect(containsCredentialShapedString('sk-proj-abc1234567890XYZ')).toBe(true);
    const credentialSamples = [
      'sk-proj-abc1234567890XYZ',
      'AIzaSyD-1234567890abcdefghijklmno',
      'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdef1234567890',
      'api_key=supersecretvalue1234567890',
    ];
    for (const secret of credentialSamples) {
      const poisonedName = { ...validObj, name: `Bad ${secret}`.slice(0, 60) };
      expect(parseSavedCapability(poisonedName)).toBeNull();
      const poisonedProof = {
        ...validObj,
        proof: { ...(validObj.proof as Record<string, unknown>), taskSentence: `Run with ${secret}` },
      };
      expect(parseSavedCapability(poisonedProof)).toBeNull();
      expect(parseSavedCapabilityJson(JSON.stringify(poisonedProof))).toBeNull();
    }
  });
});
