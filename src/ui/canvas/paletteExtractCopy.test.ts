import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { extractedSwatchesToast } from './paletteExtractCopy';

describe('extractedSwatchesToast', () => {
  it('uses singular for one color and plural for multiple colors', () => {
    expect(extractedSwatchesToast(1)).toBe('Extracted 1 color to swatches');
    expect(extractedSwatchesToast(5)).toBe('Extracted 5 colors to swatches');
    expect(extractedSwatchesToast(8)).toBe('Extracted 8 colors to swatches');
    expect(extractedSwatchesToast(0)).toBe('Extracted 0 colors to swatches');
  });

  it('wires extractImagePalette in CanvasView through the copy helper without hardcoded plural wording', () => {
    const canvasView = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');

    expect(canvasView).not.toContain(' colors to swatches');
    expect(canvasView).toContain("showToast(extractedSwatchesToast(hexes.length), 'success')");
  });
});
