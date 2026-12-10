import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_LAYER_OPERATIONS, parseGeneralImageOperationScene } from './operationRegistry';
import { measureGeneralImageOperationScene, midToneSweepAdmissions } from './operationSceneFacts';

type Rgb = readonly [number, number, number];
type Floor = (x: number, y: number, width: number, height: number) => Rgb;

/**
 * A sweep with a camera vignette: light falls off multiplicatively with radius so the brightest channel loses
 * `levels` at the corners (about 28 is a common studio falloff), plus fine sensor noise.
 */
const sweep = (rgb: Rgb, levels = 0): Floor => (x, y, width, height) => {
  const noise = levels ? ((x * 7919 + y * 104729) % 7) - 3 : 0;
  const gain = 1 - levels / Math.max(...rgb) * Math.hypot(x - width / 2, y - height / 2) / Math.hypot(width / 2, height / 2);
  return [rgb[0] * gain + noise, rgb[1] * gain + noise, rgb[2] * gain + noise];
};

/** A two-colour box product standing on the floor. */
function productPhoto(width: number, height: number, floor: Floor) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = x / width, v = y / height;
    const rgb = u > 0.36 && u < 0.64 && v > 0.22 && v < 0.78 ? (v < 0.32 ? [200, 40, 40] : [40, 60, 120]) : floor(x, y, width, height);
    data.set([Math.round(rgb[0]!), Math.round(rgb[1]!), Math.round(rgb[2]!), 255], (y * width + x) * 4);
  }
  return data;
}

function measure(floor: Floor, width = 640, height = 480) {
  const data = productPhoto(width, height, floor);
  return measureGeneralImageOperationScene({ width, height, rgbaBase64: Buffer.from(data).toString('base64') }, { width, height })!.scene;
}

const offered = (scene: ReturnType<typeof measure>) => GENERAL_IMAGE_LAYER_OPERATIONS['studio-shadow'].available(scene);

describe('studio-shadow offer on mid-tone and tinted sweeps', () => {
  it.each([
    ['flat grey #808080', sweep([0x80, 0x80, 0x80])],
    ['flat beige #e6d2aa', sweep([0xe6, 0xd2, 0xaa])],
  ] as const)('%s already reads plain on main and is offered without the mid-tone test', (_name, floor) => {
    const before = midToneSweepAdmissions.reached;
    const scene = measure(floor);
    expect(scene.backdrop).toBe('plain');
    expect(scene.midToneSweep).toBeUndefined();
    expect(offered(scene)).toBe(true);
    expect(midToneSweepAdmissions.reached).toBe(before);
  });

  it('vignetted beige #e6d2aa now reads plain through the warm-paper cutout and is offered without the mid-tone test', () => {
    // plainBackgroundCutout's warm-paper fallback admits beige paper the default sweep field refuses, so the
    // classical route holds the matte and every plain-backdrop operation is offered (mtc-beige).
    const before = midToneSweepAdmissions.reached;
    const scene = measure(sweep([0xe6, 0xd2, 0xaa], 28));
    expect(scene.backdrop).toBe('plain');
    expect(scene.midToneSweep).toBeUndefined();
    expect(scene.subject).not.toBeNull();
    expect(offered(scene)).toBe(true);
    expect(GENERAL_IMAGE_LAYER_OPERATIONS.frame.available(scene)).toBe(true);
    expect(midToneSweepAdmissions.reached).toBe(before);
  });

  it.each([
    ['vignetted grey #808080', sweep([0x80, 0x80, 0x80], 28)],
  ] as const)('%s is not offered on main and is now offered through the mid-tone sweep test', (_name, floor) => {
    const { reached, admitted } = midToneSweepAdmissions;
    const scene = measure(floor);
    expect(scene.midToneSweep).toBe(true);
    expect(scene.subject).not.toBeNull();
    expect(offered(scene)).toBe(true);
    expect(midToneSweepAdmissions.reached).toBe(reached + 1);
    expect(midToneSweepAdmissions.admitted).toBe(admitted + 1);
    // Only the studio-shadow gate reads the flag: frame and replace-background stay unoffered.
    expect(GENERAL_IMAGE_LAYER_OPERATIONS.frame.available(scene)).toBe(false);
    expect(GENERAL_IMAGE_LAYER_OPERATIONS['replace-background'].available(scene)).toBe(false);
    expect(parseGeneralImageOperationScene(JSON.parse(JSON.stringify(scene)))).toEqual(scene);
  });

  const refused: [string, Floor][] = [
    ['wood planks', (x, y) => {
      const grain = Math.round(24 * Math.sin(x * 0.45 + 3 * Math.sin(y * 0.11)));
      const seam = y % 22 < 2 ? -70 : 0;
      return [176 + grain + seam, 124 + grain + seam, 82 + Math.round(grain * 0.6) + seam];
    }],
    ['flat wood with dark grain lines', (x, y) => ((x + Math.round(4 * Math.sin(y * 0.2))) % 9 === 0 ? [110, 70, 40] : [178, 128, 86])],
    ['terracotta tile with grout', (x, y) => (x % 36 < 3 || y % 36 < 3 ? [225, 220, 210] : [190, 96, 64])],
    ['grey stone tile with thin grout', (x, y) => (x % 30 < 2 || y % 30 < 2 ? [70, 70, 72] : [150, 150, 148])],
    ['vignetted stone with veins', (x, y, width, height) => {
      const vein = Math.abs(Math.sin(x * 0.05 + y * 0.03 + 2 * Math.sin(y * 0.02))) < 0.04 ? -40 : 0;
      return sweep([160, 158, 152], 28)(x, y, width, height).map(v => v + vein) as unknown as Rgb;
    }],
    ['busy room', (x, y, width, height) => {
      if (y < height * 0.6) {
        if (x > width * 0.05 && x < width * 0.25 && y > height * 0.1 && y < height * 0.4) return [90, 120, 160];
        if (x > width * 0.72 && x < width * 0.95 && y > height * 0.2) return [120, 80, 50];
        return [200 - (y % 40 < 2 ? 50 : 0), 190, 170];
      }
      return [150 + ((x * 13 + y * 7) % 23) - 11, 110, 80 + (x % 50 < 3 ? -40 : 0)];
    }],
    ['dark vignetted sweep #5a5a5a', sweep([0x5a, 0x5a, 0x5a], 28)],
  ];
  it.each(refused)('does not offer the shadow on %s', (_name, floor) => {
    const admitted = midToneSweepAdmissions.admitted;
    const scene = measure(floor);
    expect(scene.midToneSweep).toBeUndefined();
    expect(offered(scene)).toBe(false);
    expect(midToneSweepAdmissions.admitted).toBe(admitted);
  });

  it('runs the mid-tone test on textured scenes (the refusals above are measured, not skipped)', () => {
    const reached = midToneSweepAdmissions.reached;
    measure(refused[0]![1]);
    measure(refused[5]![1]);
    expect(midToneSweepAdmissions.reached).toBeGreaterThan(reached);
  });

  it.each([
    ['flat near-white #f5f5f5', sweep([245, 245, 245]), 640, 480],
    ['vignetted near-white', sweep([245, 245, 245], 28), 768, 768],
    ['vignetted warm white', sweep([240, 236, 228], 28), 640, 480],
  ] as const)('%s is never admitted by the mid-tone test (the default estimator takes its border), so its scene is main\'s', (_name, floor, width, height) => {
    const admitted = midToneSweepAdmissions.admitted;
    const scene = measure(floor, width, height);
    expect(scene.backdrop).toBe('plain');
    expect(scene.midToneSweep).toBeUndefined();
    expect(midToneSweepAdmissions.admitted).toBe(admitted);
  });
});
