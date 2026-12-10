import { describe, expect, it } from 'vitest';

import { ASK_ENERGY_AREA_VEIL, askButtonEnergy, askComposerEnergy, askEnergyBehindDraft, askEnergyForKeep, askEnergyForPanelStage, askEnergyForPhotoStep, askEnergyMaskBounds, askEnergyOutlineUrl, askEnergyPillPlace, askEnergyReveal, askEnergyTints } from './askEnergy';

describe('Ask states as energy', () => {
  it('follows the step the engine reports and is at rest when it reports none', () => {
    expect(askEnergyForPhotoStep(null).state).toBe('rest');
    expect((['reading', 'planning', 'painting', 'checking'] as const).map(step => askEnergyForPhotoStep(step).state)).toEqual(['reading', 'planning', 'working', 'proving']);
    const levels = (['reading', 'planning', 'painting', 'checking'] as const).map(step => askEnergyForPhotoStep(step).level);
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect((['reading', 'planning', 'painting', 'checking'] as const).every(step => askEnergyForPhotoStep(step).progress === null)).toBe(true);
  });

  it('shows Keep as unknown until a fraction is reported, then as that fraction, and as nothing when not keeping', () => {
    expect(askEnergyForKeep(false, 0.5)).toMatchObject({ state: 'rest', level: 0 });
    expect(askEnergyForKeep(true, null)).toMatchObject({ state: 'keeping', progress: null });
    expect(askEnergyForKeep(true, 0.68)).toMatchObject({ state: 'keeping', progress: 0.68, level: 1 });
  });

  it('drains a paused request instead of leaving light over nothing', () => {
    expect(askEnergyForPanelStage('paused')).toMatchObject({ state: 'drained', level: 0 });
    expect(askEnergyForPanelStage('editing').state).toBe('working');
    expect(askEnergyForPanelStage(null).state).toBe('rest');
  });

  it('judges a whole photo against the dark surround and an area against itself under the track', () => {
    const yellow = { width: 3, height: 1, rgbaBase64: btoa(String.fromCharCode(...Array.from({ length: 12 }, (_, i) => [250, 235, 120, 255][i % 4]!))) };
    expect(askEnergyTints(null, false)).toBeNull();
    expect(askEnergyTints(yellow, false)).toMatchObject({ source: 'photo', key: 'transparent' });
    const area = askEnergyTints(yellow, true)!;
    expect(area.source).toBe('photo');
    expect(ASK_ENERGY_AREA_VEIL).toBe(0.4);
    expect(area.contrast).toBeLessThan(askEnergyTints(yellow, false)!.contrast);
  });

  it('opens a reveal from the middle of what changed and only as far as its corners', () => {
    expect(askEnergyReveal(null, { width: 1200, height: 800 })).toEqual({ origin: '50% 50%', radius: '75%' });
    const area = askEnergyReveal({ left: '52%', top: '22%', width: '30%', height: '42%' }, { width: 1200, height: 800 });
    expect(area.origin).toBe('67% 43%');
    // Half the area's diagonal over the frame's diagonal/√2, plus two points of cover.
    expect(Number.parseFloat(area.radius)).toBeCloseTo(Math.hypot(360, 336) / 2 / (Math.hypot(1200, 800) / Math.SQRT2) * 100 + 2, 1);
    expect(askEnergyReveal({ left: 'x', top: '0%', width: '1%', height: '1%' }, { width: 10, height: 10 }).origin).toBe('50% 50%');
    expect(askEnergyReveal({ left: '0%', top: '0%', width: '10%', height: '10%' }, { width: 0, height: 0 }).radius).toBe('75%');
  });
});

describe('the Ask button and the composer', () => {
  it('lights the button while Ask works, or when a draft waits and Ask is not showing; otherwise it is grey', () => {
    const cases = [false, true].flatMap(working => [false, true].flatMap(draft => [false, true].map(askShowing => ({ working, draft, askShowing }))));
    for (const input of cases) {
      expect(askButtonEnergy(input), JSON.stringify(input)).toBe(input.working ? 'working' : input.draft && !input.askShowing ? 'waiting' : 'rest');
    }
    // The case the first pass got wrong: a draft waiting with Ask open leaves the button grey.
    expect(askButtonEnergy({ working: false, draft: true, askShowing: true })).toBe('rest');
  });

  it('gives the composer the light while Ask works and a neutral focus line while a draft waits', () => {
    expect(askComposerEnergy({ working: true, draft: true })).toBe('working');
    expect(askComposerEnergy({ working: false, draft: true })).toBe('waiting');
    expect(askComposerEnergy({ working: false, draft: false })).toBe('rest');
  });
});

describe('a marked shape\'s outline image', () => {
  it('is not made for a mask that covers everything, an unreadable mask, or where there is no 2D canvas', () => {
    const full = Uint8Array.from({ length: 16 }, (_, i) => i % 4 === 3 ? 255 : 0);
    expect(askEnergyOutlineUrl({ width: 2, height: 2 }, full)).toBeNull();
    expect(askEnergyOutlineUrl({ width: 2, height: 2 }, null)).toBeNull();
    const half = Uint8Array.from({ length: 16 }, (_, i) => i === 3 ? 255 : 0);
    expect(askEnergyOutlineUrl({ width: 2, height: 2 }, half)).toBeNull();
  });

  it('holds the light at its lowest lit level behind a draft, and rests when no step is reported', () => {
    expect(askEnergyBehindDraft('painting')).toMatchObject({ state: 'working', level: 0.25 });
    expect(askEnergyBehindDraft('checking').state).toBe('proving');
    expect(askEnergyBehindDraft('checking').level).toBeLessThan(askEnergyForPhotoStep('checking').level);
    expect(askEnergyBehindDraft(null).state).toBe('rest');
  });

  it('bounds a mark in fractions of its frame, and finds none in an empty mask', () => {
    const mask = new Uint8Array(10 * 10 * 4);
    for (let y = 6; y < 9; y++) for (let x = 2; x < 5; x++) mask[(y * 10 + x) * 4 + 3] = 255;
    expect(askEnergyMaskBounds({ width: 10, height: 10 }, mask)).toEqual({ left: 0.2, top: 0.6, right: 0.5, bottom: 0.9 });
    expect(askEnergyMaskBounds({ width: 10, height: 10 }, new Uint8Array(400))).toBeNull();
    expect(askEnergyMaskBounds({ width: 10, height: 10 }, null)).toBeNull();
  });

  it('puts the pill on the edge farther from the mark, beside it when centred would cover it, and off the toolbar', () => {
    const frame = { left: 0, top: 0, width: 1000, height: 600 };
    const pill = { width: 240, height: 28 };
    const place = (...args: Parameters<typeof askEnergyPillPlace>) => { const { edge, centre } = askEnergyPillPlace(...args); return [edge, centre]; };
    // A mark low in the photo sends the pill to the top; a mark high in it keeps the bottom; no mark keeps the bottom.
    expect(place({ left: 400, top: 380, width: 200, height: 200 }, frame, pill, [])).toEqual(['top', 500]);
    expect(place({ left: 400, top: 40, width: 200, height: 200 }, frame, pill, [])).toEqual(['bottom', 500]);
    expect(place(null, frame, pill, [])).toEqual(['bottom', 500]);
    // The toolbar on the bottom edge moves an unmarked pill to the top.
    expect(place(null, frame, pill, [{ left: 300, top: 560, width: 400, height: 36 }])).toEqual(['top', 500]);
    // Toolbar on top, a tall mark reaching the bottom edge on the left: the pill moves along the bottom, off the mark.
    expect(place({ left: 250, top: 300, width: 300, height: 290 }, frame, pill, [{ left: 300, top: 0, width: 400, height: 60 }])).toEqual(['bottom', 682]);
    // Limits keep it inside the canvas chrome.
    expect(askEnergyPillPlace(null, frame, pill, [], { minTop: 56, maxTop: 500, minCentre: 128, maxCentre: 872 }).top).toBe(500);
  });
});
