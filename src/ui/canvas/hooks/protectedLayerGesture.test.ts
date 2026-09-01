import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  isProtectedLayerRasterMutationTool,
  liveContentPaintRefusalCopy,
} from './useCanvasInteraction';

const directory = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(directory, 'useCanvasInteraction.ts'), 'utf8');
const drawableTargetSource = readFileSync(join(directory, 'useDrawableTarget.ts'), 'utf8');

function sliceRequired(haystack: string, start: string, end: string): string {
  const startIndex = haystack.indexOf(start);
  const endIndex = haystack.indexOf(end, startIndex + start.length);
  expect(startIndex, `missing start anchor: ${start}`).toBeGreaterThanOrEqual(0);
  expect(endIndex, `missing end anchor after ${start}`).toBeGreaterThan(startIndex);
  return haystack.slice(startIndex, endIndex);
}

function expectInOrder(haystack: string, needles: readonly string[]): void {
  let predecessor = -1;

  for (const needle of needles) {
    const index = haystack.indexOf(needle, predecessor + 1);
    expect(index, `missing or out-of-order token: ${needle}`).toBeGreaterThan(predecessor);
    predecessor = index;
  }
}

describe('protected layer gesture refusal', () => {
  it('covers every raster-mutating tool and excludes every non-mutating tool', () => {
    type ActiveTool = Parameters<typeof isProtectedLayerRasterMutationTool>[0];
    const refused = [
      'brush', 'pencil', 'eraser', 'bucket', 'gradient', 'clone', 'heal',
      'dodgeBurn', 'sponge', 'blurSharpen', 'smudge', 'liquify',
    ] as const satisfies readonly ActiveTool[];
    const allowed = [
      'move', 'transform', 'marquee', 'lasso', 'magneticLasso', 'wand', 'crop',
      'text', 'pen', 'directSelect', 'shape', 'picker', 'zoom', 'hand',
    ] as const satisfies readonly ActiveTool[];

    expect(refused.filter((tool) => !isProtectedLayerRasterMutationTool(tool))).toEqual([]);
    expect(allowed.filter(isProtectedLayerRasterMutationTool)).toEqual([]);
  });

  it('uses the existing named-toast shape and the Replace Contents rasterize wording', () => {
    const message = liveContentPaintRefusalCopy('Poster title');

    expect(message).toContain('“Poster title”');
    expect(message).toContain('pixels are re-rendered from its text or geometry on every edit');
    expect(message).toContain('Rasterize the text or shape layer before painting on it.');
  });

  it('refuses text and vector sidecars at the gesture seam while leaving masks paintable', () => {
    const guard = sliceRequired(
      source,
      'if (isProtectedLayerRasterMutationTool(activeTool))',
      "if (activeTool === 'brush' || activeTool === 'pencil'",
    );

    expectInOrder(guard, [
      'const protectedTarget = getDrawableTarget()',
      "protectedTarget?.kind === 'layer'",
      'protectedTarget.layer.smartObject',
      'refuseSmartObjectGesture(protectedTarget.layer.smartObject.name)',
      'protectedTarget.layer.text || protectedTarget.layer.vector',
      'refuseLiveContentGesture(protectedTarget.layer.name)',
    ]);
    expect(guard.match(/event\.preventDefault\(\)/g) ?? []).toHaveLength(2);
    expect(guard.match(/\breturn;/g) ?? []).toHaveLength(2);
    const protectedGuardIndex = source.indexOf('if (isProtectedLayerRasterMutationTool(activeTool))');
    const paintDispatchIndex = source.indexOf(
      "if (activeTool === 'brush' || activeTool === 'pencil'",
      protectedGuardIndex,
    );
    expect(source.indexOf('if (useEditorStore.getState().quickMaskActive)'))
      .toBeLessThan(protectedGuardIndex);
    expect(protectedGuardIndex).toBeLessThan(paintDispatchIndex);
    expect(drawableTargetSource).not.toMatch(/\b(?:smartObject|text|vector)\b/);
  });

  it('shows the live-content refusal once through the same memoized toast pattern', () => {
    const callback = sliceRequired(
      source,
      'const liveContentToastShownRef',
      'const quickMaskPaintOptions',
    );

    expectInOrder(callback, [
      'useRef(false)',
      'const refuseLiveContentGesture = useCallback((name: string)',
      'if (liveContentToastShownRef.current)',
      'liveContentToastShownRef.current = true',
      'liveContentPaintRefusalCopy(name)',
      "'info'",
    ]);
  });
});
