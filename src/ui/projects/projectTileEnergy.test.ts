import { describe, expect, it } from 'vitest';
import { projectTileTintsFromPixels } from './projectTileEnergy';

/** 144 pixels of one colour with a small saturated subject. */
function photo(background: [number, number, number], subject: [number, number, number]): Uint8Array {
  const out = new Uint8Array(144 * 4);
  for (let index = 0; index < 144; index += 1) {
    const [r, g, b] = index % 6 === 0 ? subject : background;
    out.set([r, g, b, 255], index * 4);
  }
  return out;
}

describe('project tile energy tones', () => {

  it('keeps the theme\'s tones for a grey photo', () => {
    expect(projectTileTintsFromPixels(photo([128, 128, 128], [120, 120, 120]), false)?.source).toBe('accent');
  });
});
