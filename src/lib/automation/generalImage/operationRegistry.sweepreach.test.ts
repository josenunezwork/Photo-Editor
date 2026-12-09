import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY } from './layerProgramCopy';
import { GENERAL_IMAGE_LAYER_OPERATIONS, parseGeneralImageOperationScene, type GeneralImageOperationScene } from './operationRegistry';

const scene = (extra: Partial<GeneralImageOperationScene>): GeneralImageOperationScene => ({
  native: { width: 640, height: 480 }, working: { width: 640, height: 480 }, backdrop: 'uncertain',
  subject: { x: 200, y: 100, width: 200, height: 260 }, tilt: null, corners: [], logoReference: false, upscale: false, ...extra,
});

describe('studio-shadow wording and mid-tone sweep gate', () => {
  it('describes a plain (not only light) backdrop without growing the plan prompt', () => {
    const { description } = GENERAL_IMAGE_LAYER_OPERATIONS['studio-shadow'];
    expect(description).toContain('on a plain studio backdrop.');
    expect(description).not.toContain('light studio backdrop');
    // Main's description was 300 characters; the one-word swap keeps it there.
    expect(description).toHaveLength(300);
    expect(GENERAL_IMAGE_LAYER_PROGRAM_COPY.studioShadowBaseUnavailable).not.toMatch(/light backdrop/u);
  });

  it('offers studio-shadow on a measured mid-tone sweep and nothing else that needs a framing matte', () => {
    const midTone = scene({ midToneSweep: true });
    expect(GENERAL_IMAGE_LAYER_OPERATIONS['studio-shadow'].available(midTone)).toBe(true);
    expect(GENERAL_IMAGE_LAYER_OPERATIONS['studio-shadow'].available(scene({}))).toBe(false);
    const plainMidTone = scene({ backdrop: 'plain', midToneSweep: true });
    expect(GENERAL_IMAGE_LAYER_OPERATIONS.frame.available(plainMidTone)).toBe(false);
    expect(GENERAL_IMAGE_LAYER_OPERATIONS['replace-background'].available(plainMidTone)).toBe(false);
    expect(GENERAL_IMAGE_LAYER_OPERATIONS.frame.available(scene({ backdrop: 'plain' }))).toBe(true);
  });

  it('parses the flag only as true, on an opaque scene with a subject', () => {
    const wire = (extra: Record<string, unknown>) => JSON.parse(JSON.stringify({ ...scene({}), ...extra }));
    expect(parseGeneralImageOperationScene(wire({ midToneSweep: true }))?.midToneSweep).toBe(true);
    expect(parseGeneralImageOperationScene(wire({ backdrop: 'plain', midToneSweep: true }))?.midToneSweep).toBe(true);
    expect(parseGeneralImageOperationScene(wire({}))).not.toHaveProperty('midToneSweep');
    expect(parseGeneralImageOperationScene(wire({ midToneSweep: false }))).toBeNull();
    expect(parseGeneralImageOperationScene(wire({ backdrop: 'transparent', midToneSweep: true }))).toBeNull();
    expect(parseGeneralImageOperationScene(wire({ subject: null, midToneSweep: true }))).toBeNull();
  });
});
