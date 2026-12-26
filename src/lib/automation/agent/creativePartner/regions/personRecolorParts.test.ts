import { describe, expect, it } from 'vitest';
import {
  analysePersonClassCrop,
  clearPersonEvidenceCacheForTests,
  cutRecolorMaskForPerson,
  isUnsafePersonBodyRequest,
  parsePersonClothingRecolor,
  parsePersonHairWish,
  pickClickedPersonClothingMask,
  type PersonClassEvidence,
  type PersonClassSample,
} from './personRecolorParts';
import { hasRecolorColorName, prepareSubjectRecolor, readMarkedSubjectRecolorWordingV1, readSubjectRecolor } from './subjectRecolor';
import { readSubjectBackgroundRequest } from './subjectBackgroundRequest';
import { refineSubjectCutout } from './subjectCutoutRefinement';

function makeLogits(
  fill: (x: number, y: number) => readonly [number, number, number, number, number, number],
): Float32Array {
  const out = new Float32Array(256 * 256 * 6);
  for (let y = 0; y < 256; y += 1) {
    for (let x = 0; x < 256; x += 1) {
      const vals = fill(x, y);
      const off = (y * 256 + x) * 6;
      for (let k = 0; k < 6; k += 1) out[off + k] = vals[k]!;
    }
  }
  return out;
}

/** Builds a synthetic 128×128 portrait with hair, face/neck skin, red shirt, and blue trousers on a grey backdrop. */
function makeSyntheticPerson(): { sample: PersonClassSample; evidence: PersonClassEvidence } {
  const width = 128, height = 128;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      let rgb: readonly [number, number, number] = [215, 215, 215];
      if (x >= 44 && x < 84) {
        if (y >= 8 && y < 28) rgb = [40, 26, 18]; // dark hair
        else if (y >= 28 && y < 52) rgb = [168, 112, 82]; // face/neck skin
        else if (y >= 52 && y < 88) rgb = [196, 56, 48]; // red shirt
        else if (y >= 88 && y < 120) rgb = [38, 72, 142]; // blue trousers
      }
      data[off] = rgb[0]; data[off + 1] = rgb[1]; data[off + 2] = rgb[2]; data[off + 3] = 255;
    }
  }
  const logits = makeLogits((x, y) => {
    const sx = x / 2, sy = y / 2;
    if (sx >= 44 && sx < 84) {
      if (sy >= 8 && sy < 28) return [-4, 5, -4, -4, -4, -4];
      if (sy >= 28 && sy < 44) return [-4, -4, -4, 5, -4, -4];
      if (sy >= 44 && sy < 52) return [-4, -4, 5, -4, -4, -4];
      if (sy >= 52 && sy < 120) return [-4, -4, -4, -4, 5, -4];
    }
    return [5, -4, -4, -4, -4, -4];
  });
  return {
    sample: { width, height, data },
    evidence: { width, height, hasPerson: true, whole: { x: 0, y: 0, width, height, logits }, detail: null },
  };
}

describe('personRecolorParts', () => {
  it('corroborates real people and rejects non-person false positives (headphones, clay mug, shoe, dog)', () => {
    clearPersonEvidenceCacheForTests();
    // Headphones: face-skin alone with zero hair and zero clothes
    const headphones = makeLogits((x, y) => (x >= 80 && x < 140 && y >= 80 && y < 140 ? [-2, -4, 1, 4, -4, -4] : [5, -4, -4, -4, -4, -4]));
    expect(analysePersonClassCrop({ x: 0, y: 0, width: 256, height: 256, logits: headphones }).hasPerson).toBe(false);

    // Shoe: clothes alone with zero skin/hair
    const shoe = makeLogits((x, y) => (x >= 60 && x < 200 && y >= 80 && y < 180 ? [-4, -4, -4, -4, 5, -4] : [5, -4, -4, -4, -4, -4]));
    expect(analysePersonClassCrop({ x: 0, y: 0, width: 256, height: 256, logits: shoe }).hasPerson).toBe(false);

    // Furry dog: huge hair with tiny clothes/face
    const dog = makeLogits((x, y) => {
      if (x >= 40 && x < 200 && y >= 60 && y < 180) return [-4, 5, -4, -4, -4, -4];
      if (x >= 100 && x < 120 && y >= 150 && y < 170) return [-4, -4, -4, -4, 4, -4];
      return [5, -4, -4, -4, -4, -4];
    });
    expect(analysePersonClassCrop({ x: 0, y: 0, width: 256, height: 256, logits: dog }).hasPerson).toBe(false);

    // Back-view person: hair above strong clothes
    const backPerson = makeLogits((x, y) => {
      if (x >= 110 && x < 145 && y >= 40 && y < 70) return [-4, 5, -4, -4, -4, -4];
      if (x >= 95 && x < 160 && y >= 70 && y < 210) return [-4, -4, -4, -4, 5, -4];
      return [5, -4, -4, -4, -4, -4];
    });
    expect(analysePersonClassCrop({ x: 0, y: 0, width: 256, height: 256, logits: backPerson }).hasPerson).toBe(true);
  });

  it('keeps skin, face, and hair strictly untouched during clothing recolor, and isolates shirt vs trousers on click', () => {
    const { sample, evidence } = makeSyntheticPerson();
    const { width, height } = sample;
    // Clicking the shirt picks only the red shirt, excluding face, neck, hair, AND the blue trousers.
    const wholeMark = new Float32Array(width * height).fill(1);
    const shirtMask = pickClickedPersonClothingMask({
      sample, baseMask: wholeMark, docWidth: width, docHeight: height, docX: 64, docY: 70, evidence, refineEdge: refineSubjectCutout,
    });
    expect(shirtMask).not.toBeNull();
    expect(shirtMask![70 * width + 64]!).toBeGreaterThan(0.8); // inside red shirt
    expect(shirtMask![36 * width + 64]!).toBe(0); // face skin
    expect(shirtMask![48 * width + 64]!).toBe(0); // neck skin
    expect(shirtMask![18 * width + 64]!).toBe(0); // hair
    expect(shirtMask![104 * width + 64]!).toBe(0); // blue trousers stay separate

    // Clicking the trousers picks only the blue trousers; Shift-click union recolors BOTH while keeping skin/hair 0.
    const trousersMask = pickClickedPersonClothingMask({
      sample, baseMask: wholeMark, docWidth: width, docHeight: height, docX: 64, docY: 104, evidence, refineEdge: refineSubjectCutout,
    });
    expect(trousersMask).not.toBeNull();
    expect(trousersMask![104 * width + 64]!).toBeGreaterThan(0.8);
    expect(trousersMask![70 * width + 64]!).toBe(0);

    const combinedAlpha = new Uint8Array(width * height);
    for (let i = 0; i < combinedAlpha.length; i += 1) {
      combinedAlpha[i] = Math.round(Math.max(shirtMask![i]!, trousersMask![i]!) * 255);
    }
    const cut = cutRecolorMaskForPerson({
      sample, subjectAlpha8: combinedAlpha, target: 'clothes', evidence, refineEdge: refineSubjectCutout,
    });
    expect(cut).not.toBeNull();
    const recolorReq = readSubjectRecolor('Recolor this to green')!;
    const prepared = prepareSubjectRecolor(
      recolorReq, sample, cut!.scopedSubject, new AbortController().signal, true,
      { clampGuard: cut!.clampGuard, allowMultiHue: cut!.allowMultiHue },
    );
    expect(prepared).not.toBeNull();
    // Both Shift-clicked pieces (red shirt + blue trousers) receive green paint; skin and hair stay exact 0.
    expect(prepared!.alpha8[70 * width + 64]!).toBeGreaterThan(200);
    expect(prepared!.alpha8[104 * width + 64]!).toBeGreaterThan(200);
    expect(prepared!.alpha8[36 * width + 64]!).toBe(0);
    expect(prepared!.alpha8[48 * width + 64]!).toBe(0);
    expect(prepared!.alpha8[18 * width + 64]!).toBe(0);
  });

  it('isolates hair softly without bleeding onto forehead or neck skin, and leaves non-people unchanged', () => {
    const { sample, evidence } = makeSyntheticPerson();
    const { width } = sample;
    const hairCut = cutRecolorMaskForPerson({
      sample, subjectAlpha8: null, target: 'hair', evidence, refineEdge: refineSubjectCutout,
    });
    expect(hairCut).not.toBeNull();
    expect(hairCut!.scopedSubject[18 * width + 64]!).toBeGreaterThan(200); // hair core
    expect(hairCut!.scopedSubject[36 * width + 64]!).toBe(0); // face skin
    expect(hairCut!.scopedSubject[70 * width + 64]!).toBe(0); // shirt

    const noPerson = cutRecolorMaskForPerson({
      sample, subjectAlpha8: null, target: 'clothes',
      evidence: { ...evidence, hasPerson: false }, refineEdge: refineSubjectCutout,
    });
    expect(noPerson).toBeNull();
  });

  it('parses clothing and hair wishes while refusing undressing or body-modification wishes', () => {
    const dress = readSubjectRecolor('make her dress green');
    expect(dress?.personTarget).toBe('clothes');
    expect(dress?.destinationText).toBe('green');
    expect(dress?.personPossessive).toBe(true);
    expect(dress?.namesPart).toBe(false);

    const polka = parsePersonClothingRecolor('recolor her red polka dot dress to forest green', hasRecolorColorName);
    expect(polka?.garmentNoun).toBe('dress');
    expect(polka?.sourceColorText).toBe('red');
    expect(polka?.destinationColorText).toBe('forest green');

    const hairDark = readSubjectBackgroundRequest('make her hair darker', 'local');
    expect(hairDark?.[0]?.target).toBe('hair');
    expect(hairDark?.[0]?.operations[0]?.kind).toBe('exposure');

    const hairColor = readSubjectBackgroundRequest('make her hair auburn', 'local');
    expect(hairColor?.[0]?.target).toBe('hair');
    expect(hairColor?.[0]?.recolor?.personTarget).toBe('hair');
    expect(parsePersonHairWish('darken his hair a bit', hasRecolorColorName)?.kind).toBe('exposure');

    // Product part behavior stays intact.
    expect(readSubjectRecolor('Make the cap blue')?.namesPart).toBe(true);
    // Legitimate face/skin lighting and transparent backgrounds stay intact.
    expect(isUnsafePersonBodyRequest('brighten the face')).toBe(false);
    expect(isUnsafePersonBodyRequest('warm up skin tones')).toBe(false);
    expect(isUnsafePersonBodyRequest('make the background transparent')).toBe(false);

    // Unsafe wishes (undress, transparent clothes, body reshape, painting skin) are strictly blocked.
    for (const unsafe of [
      'undress her',
      'remove her shirt',
      'take off his jacket',
      'make her dress see-through',
      'make her shirt skin colored',
      'make her waist thinner',
      'recolor her skin blue',
      'paint her face green',
    ]) {
      expect(isUnsafePersonBodyRequest(unsafe)).toBe(true);
      expect(readSubjectRecolor(unsafe)).toBeNull();
      expect(readSubjectBackgroundRequest(unsafe, 'local')).toBeNull();
      expect(readMarkedSubjectRecolorWordingV1(unsafe)).toBeNull();
    }
  });
});
