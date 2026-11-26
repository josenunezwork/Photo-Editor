import { describe, expect, it } from 'vitest';
import {
  extractChromaStrokeMask,
  extendBadgeTaglineMask,
  growBadgeOverlayMask,
  inferRequestedTextBadgeColour,
  parseTextOrBadgePrompt,
} from './service';

function fillRectRgba(
  rgba: Uint8Array,
  width: number,
  x0: number,
  y0: number,
  bw: number,
  bh: number,
  color: readonly [number, number, number, number],
): void {
  for (let y = y0; y < y0 + bh; y += 1) {
    for (let x = x0; x < x0 + bw; x += 1) {
      rgba.set(color, (y * width + x) * 4);
    }
  }
}

function makeAlphaRect(width: number, height: number, x0: number, y0: number, bw: number, bh: number): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = y0; y < y0 + bh; y += 1) {
    for (let x = x0; x < x0 + bw; x += 1) {
      alpha[y * width + x] = 255;
    }
  }
  return alpha;
}

describe('parseTextOrBadgePrompt, chroma/stroke helper, and badge tagline extension', () => {
  it('strips colour/modifier adjectives for text/badge prompts and ignores hardware prompts', () => {
    expect(parseTextOrBadgePrompt('red promotional text')).toMatchObject({
      colour: 'red',
      plainNoun: 'text',
      isText: true,
      isBadge: false,
      isPromo: true,
    });
    expect(parseTextOrBadgePrompt('old badge')).toMatchObject({
      colour: null,
      plainNoun: 'badge',
      isBadge: true,
    });
    expect(parseTextOrBadgePrompt('gold seal on locker')).toMatchObject({
      colour: 'yellow',
      plainNoun: 'seal',
      isBadge: true,
      hostHints: ['locker'],
    });
    for (const hw of ['keypad', 'handle', 'hinge', 'lock', 'nameplate']) {
      expect(parseTextOrBadgePrompt(hw)).toBeNull();
    }
  });

  it('extracts CIE Lab red text strokes inside padded/chained product bounds while ignoring black text and neutral doors', () => {
    const w = 220;
    const h = 220;
    const rgba = new Uint8Array(w * h * 4);
    fillRectRgba(rgba, w, 0, 0, w, h, [255, 255, 255, 255]);
    // Grey mailbox body in center (x=60..160, y=40..180)
    fillRectRgba(rgba, w, 60, 40, 100, 140, [210, 210, 210, 255]);
    // Black door number plate inside mailbox (must stay unmasked)
    fillRectRgba(rgba, w, 100, 60, 18, 18, [25, 25, 25, 255]);
    // Grey disclaimer text on left margin (must stay unmasked)
    fillRectRgba(rgba, w, 10, 100, 35, 10, [150, 150, 150, 255]);
    // Red promotional text crossing mailbox and extending onto right white margin
    fillRectRgba(rgba, w, 75, 95, 70, 16, [225, 72, 62, 255]);
    fillRectRgba(rgba, w, 155, 95, 28, 16, [225, 72, 62, 255]); // chained extension outside mailbox bbox
    // Distant unrelated red mark far away in bottom-left corner (outside chain gap)
    fillRectRgba(rgba, w, 2, 200, 10, 10, [225, 45, 45, 255]);

    const res = extractChromaStrokeMask(rgba, w, h, 'red', { x: 60, y: 40, width: 100, height: 140 });
    expect(res).not.toBeNull();
    expect(res!.componentCount).toBe(2);
    // Red text inside mailbox and chained outside right edge are both covered.
    expect(res!.alpha[102 * w + 100]).toBe(255);
    expect(res!.alpha[102 * w + 168]).toBe(255);
    // Black door number, grey disclaimer, and distant corner mark are excluded.
    expect(res!.alpha[68 * w + 108]).toBe(0);
    expect(res!.alpha[105 * w + 25]).toBe(0);
    expect(res!.alpha[205 * w + 6]).toBe(0);
  });

  it('extends a corner badge mask to cover isolated tagline text beneath it without touching dark product edges', () => {
    const w = 160;
    const h = 160;
    const rgba = new Uint8Array(w * h * 4);
    fillRectRgba(rgba, w, 0, 0, w, h, [255, 255, 255, 255]);
    // Dark blue locker body on the left (x=10..80)
    fillRectRgba(rgba, w, 10, 10, 70, 140, [30, 80, 160, 255]);
    // Corner badge pill (x=100..150, y=125..143)
    fillRectRgba(rgba, w, 100, 125, 50, 18, [120, 150, 180, 255]);
    // Isolated tagline strokes directly beneath the badge, including one stroke touching the bottom badge border (y=143).
    fillRectRgba(rgba, w, 105, 143, 16, 4, [40, 40, 40, 255]);
    fillRectRgba(rgba, w, 126, 147, 18, 3, [40, 40, 40, 255]);

    const badgeAlpha = makeAlphaRect(w, h, 100, 125, 50, 18);
    const extended = extendBadgeTaglineMask(badgeAlpha, rgba, w, h);
    expect(extended[145 * w + 112]).toBe(255);
    expect(extended[148 * w + 134]).toBe(255);
    // Locker pixels stay untouched.
    expect(extended[130 * w + 50]).toBe(0);
  });
});

describe('/v1/region text/badge chroma union and logo fallback', () => {
  it('infers a requested text/badge colour from the task goal without matching product colours', () => {
    expect(inferRequestedTextBadgeColour(['Remove the red promotional text. Keep the mailbox exactly as it is.'], { isText: true, isBadge: false })).toBe('red');
    expect(inferRequestedTextBadgeColour(['Remove the gold seal from the locker.'], { isText: false, isBadge: true })).toBe('yellow');
    expect(inferRequestedTextBadgeColour(['Remove the old logo badge on the blue locker.'], { isText: false, isBadge: true })).toBeNull();
    expect(inferRequestedTextBadgeColour(['Make this locker dark blue. Keep everything else the same.'], { isText: true, isBadge: false })).toBeNull();
  });

});
