import { describe, expect, it } from 'vitest';
import { parseTonePolicy, planToneCorrection, proposeCatalogueTone, type TonePolicy } from './tonePolicy';
import type { PhotoStatistics } from './photoStatistics';

const policy: TonePolicy = { allowed: { exposure: true, contrast: true, whiteBalance: true, shadowsHighlights: true, vibrance: true }, caps: { exposure: 200, contrast: 100, whiteBalance: 80, shadowsHighlights: 100, vibrance: 50 }, target: { exposure: .2, whiteBalance: 'neutral' }, holdIfUncertain: true };
const photo = (changes: Partial<PhotoStatistics> = {}): PhotoStatistics => ({ sampleCount: 1000, medianLuminance: .2, lowLuminance: .04, highLuminance: .8, highlightChannel: .85, medianSaturation: .2, colourfulFraction: 0, neutralCount: 500, neutralMean: [.5, .5, .5], ...changes });

describe('explicit measured tone policy', () => {
  it('rejects missing, extra, and unbounded choices', () => {
    expect(parseTonePolicy(policy)).toEqual(policy);
    expect(parseTonePolicy({ ...policy, extra: true })).toBeNull();
    expect(parseTonePolicy({ ...policy, caps: { ...policy.caps, exposure: 1001 } })).toBeNull();
    expect(parseTonePolicy({ ...policy, allowed: {} })).toBeNull();
    expect(parseTonePolicy({ ...policy, target: { ...policy.target, backdrop: { region: { x: .8, y: 0, width: .3, height: 1 }, target: [1, 1, 1] } } })).toBeNull();
  });
  it('corrects a cast and dark exposure within caps and leaves a balanced photo alone', () => {
    const report = planToneCorrection(photo({ medianLuminance: .08, neutralMean: [.6, .5, .4] }), policy);
    expect(report.operations).toContainEqual({ kind: 'exposure', exposureMilliEv: 200 });
    expect(report.operations).toContainEqual({ kind: 'temperature', temperaturePermille: -80, tintPermille: 0 });
    expect(planToneCorrection(photo(), policy).operations).toEqual([]);
  });
  it('never brightens past the sampled highlight ceiling and holds invalid statistics', () => {
    const report = planToneCorrection(photo({ medianLuminance: .08, highlightChannel: .99 }), policy);
    const exposure = report.operations.find(op => op.kind === 'exposure');
    expect(exposure === undefined || (exposure.kind === 'exposure' && exposure.exposureMilliEv <= 33)).toBe(true);
    expect(planToneCorrection(photo({ medianLuminance: NaN }), policy)).toMatchObject({ held: true, operations: [] });
  });
  it('keeps strong colour and an explicitly requested cast', () => {
    expect(planToneCorrection(photo({ colourfulFraction: .8, neutralMean: [.6, .5, .4] }), policy)).toMatchObject({ held: true, operations: [] });
    expect(planToneCorrection(photo({ colourfulFraction: .8, neutralMean: [.6, .5, .4] }), { ...policy, holdIfUncertain: false }).skipped).toContainEqual({ correction: 'whiteBalance', reason: 'strong-colour' });
    const keep = { ...policy, target: { ...policy.target, whiteBalance: 'keep-cast' as const } };
    expect(planToneCorrection(photo({ neutralMean: [.6, .5, .4] }), keep).operations).toEqual([]);
  });
  it('holds all corrections when the sample is uncertain and requested', () => {
    const report = planToneCorrection(photo({ sampleCount: 10, neutralCount: 0, medianLuminance: .08 }), policy);
    expect(report.uncertain).toBe(true);
    expect(report.operations).toEqual([]);
    expect(report.skipped.every(s => s.reason === 'uncertain')).toBe(true);
  });
  it('rejects invalid policies even when called directly', () => {
    expect(() => planToneCorrection(photo(), { ...policy, caps: { ...policy.caps, exposure: -1 } })).toThrow('Invalid tone policy');
  });
  it('uses exposure when shadow recovery has a zero cap', () => {
    const p = { ...policy, caps: { ...policy.caps, shadowsHighlights: 0 } };
    const report = planToneCorrection(photo({ medianLuminance: .08, lowLuminance: .001, highLuminance: .95 }), p);
    expect(report.operations.some(op => op.kind === 'exposure')).toBe(true);
  });
  it('computes contrast using the actual exposure selected', () => {
    const stats = photo({ medianLuminance: .1, lowLuminance: .04, highLuminance: .3, highlightChannel: .7 });
    const noExposure = { ...policy, allowed: { ...policy.allowed, exposure: false }, target: { ...policy.target, exposure: .4 } };
    expect(planToneCorrection(stats, noExposure).operations.some(op => op.kind === 'brightness-contrast')).toBe(false);
    const withExposure = { ...noExposure, allowed: { ...noExposure.allowed, exposure: true }, caps: { ...noExposure.caps, exposure: 1000 } };
    expect(planToneCorrection(stats, withExposure).operations.some(op => op.kind === 'brightness-contrast')).toBe(true);
  });
  it('corrects cool casts in the opposite direction', () => {
    expect(planToneCorrection(photo({ neutralMean: [.4, .5, .6] }), policy).operations).toContainEqual({ kind: 'temperature', temperaturePermille: 80, tintPermille: 0 });
    expect(planToneCorrection(photo({ neutralMean: [.5, .6, .5] }), policy).operations).toContainEqual({ kind: 'temperature', temperaturePermille: 0, tintPermille: 80 });
    expect(planToneCorrection(photo({ neutralMean: [.5, .4, .5] }), policy).operations).toContainEqual({ kind: 'temperature', temperaturePermille: 0, tintPermille: -80 });
  });
  it('uses backdrop brightness as the exposure target', () => {
    const p = { ...policy, target: { ...policy.target, backdrop: { region: { x: 0, y: 0, width: .5, height: .5 }, target: [1, 1, 1] as const } } };
    const report = planToneCorrection(photo(), p, photo({ medianLuminance: .4 }));
    expect(report.operations).toContainEqual({ kind: 'exposure', exposureMilliEv: 200 });
    expect(report.skipped).toContainEqual({ correction: 'exposure', reason: 'target-limited' });
  });
  it('prefers and caps shadow recovery over exposure', () => {
    const report = planToneCorrection(photo({ lowLuminance: 0 }), policy);
    expect(report.operations).toContainEqual({ kind: 'shadows-highlights', shadowsPermille: 100, highlightsPermille: 0 });
    expect(report.skipped).toContainEqual({ correction: 'exposure', reason: 'shadows-highlights-preferred' });
  });
  it('uses an explicit backdrop sample and target', () => {
    const backdrop = { ...policy, target: { ...policy.target, backdrop: { region: { x: 0, y: 0, width: .5, height: .5 }, target: [.5, .5, .5] as const } } };
    expect(planToneCorrection(photo(), backdrop, photo({ neutralMean: [.6, .5, .4] })).operations).toContainEqual({ kind: 'temperature', temperaturePermille: -80, tintPermille: 0 });
    const white = photo({ neutralCount: 0, neutralMean: [0, 0, 0], lowLuminance: 1, highLuminance: 1, medianLuminance: 1, medianSaturation: 0, highlightChannel: 1 });
    expect(planToneCorrection(photo(), { ...backdrop, target: { ...backdrop.target, backdrop: { ...backdrop.target.backdrop, target: [1, 1, 1] } } }, white)).toMatchObject({ held: false, operations: [] });
  });
});

describe('catalogue coherence', () => {
  it('keeps a consistent cast while proposing shared median targets', () => {
    const result = proposeCatalogueTone([photo({ medianLuminance: .18, neutralMean: [.6, .5, .4] }), photo({ medianLuminance: .2, neutralMean: [.6, .5, .4] }), photo({ medianLuminance: .22, neutralMean: [.6, .5, .4] })], policy);
    expect(result.policy.target.exposure).toBe(.2);
    expect(result.images.every(x => !x.outlier && !x.operations.some(op => op.kind === 'temperature'))).toBe(true);
  });
  it('flags an outlier and does not force a correction', () => {
    const result = proposeCatalogueTone([photo(), photo(), photo(), photo({ medianLuminance: .02, neutralMean: [.7, .4, .3] })], policy);
    expect(result.images[3]).toMatchObject({ outlier: true, operations: [] });
    expect(result.images[0]!.outlier).toBe(false);
  });
  it('flags mixed lighting across the set', () => {
    const result = proposeCatalogueTone([photo({ medianLuminance: .08 }), photo({ medianLuminance: .08 }), photo({ medianLuminance: .4 }), photo({ medianLuminance: .4 })], policy);
    expect(result.mixedLighting).toBe(true);
  });
});

it('does not hold exposure for a disabled zero-cap white-balance correction', () => {
  const capped = { ...policy, caps: { ...policy.caps, whiteBalance: 0 } };
  const result = planToneCorrection(photo({ neutralCount: 0, neutralMean: [0, 0, 0], medianLuminance: .08, medianSaturation: .8, colourfulFraction: .8 }), capped);
  expect(result.held).toBe(false);
  expect(result.operations).toContainEqual({ kind: 'exposure', exposureMilliEv: 200 });
  expect(result.skipped).toContainEqual({ correction: 'whiteBalance', reason: 'zero-cap' });
});
