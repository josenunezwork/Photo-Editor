import { describe, expect, it } from 'vitest';
import { FOLLOW_THIS_EDIT_COPY } from './partner/demonstration/followThisEditCopy';
import { TASTE_COPY } from './partner/taste/tasteCopy';
import { CREATIVE_REFERENCE_COPY } from './references/referenceCopy';

describe('Ask exposure and temperature copy formatting via numberText(..., 3)', () => {
  it('formats Series memory exposure, temperature, and light balance without trailing zeros', () => {
    expect(CREATIVE_REFERENCE_COPY.recordedExposure(0.5)).toBe('Exposure 0.5 EV');
    expect(CREATIVE_REFERENCE_COPY.recordedExposure(-0.25)).toBe('Exposure -0.25 EV');
    expect(CREATIVE_REFERENCE_COPY.recordedExposure(-0)).toBe('Exposure 0 EV');
    expect(CREATIVE_REFERENCE_COPY.recordedTemperature(0)).toBe('Temperature 0');
    expect(CREATIVE_REFERENCE_COPY.recordedTemperature(-0.08)).toBe('Temperature -0.08');
    expect(CREATIVE_REFERENCE_COPY.recordedLightBalance(0, 0)).toBe('Balance 0 stops · Lift 0 stops');
    expect(CREATIVE_REFERENCE_COPY.recordedLightBalance(0.55, -0.125)).toBe('Balance 0.55 stops · Lift -0.125 stops');
  });

  it('formats Follow This Edit exposure and temperature without trailing zeros', () => {
    expect(FOLLOW_THIS_EDIT_COPY.value({ kind: 'exposure', exposureMilliEv: 500 })).toBe('Exposure 0.5 EV');
    expect(FOLLOW_THIS_EDIT_COPY.value({ kind: 'exposure', exposureMilliEv: -250 })).toBe('Exposure -0.25 EV');
    expect(FOLLOW_THIS_EDIT_COPY.value({ kind: 'exposure', exposureMilliEv: 0 })).toBe('Exposure 0 EV');
    expect(FOLLOW_THIS_EDIT_COPY.value({ kind: 'temperature', temperaturePermille: 0, tintPermille: 0 })).toBe('Temperature 0');
    expect(FOLLOW_THIS_EDIT_COPY.value({ kind: 'temperature', temperaturePermille: 125, tintPermille: 0 })).toBe('Temperature 0.125');
    expect(FOLLOW_THIS_EDIT_COPY.value({ kind: 'temperature', temperaturePermille: -120, tintPermille: 0 })).toBe('Temperature -0.12');
  });

  it('formats Taste exposure adjustment to up to three decimals without truncation or trailing zeros', () => {
    expect(TASTE_COPY.exposure(125)).toBe('Exposure adjustment: 0.125 EV');
    expect(TASTE_COPY.exposure(500)).toBe('Exposure adjustment: 0.5 EV');
    expect(TASTE_COPY.exposure(-125)).toBe('Exposure adjustment: -0.125 EV');
    expect(TASTE_COPY.exposure(0)).toBe('Exposure adjustment: 0 EV');
  });

  it('uses numberText(..., 3) consistently across all Taste numeric copy without changing sign handling', () => {
    expect(TASTE_COPY.currentExposure(125)).toBe('Whole-photo exposure: 0.125 EV');
    expect(TASTE_COPY.currentExposure(500)).toBe('Whole-photo exposure: 0.5 EV');
    expect(TASTE_COPY.currentExposure(-250)).toBe('Whole-photo exposure: -0.25 EV');
    expect(TASTE_COPY.currentExposure(125.4)).toBe('Whole-photo exposure: 0.125 EV');
    expect(TASTE_COPY.currentWarmth(0)).toBe('Whole-photo warmth: 0');
    expect(TASTE_COPY.currentWarmth(-180)).toBe('Whole-photo warmth: -0.18');
    expect(TASTE_COPY.currentWarmth(180.4)).toBe('Whole-photo warmth: 0.18');
    expect(TASTE_COPY.temperature(0)).toBe('Temperature adjustment: 0');
    expect(TASTE_COPY.temperature(-120)).toBe('Temperature adjustment: -0.12');
    expect(TASTE_COPY.temperature(-120.4)).toBe('Temperature adjustment: -0.12');
    expect(TASTE_COPY.currentExposure(Number.NaN)).toBe('Whole-photo exposure: — EV');
    expect(TASTE_COPY.currentWarmth(Number.NaN)).toBe('Whole-photo warmth: —');
    expect(TASTE_COPY.temperature(Number.NaN)).toBe('Temperature adjustment: —');
  });
});
