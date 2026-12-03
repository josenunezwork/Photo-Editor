import { expect, it } from 'vitest';
import { extractToneAnchors, type ToneRgb } from './toneAnchorEvidence';

function photo(body: ToneRgb, { seam = false, dark = false, small = false } = {}) {
  const width = 600, height = 600;
  const rgba = new Uint8Array(width * height * 4).fill(255);
  const subjectAlpha = new Uint8Array(width * height);
  for (let y = 30; y < 570; y++) for (let x = 30; x < 570; x++) {
    const i = y * width + x;
    rgba.set([...body, 255], 4 * i);
    subjectAlpha[i] = 255;
  }
  const fixture = (left: number, top: number, w: number, h: number) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const bright = Math.floor(x / 4) % 2 === 0;
      const level = dark ? bright ? 115 : 30 : bright ? 185 : 86;
      rgba.set([level, level, level, 255], 4 * ((y + top) * width + x + left));
    }
  };
  if (dark) {
    for (let y = 192; y < 255; y++) for (let x = 112; x < 166; x++) rgba.set([115, 115, 115, 255], 4 * (y * width + x));
  }
  fixture(120, 200, small ? 4 : 38, small ? 4 : 47);
  if (seam) fixture(340, 60, 28, 478);
  return { width, height, rgba, subjectAlpha };
}

const grey: ToneRgb = [165, 165, 165];
const neutral = (input: ReturnType<typeof photo>) => extractToneAnchors(input).anchors.find(a => a.kind === 'neutral-hardware');

it('measures the neutral cup without the seam or changing hardware evidence', () => {
  const input = photo(grey, { seam: true });
  const hardware = extractToneAnchors(input).anchors.find(a => a.kind === 'hardware');
  expect(hardware).toMatchInlineSnapshot(`
    {
      "canExp": false,
      "canWb": true,
      "kind": "hardware",
      "luminance": 0.4851499400560704,
      "neutralRgb": [
        1,
        1,
        1,
      ],
      "pixels": 19632,
    }
  `);
  const cup = neutral(photo(grey));
  expect(cup).toMatchObject({ canExp: true, canWb: true });
  expect(neutral(input)).toEqual(cup);
  expect(cup!.pixels).toBeLessThan(hardware!.pixels / 4);
});

it('admits only mid-grey bodies and withholds exposure below the reflectance cutoff', () => {
  for (const body of [[239, 239, 239], [185, 149, 110], [50, 50, 50]] as const) {
    expect(neutral(photo(body))).toBeUndefined();
  }
  expect(neutral(photo(grey, { small: true }))).toBeUndefined();
  expect(neutral(photo(grey, { dark: true }))).toMatchObject({ canExp: false });
});
