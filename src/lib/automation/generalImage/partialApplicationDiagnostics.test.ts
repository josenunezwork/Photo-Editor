import { describe, expect, it } from 'vitest';
import {
  formatPartialApplicationCriticFeedback,
  formatPartialApplicationPlannerFeedback,
  measureGeneralImagePartialApplication,
  measurePartialApplicationDiagnostics,
} from './partialApplicationDiagnostics';
import { encodeGeneralImagePixels } from './pixels';

function createBuffer(
  width: number,
  height: number,
  fill: readonly [number, number, number, number],
): Uint8Array {
  const bytes = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    bytes[i * 4] = fill[0];
    bytes[i * 4 + 1] = fill[1];
    bytes[i * 4 + 2] = fill[2];
    bytes[i * 4 + 3] = fill[3];
  }
  return bytes;
}

function paintRect(
  bytes: Uint8Array,
  width: number,
  rect: { x: number; y: number; width: number; height: number },
  color: readonly [number, number, number, number],
): void {
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      const idx = (y * width + x) * 4;
      bytes[idx] = color[0];
      bytes[idx + 1] = color[1];
      bytes[idx + 2] = color[2];
      bytes[idx + 3] = color[3];
    }
  }
}

describe('partialApplicationDiagnostics', () => {
  it('detects enclosed unchanged source-colored islands and boundary fringes on a localized recolor', () => {
    const width = 80;
    const height = 60;
    // Dark asphalt/forest background: [45, 50, 48, 255]
    const source = createBuffer(width, height, [45, 50, 48, 255]);
    // White painted body panel from x=15..64, y=15..44: [238, 240, 242, 255]
    paintRect(source, width, { x: 15, y: 15, width: 50, height: 30 }, [238, 240, 242, 255]);
    // Black door handle hardware inside the body panel at x=34..37, y=26..29: [25, 28, 30, 255]
    paintRect(source, width, { x: 34, y: 26, width: 4, height: 4 }, [25, 28, 30, 255]);

    const candidate = new Uint8Array(source);
    const effectiveMask = createBuffer(width, height, [0, 0, 0, 0]);
    // Mask covers x=15..64, y=16..44 (undershooting top edge y=15 -> 1px white boundary fringe)
    paintRect(effectiveMask, width, { x: 15, y: 16, width: 50, height: 29 }, [0, 0, 0, 255]);
    // SAM mask hole around the door handle recess: x=32..39, y=24..31 (leaves white recess ring around black handle)
    paintRect(effectiveMask, width, { x: 32, y: 24, width: 8, height: 8 }, [0, 0, 0, 0]);

    // Recolor masked pixels to muted teal [70, 135, 140, 255], except a planner-excluded badge island at x=52..55, y=26..29
    for (let y = 16; y < 45; y += 1) {
      for (let x = 15; x < 65; x += 1) {
        const maskAlpha = effectiveMask[(y * width + x) * 4 + 3]!;
        const inBadge = x >= 52 && x < 56 && y >= 26 && y < 30;
        if (maskAlpha > 0 && !inBadge) {
          const idx = (y * width + x) * 4;
          candidate[idx] = 70;
          candidate[idx + 1] = 135;
          candidate[idx + 2] = 140;
          candidate[idx + 3] = 255;
        }
      }
    }

    const result = measurePartialApplicationDiagnostics({
      source: { width, height, rgba: source },
      candidate: { width, height, rgba: candidate },
      effectiveMask: { width, height, rgba: effectiveMask },
    });

    expect(result.changedPixelCount).toBeGreaterThan(1000);
    // Should detect both the white recess around the door handle and the white badge island inside the mask
    expect(result.enclosedIslandCount).toBeGreaterThanOrEqual(2);
    expect(result.enclosedIslandPixels).toBeGreaterThanOrEqual(16);
    // Should detect the unchanged white top-edge fringe along y=15
    expect(result.boundaryFringeCount).toBeGreaterThanOrEqual(1);
    expect(result.boundaryFringePixels).toBeGreaterThanOrEqual(40);
    expect(result.recommendedCropRects.length).toBeGreaterThanOrEqual(1);

    for (const finding of result.surfacedFindings) {
      expect(finding.bbox.x).toBeGreaterThanOrEqual(finding.cropRect.x);
      expect(finding.bbox.y).toBeGreaterThanOrEqual(finding.cropRect.y);
      expect(finding.bbox.x + finding.bbox.width).toBeLessThanOrEqual(finding.cropRect.x + finding.cropRect.width);
      expect(finding.bbox.y + finding.bbox.height).toBeLessThanOrEqual(finding.cropRect.y + finding.cropRect.height);
      expect(finding.normalizedBbox.width).toBeGreaterThan(0);
      expect(finding.normalizedBbox.height).toBeGreaterThan(0);
    }

    const criticText = formatPartialApplicationCriticFeedback(result);
    expect(criticText).toContain('Advisory partial-application check');
    expect(criticText).toContain('enclosed unchanged island');
    expect(criticText).toContain('boundary fringe');

    const plannerText = formatPartialApplicationPlannerFeedback(result, 'candidate-1');
    expect(plannerText).toContain('Advisory partial-application diagnostics for candidate-1');
    expect(plannerText).toContain('enclosed unchanged islands=');
  });

  it('excludes regions protected by an explicit outer protection mask and avoids false fringes on uniform backgrounds', () => {
    const width = 40;
    const height = 40;
    // Uniform white canvas with no distinct exterior object boundary
    const source = createBuffer(width, height, [240, 240, 240, 255]);
    const candidate = new Uint8Array(source);
    const protectionMask = createBuffer(width, height, [0, 0, 0, 255]);
    // Explicitly protect an interior square x=18..22, y=18..22
    paintRect(protectionMask, width, { x: 18, y: 18, width: 5, height: 5 }, [0, 0, 0, 0]);

    for (let y = 10; y < 30; y += 1) {
      for (let x = 10; x < 30; x += 1) {
        if (protectionMask[(y * width + x) * 4 + 3] === 0) continue;
        const idx = (y * width + x) * 4;
        candidate[idx] = 60;
        candidate[idx + 1] = 120;
        candidate[idx + 2] = 130;
      }
    }

    const sourcePixels = encodeGeneralImagePixels(width, height, source)!;
    const candidatePixels = encodeGeneralImagePixels(width, height, candidate)!;
    const protectionPixels = encodeGeneralImagePixels(width, height, protectionMask)!;

    const result = measureGeneralImagePartialApplication({
      source: sourcePixels,
      candidate: candidatePixels,
      effectiveMask: protectionPixels,
      protectionMask: protectionPixels,
    });

    expect(result).not.toBeNull();
    expect(result!.enclosedIslandCount).toBe(0);
    expect(result!.boundaryFringeCount).toBe(0);
    expect(result!.surfacedFindings).toHaveLength(0);
  });

  it('does not infer an exterior fringe from full permission on a uniform source', () => {
    const width = 64;
    const height = 64;
    const source = createBuffer(width, height, [240, 240, 240, 255]);
    const candidate = new Uint8Array(source);
    paintRect(candidate, width, { x: 16, y: 16, width: 32, height: 32 }, [60, 120, 130, 255]);
    const fullMask = createBuffer(width, height, [0, 0, 0, 255]);

    for (const effectiveMask of [null, { width, height, rgba: fullMask }]) {
      const result = measurePartialApplicationDiagnostics({
        source: { width, height, rgba: source },
        candidate: { width, height, rgba: candidate },
        effectiveMask,
      });
      expect(result.changedPixelCount).toBe(32 * 32);
      expect(result.enclosedIslandCount).toBe(0);
      expect(result.boundaryFringeCount).toBe(0);
      expect(result.surfacedFindings).toHaveLength(0);
    }
  });

  it('still detects a missed source edge under full permission', () => {
    const width = 64;
    const height = 64;
    const source = createBuffer(width, height, [45, 50, 48, 255]);
    paintRect(source, width, { x: 14, y: 14, width: 36, height: 36 }, [238, 240, 242, 255]);
    const candidate = new Uint8Array(source);
    paintRect(candidate, width, { x: 14, y: 15, width: 36, height: 35 }, [70, 135, 140, 255]);
    const fullMask = createBuffer(width, height, [0, 0, 0, 255]);

    const result = measurePartialApplicationDiagnostics({
      source: { width, height, rgba: source },
      candidate: { width, height, rgba: candidate },
      effectiveMask: { width, height, rgba: fullMask },
    });
    expect(result.boundaryFringeCount).toBeGreaterThanOrEqual(1);
    expect(result.boundaryFringePixels).toBeGreaterThanOrEqual(30);
    expect(result.boundaryFringes.some(({ bbox }) => bbox.y <= 14 && bbox.y + bbox.height > 14)).toBe(true);
  });
});
