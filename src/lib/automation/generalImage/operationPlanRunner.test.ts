import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { allDevOperationTestScene, operationTestPhoto } from './operationTestFixtures';
import { generalImageOperationPlanSchema, generalImageOperationPlanAllowed, GENERAL_IMAGE_MAX_OPERATIONS,
  GENERAL_IMAGE_OPERATIONS, parseGeneralImageOperationPlanReply, type GeneralImageOperation } from './operationRegistry';
import { applyNativeRetainedAdjustment, applyRetainedMaskedPatch, executeGeneralImageOperationPlan, nativeRetainedAdjustmentMask, renderRetainedOperationRaster } from './operationPlanRunner';
import { checkedGeneralImageRemovalPatch, generalImageRemovalWindow, refineGeneralImageRemovalMask, resolveGeneralImageRemovalMask } from './operationRemoval';
import { measureGeneralImageOperationScene } from './operationSceneFacts';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import { planGeneralImageFrame, renderGeneralImageFrame } from './framingRaster';
import { buildTier0SceneModel } from './sceneModelBuilder';

const frame = { kind: 'frame', parameters: { width: 280, height: 280, square: true, margin: 0.1, marginPixels: 0 } } as const;
const background = { kind: 'replace-background', parameters: { mode: 'solid', red: 240, green: 231, blue: 210 } } as const;
const remove = { kind: 'remove-corner-mark', parameters: { corner: 'bottom-right' } } as const;
const plan = (...operations: GeneralImageOperation[]) => ({ kind: 'operation-plan' as const, operations });

describe('measured image operations', () => {
  it('keeps native Keep of spatial adjustments byte-identical to main when native is larger than working', () => {
    const maskSize = { width: 40, height: 30 };
    const mask = Uint8Array.from({ length: maskSize.width * maskSize.height }, (_, i) => (i % maskSize.width) * 6 % 256);
    const native = { width: 80, height: 60, data: new Uint8Array(80 * 60 * 4) };
    for (let i = 0; i < native.width * native.height; i++) {
      const x = i % native.width;
      native.data.set([x >= 40 ? 220 : 30, (x * 7 + i) % 256, 90, 255], i * 4);
    }
    const nodes = [
      { type: 'gaussian-blur', params: { stdDevX: 8, stdDevY: 30 } },
      { type: 'unsharp-mask', params: { stdDev: 6, scale: 1.2 } },
      { type: 'sharpen', params: { stdDev: 2, scale: 1 } },
      { type: 'clarity', params: { radius: 32, amount: 0.8 } },
    ] as const;
    const digests: Record<string, string> = {};
    for (const [index, node] of nodes.entries()) {
      const hash = createHash('sha256');
      for (const roi of [undefined, { x: 6, y: 4, width: 24, height: 20 }]) {
        const step = { id: `s${index}`, name: node.type, node, maskSize, mask, ...(roi ? { roi } : {}) };
        hash.update(applyNativeRetainedAdjustment(native, step, nativeRetainedAdjustmentMask(step, native)).data);
      }
      digests[node.type] = hash.digest('hex');
    }
    // Keep stays on the node's native-pixel radii. unsharp-mask and sharpen: recorded on main at 869f02fbc2.
    // gaussian-blur (stdDevY 30 passes the old 24 px cap) and clarity (now the WebGL clarity) moved on purpose
    // in tl10-clarityparity and were recorded there; layerProgramAdjustments.clarityParity.test.ts proves them.
    expect(digests).toStrictEqual({
      'gaussian-blur': 'cd1f91aa67b0aabb1d684c9ead54dd5760b76928355644bd0c2e602ce7bd56d1',
      'unsharp-mask': '1994e90fc1d190d9d8e5149d1ffcb26198d405a9294e0b1e70b9d0be1504bd1a',
      sharpen: '05179a97072dd44d4e5c0a9435529c225d82b7171391504ebe7687baead2abb5',
      clarity: 'df6f35150f7c0800db8650ef4db26866da4a801db36461d6e51e0bb898db2387',
    });
  });

  it('preserves same-grid adjustment bytes and clamps guided growth to both native write scopes', () => {
    const maskSize = { width: 32, height: 24 };
    const mask = Uint8Array.from({ length: maskSize.width * maskSize.height }, (_, i) => i % maskSize.width >= 8 ? 255 : 0);
    const step = { id: 'lift', name: 'Lift', node: { type: 'exposure', params: { exposure: 1 } }, maskSize, mask } as const;
    const makeRaster = (width: number, height: number, edge: number) => {
      const data = new Uint8Array(width * height * 4);
      for (let i = 0; i < width * height; i++) {
        const v = i % width >= edge ? 48 : 142;
        data.set([v, v, v, 255], i * 4);
      }
      return { width, height, data };
    };
    const preview = makeRaster(32, 24, 8);
    expect(nativeRetainedAdjustmentMask(step, preview)).toBe(mask);
    expect(renderRetainedOperationRaster(preview, { steps: [], tone: [], programSteps: [{ kind: 'adjust', adjustment: step }] }).data)
      .toEqual(applyNativeRetainedAdjustment(preview, step, mask).data);

    const source = makeRaster(128, 96, 30);
    const permission = new Uint8Array(128 * 96).fill(255);
    const limit = permission.slice();
    const permissionEdge = 20 * 128 + 30, limitEdge = 21 * 128 + 30;
    const permissionInterior = 20 * 128 + 38, limitInterior = 21 * 128 + 38;
    permission[permissionEdge] = permission[permissionInterior] = 0;
    limit[limitEdge] = limit[limitInterior] = 0;
    const open = nativeRetainedAdjustmentMask(step, source);
    const wideNeighbour = nativeRetainedAdjustmentMask(step, makeRaster(128, 96, 25));
    expect(wideNeighbour[20 * 128 + 28]).toBeGreaterThan(0);
    expect(wideNeighbour[20 * 128 + 27]).toBe(0);
    const cropped = nativeRetainedAdjustmentMask({ ...step, roi: { x: 8, y: 0, width: 24, height: 24 } }, source);
    expect(cropped[permissionEdge]).toBe(0);
    expect(cropped[permissionInterior]).toBeGreaterThan(0);
    const bounded = { ...step, nativeWriteLimit: () => limit };
    const allowed = nativeRetainedAdjustmentMask(bounded, source, permission);
    const kept = applyNativeRetainedAdjustment(source, bounded, allowed);
    for (const i of [permissionEdge, limitEdge, permissionInterior, limitInterior]) {
      expect(open[i]).toBeGreaterThan(0);
      expect(allowed[i]).toBe(0);
      expect(kept.data.subarray(i * 4, i * 4 + 4)).toEqual(source.data.subarray(i * 4, i * 4 + 4));
    }
    expect(kept.data[(22 * 128 + 30) * 4]).toBeGreaterThan(48);
  });

  it('smooths the inside of native patch and adjustment mask edges without writing the exterior or protected pixels', () => {
    const size = { width: 201, height: 203 };
    const sourceSize = { width: 50, height: 50 };
    const data = new Uint8Array(size.width * size.height * 4);
    const mask = new Uint8Array(sourceSize.width * sourceSize.height);
    const patch = new Uint8Array(mask.length * 4);
    data.fill(255);
    patch.fill(0);
    for (let y = 0; y < sourceSize.height; y++) {
      mask.fill(255, y * sourceSize.width + 25, (y + 1) * sourceSize.width);
      for (let x = 0; x < sourceSize.width; x++) patch[(y * sourceSize.width + x) * 4 + 3] = 255;
    }
    const protectedIndex = 100 * size.width + 100;
    const allowed = new Uint8Array(size.width * size.height).fill(255);
    allowed[protectedIndex] = 0;
    data[protectedIndex * 4 + 3] = 93;
    const out = applyRetainedMaskedPatch({ ...size, data }, {
      sourceSize, patch: { ...sourceSize, data: patch }, mask, detail: 'none', featherPx: 0,
      nativeWriteLimit: () => allowed, preserveAlpha: true,
    });
    const adjustment = nativeRetainedAdjustmentMask({
      id: 'tone', name: 'Tone', node: { type: 'exposure', params: { exposure: 1 } },
      maskSize: sourceSize, mask, nativeWriteLimit: () => allowed,
    }, { ...size, data });
    expect(adjustment[100]).toBeGreaterThan(0);
    expect(adjustment[100]).toBeLessThan(adjustment[101]!);
    expect(adjustment[101]).toBeLessThan(255);
    expect(out.data[100 * 4]).toBeLessThan(255);
    expect(out.data[100 * 4]).toBeGreaterThan(out.data[101 * 4]!);
    expect(out.data[101 * 4]).toBeGreaterThan(0);
    let exteriorChanges = 0;
    let alphaChanges = 0;
    for (let i = 0; i < adjustment.length; i++) {
      if ((i % size.width < 100 || i === protectedIndex)
        && (adjustment[i] !== 0 || out.data[i * 4] !== data[i * 4])) exteriorChanges++;
      if (out.data[i * 4 + 3] !== data[i * 4 + 3]) alphaChanges++;
    }
    expect([exteriorChanges, alphaChanges]).toEqual([0, 0]);
  });

  it('shares the schema and parser boundary for every declared parameter and the plan limit', () => {
    const schema = generalImageOperationPlanSchema({ ...allDevOperationTestScene, markRemoval: true, logoReference: false });
    const branch = schema.properties.proposal.anyOf[1]!;
    expect(branch.properties).toHaveProperty('operations.maxItems', GENERAL_IMAGE_MAX_OPERATIONS);
    const scene = { ...allDevOperationTestScene, markRemoval: true as const, logoReference: false };
    expect(branch.properties).toHaveProperty('operations.items.anyOf', Object.entries(GENERAL_IMAGE_OPERATIONS)
      .filter(([, operation]) => operation.available(scene)).map(([kind, operation]) => ({
      type: 'object', required: ['kind', 'parameters'], additionalProperties: false,
      properties: {
        kind: { type: 'string', enum: [kind] },
        parameters: { type: 'object', properties: operation.parameters, required: Object.keys(operation.parameters), additionalProperties: false },
      },
    })));
    expect(parseGeneralImageOperationPlanReply(plan(...Array.from({ length: GENERAL_IMAGE_MAX_OPERATIONS + 1 }, () => frame)))).toBeNull();
    expect(parseGeneralImageOperationPlanReply(plan({ ...background, parameters: { ...background.parameters, red: 256 } }))).toBeNull();
    expect(parseGeneralImageOperationPlanReply({ kind: 'operation-plan', operations: [{ ...remove, parameters: { ...remove.parameters, command: 'run' } }] })).toBeNull();
    expect(generalImageOperationPlanAllowed(plan(remove, frame), { ...allDevOperationTestScene, backdrop: 'uncertain' })).toBe(false);
    expect(generalImageOperationPlanAllowed(plan(frame, remove), allDevOperationTestScene)).toBe(false);
  });

  it('removes a detached mark before centering and replacing the background', () => {
    const pixels = operationTestPhoto(true);
    const facts = measureGeneralImageOperationScene(pixels, pixels)!;
    expect(facts.scene).toMatchObject({ backdrop: 'plain', corners: ['bottom-right'] });
    expect(executeGeneralImageOperationPlan(plan(frame, background), facts)).toBeNull();
    const result = executeGeneralImageOperationPlan(plan(remove, frame, background), facts)!;
    expect(result.pixels).toMatchObject({ width: 280, height: 280 });
    expect(result.measured).toEqual(expect.arrayContaining([...GENERAL_IMAGE_OPERATIONS.frame.measurements,
      ...GENERAL_IMAGE_OPERATIONS['remove-corner-mark'].measurements, ...GENERAL_IMAGE_OPERATIONS['replace-background'].measurements]));
    expect(decodeGeneralImagePixels(result.pixels)?.slice(0, 4)).toEqual(Uint8Array.of(240, 231, 210, 255));
    expect(renderRetainedOperationRaster(facts.source, result.frame.operationRaster!).data).toEqual(decodeGeneralImagePixels(result.pixels));
  });

  it('replaces the backdrop with an intact detached graphic inside the retained frame', () => {
    const pixels = operationTestPhoto(true);
    const facts = measureGeneralImageOperationScene(pixels, pixels)!;
    const result = executeGeneralImageOperationPlan(plan(background), facts)!;
    const output = decodeGeneralImagePixels(result.pixels)!;
    const mark = (274 * pixels.width + 251) * 4;
    expect(output.slice(mark, mark + 4)).toEqual(Uint8Array.of(18, 56, 143, 255));
  });

  it.each(['remove-corner-mark', 'replace-logo'] as const)('changes only the measured corner with %s', kind => {
    const source = operationTestPhoto(true);
    const artwork = new Uint8Array(8 * 2 * 4);
    for (let y = 0; y < 2; y++) for (let x = 1; x <= 6; x++) artwork.set([200, 0, 50, 255], (y * 8 + x) * 4);
    const logo = encodeGeneralImagePixels(8, 2, artwork)!;
    const facts = measureGeneralImageOperationScene(source, source, logo)!;
    const result = executeGeneralImageOperationPlan(plan({ kind, parameters: { corner: 'bottom-right' } }), facts)!;
    expect(result.measured).toEqual(GENERAL_IMAGE_OPERATIONS[kind].measurements);
    const output = decodeGeneralImagePixels(result.pixels)!;
    const { x, y, width, height } = facts.corners.get('bottom-right')!.box;
    for (let row = 0; row < source.height; row++) for (let col = 0; col < source.width; col++) {
      if (col >= x && col < x + width && row >= y && row < y + height) continue;
      const i = (row * source.width + col) * 4;
      for (let channel = 0; channel < 4; channel++) {
        if (output[i + channel] !== facts.source.data[i + channel]) throw new Error('Pixels escaped the corner footprint.');
      }
    }
    const center = ((y + Math.floor(height / 2)) * source.width + x + Math.floor(width / 2)) * 4;
    expect(output.slice(center, center + 4)).toEqual(kind === 'replace-logo' ? Uint8Array.of(200, 0, 50, 255) : Uint8Array.of(255, 255, 255, 255));
    const contaminated = { ...facts.source, data: facts.source.data.slice() };
    contaminated.data.set([0, 0, 0, 255], ((y - 1) * source.width + x) * 4);
    if (kind === 'remove-corner-mark') {
      expect(() => renderRetainedOperationRaster(contaminated, result.frame.operationRaster!)).toThrow();
    } else {
      const neighbour = ((y - 1) * source.width + x) * 4;
      expect(renderRetainedOperationRaster(contaminated, result.frame.operationRaster!).data.slice(neighbour, neighbour + 4))
        .toEqual(contaminated.data.slice(neighbour, neighbour + 4));
    }
  });

  it('admits a logo on a solid opaque matte and replaces the measured mark', () => {
    const source = operationTestPhoto(true);
    const data = new Uint8Array(16 * 8 * 4).fill(255);
    for (let y = 2; y < 6; y++) for (let x = 2; x < 14; x++) {
      data.set([180, 14, 28, 255], (y * 16 + x) * 4);
    }
    const logo = encodeGeneralImagePixels(16, 8, data)!;
    const facts = measureGeneralImageOperationScene(source, source, logo)!;
    expect(facts.scene.logoReference).toBe(true);
    expect(executeGeneralImageOperationPlan(plan({ kind: 'replace-logo', parameters: { corner: 'bottom-right' } }), facts)).not.toBeNull();
  });

  it('allows corner dust cleanup without treating a row of detached flecks as a logo slot', () => {
    const image = operationTestPhoto(false);
    const data = decodeGeneralImagePixels(image)!;
    for (let x = 248; x < image.width; x += 2) {
      data.set([233, 233, 233, 255], ((image.height - 1) * image.width + x) * 4);
    }
    const source = encodeGeneralImagePixels(image.width, image.height, data)!;
    const artwork = new Uint8Array(18 * 2 * 4);
    for (let i = 0; i < artwork.length; i += 4) artwork.set([180, 14, 28, 255], i);
    artwork[3] = 0;
    const logo = encodeGeneralImagePixels(18, 2, artwork)!;
    const facts = measureGeneralImageOperationScene(source, source, logo)!;
    expect(facts.replacement).not.toBeNull();
    expect(facts.corners.get('bottom-right')).toBeDefined();
    expect(facts.corners.get('bottom-right')?.mark).toBeUndefined();
    expect(executeGeneralImageOperationPlan(plan({ kind: 'replace-logo', parameters: { corner: 'bottom-right' } }), facts)).toBeNull();
    expect(executeGeneralImageOperationPlan(plan(remove), facts)).not.toBeNull();
    const scene = buildTier0SceneModel({ pixels: source, logo, nativeSize: source, documentRevision: 'dust-on-backdrop' })!;
    expect(scene.getReplacementLogo()).not.toBeNull();
    expect(scene.getCornerRepair('bottom-right')).not.toBeNull();
    expect(scene.getCornerRepair('bottom-right')?.mark).toBeUndefined();
  });

  it('admits a straightening result only when the residual tilt corrects the measured roll', () => {
    const source = operationTestPhoto(false);
    const size = { width: source.width, height: source.height };
    const crop = planGeneralImageFrame(size, size, { kind: 'crop', rotation: 6, centerX: 0.5, centerY: 0.5, zoom: 1 }, null)!;
    const rotated = encodeGeneralImagePixels(source.width, source.height,
      renderGeneralImageFrame({ ...source, data: decodeGeneralImagePixels(source)! }, source, crop, null))!;
    const facts = measureGeneralImageOperationScene(rotated, rotated)!;
    expect(facts.scene.tilt).toBeCloseTo(-6, 0);
    const result = executeGeneralImageOperationPlan(plan({ kind: 'straighten', parameters: { width: 280, height: 260 } }), facts);
    expect(result?.measured).toEqual(GENERAL_IMAGE_OPERATIONS.straighten.measurements);
    expect(result?.pixels).toMatchObject({ width: 280, height: 260 });
    expect(executeGeneralImageOperationPlan(plan({ kind: 'straighten', parameters: { width: 280, height: 260 } }), {
      ...facts, scene: { ...facts.scene, tilt: 6 },
    })).toBeNull();
  });

  it('keeps upright perspective scenes level during straighten+crop and validates residual tilt on the same axis', () => {
    const width = 360, height = 240;
    const rgba = new Uint8Array(width * height * 4);
    const slope = Math.tan(2.5 * Math.PI / 180);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const railTop = height * 0.25 + slope * (x - width / 2);
      const railBot = height * 0.75 + slope * (x - width / 2);
      let value = Math.floor(x / 45) % 2 ? 195 : 115;
      if (y < railTop) value = 245;
      else if (y > railBot) value = 35;
      const i = (y * width + x) * 4;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = value; rgba[i + 3] = 255;
    }
    const pixels = encodeGeneralImagePixels(width, height, rgba)!;
    const facts = measureGeneralImageOperationScene(pixels, { width, height })!;
    expect(facts.scene.tilt).toBe(0);
    expect(facts.tiltAxis).toBe('vertical');
    // Same-size 0-degree straighten is refused as a no-op, while cropping to target dimensions succeeds upright.
    expect(generalImageOperationPlanAllowed(plan({ kind: 'straighten', parameters: { width: 0, height: 0 } }), facts.scene)).toBe(false);
    const cropped = executeGeneralImageOperationPlan(plan({ kind: 'straighten', parameters: { width: 280, height: 210 } }), facts);
    expect(cropped?.pixels).toMatchObject({ width: 280, height: 210 });
    expect(cropped?.measured).toEqual(GENERAL_IMAGE_OPERATIONS.straighten.measurements);
    // Applying the receding horizontal angle (+2.5 deg) must fail same-axis vertical residual validation.
    expect(executeGeneralImageOperationPlan(plan({ kind: 'straighten', parameters: { width: 280, height: 210 } }), {
      ...facts, scene: { ...facts.scene, tilt: 2.5 },
    })).toBeNull();
  });

  it('keeps model tone endpoints within the editable node ranges', () => {
    const { exposureMilliEv, temperaturePermille, tintPermille, saturationPermille } = GENERAL_IMAGE_OPERATIONS['adjust-tone-colour'].parameters;
    for (const bound of ['minimum', 'maximum'] as const) {
      expect(mapCreativeAssignmentTreatmentV1({ kind: 'exposure', exposureMilliEv: exposureMilliEv[bound] }, 'exposure')).not.toBeNull();
      expect(mapCreativeAssignmentTreatmentV1({ kind: 'temperature', temperaturePermille: temperaturePermille[bound], tintPermille: tintPermille[bound] }, 'temperature')).not.toBeNull();
      expect(mapCreativeAssignmentTreatmentV1({ kind: 'vibrance', saturationPermille: saturationPermille[bound], vibrancePermille: 0 }, 'saturation')).not.toBeNull();
    }
  });

  it('checks tone direction and retains editable controls over unchanged source pixels', () => {
    const source = operationTestPhoto(false);
    const facts = measureGeneralImageOperationScene(source, source)!;
    const result = executeGeneralImageOperationPlan(plan({ kind: 'adjust-tone-colour',
      parameters: { exposureMilliEv: 420, temperaturePermille: 0, tintPermille: 0, saturationPermille: 0 } }), facts)!;
    const raster = result.frame.operationRaster!;
    expect(result.measured).toEqual(GENERAL_IMAGE_OPERATIONS['adjust-tone-colour'].measurements);
    expect(raster.tone).toEqual([{ kind: 'exposure', exposureMilliEv: 420 }]);
    expect(renderRetainedOperationRaster(facts.source, raster).data).toBe(facts.source.data);
    const offset = (120 * source.width + 120) * 4;
    expect(decodeGeneralImagePixels(result.pixels)![offset]).toBeGreaterThan(facts.source.data[offset]!);
  });

  it('expands a detached corner badge box across JPEG halo ringing and blends perimeter-matched studio backdrop', () => {
    const width = 320, height = 300;
    const base = decodeGeneralImagePixels(operationTestPhoto(true))!;
    // Replace the pure white studio background with a gentle vertical gradient (242..254) and add faint ringing (diff ~10)
    // right outside the badge footprint while keeping the product untouched.
    const gradient = (x: number, y: number) => Math.round(244 + 8 * (y / height) + 2 * (x / width));
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (base[i] === 255 && base[i + 1] === 255 && base[i + 2] === 255) {
        const g = gradient(x, y);
        base[i] = g;
        base[i + 1] = g;
        base[i + 2] = g;
      }
    }
    // Add 5px of JPEG ringing (value - 10) directly above the bottom-right badge (rows 262..266, cols 238..288).
    for (let y = 262; y <= 266; y++) for (let x = 238; x <= 288; x++) {
      const i = (y * width + x) * 4;
      base[i] = Math.max(0, base[i]! - 10);
      base[i + 1] = Math.max(0, base[i + 1]! - 10);
      base[i + 2] = Math.max(0, base[i + 2]! - 10);
    }
    const encoded = encodeGeneralImagePixels(width, height, base)!;
    const facts = measureGeneralImageOperationScene(encoded, encoded)!;
    const corner = facts.corners.get('bottom-right')!;
    expect(corner).toBeDefined();
    expect(corner.box.y).toBeLessThanOrEqual(262);
    const result = executeGeneralImageOperationPlan(plan(remove), facts)!;
    const output = decodeGeneralImagePixels(result.pixels)!;
    // Check repaired patch smoothly matches the local gradient instead of stamping a mismatched constant color.
    const sampleY = corner.box.y + Math.floor(corner.box.height / 2);
    const sampleX = corner.box.x + Math.floor(corner.box.width / 2);
    const expectedG = gradient(sampleX, sampleY);
    const outIdx = (sampleY * width + sampleX) * 4;
    expect(Math.abs(output[outIdx]! - expectedG)).toBeLessThanOrEqual(3);
    expect(renderRetainedOperationRaster(facts.source, result.frame.operationRaster!).data).toEqual(output);
  });

  it('refines a tight removal mask across uniform JPEG ringing and clipped colored strokes without crossing clean gaps', () => {
    const width = 240, height = 200;
    const uniform = new Uint8Array(width * height * 4).fill(255);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      uniform[i] = 60; uniform[i + 1] = 100; uniform[i + 2] = 74;
    }
    const window = generalImageRemovalWindow({ left: 3000, top: 3500, right: 6500, bottom: 6000 }, { width, height })!;
    // Place faint JPEG ringing (diff 9) 4px above and below the tight mask on the uniform green panel.
    for (let y = window.mask.y - 4; y < window.mask.y; y++) {
      for (let x = window.mask.x + 8; x < window.mask.x + window.mask.width - 8; x++) {
        const i = (y * window.crop.width + x) * 4;
        uniform[i] = 51; uniform[i + 1] = 91; uniform[i + 2] = 65;
      }
    }
    const cropUniform = { width: window.crop.width, height: window.crop.height, data: uniform.subarray(0, window.crop.width * window.crop.height * 4) };
    const expandedUniform = refineGeneralImageRemovalMask(cropUniform, window);
    expect(expandedUniform.y).toBeLessThanOrEqual(window.mask.y - 4);
    expect(expandedUniform.x).toBe(window.mask.x);

    // Place a clipped high-chroma red stroke crossing 6px past the right edge of the mask on a gray door,
    // plus an unrelated red object separated by a clean 20px gap that must NOT be absorbed.
    const door = new Uint8Array(window.crop.width * window.crop.height * 4).fill(255);
    for (let i = 0; i < door.length; i += 4) { door[i] = 180; door[i + 1] = 180; door[i + 2] = 180; }
    for (let y = window.mask.y + 8; y < window.mask.y + 22; y++) {
      for (let x = window.mask.x + window.mask.width - 10; x < window.mask.x + window.mask.width + 6; x++) {
        const i = (y * window.crop.width + x) * 4;
        door[i] = 210; door[i + 1] = 45; door[i + 2] = 55;
      }
      const farX = window.mask.x + window.mask.width + 26;
      if (farX < window.crop.width) {
        const j = (y * window.crop.width + farX) * 4;
        door[j] = 210; door[j + 1] = 45; door[j + 2] = 55;
      }
    }
    const expandedStroke = refineGeneralImageRemovalMask({ width: window.crop.width, height: window.crop.height, data: door }, window);
    expect(expandedStroke.x + expandedStroke.width).toBeGreaterThanOrEqual(window.mask.x + window.mask.width + 6);
    expect(expandedStroke.x + expandedStroke.width).toBeLessThan(window.mask.x + window.mask.width + 26);

    // A box flush against the right/bottom image edge must never shrink even when high-chroma pixels touch the edge.
    const edgeWindow = generalImageRemovalWindow({ left: 7800, top: 8200, right: 10_000, bottom: 10_000 }, { width, height })!;
    const edgeCrop = new Uint8Array(edgeWindow.crop.width * edgeWindow.crop.height * 4).fill(255);
    for (let y = edgeWindow.mask.y; y < edgeWindow.mask.y + edgeWindow.mask.height; y++) {
      for (let x = edgeWindow.mask.x; x < edgeWindow.mask.x + edgeWindow.mask.width; x++) {
        const i = (y * edgeWindow.crop.width + x) * 4;
        edgeCrop[i] = 200; edgeCrop[i + 1] = 30; edgeCrop[i + 2] = 40;
      }
    }
    const edgeRefined = refineGeneralImageRemovalMask({ width: edgeWindow.crop.width, height: edgeWindow.crop.height, data: edgeCrop }, edgeWindow);
    expect(edgeRefined.x).toBeLessThanOrEqual(edgeWindow.mask.x);
    expect(edgeRefined.y).toBeLessThanOrEqual(edgeWindow.mask.y);
    expect(edgeRefined.x + edgeRefined.width).toBeGreaterThanOrEqual(edgeWindow.mask.x + edgeWindow.mask.width);
    expect(edgeRefined.y + edgeRefined.height).toBeGreaterThanOrEqual(edgeWindow.mask.y + edgeWindow.mask.height);
  });

  it('applies multiple disjoint remove-mark patches in one atomic operation plan', () => {
    const source = operationTestPhoto(false);
    const facts = measureGeneralImageOperationScene(source, source)!;
    const native = { width: source.width, height: source.height };
    const op1 = { kind: 'remove-mark' as const, parameters: { left: 200, top: 200, right: 1600, bottom: 1200 } };
    const op2 = { kind: 'remove-mark' as const, parameters: { left: 7800, top: 8200, right: 9400, bottom: 9200 } };
    const makePatch = (parameters: typeof op1.parameters, fill: number) => {
      const win = generalImageRemovalWindow(parameters, native)!;
      const before = new Uint8Array(win.crop.width * win.crop.height * 4);
      for (let y = 0; y < win.crop.height; y++) {
        const srcOff = ((win.crop.y + y) * native.width + win.crop.x) * 4;
        before.set(facts.source.data.subarray(srcOff, srcOff + win.crop.width * 4), y * win.crop.width * 4);
      }
      const after = before.slice();
      for (let y = win.mask.y; y < win.mask.y + win.mask.height; y++) {
        for (let x = win.mask.x; x < win.mask.x + win.mask.width; x++) {
          const i = (y * win.crop.width + x) * 4;
          after[i] = fill; after[i + 1] = fill; after[i + 2] = fill;
        }
      }
      return checkedGeneralImageRemovalPatch(
        { width: win.crop.width, height: win.crop.height, data: before },
        { width: win.crop.width, height: win.crop.height, data: after },
        native,
        win,
        { method: 'clean-sample-fill', reason: 'uniform-surround' },
      )!;
    };
    const p1 = makePatch(op1.parameters, 240);
    const p2 = makePatch(op2.parameters, 232);
    const result = executeGeneralImageOperationPlan(plan(op1, op2), { ...facts, scene: { ...facts.scene, markRemoval: true } }, [p1, p2])!;
    expect(result.frame.operationRaster?.steps).toHaveLength(2);
    expect(result.frame.operationRaster?.steps.every(step => step.kind === 'mark')).toBe(true);
    expect(renderRetainedOperationRaster(facts.source, result.frame.operationRaster!).data).toEqual(decodeGeneralImagePixels(result.pixels));
  });

  it('tightens an opaque mark mask to the sticker component without shadow bloat and rejects edits outside the silhouette', () => {
    const width = 240, height = 200;
    const data = new Uint8Array(width * height * 4).fill(255);
    // Textured tan locker panel with a dark hinge on the right inside a loose planner box.
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const shade = 175 + ((x + y) % 5) * 3;
      data[i] = shade; data[i + 1] = shade - 18; data[i + 2] = shade - 42;
    }
    const window = generalImageRemovalWindow({ left: 2500, top: 2500, right: 6500, bottom: 7500 }, { width, height })!;
    const cw = window.crop.width, ch = window.crop.height;
    const cropData = new Uint8Array(cw * ch * 4);
    for (let y = 0; y < ch; y++) {
      const off = ((window.crop.y + y) * width + window.crop.x) * 4;
      cropData.set(data.subarray(off, off + cw * 4), y * cw * 4);
    }
    // Paint an opaque circular purple sticker inside the loose box, with dark printed text inside it,
    // plus an uncovered dark vertical hinge inside the right edge of the loose planner box.
    const cx = window.mask.x + Math.floor(window.mask.width * 0.42);
    const cy = window.mask.y + Math.floor(window.mask.height * 0.5);
    const rx = 20, ry = 18;
    for (let y = window.mask.y; y < window.mask.y + window.mask.height; y++) {
      for (let x = window.mask.x; x < window.mask.x + window.mask.width; x++) {
        const i = (y * cw + x) * 4;
        const norm = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
        if (norm <= 1) {
          const isText = Math.abs(y - cy) <= 3 && Math.abs(x - cx) <= 8;
          cropData[i] = isText ? 25 : 140;
          cropData[i + 1] = isText ? 28 : 35;
          cropData[i + 2] = isText ? 36 : 170;
        }
      }
    }
    const hingeX = window.mask.x + window.mask.width - 4;
    const hingeY = cy;
    for (let y = hingeY - 12; y <= hingeY + 12; y++) {
      for (let x = hingeX - 1; x <= hingeX + 1; x++) {
        const i = (y * cw + x) * 4;
        cropData[i] = 40; cropData[i + 1] = 35; cropData[i + 2] = 30;
      }
    }
    const crop = { width: cw, height: ch, data: cropData };
    // Opaque stickers must not trigger the 6-px translucent drop-shadow box bloat.
    const refined = refineGeneralImageRemovalMask(crop, window);
    expect(refined).toEqual(window.mask);

    const resolved = resolveGeneralImageRemovalMask(crop, window);
    expect(resolved.tightened).toBe(true);
    // Printed text inside the sticker is hole-filled into the mask, while the uncovered hinge stays outside.
    expect(resolved.pixels[cy * cw + cx]).toBe(255);
    expect(resolved.pixels[hingeY * cw + hingeX]).toBe(0);

    // Modifying a pixel inside the loose box but outside the tight silhouette must be rejected fail-closed.
    const badOutput = cropData.slice();
    const hingeIdx = (hingeY * cw + hingeX) * 4;
    badOutput[hingeIdx] = 175;
    expect(checkedGeneralImageRemovalPatch(crop, { width: cw, height: ch, data: badOutput },
      { width, height }, { crop: window.crop, mask: resolved.box }, { method: 'lama', reason: 'occluded-texture' }, resolved.pixels)).toBeNull();

    // Modifying only pixels inside the tight silhouette succeeds and leaves the hinge byte-identical.
    const goodOutput = cropData.slice();
    const centerIdx = (cy * cw + cx) * 4;
    goodOutput[centerIdx] = 175; goodOutput[centerIdx + 1] = 157; goodOutput[centerIdx + 2] = 133;
    const patch = checkedGeneralImageRemovalPatch(crop, { width: cw, height: ch, data: goodOutput },
      { width, height }, { crop: window.crop, mask: resolved.box }, { method: 'lama', reason: 'occluded-texture' }, resolved.pixels);
    expect(patch).not.toBeNull();
  });

  it('prevents product-leg perimeter streaks on flat corner backdrops and sweeps outer-edge and detached corner specks', () => {
    const width = 320, height = 300;
    const withBadge = decodeGeneralImagePixels(operationTestPhoto(true))!;
    // Add a localized antialiased dark locker-leg foot dip (diff 14) right above the corner badge top edge
    // plus faint gray specks (diff 12) at the bottom frame edge 10 px below the badge.
    for (let x = 248; x <= 254; x++) {
      const i = (263 * width + x) * 4;
      withBadge[i] = 241; withBadge[i + 1] = 241; withBadge[i + 2] = 241;
    }
    for (let y = height - 3; y < height; y++) {
      for (let x = 245; x < width; x += 2) {
        const i = (y * width + x) * 4;
        withBadge[i] = 243; withBadge[i + 1] = 243; withBadge[i + 2] = 243;
      }
    }
    const badgeFacts = measureGeneralImageOperationScene(encodeGeneralImagePixels(width, height, withBadge)!, { width, height })!;
    const corner = badgeFacts.corners.get('bottom-right')!;
    expect(corner).toBeDefined();
    expect(corner.box.y + corner.box.height).toBe(height);
    const badgeOut = decodeGeneralImagePixels(executeGeneralImageOperationPlan(plan(remove), badgeFacts)!.pixels)!;
    // Repaired flat white corner must have zero vertical streak under x=248..254 and zero bottom-edge specks.
    for (let y = corner.box.y; y < height; y++) {
      for (let x = corner.box.x; x < width; x++) {
        const i = (y * width + x) * 4;
        expect(badgeOut[i]).toBe(255);
        expect(badgeOut[i + 1]).toBe(255);
        expect(badgeOut[i + 2]).toBe(255);
      }
    }

    // Detached faint bottom-edge specks on a corner without any high-contrast logo are also detected and swept cleanly.
    const specksOnly = decodeGeneralImagePixels(operationTestPhoto(false))!;
    for (let y = height - 3; y < height; y++) {
      for (let x = 248; x < width; x += 2) {
        const i = (y * width + x) * 4;
        specksOnly[i] = 242; specksOnly[i + 1] = 242; specksOnly[i + 2] = 242;
      }
    }
    const speckFacts = measureGeneralImageOperationScene(encodeGeneralImagePixels(width, height, specksOnly)!, { width, height })!;
    expect(speckFacts.scene.corners).toEqual(['bottom-right']);
    const speckOut = decodeGeneralImagePixels(executeGeneralImageOperationPlan(plan(remove), speckFacts)!.pixels)!;
    for (let y = height - 3; y < height; y++) {
      for (let x = 248; x < width; x++) {
        const i = (y * width + x) * 4;
        expect(speckOut[i]).toBe(255);
      }
    }
    // Product pixels outside the corner remain byte-identical.
    const productOffset = (100 * width + 100) * 4;
    expect(speckOut.slice(productOffset, productOffset + 4)).toEqual(specksOnly.slice(productOffset, productOffset + 4));
  });
});
