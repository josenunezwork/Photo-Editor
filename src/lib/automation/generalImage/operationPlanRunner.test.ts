import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { describe, expect, it } from 'vitest';
import { allDevOperationTestScene, operationTestPhoto } from './operationTestFixtures';
import { generalImageOperationPlanSchema, generalImageOperationPlanAllowed, GENERAL_IMAGE_MAX_OPERATIONS,
  GENERAL_IMAGE_OPERATIONS, parseGeneralImageOperationPlanReply, type GeneralImageOperation } from './operationRegistry';
import { executeGeneralImageOperationPlan, renderRetainedOperationRaster } from './operationPlanRunner';
import { checkedGeneralImageRemovalPatch, generalImageRemovalWindow, refineGeneralImageRemovalMask } from './operationRemoval';
import { measureGeneralImageOperationScene } from './operationSceneFacts';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import { planGeneralImageFrame, renderGeneralImageFrame } from './framingRaster';

const frame = { kind: 'frame', parameters: { width: 280, height: 280, square: true, margin: 0.1, marginPixels: 0 } } as const;
const background = { kind: 'replace-background', parameters: { mode: 'solid', red: 240, green: 231, blue: 210 } } as const;
const remove = { kind: 'remove-corner-mark', parameters: { corner: 'bottom-right' } } as const;
const plan = (...operations: GeneralImageOperation[]) => ({ kind: 'operation-plan' as const, operations });

describe('measured image operations', () => {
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
    const logo = encodeGeneralImagePixels(4, 2, Uint8Array.of(0, 0, 0, 0, 200, 0, 50, 255, 200, 0, 50, 255, 0, 0, 0, 0,
      0, 0, 0, 0, 200, 0, 50, 255, 200, 0, 50, 255, 0, 0, 0, 0))!;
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
    expect(() => renderRetainedOperationRaster(contaminated, result.frame.operationRaster!)).toThrow();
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
});
