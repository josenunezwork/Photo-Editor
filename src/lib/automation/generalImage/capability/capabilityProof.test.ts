import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

import { authorCapability } from './capabilityAuthoring';
import {
  CAPABILITY_RUNTIME_DIGEST,
  computeCapabilityPhotoDigest,
  computeCapabilityProofDigest,
  computeCapabilityRuntimeDigest,
  containsCredentialShapedString,
  encodeCapabilityProofBytes,
  hasNoDuplicateJsonKeys,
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
  sha256BytesSync,
  validateCapabilityOutput,
  type CapabilityDefinition,
} from './capabilityProtocol';
import {
  CAPABILITY_RUNTIME_FILE_DIGEST_DOMAIN,
  CAPABILITY_RUNTIME_FILE_DIGESTS,
  CAPABILITY_RUNTIME_SOURCE_FILES,
} from './capabilityRuntimeManifest';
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

/**
 * Generates a 32x32 photo with a distinct neutral-grey product silhouette (`layout`) outside the
 * bottom-right badge corner so distinct photos have low 96x96 grayscale correlation (< 0.90).
 */
function makeDistinctCornerPhoto(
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
      else inside = ((x * 2 + y) % 8) < 4 && x >= 2 && y >= 2;
      if (inside) {
        const p = (y * width + x) * 4;
        rgba[p] = 110;
        rgba[p + 1] = 110;
        rgba[p + 2] = 110;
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
  const positiveExpected = {
    kind: 'mask' as const,
    mustCoverBoxes: [{ x: 26, y: 28, width: 6, height: 4 }],
    mustStayClearBoxes: [{ x: 2, y: 2, width: 20, height: 20 }],
  };
  const emptyExpected = {
    kind: 'mask' as const,
    expectEmpty: true,
  };

  const samples = [
    { photo: makeDistinctCornerPhoto('s1', 0, [20, 40, 180]), expected: positiveExpected },
    { photo: makeDistinctCornerPhoto('s2', 1, null), expected: emptyExpected },
  ];
  const heldOut = [
    { photo: makeDistinctCornerPhoto('h1', 2, [30, 50, 200]), expected: positiveExpected },
    { photo: makeDistinctCornerPhoto('h2', 3, null), expected: emptyExpected },
    { photo: makeDistinctCornerPhoto('h3', 4, [25, 45, 195]), expected: positiveExpected },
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
  it('computes runtime digest from actual source-file bytes on disk and detects any one-byte compiler drift', () => {
    expect(CAPABILITY_RUNTIME_DIGEST).toMatch(/^[a-f0-9]{64}$/);
    expect(computeCapabilityRuntimeDigest()).toBe(CAPABILITY_RUNTIME_DIGEST);

    // Recompute every runtime source file's digest directly from disk and fail on any drift.
    const repoRoot = resolve(process.cwd());
    const fromDisk: Record<string, string> = {};
    for (const relPath of CAPABILITY_RUNTIME_SOURCE_FILES) {
      const fileBytes = new Uint8Array(readFileSync(resolve(repoRoot, relPath)));
      const diskDigest = sha256BytesSync(fileBytes, CAPABILITY_RUNTIME_FILE_DIGEST_DOMAIN);
      expect(CAPABILITY_RUNTIME_FILE_DIGESTS[relPath]).toBe(diskDigest);
      fromDisk[relPath] = diskDigest;
    }
    expect(computeCapabilityRuntimeDigest(fromDisk)).toBe(CAPABILITY_RUNTIME_DIGEST);

    // Mutating a single byte of capabilityCompiler.ts (e.g. changing `%` to `+`) MUST change the runtime digest.
    const compilerRel = 'src/lib/automation/generalImage/capability/capabilityCompiler.ts';
    const compilerBytes = new Uint8Array(readFileSync(resolve(repoRoot, compilerRel)));
    compilerBytes[0] = compilerBytes[0]! ^ 0x01;
    const mutatedDisk = {
      ...fromDisk,
      [compilerRel]: sha256BytesSync(compilerBytes, CAPABILITY_RUNTIME_FILE_DIGEST_DOMAIN),
    };
    expect(computeCapabilityRuntimeDigest(mutatedDisk)).not.toBe(CAPABILITY_RUNTIME_DIGEST);

    const p1 = makeDistinctCornerPhoto('p1', 0, [20, 40, 180]);
    const d1 = computeCapabilityPhotoDigest(p1);
    const d2 = computeCapabilityPhotoDigest(makeDistinctCornerPhoto('p1', 0, [20, 40, 180]));
    const d3 = computeCapabilityPhotoDigest(makeDistinctCornerPhoto('p1', 0, [21, 40, 180]));
    expect(d1).toMatch(/^[a-f0-9]{64}$/);
    expect(d1).toBe(d2);
    expect(d1).not.toBe(d3);
  });

  it('round-trips a proven saved capability and verifies it as valid with expected answers', async () => {
    const { authored, samples, heldOut, openSandbox } = await authorProvenSampleFixture();
    expect(authored.status).toBe('proven');
    expect(authored.saved).not.toBeNull();
    expect(authored.proof.distinctHeldOut).toBe(3);
    expect(authored.proof.taskDigest).toMatch(/^[a-f0-9]{64}$/);

    const json = serializeSavedCapability(authored.saved!);
    const reparsed = parseSavedCapabilityJson(json);
    expect(reparsed).not.toBeNull();
    expect(reparsed!.sourceDigest).toBe(authored.sourceDigest);
    expect(reparsed!.proof.proofDigest).toBe(authored.proof.proofDigest);
    expect(reparsed!.proof.taskDigest).toBe(authored.proof.taskDigest);
    expect(encodeCapabilityProofBytes(reparsed!.proof)).toEqual(authored.proofBytes);

    const verified = await verifyCapabilityProof(reparsed!, { samples, heldOut }, { openSandbox });
    expect(verified.status).toBe('valid');
    expect(verified.valid).toBe(true);
    expect(verified.reasons).toEqual([]);
  });

  it('requires expected answers, binds task & threshold policy into taskDigest, rejects forged proven status on failed rows, and catches sandbox open errors', async () => {
    const { authored, samples, heldOut, openSandbox } = await authorProvenSampleFixture();
    const saved = authored.saved!;

    // 1. Flat photo array (no expected answers) MUST return stale ("no expected answers"), never valid.
    const noExpectedFlat = await verifyCapabilityProof(
      saved,
      [samples[0]!.photo, samples[1]!.photo, heldOut[0]!.photo, heldOut[1]!.photo, heldOut[2]!.photo],
      { openSandbox },
    );
    expect(noExpectedFlat.status).toBe('stale');
    expect(noExpectedFlat.valid).toBe(false);
    expect(noExpectedFlat.reasons).toContain('no-expected-answers');
    expect(noExpectedFlat.details.join(' ')).toContain('no expected answers');

    // 2. Split object missing expected answer on even one held-out photo MUST return stale.
    const missingOneExpected = await verifyCapabilityProof(
      saved,
      {
        samples,
        heldOut: [{ photo: heldOut[0]!.photo }, heldOut[1]!, heldOut[2]!],
      },
      { openSandbox },
    );
    expect(missingOneExpected.status).toBe('stale');
    expect(missingOneExpected.reasons).toContain('no-expected-answers');

    // 3. Forging status:'proven' over a failed held-out row (even with recomputed proofDigest) is rejected by the parser itself.
    const failedRow = {
      ...saved.proof.heldOut[0]!,
      passed: false,
      score: { ...saved.proof.heldOut[0]!.score, passed: false, failureReason: 'cover-box-below-bar' },
    };
    const forgedBase = { ...saved.proof, status: 'proven' as const, heldOut: [failedRow, saved.proof.heldOut[1]!, saved.proof.heldOut[2]!] };
    const forgedProof = { ...forgedBase, proofDigest: computeCapabilityProofDigest(forgedBase) };
    expect(parseSavedCapability({ ...saved, proof: forgedProof })).toBeNull();

    // 4. Forging status:'proven' with a missing held-out row is also rejected by the parser itself.
    const missingRowBase = { ...saved.proof, status: 'proven' as const, heldOut: [saved.proof.heldOut[0]!] };
    const missingRowProof = { ...missingRowBase, proofDigest: computeCapabilityProofDigest(missingRowBase) };
    expect(parseSavedCapability({ ...saved, proof: missingRowProof })).toBeNull();

    // 5. Named loose threshold policy is bound into taskDigest; verifying under default thresholds returns stale.
    const looseAuthoring = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask the blue corner badge (smoke loose policy).',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
        thresholdPolicy: { name: 'smoke-loose-v1', overrides: { minCoverRequired: 0 } },
      },
      samples,
      heldOut,
      openSandbox,
      author: async () => ({ source: 'function run(photo, std, summary) { return std.u8(photo.width * photo.height); }' }),
    });
    expect(looseAuthoring.status).toBe('proven');
    expect(looseAuthoring.proof.thresholdPolicyName).toBe('smoke-loose-v1');
    expect(looseAuthoring.proof.taskDigest).not.toBe(saved.proof.taskDigest);

    // Default verification refuses the loose proof (taskDigest mismatch because default policy != smoke-loose-v1).
    const verifyLooseWithDefault = await verifyCapabilityProof(
      looseAuthoring.saved!,
      { samples, heldOut },
      { openSandbox },
    );
    expect(verifyLooseWithDefault.status).toBe('stale');
    expect(verifyLooseWithDefault.reasons).toContain('task-digest-mismatch');

    // Verification passing loose overrides WITHOUT a named policy is refused.
    const verifyLooseUnnamed = await verifyCapabilityProof(
      looseAuthoring.saved!,
      { samples, heldOut },
      { openSandbox, maskThresholds: { minCoverRequired: 0 } },
    );
    expect(verifyLooseUnnamed.status).toBe('stale');
    expect(verifyLooseUnnamed.reasons).toContain('invalid-threshold-policy');

    // Verification with the matching explicit named policy succeeds.
    const verifyLooseNamed = await verifyCapabilityProof(
      looseAuthoring.saved!,
      { samples, heldOut },
      { openSandbox, thresholdPolicy: { name: 'smoke-loose-v1', overrides: { minCoverRequired: 0 } } },
    );
    expect(verifyLooseNamed.status).toBe('valid');

    // 6. Rejecting sandbox factory returns stale without rejecting the promise.
    const rejectingSandbox: CapabilitySandboxFactory = async () => {
      throw new Error('sandbox-boom');
    };
    const resSandboxFail = await verifyCapabilityProof(
      saved,
      { samples, heldOut },
      { openSandbox: rejectingSandbox },
    );
    expect(resSandboxFail.status).toBe('stale');
    expect(resSandboxFail.valid).toBe(false);
    expect(resSandboxFail.reasons).toContain('sandbox-unavailable');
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

    // 2. Output-changing edit with recomputed sourceDigest & proofDigest still goes stale on re-execution.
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
    expect(resOutputMismatch.status).toBe('stale');
    expect(resOutputMismatch.reasons).toContain('output-digest-mismatch');
    expect(resOutputMismatch.reasons).toContain('score-mismatch');
  });

  it('returns stale on a runtime digest change, expected-answer change, and on a swapped photo', async () => {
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

    // Swapped photo (1-byte pixel difference in held-out photo).
    const mutatedHeldRgba = heldOut[0]!.photo.rgba.slice();
    mutatedHeldRgba[0] = mutatedHeldRgba[0]! ^ 1;
    const swappedHeldOut = [
      { photo: { ...heldOut[0]!.photo, rgba: mutatedHeldRgba }, expected: heldOut[0]!.expected },
      heldOut[1]!,
      heldOut[2]!,
    ];
    const resSwapped = await verifyCapabilityProof(
      saved,
      { samples, heldOut: swappedHeldOut },
      { openSandbox },
    );
    expect(resSwapped.status).toBe('stale');
    expect(resSwapped.valid).toBe(false);
    expect(resSwapped.reasons).toContain('photo-set-mismatch');

    // Changing an expected box shifts taskDigest and returns stale.
    const alteredHeldOut = [
      {
        photo: heldOut[0]!.photo,
        expected: {
          kind: 'mask' as const,
          mustCoverBoxes: [{ x: 26, y: 28, width: 5, height: 4 }],
          mustStayClearBoxes: [{ x: 2, y: 2, width: 20, height: 20 }],
        },
      },
      heldOut[1]!,
      heldOut[2]!,
    ];
    const resTaskChanged = await verifyCapabilityProof(
      saved,
      { samples, heldOut: alteredHeldOut },
      { openSandbox },
    );
    expect(resTaskChanged.status).toBe('stale');
    expect(resTaskChanged.reasons).toContain('task-digest-mismatch');
  });

  it('strict parser refuses unknown keys, oversized payloads before TextEncoder, duplicate JSON keys at any depth, and credential-shaped strings', async () => {
    const { authored } = await authorProvenSampleFixture();
    const saved = authored.saved!;
    const json = serializeSavedCapability(saved);
    const validObj = JSON.parse(json) as Record<string, unknown>;

    expect(parseSavedCapability(validObj)).not.toBeNull();

    // Unknown top-level key refused.
    expect(parseSavedCapability({ ...validObj, extraKey: true })).toBeNull();

    // Unknown nested key in proof refused.
    const proofWithExtra = { ...(validObj.proof as Record<string, unknown>), unexpectedField: 1 };
    expect(parseSavedCapability({ ...validObj, proof: proofWithExtra })).toBeNull();

    // Duplicate JSON keys rejected at top level, nested level, and via Unicode escapes.
    expect(hasNoDuplicateJsonKeys('{"a":1,"b":2}', 5)).toBe(true);
    expect(hasNoDuplicateJsonKeys('{"a":1,"\\u0061":2}', 5)).toBe(false);
    expect(hasNoDuplicateJsonKeys('{"a":[{"x":1,"\\u0078":2}]}', 5)).toBe(false);

    const dupTop = json.replace('"name":', '"\\u006eame":"spoof","name":');
    expect(parseSavedCapabilityJson(dupTop)).toBeNull();

    const dupNested = json.replace('"coverRequired":', '"coverRequired":0,"coverRequired":');
    expect(parseSavedCapabilityJson(dupNested)).toBeNull();

    const dupEscapedNested = json.replace('"coverRequired":', '"cov\\u0065rRequired":0,"coverRequired":');
    expect(parseSavedCapabilityJson(dupEscapedNested)).toBeNull();

    // Oversized raw JSON rejected BEFORE TextEncoder.encode is ever invoked.
    const encodeSpy = vi.spyOn(TextEncoder.prototype, 'encode');
    try {
      const oversized = ' '.repeat(MAX_SAVED_CAPABILITY_JSON_BYTES + 16);
      expect(parseSavedCapabilityJson(oversized)).toBeNull();
      expect(encodeSpy).not.toHaveBeenCalled();
    } finally {
      encodeSpy.mockRestore();
    }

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
