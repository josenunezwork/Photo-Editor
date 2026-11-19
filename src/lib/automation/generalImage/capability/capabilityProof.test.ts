import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

import { authorCapability } from './capabilityAuthoring';
import { openBrowserCapabilitySandbox } from './capabilityBrowserSandbox';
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
  SAVED_CAPABILITY_DISPLAY_LIMITS,
  serializeSavedCapability,
  verifyAndOpenSavedCapabilitySandbox,
  verifyCapabilityProof,
  type CapabilityNamedPhoto,
  type CapabilitySandboxFactory,
} from './capabilityProof';
import * as capabilityProtocolModule from './capabilityProtocol';
import {
  CAPABILITY_HARD_CEILINGS,
  CAPABILITY_RUNTIME_ID,
  CAPABILITY_STD_REVISION,
  CAPABILITY_STD_REVISION_V1,
  CapabilitySandboxError,
  classifyCapabilityRuntimeError,
  computeCapabilitySourceDigest,
  parseCapabilityDefinition,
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
  const task = {
    kind: 'mask' as const,
    sentence: 'Mask the blue corner badge while keeping the grey product clear.',
    capabilityId: 'cap-blue-corner-test',
    name: 'Mask Blue Corner Badge',
    regionBound: { scope: 'corners' as const, maxChangedFraction: 0.06 },
  };
  const authored = await authorCapability({
    task,
    samples,
    heldOut,
    author: async () => ({ source: VALID_BLUE_CORNER_SOURCE }),
    openSandbox,
  });
  return { authored, task, samples, heldOut, openSandbox };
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
    const { authored, task, samples, heldOut, openSandbox } = await authorProvenSampleFixture();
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

    const verified = await verifyCapabilityProof(reparsed!, { samples, heldOut }, task, { openSandbox });
    expect(verified.status).toBe('valid');
    expect(verified.valid).toBe(true);
    expect(verified.reasons).toEqual([]);
  });

  it('requires expected answers, binds task & threshold policy into taskDigest, rejects forged proven status on failed rows, and catches sandbox open errors', async () => {
    const { authored, task, samples, heldOut, openSandbox } = await authorProvenSampleFixture();
    const saved = authored.saved!;

    // 0. Omitting caller task MUST return stale (never falls back to saved proof task fields).
    const noTask = await verifyCapabilityProof(saved, { samples, heldOut }, { openSandbox });
    expect(noTask.status).toBe('stale');
    expect(noTask.valid).toBe(false);
    expect(noTask.reasons).toContain('invalid-task');

    // 1. Flat photo array (no expected answers) MUST return stale ("no expected answers"), never valid.
    const noExpectedFlat = await verifyCapabilityProof(
      saved,
      [samples[0]!.photo, samples[1]!.photo, heldOut[0]!.photo, heldOut[1]!.photo, heldOut[2]!.photo],
      task,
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
      task,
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
    const looseTask = {
      kind: 'mask' as const,
      sentence: 'Mask the blue corner badge (smoke loose policy).',
      regionBound: { scope: 'corners' as const, maxChangedFraction: 0.06 },
      thresholdPolicy: { name: 'smoke-loose-v1', overrides: { minCoverRequired: 0 } },
    };
    const looseAuthoring = await authorCapability({
      task: looseTask,
      samples,
      heldOut,
      openSandbox,
      author: async () => ({ source: 'function run(photo, std, summary) { return std.u8(photo.width * photo.height); }' }),
    });
    expect(looseAuthoring.status).toBe('proven');
    expect(looseAuthoring.proof.thresholdPolicyName).toBe('smoke-loose-v1');
    expect(looseAuthoring.proof.taskDigest).not.toBe(saved.proof.taskDigest);

    // Default verification refuses the loose proof (unsupplied policy + taskDigest mismatch).
    const verifyLooseWithDefault = await verifyCapabilityProof(
      looseAuthoring.saved!,
      { samples, heldOut },
      task,
      { openSandbox },
    );
    expect(verifyLooseWithDefault.status).toBe('stale');
    expect(verifyLooseWithDefault.reasons).toContain('invalid-threshold-policy');
    expect(verifyLooseWithDefault.reasons).toContain('task-digest-mismatch');

    // Verification passing loose overrides WITHOUT a named policy is refused.
    const verifyLooseUnnamed = await verifyCapabilityProof(
      looseAuthoring.saved!,
      { samples, heldOut },
      { ...task, maskThresholds: { minCoverRequired: 0 } },
      { openSandbox },
    );
    expect(verifyLooseUnnamed.status).toBe('stale');
    expect(verifyLooseUnnamed.reasons).toContain('invalid-threshold-policy');

    // Verification with the matching explicit named policy succeeds.
    const verifyLooseNamed = await verifyCapabilityProof(
      looseAuthoring.saved!,
      { samples, heldOut },
      looseTask,
      { openSandbox },
    );
    expect(verifyLooseNamed.status).toBe('valid');

    // 6. Rejecting sandbox factory returns stale without rejecting the promise.
    const rejectingSandbox: CapabilitySandboxFactory = async () => {
      throw new Error('sandbox-boom');
    };
    const resSandboxFail = await verifyCapabilityProof(
      saved,
      { samples, heldOut },
      task,
      { openSandbox: rejectingSandbox },
    );
    expect(resSandboxFail.status).toBe('stale');
    expect(resSandboxFail.valid).toBe(false);
    expect(resSandboxFail.reasons).toContain('sandbox-unavailable');
  });

  it('returns stale on a one-byte source change (both un-forged and with forged digests)', async () => {
    const { authored, task, samples, heldOut, openSandbox } = await authorProvenSampleFixture();
    const saved = authored.saved!;

    // 1. One-byte edit to source without updating digests.
    const editedSource = saved.source.replace('>= 40', '>= 41');
    expect(editedSource.length).toBe(saved.source.length);
    const resEdited = await verifyCapabilityProof(
      { ...saved, source: editedSource },
      { samples, heldOut },
      task,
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
      task,
      { openSandbox },
    );
    expect(resOutputMismatch.status).toBe('stale');
    expect(resOutputMismatch.reasons).toContain('output-digest-mismatch');
    expect(resOutputMismatch.reasons).toContain('score-mismatch');
  });

  it('returns stale on a runtime digest change, expected-answer change, and on a swapped photo', async () => {
    const { authored, task, samples, heldOut, openSandbox } = await authorProvenSampleFixture();
    const saved = authored.saved!;

    // Runtime digest changed.
    const resRuntime = await verifyCapabilityProof(saved, { samples, heldOut }, task, {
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
      task,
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
      task,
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

    const dupTop = json.replace('"source":', '"\\u0073ource":"spoof","source":');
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
      const poisonedSource = { ...validObj, source: `/* ${secret} */ ${saved.source}` };
      expect(parseSavedCapability(poisonedSource)).toBeNull();
      const origProof = validObj.proof as { samples: Array<Record<string, unknown>> };
      const poisonedProof = {
        ...validObj,
        proof: {
          ...origProof,
          samples: [
            { ...origProof.samples[0]!, photoId: `photo-${secret}`.slice(0, 180) },
            ...origProof.samples.slice(1),
          ],
        },
      };
      expect(parseSavedCapability(poisonedProof)).toBeNull();
      expect(parseSavedCapabilityJson(JSON.stringify(poisonedProof))).toBeNull();
    }
  });

  it('uses ONLY the caller frozen task for digesting, sandbox config, and scoring — defeating forged taskDigest, unsupplied policy, and post-entry mask mutation', async () => {
    const openSandbox = createVmSandboxFactory();
    const makeFlat = (id: string, layout: number): CapabilityNamedPhoto => {
      const p = makeDistinctCornerPhoto(id, layout, null);
      return p;
    };

    // 1. Measurement spec spoofing: program returns 12. Strict task caps at 10; permissive caps at 20.
    const measure12Source = 'function run(photo, std, summary) { const o = std.f64(1); o[0] = 12; return o; }';
    const mSamples = [
      { photo: makeFlat('ms1', 0), expected: { kind: 'measure' as const, min: [0], max: [20] } },
    ];
    const mHeldOut = [
      { photo: makeFlat('mh1', 2), expected: { kind: 'measure' as const, min: [0], max: [20] } },
      { photo: makeFlat('mh2', 3), expected: { kind: 'measure' as const, min: [0], max: [20] } },
      { photo: makeFlat('mh3', 4), expected: { kind: 'measure' as const, min: [0], max: [20] } },
    ];
    const strictTask = {
      kind: 'measure' as const,
      sentence: 'Measure constant value <= 10.',
      measurementSpec: { count: 1, min: 0, max: 10 },
    };
    const permissiveTask = {
      kind: 'measure' as const,
      sentence: 'Measure constant value <= 20.',
      measurementSpec: { count: 1, min: 0, max: 20 },
    };

    const strictAuth = await authorCapability({
      task: strictTask,
      samples: mSamples,
      heldOut: mHeldOut,
      openSandbox,
      author: async () => ({ source: measure12Source }),
    });
    expect(strictAuth.status).toBe('refused');

    const permissiveAuth = await authorCapability({
      task: permissiveTask,
      samples: mSamples,
      heldOut: mHeldOut,
      openSandbox,
      author: async () => ({ source: measure12Source }),
    });
    expect(permissiveAuth.status).toBe('proven');

    // Forge strict taskDigest into permissive record and recompute proofDigest.
    const forgedProofBase = {
      ...permissiveAuth.saved!.proof,
      taskDigest: strictAuth.proof.taskDigest,
    };
    const forgedRecord = {
      ...permissiveAuth.saved!,
      proof: {
        ...forgedProofBase,
        proofDigest: computeCapabilityProofDigest(forgedProofBase),
      },
    };
    const replayStrict = await verifyCapabilityProof(
      forgedRecord,
      { samples: mSamples, heldOut: mHeldOut, task: strictTask },
      { openSandbox, task: strictTask },
    );
    expect(replayStrict.status).toBe('stale');
    expect(replayStrict.valid).toBe(false);

    // 2. Saved record naming a policy the caller did NOT supply (even with forged default taskDigest) MUST be stale.
    const { authored: defaultMaskAuth, samples, heldOut } = await authorProvenSampleFixture();
    const looseMaskAuth = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue badge.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
        thresholdPolicy: { name: 'unsupplied-loose-v1', overrides: { minCoverRequired: 0 } },
      },
      samples,
      heldOut,
      openSandbox,
      author: async () => ({ source: VALID_BLUE_CORNER_SOURCE }),
    });
    expect(looseMaskAuth.status).toBe('proven');
    const forgedPolicyProofBase = {
      ...looseMaskAuth.saved!.proof,
      taskDigest: defaultMaskAuth.saved!.proof.taskDigest,
    };
    const forgedPolicyRecord = {
      ...looseMaskAuth.saved!,
      proof: {
        ...forgedPolicyProofBase,
        proofDigest: computeCapabilityProofDigest(forgedPolicyProofBase),
      },
    };
    const replayUnsuppliedPolicy = await verifyCapabilityProof(
      forgedPolicyRecord,
      { samples, heldOut },
      {
        openSandbox,
        task: {
          kind: 'mask',
          regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
        },
      },
    );
    expect(replayUnsuppliedPolicy.status).toBe('stale');
    expect(replayUnsuppliedPolicy.valid).toBe(false);

    // 3. Mutating a reference mask in-place after entry (inside openSandbox, after hashing and before scoring)
    // MUST NOT change verification from stale to valid.
    const refMask = new Uint8Array(32 * 32);
    for (let y = 28; y < 32; y += 1) {
      for (let x = 26; x < 32; x += 1) {
        refMask[y * 32 + x] = 255;
      }
    }
    const refSamples = [
      { photo: samples[0]!.photo, expected: { kind: 'mask' as const, referenceMask: refMask.slice() } },
      samples[1]!,
    ];
    const refHeldOut = [
      { photo: heldOut[0]!.photo, expected: { kind: 'mask' as const, referenceMask: refMask.slice() } },
      heldOut[1]!,
      { photo: heldOut[2]!.photo, expected: { kind: 'mask' as const, referenceMask: refMask.slice() } },
    ];
    const refAuth = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Mask blue corner against reference.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples: refSamples,
      heldOut: refHeldOut,
      openSandbox,
      author: async () => ({ source: VALID_BLUE_CORNER_SOURCE }),
    });
    expect(refAuth.status).toBe('proven');

    // Pass a mutable referenceMask initially matching the authored mask, then mutate it to all-zeros
    // inside openSandbox (after taskDigest hashing, before scoring): with entry snapshotting, scoring
    // STILL uses the entry snapshot and returns valid; conversely, passing a wrong referenceMask and
    // mutating it to the right one inside openSandbox MUST stay stale!
    const mutableRef = refMask.slice();
    const mutatingSandbox: CapabilitySandboxFactory = async (def) => {
      // Flip every pixel of mutableRef to corrupt it after hashing and before scoring.
      mutableRef.fill(0);
      return openSandbox(def);
    };
    const verifyProtectedFromMutation = await verifyCapabilityProof(
      refAuth.saved!,
      {
        samples: [
          { photo: refSamples[0]!.photo, expected: { kind: 'mask' as const, referenceMask: mutableRef } },
          refSamples[1]!,
        ],
        heldOut: refHeldOut,
      },
      {
        kind: 'mask',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      { openSandbox: mutatingSandbox },
    );
    expect(verifyProtectedFromMutation.status).toBe('valid');
    expect(verifyProtectedFromMutation.valid).toBe(true);

    // Conversely, forge a record whose taskDigest matches a WRONG referenceMask (wrong pixels at top-left),
    // then mutate that referenceMask in-place inside openSandbox to match the actual output:
    // without entry snapshotting this turned score-mismatch into valid; with entry snapshotting it stays stale!
    const wrongRef = new Uint8Array(32 * 32);
    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < 6; x += 1) {
        wrongRef[y * 32 + x] = 255;
      }
    }
    const wrongRefAuth = await authorCapability({
      task: {
        kind: 'mask',
        sentence: 'Wrong reference mask task.',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      samples: [
        { photo: refSamples[0]!.photo, expected: { kind: 'mask', referenceMask: wrongRef.slice() } },
        refSamples[1]!,
      ],
      heldOut: refHeldOut,
      limits: { maxAttempts: 1 },
      openSandbox,
      author: async () => ({ source: VALID_BLUE_CORNER_SOURCE }),
    });
    const forgedWrongRefBase = {
      ...refAuth.saved!.proof,
      taskDigest: wrongRefAuth.proof.taskDigest,
    };
    const forgedWrongRefRecord = {
      ...refAuth.saved!,
      proof: {
        ...forgedWrongRefBase,
        proofDigest: computeCapabilityProofDigest(forgedWrongRefBase),
      },
    };
    const toctouRef = wrongRef.slice();
    const toctouSandbox: CapabilitySandboxFactory = async (def) => {
      // Attempt TOCTOU: replace wrongRef with matching refMask after hashing and before scoring.
      toctouRef.set(refMask);
      return openSandbox(def);
    };
    const toctouReplay = await verifyCapabilityProof(
      forgedWrongRefRecord,
      {
        samples: [
          { photo: refSamples[0]!.photo, expected: { kind: 'mask', referenceMask: toctouRef } },
          refSamples[1]!,
        ],
        heldOut: refHeldOut,
      },
      {
        kind: 'mask',
        regionBound: { scope: 'corners', maxChangedFraction: 0.06 },
      },
      { openSandbox: toctouSandbox },
    );
    expect(toctouReplay.status).toBe('stale');
    expect(toctouReplay.valid).toBe(false);
    expect(toctouReplay.reasons).toContain('score-mismatch');

    // 4. authorCapability snapshots task and referenceMask at entry: mutating them inside the author callback has zero effect.
    const authorMutableRef = refMask.slice();
    const authorMutableTask = {
      kind: 'mask' as const,
      sentence: 'Mask blue corner against reference.',
      regionBound: { scope: 'corners' as const, maxChangedFraction: 0.06 },
    };
    const snapshottedAuth = await authorCapability({
      task: authorMutableTask,
      samples: [
        { photo: refSamples[0]!.photo, expected: { kind: 'mask', referenceMask: authorMutableRef } },
        refSamples[1]!,
      ],
      heldOut: refHeldOut,
      openSandbox,
      author: async () => {
        authorMutableRef.fill(0);
        (authorMutableTask.regionBound as { maxChangedFraction: number }).maxChangedFraction = 0.25;
        return { source: VALID_BLUE_CORNER_SOURCE };
      },
    });
    expect(snapshottedAuth.status).toBe('proven');
    expect(snapshottedAuth.proof.taskDigest).toBe(refAuth.proof.taskDigest);
    expect(snapshottedAuth.proof.regionBound?.maxChangedFraction).toBe(0.06);

    // 5. Parser and verifier reject duplicate digests inside heldOut/samples and inflated distinctHeldOut.
    const dupHeldDigestBase = {
      ...defaultMaskAuth.saved!.proof,
      heldOutPhotoDigests: [
        defaultMaskAuth.saved!.proof.heldOutPhotoDigests[0]!,
        defaultMaskAuth.saved!.proof.heldOutPhotoDigests[0]!,
        defaultMaskAuth.saved!.proof.heldOutPhotoDigests[2]!,
      ],
    };
    const dupHeldDigestProof = {
      ...dupHeldDigestBase,
      proofDigest: computeCapabilityProofDigest(dupHeldDigestBase),
    };
    expect(parseSavedCapability({ ...defaultMaskAuth.saved!, proof: dupHeldDigestProof })).toBeNull();

    // Two held-out near-duplicates of each other count as 1 family; inflating distinctHeldOut in proof returns stale.
    const nearH0 = heldOut[0]!.photo.rgba.slice();
    nearH0[0] = 240;
    const heldOut4 = [
      heldOut[0]!,
      { photo: { ...heldOut[0]!.photo, id: 'near-h0', rgba: nearH0 }, expected: heldOut[0]!.expected },
      heldOut[1]!,
      heldOut[2]!,
    ];
    const famTask = {
      kind: 'mask' as const,
      sentence: 'Mask blue corner badge.',
      regionBound: { scope: 'corners' as const, maxChangedFraction: 0.06 },
    };
    const famAuth = await authorCapability({
      task: famTask,
      samples,
      heldOut: heldOut4,
      openSandbox,
      author: async () => ({ source: VALID_BLUE_CORNER_SOURCE }),
    });
    expect(famAuth.status).toBe('proven');
    expect(famAuth.proof.distinctHeldOut).toBe(3);
    const famVerifyOk = await verifyCapabilityProof(famAuth.saved!, { samples, heldOut: heldOut4 }, famTask, { openSandbox });
    expect(famVerifyOk.valid).toBe(true);
    const inflatedBase = { ...famAuth.saved!.proof, distinctHeldOut: 4 };
    const inflatedProof = { ...inflatedBase, proofDigest: computeCapabilityProofDigest(inflatedBase) };
    const famVerifyInflated = await verifyCapabilityProof(
      { ...famAuth.saved!, proof: inflatedProof },
      { samples, heldOut: heldOut4 },
      famTask,
      { openSandbox },
    );
    expect(famVerifyInflated.status).toBe('stale');
    expect(famVerifyInflated.reasons).toContain('insufficient-held-out');
  });

  it('snapshots Buffer, Uint8Array subarray, and DataView byte inputs via real copies at every await, makes task limits authoritative over runtime options, and removes saved display metadata', async () => {
    const baseSandbox = createVmSandboxFactory();
    const { samples, heldOut } = await authorProvenSampleFixture();

    const refMask = new Uint8Array(32 * 32);
    for (let y = 28; y < 32; y += 1) {
      for (let x = 26; x < 32; x += 1) {
        refMask[y * 32 + x] = 255;
      }
    }
    const wrongRef = new Uint8Array(32 * 32);
    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < 6; x += 1) {
        wrongRef[y * 32 + x] = 255;
      }
    }

    const reducerSource = 'function reduceSet(rasters, std) { const out = std.u8(4); out[0] = rasters.count & 255; return out; }';
    const refSamples = [
      { photo: samples[0]!.photo, expected: { kind: 'mask' as const, referenceMask: refMask.slice() } },
      samples[1]!,
    ];
    const refHeldOut = [
      { photo: heldOut[0]!.photo, expected: { kind: 'mask' as const, referenceMask: refMask.slice() } },
      heldOut[1]!,
      { photo: heldOut[2]!.photo, expected: { kind: 'mask' as const, referenceMask: refMask.slice() } },
    ];
    const baseTask = {
      kind: 'mask' as const,
      sentence: 'Mask blue corner against reference with set summary.',
      useSetSummary: true,
      regionBound: { scope: 'corners' as const, maxChangedFraction: 0.06 },
    };

    const refAuth = await authorCapability({
      task: baseTask,
      samples: refSamples,
      heldOut: refHeldOut,
      openSandbox: baseSandbox,
      author: async () => ({ source: VALID_BLUE_CORNER_SOURCE, setReducerSource: reducerSource }),
    });
    expect(refAuth.status).toBe('proven');
    const saved = refAuth.saved!;

    // 1. Saved capability carries display-only metadata (capabilityId, name, sentence) OUTSIDE proofDigest,
    // never read by verification, credential-scanned & length-capped; proof still rejects duplicated taskSentence.
    expect(typeof saved.capabilityId).toBe('string');
    expect(typeof saved.name).toBe('string');
    expect(saved.sentence).toBe(baseTask.sentence);
    expect('taskSentence' in saved.proof).toBe(false);
    expect(parseSavedCapability({ ...saved, proof: { ...saved.proof, taskSentence: 'Spoofed sentence' } })).toBeNull();
    // Changing display-only fields to valid non-credential strings leaves proofDigest/sourceDigest and verification valid.
    const relabeled = {
      ...saved,
      capabilityId: 'cap-display-only-relabel',
      name: 'Renamed Display Label',
      sentence: 'Different display sentence outside the proof digest.',
    };
    const parsedRelabeled = parseSavedCapabilityJson(serializeSavedCapability(relabeled));
    expect(parsedRelabeled?.capabilityId).toBe('cap-display-only-relabel');
    expect(parsedRelabeled?.name).toBe('Renamed Display Label');
    expect(parsedRelabeled?.sentence).toBe('Different display sentence outside the proof digest.');
    expect(parsedRelabeled?.proof.proofDigest).toBe(saved.proof.proofDigest);
    expect(parsedRelabeled?.sourceDigest).toBe(saved.sourceDigest);
    const verifiedRelabeled = await verifyCapabilityProof(
      parsedRelabeled!,
      { samples: refSamples, heldOut: refHeldOut },
      baseTask,
      { openSandbox: baseSandbox },
    );
    expect(verifiedRelabeled.valid).toBe(true);
    // Display-only fields are strictly credential-scanned and length-capped by the public parser.
    const overlongNameSaved = { ...saved, name: 'x'.repeat(SAVED_CAPABILITY_DISPLAY_LIMITS.maxNameChars + 1) };
    const overlongSentenceSaved = { ...saved, sentence: 'x'.repeat(SAVED_CAPABILITY_DISPLAY_LIMITS.maxSentenceChars + 1) };
    expect(parseSavedCapability(overlongNameSaved)).toBeNull();
    expect(parseSavedCapability(overlongSentenceSaved)).toBeNull();
    expect(parseSavedCapability({ ...saved, capabilityId: 'INVALID_UPPER_ID' })).toBeNull();
    expect(parseSavedCapability({ ...saved, name: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig' })).toBeNull();
    expect(parseSavedCapability({ ...saved, sentence: 'Use key sk-proj-1234567890abcdefghijklmnop' })).toBeNull();

    // Verification operates on an executable projection excluding display-only fields, so an overlength
    // display name or sentence never invalidates verification or verified open, while unknown keys still fail.
    const verifiedOverlongName = await verifyCapabilityProof(
      overlongNameSaved,
      { samples: refSamples, heldOut: refHeldOut },
      baseTask,
      { openSandbox: baseSandbox },
    );
    expect(verifiedOverlongName.status).toBe('valid');
    expect(verifiedOverlongName.valid).toBe(true);
    const verifiedOverlongOpen = await verifyAndOpenSavedCapabilitySandbox(
      overlongNameSaved,
      { samples: refSamples, heldOut: refHeldOut },
      baseTask,
      { openSandbox: baseSandbox },
    );
    expect(verifiedOverlongOpen.valid).toBe(true);
    if (verifiedOverlongOpen.valid) {
      expect(verifiedOverlongOpen.definition.name).toBe(baseTask.sentence);
      expect(verifiedOverlongOpen.definition.name).not.toContain('xxxx');
      await verifiedOverlongOpen.session.close();
    }
    const verifiedUnknownKey = await verifyCapabilityProof(
      { ...saved, unexpectedExtraKey: 'bad' },
      { samples: refSamples, heldOut: refHeldOut },
      baseTask,
      { openSandbox: baseSandbox },
    );
    expect(verifiedUnknownKey.status).toBe('stale');
    expect(verifiedUnknownKey.reasons).toContain('invalid-saved-capability');

    // 2. Task limits are authoritative: permissive runtimeOptions.limits CANNOT loosen task.limits.maxCodeBytes: 1.
    const strictLimitTask = {
      ...baseTask,
      limits: { maxCodeBytes: 1 },
    };
    const replayStrictLimit = await verifyCapabilityProof(
      saved,
      { samples: refSamples, heldOut: refHeldOut },
      strictLimitTask,
      {
        openSandbox: baseSandbox,
        limits: { maxCodeBytes: 16_384, maxMemoryBytes: 32 * 1024 * 1024, maxFuel: 45_000_000, maxMilliseconds: 500 },
      },
    );
    expect(replayStrictLimit.status).toBe('stale');
    expect(replayStrictLimit.valid).toBe(false);

    const authorStrictLimit = await authorCapability({
      task: strictLimitTask,
      samples: refSamples,
      heldOut: refHeldOut,
      limits: { maxAttempts: 1, maxCodeBytes: 16_384 },
      openSandbox: baseSandbox,
      author: async () => ({ source: VALID_BLUE_CORNER_SOURCE, setReducerSource: reducerSource }),
    });
    expect(authorStrictLimit.status).toBe('refused');
    expect(authorStrictLimit.refusalReason).toBe('code-size-exceeded');

    // 3. Forge checksum-consistent record for wrongRef, then mutate Buffer, Uint8Array subarray, and DataView-backed
    // reference masks & photo rasters at EVERY await hook (openSandbox, reduceSet, sample executePhoto, heldOut executePhoto, close).
    const wrongRefAuth = await authorCapability({
      task: baseTask,
      samples: [
        { photo: refSamples[0]!.photo, expected: { kind: 'mask', referenceMask: wrongRef.slice() } },
        refSamples[1]!,
      ],
      heldOut: refHeldOut,
      limits: { maxAttempts: 1 },
      openSandbox: baseSandbox,
      author: async () => ({ source: VALID_BLUE_CORNER_SOURCE, setReducerSource: reducerSource }),
    });
    const forgedWrongBase = { ...saved.proof, taskDigest: wrongRefAuth.proof.taskDigest };
    const forgedWrongRecord = {
      ...saved,
      proof: { ...forgedWrongBase, proofDigest: computeCapabilityProofDigest(forgedWrongBase) },
    };

    type ByteKind = 'buffer' | 'subarray' | 'clamped' | 'dataview';
    const wrapBytes = (src: Uint8Array, kind: ByteKind): { view: Uint8Array; mutateTo: (next: Uint8Array) => void } => {
      if (kind === 'buffer') {
        const buf = Buffer.from(src);
        return {
          view: buf,
          mutateTo: (next) => { buf.set(next); },
        };
      }
      if (kind === 'subarray') {
        const backing = new Uint8Array(src.byteLength + 16);
        backing.set(src, 8);
        const sub = backing.subarray(8, 8 + src.byteLength);
        return {
          view: sub,
          mutateTo: (next) => { backing.set(next, 8); },
        };
      }
      if (kind === 'clamped') {
        const backing = new Uint8ClampedArray(src.byteLength + 16);
        backing.set(src, 8);
        const sub = backing.subarray(8, 8 + src.byteLength);
        return {
          view: sub as unknown as Uint8Array,
          mutateTo: (next) => { backing.set(next, 8); },
        };
      }
      const backing = new ArrayBuffer(src.byteLength + 16);
      const dv = new DataView(backing, 8, src.byteLength);
      new Uint8Array(backing, 8, src.byteLength).set(src);
      return {
        // Deliberately pass a DataView directly (runtime caller may supply any ArrayBufferView).
        view: dv as unknown as Uint8Array,
        mutateTo: (next) => { new Uint8Array(backing, 8, src.byteLength).set(next); },
      };
    };

    const hooks = ['open', 'reduceSet', 'sampleExec', 'heldOutExec', 'close'] as const;
    const kinds: readonly ByteKind[] = ['buffer', 'subarray', 'clamped', 'dataview'];

    for (const kind of kinds) {
      for (const hook of hooks) {
        const mutableWrongRef = wrapBytes(wrongRef, kind);
        const mutablePhoto = wrapBytes(refSamples[0]!.photo.rgba, kind);
        const mutatedPhotoTarget = new Uint8Array(refSamples[0]!.photo.rgba.length).fill(0);
        const mutateNow = (): void => {
          mutableWrongRef.mutateTo(refMask);
          mutablePhoto.mutateTo(mutatedPhotoTarget);
        };
        let execCalls = 0;
        const racingSandbox: CapabilitySandboxFactory = async (def) => {
          if (hook === 'open') mutateNow();
          const inner = await baseSandbox(def);
          return {
            async reduceSet(rasters) {
              if (hook === 'reduceSet') mutateNow();
              return inner.reduceSet(rasters);
            },
            async executePhoto(photo, summary) {
              execCalls += 1;
              if (hook === 'sampleExec' && execCalls === 1) mutateNow();
              if (hook === 'heldOutExec' && execCalls === 3) mutateNow();
              return inner.executePhoto(photo, summary);
            },
            async close() {
              if (hook === 'close') mutateNow();
              await inner.close();
            },
          };
        };

        // Forged wrongRef mutated to refMask MUST stay stale at every await hook!
        const res = await verifyCapabilityProof(
          forgedWrongRecord,
          {
            samples: [
              {
                photo: { ...refSamples[0]!.photo, rgba: mutablePhoto.view },
                expected: { kind: 'mask', referenceMask: mutableWrongRef.view },
              },
              refSamples[1]!,
            ],
            heldOut: refHeldOut,
          },
          baseTask,
          { openSandbox: racingSandbox },
        );
        expect(res.status, `verify forged wrongRef (${kind}, ${hook})`).toBe('stale');
        expect(res.valid, `verify forged wrongRef (${kind}, ${hook})`).toBe(false);
        expect(res.reasons, `verify forged wrongRef (${kind}, ${hook})`).toContain('score-mismatch');
      }

      // Authoring with Buffer/subarray/DataView inputs mutated inside author callback MUST still prove with entry snapshot.
      const authRef = wrapBytes(refMask, kind);
      const authPhoto = wrapBytes(refSamples[0]!.photo.rgba, kind);
      const zeroRef = new Uint8Array(refMask.length);
      const zeroPhoto = new Uint8Array(refSamples[0]!.photo.rgba.length);
      const authRes = await authorCapability({
        task: baseTask,
        samples: [
          {
            photo: { ...refSamples[0]!.photo, rgba: authPhoto.view },
            expected: { kind: 'mask', referenceMask: authRef.view },
          },
          refSamples[1]!,
        ],
        heldOut: refHeldOut,
        openSandbox: baseSandbox,
        author: async () => {
          authRef.mutateTo(zeroRef);
          authPhoto.mutateTo(zeroPhoto);
          return { source: VALID_BLUE_CORNER_SOURCE, setReducerSource: reducerSource };
        },
      });
      expect(authRes.status, `author snapshot (${kind})`).toBe('proven');
      expect(authRes.proof.taskDigest, `author snapshot (${kind})`).toBe(saved.proof.taskDigest);
    }
  });

  it('preserves capability-std-v1 source digests while marking old-runtime saved proofs stale honestly via runtime-digest-mismatch', async () => {
    const { authored, task, samples, heldOut, openSandbox } = await authorProvenSampleFixture();
    expect(authored.status).toBe('proven');
    const saved = authored.saved!;

    const v1SourceDigest = computeCapabilitySourceDigest({
      runtime: CAPABILITY_RUNTIME_ID,
      stdRevision: CAPABILITY_STD_REVISION_V1,
      source: saved.source,
    });
    expect(v1SourceDigest).not.toBe(saved.sourceDigest);

    const oldRuntimeDigest = '1'.repeat(64);
    const v1ProofBase = {
      ...saved.proof,
      stdRevision: CAPABILITY_STD_REVISION_V1,
      runtimeDigest: oldRuntimeDigest,
      sourceDigest: v1SourceDigest,
    };
    const v1Saved = {
      ...saved,
      sourceDigest: v1SourceDigest,
      proof: {
        ...v1ProofBase,
        proofDigest: computeCapabilityProofDigest(v1ProofBase),
      },
    };

    // Old rev-1 saved proof still parses with its own v1 sourceDigest intact.
    const parsedV1 = parseSavedCapability(v1Saved);
    expect(parsedV1).not.toBeNull();
    expect(parsedV1?.proof.stdRevision).toBe(CAPABILITY_STD_REVISION_V1);

    // Verification refuses it honestly through runtime-digest-mismatch (never silently valid, never false source mismatch).
    const verifyV1 = await verifyCapabilityProof(parsedV1!, { samples, heldOut }, task, { openSandbox });
    expect(verifyV1.status).toBe('stale');
    expect(verifyV1.valid).toBe(false);
    expect(verifyV1.reasons).toContain('runtime-digest-mismatch');
    expect(verifyV1.reasons).not.toContain('source-digest-mismatch');
  });

  it('allows empty selfTests ONLY when opening a saved capability verified in the same call path, never for standalone or cloned definitions', async () => {
    const { authored, task, samples, heldOut, openSandbox } = await authorProvenSampleFixture();
    expect(authored.status).toBe('proven');
    const saved = authored.saved!;
    expect(saved.capabilityId).toBe(task.capabilityId);
    expect(saved.name).toBe(task.name);
    expect(saved.sentence).toBe(task.sentence);

    const opened = await verifyAndOpenSavedCapabilitySandbox(
      saved,
      { samples, heldOut },
      task,
      { openSandbox },
    );
    expect(opened.status).toBe('valid');
    expect(opened.valid).toBe(true);
    if (!opened.valid) throw new Error('Expected verified open');
    try {
      expect(opened.definition.selfTests).toEqual([]);
      const exec = await opened.session.executePhoto(samples[0]!.photo);
      expect(exec.result.kind).toBe('exclusion-mask');
      if (exec.result.kind === 'exclusion-mask') {
        expect(exec.result.nonZeroPixels).toBeGreaterThan(0);
      }

      // Cloning or JSON-roundtripping the empty-selfTest definition MUST be refused by standalone parseCapabilityDefinition.
      const cloned = JSON.parse(JSON.stringify(opened.definition)) as Record<string, unknown>;
      expect(parseCapabilityDefinition(cloned)).toBeNull();
      expect(parseCapabilityDefinition({ ...opened.definition })).toBeNull();
    } finally {
      await opened.session.close();
    }

    // Stale/tampered saved capability never opens a session.
    const staleOpen = await verifyAndOpenSavedCapabilitySandbox(
      saved,
      { samples, heldOut },
      task,
      { openSandbox, expectedRuntimeDigest: 'f'.repeat(64) },
    );
    expect(staleOpen.status).toBe('stale');
    expect(staleOpen.valid).toBe(false);
    expect(staleOpen.definition).toBeNull();
    expect(staleOpen.session).toBeNull();
  });

  it('snapshots saved record, task, and options before any await, keeps empty-selfTest minting private, and opens browser worker source end to end', async () => {
    const { authored, task, samples, heldOut, openSandbox } = await authorProvenSampleFixture();
    expect(authored.status).toBe('proven');
    const savedA = authored.saved!;

    // No public or internal empty-selfTest builder is exported from capabilityProtocol.
    expect('buildVerifiedSavedCapabilityDefinitionInternal' in capabilityProtocolModule).toBe(false);

    // Author a second valid saved program B (same behavior, different source) to attempt mid-verification swap.
    const programBSource = `${VALID_BLUE_CORNER_SOURCE}\n// distinct program B`;
    const authoredB = await authorCapability({
      task,
      samples,
      heldOut,
      author: async () => ({ source: programBSource }),
      openSandbox,
    });
    expect(authoredB.status).toBe('proven');
    const savedB = authoredB.saved!;
    expect(savedB.sourceDigest).not.toBe(savedA.sourceDigest);

    // Mutable copies of saved, task, and options mutated DURING the verification sandbox callback.
    const mutableSaved: Record<string, unknown> = JSON.parse(JSON.stringify(savedA)) as Record<string, unknown>;
    const mutableTask: Record<string, unknown> = {
      ...task,
      regionBound: { ...task.regionBound },
    };
    const seenDefinitions: CapabilityDefinition[] = [];
    let mutatedDuringVerify = false;
    const evilOpenSandbox = vi.fn(() => {
      throw new Error('Swapped openSandbox option must never be invoked');
    });
    const mutableOptions: { openSandbox: CapabilitySandboxFactory } = {
      openSandbox: (def) => {
        seenDefinitions.push(def);
        if (!mutatedDuringVerify) {
          mutatedDuringVerify = true;
          mutableSaved.source = savedB.source;
          mutableSaved.sourceDigest = savedB.sourceDigest;
          mutableSaved.proof = JSON.parse(JSON.stringify(savedB.proof));
          mutableTask.name = 'Mutated Task Name';
          mutableOptions.openSandbox = evilOpenSandbox;
        }
        return openSandbox(def);
      },
    };

    const opened = await verifyAndOpenSavedCapabilitySandbox(
      mutableSaved,
      { samples, heldOut },
      mutableTask as unknown as typeof task,
      mutableOptions,
    );
    expect(mutatedDuringVerify).toBe(true);
    expect(evilOpenSandbox).not.toHaveBeenCalled();
    expect(opened.status).toBe('valid');
    expect(opened.valid).toBe(true);
    if (!opened.valid) throw new Error('Expected verified open to succeed from pre-await snapshots');
    try {
      // Final definition MUST match pre-await snapshot A, never mutated program B or mutated task.
      expect(opened.definition.source).toBe(savedA.source);
      expect(opened.definition.sourceDigest).toBe(savedA.sourceDigest);
      expect(opened.definition.name).toBe(task.name);
      expect(opened.definition.selfTests).toEqual([]);
      expect(seenDefinitions[seenDefinitions.length - 1]!.sourceDigest).toBe(savedA.sourceDigest);

      // Production browser open path: parseCapabilityDefinition -> buildCapabilityWorkerSource('browser')
      // must preserve verified empty-selfTest authority through internal re-validation.
      const browserSession = openBrowserCapabilitySandbox(opened.definition);
      browserSession.close();
      const reparsed = parseCapabilityDefinition(opened.definition);
      expect(reparsed).not.toBeNull();
      const browserWorkerSource = buildCapabilityWorkerSource(reparsed!, 'browser');
      expect(browserWorkerSource).toContain('_runCapabilityOnce');

      // Execute the real generated browser Worker script end to end in a simulated Worker realm.
      let postedReply: Record<string, unknown> | null = null;
      let messageHandler: ((ev: { data: unknown }) => void) | null = null;
      const workerGlobal: Record<string, unknown> = {
        EventTarget: {
          prototype: {
            addEventListener: (_type: string, fn: (ev: { data: unknown }) => void) => {
              messageHandler = fn;
            },
          },
        },
        postMessage: (msg: Record<string, unknown>) => {
          postedReply = msg;
        },
      };
      workerGlobal.self = workerGlobal;
      const workerCtx = vm.createContext(workerGlobal);
      vm.runInContext(browserWorkerSource, workerCtx);
      expect(messageHandler).not.toBeNull();
      const samplePhoto = samples[0]!.photo;
      const rgbaCopy = new Uint8Array(samplePhoto.rgba).buffer;
      messageHandler!({
        data: {
          id: 42,
          op: 'run',
          width: samplePhoto.width,
          height: samplePhoto.height,
          count: 1,
          rgbaBuffer: rgbaCopy,
          summaryBuffer: null,
        },
      });
      expect(postedReply).not.toBeNull();
      expect((postedReply as unknown as { ok: boolean }).ok).toBe(true);
      const replyBuffer = (postedReply as unknown as { buffer: ArrayBuffer }).buffer;
      const validated = validateCapabilityOutput(opened.definition, replyBuffer, samplePhoto.width, samplePhoto.height);
      expect(validated.ok).toBe(true);
      if (validated.ok && validated.value.kind === 'exclusion-mask') {
        expect(validated.value.nonZeroPixels).toBeGreaterThan(0);
      }
    } finally {
      await opened.session.close();
    }
  });

  it('binds boxTargetMode: non-background-ink into taskDigest, requires protectedMask or referenceMask on every positive row, and rejects verifying against full-box', async () => {
    const { authored: fullAuth, task, samples, heldOut, openSandbox } = await authorProvenSampleFixture();
    expect(fullAuth.status).toBe('proven');

    const inkTask = {
      ...task,
      boxTargetMode: 'non-background-ink' as const,
    };

    // Without protectedMask or referenceMask on positive rows, authoring MUST refuse before attempt 1.
    let unguardedAuthorCalls = 0;
    const unguardedRefused = await authorCapability({
      task: inkTask,
      samples,
      heldOut,
      author: async () => {
        unguardedAuthorCalls += 1;
        return { source: VALID_BLUE_CORNER_SOURCE };
      },
      openSandbox,
    });
    expect(unguardedRefused.status).toBe('refused');
    expect(unguardedRefused.refusalReason).toBe('non-background-ink-requires-protected-or-reference-mask');
    expect(unguardedAuthorCalls).toBe(0);

    // Attach a non-empty protectedMask on every positive row (protecting the clear product box 2..22).
    const addProtectedToPositives = (rows: typeof samples) => rows.map((row) => {
      if (row.expected.kind !== 'mask' || ('expectEmpty' in row.expected && row.expected.expectEmpty)) return row;
      const prot = new Uint8Array(row.photo.width * row.photo.height);
      for (let y = 2; y < 22; y += 1) {
        for (let x = 2; x < 22; x += 1) {
          prot[y * row.photo.width + x] = 255;
        }
      }
      return {
        photo: row.photo,
        expected: { ...row.expected, protectedMask: prot },
      };
    });
    const guardedSamples = addProtectedToPositives(samples);
    const guardedHeldOut = addProtectedToPositives(heldOut);

    // Missing protectedMask on even ONE positive held-out row MUST still refuse.
    const oneMissingHeldOut = guardedHeldOut.map((row, idx) => (idx === 0 ? heldOut[0]! : row));
    const oneMissingRefused = await authorCapability({
      task: inkTask,
      samples: guardedSamples,
      heldOut: oneMissingHeldOut,
      author: async () => ({ source: VALID_BLUE_CORNER_SOURCE }),
      openSandbox,
    });
    expect(oneMissingRefused.status).toBe('refused');
    expect(oneMissingRefused.refusalReason).toBe('non-background-ink-requires-protected-or-reference-mask');

    const inkAuth = await authorCapability({
      task: inkTask,
      samples: guardedSamples,
      heldOut: guardedHeldOut,
      author: async () => ({ source: VALID_BLUE_CORNER_SOURCE }),
      openSandbox,
    });
    expect(inkAuth.status).toBe('proven');
    expect(inkAuth.proof.boxTargetMode).toBe('non-background-ink');
    expect(inkAuth.proof.taskDigest).not.toBe(fullAuth.proof.taskDigest);

    const verifiedSame = await verifyCapabilityProof(
      inkAuth.saved!,
      { samples: guardedSamples, heldOut: guardedHeldOut },
      inkTask,
      { openSandbox },
    );
    expect(verifiedSame.valid).toBe(true);

    // Verifying a non-background-ink proof against a default full-box task MUST fail with task-digest-mismatch.
    const verifiedMismatch = await verifyCapabilityProof(
      inkAuth.saved!,
      { samples: guardedSamples, heldOut: guardedHeldOut },
      task,
      { openSandbox },
    );
    expect(verifiedMismatch.status).toBe('stale');
    expect(verifiedMismatch.valid).toBe(false);
    expect(verifiedMismatch.reasons).toContain('task-digest-mismatch');
  });

  it('refuses measure tasks with disjoint sample bands when held-out lacks the minority band (held-out-missing-minority-band)', async () => {
    const openSandbox = createVmSandboxFactory();
    const makeTone = (id: string, layout: number, val: number): CapabilityNamedPhoto => {
      const rgba = new Uint8Array(32 * 32 * 4).fill(val);
      for (let y = 0; y < 32; y += 1) {
        for (let x = 0; x < 32; x += 1) {
          const hit = (layout === 0 && x < 16)
            || (layout === 1 && y < 16)
            || (layout === 2 && ((x + y) % 8) < 4)
            || (layout === 3 && x > 12 && y > 12)
            || (layout === 4 && ((x * 2 + y) % 10) < 5)
            || (layout === 5 && ((x + y * 3) % 9) < 4);
          if (hit) {
            const p = (y * 32 + x) * 4;
            rgba[p] = Math.max(0, val - 30);
            rgba[p + 1] = Math.max(0, val - 30);
            rgba[p + 2] = Math.max(0, val - 30);
          }
        }
      }
      return { id, width: 32, height: 32, rgba };
    };

    const measTask = {
      kind: 'measure' as const,
      sentence: 'Measure average brightness to distinguish minority dark frames from bright frames.',
      measurementSpec: { count: 1, min: 0, max: 255 },
    };
    const measSource = `
function run(photo, std) {
  const out = std.f64(1);
  let sum = 0;
  const n = photo.width * photo.height;
  for (let i = 0; i < n; i++) { sum += photo.rgba[i * 4]; }
  out[0] = sum / n;
  return out;
}
`.trim();

    // Samples have 2 disjoint bands: 1 minority dark [0..80] and 2 majority bright [180..255].
    const samples = [
      { photo: makeTone('s-dark', 0, 50), expected: { kind: 'measure' as const, min: [0], max: [80] } },
      { photo: makeTone('s-bright-1', 1, 220), expected: { kind: 'measure' as const, min: [180], max: [255] } },
      { photo: makeTone('s-bright-2', 2, 230), expected: { kind: 'measure' as const, min: [180], max: [255] } },
    ];
    // Held-out has ONLY majority bright frames -> MUST refuse with held-out-missing-minority-band before attempt 1!
    const heldOutMissingMinority = [
      { photo: makeTone('h-b1', 3, 215), expected: { kind: 'measure' as const, min: [180], max: [255] } },
      { photo: makeTone('h-b2', 4, 225), expected: { kind: 'measure' as const, min: [180], max: [255] } },
      { photo: makeTone('h-b3', 5, 235), expected: { kind: 'measure' as const, min: [180], max: [255] } },
    ];

    let authorCalls = 0;
    const refused = await authorCapability({
      task: measTask,
      samples,
      heldOut: heldOutMissingMinority,
      openSandbox,
      author: async () => {
        authorCalls += 1;
        return { source: measSource };
      },
    });
    expect(refused.status).toBe('refused');
    expect(refused.refusalReason).toBe('held-out-missing-minority-band');
    expect(authorCalls).toBe(0);

    // Widening one bright held-out row to [0, 255] (spanning both bands) or [0, 120] (extending outside
    // the minority band [0, 80]) MUST NOT satisfy the minority-band witness rule in authoring or verification.
    const heldOutBroadSpan = [
      { photo: makeTone('h-b1', 3, 215), expected: { kind: 'measure' as const, min: [0], max: [255] } },
      { photo: makeTone('h-b2', 4, 225), expected: { kind: 'measure' as const, min: [180], max: [255] } },
      { photo: makeTone('h-b3', 5, 235), expected: { kind: 'measure' as const, min: [180], max: [255] } },
    ];
    let broadAuthorCalls = 0;
    const broadRefused = await authorCapability({
      task: measTask,
      samples,
      heldOut: heldOutBroadSpan,
      openSandbox,
      author: async () => {
        broadAuthorCalls += 1;
        return { source: measSource };
      },
    });
    expect(broadRefused.status).toBe('refused');
    expect(broadRefused.refusalReason).toBe('held-out-missing-minority-band');
    expect(broadAuthorCalls).toBe(0);

    const heldOutOverhanging = [
      { photo: makeTone('h-b1', 3, 70), expected: { kind: 'measure' as const, min: [0], max: [120] } },
      { photo: makeTone('h-b2', 4, 225), expected: { kind: 'measure' as const, min: [180], max: [255] } },
      { photo: makeTone('h-b3', 5, 235), expected: { kind: 'measure' as const, min: [180], max: [255] } },
    ];
    const overhangRefused = await authorCapability({
      task: measTask,
      samples,
      heldOut: heldOutOverhanging,
      openSandbox,
      author: async () => ({ source: measSource }),
    });
    expect(overhangRefused.status).toBe('refused');
    expect(overhangRefused.refusalReason).toBe('held-out-missing-minority-band');

    // Adding 1 distinct held-out photo whose expected range lies wholly inside the minority dark band proves!
    const heldOutWithMinority = [
      { photo: makeTone('h-dark', 3, 55), expected: { kind: 'measure' as const, min: [0], max: [80] } },
      { photo: makeTone('h-b2', 4, 225), expected: { kind: 'measure' as const, min: [180], max: [255] } },
      { photo: makeTone('h-b3', 5, 235), expected: { kind: 'measure' as const, min: [180], max: [255] } },
    ];
    const proven = await authorCapability({
      task: measTask,
      samples,
      heldOut: heldOutWithMinority,
      openSandbox,
      author: async () => ({ source: measSource }),
    });
    expect(proven.status).toBe('proven');
    const verified = await verifyCapabilityProof(proven.saved!, { samples, heldOut: heldOutWithMinority }, measTask, { openSandbox });
    expect(verified.valid).toBe(true);

    // Verification MUST also refuse a broad-range [0, 255] held-out split with insufficient-held-out.
    const verifiedBroad = await verifyCapabilityProof(proven.saved!, { samples, heldOut: heldOutBroadSpan }, measTask, { openSandbox });
    expect(verifiedBroad.status).toBe('stale');
    expect(verifiedBroad.valid).toBe(false);
    expect(verifiedBroad.reasons).toContain('insufficient-held-out');
  });
});
