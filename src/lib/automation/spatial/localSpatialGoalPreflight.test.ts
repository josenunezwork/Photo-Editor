import { describe, expect, it } from 'vitest';

import {
  LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH,
  LOCAL_SPATIAL_TREATMENTS,
  inspectLocalSpatialGoalPreflight,
  inspectLocalSpatialTreatmentPreflight,
} from './localSpatialGoalPreflight';
import type { LocalSpatialTreatmentPreflight } from './localSpatialGoalPreflight';

type NoneTreatmentPreflight = Extract<LocalSpatialTreatmentPreflight, { recommendation: 'none' }>;
// @ts-expect-error A recognized blur result cannot be represented as no recommendation.
const IMPOSSIBLE_NONE_BLUR: NoneTreatmentPreflight = { recommendation: 'none', suggestedTreatment: null, reason: 'recognized-regional-gaussian-blur', title: 'No Local Treatment Recommendation', message: 'This goal does not clearly describe a supported local treatment request.' };
void IMPOSSIBLE_NONE_BLUR;

describe('local spatial goal preflight', () => {
  it('recognizes exact bounded spatial cleanup requests without exposing their prose', () => {
    const cases: readonly [string, string][] = [
      ['remove all logos and text from background', 'branding-or-text'],
      ['Erase the watermarks, labels, and signage.', 'branding-or-text'],
      ['Delete printed words from the poster.', 'branding-or-text'],
      ['Remove faces and erase license plates.', 'privacy-subject'],
      ['remove people from the background', 'privacy-subject'],
      ['Clean-up blemishes, dust spots, wires, and power lines.', 'physical-artifact'],
      ['Delete the unwanted objects in these regions.', 'physical-artifact'],
      ['Erase the marked coordinates — keep the rest unchanged.', 'region-or-coordinate'],
    ];
    for (const [goal, category] of cases) {
      const result = inspectLocalSpatialGoalPreflight(goal);
      expect(result).toMatchObject({ recommendation: 'local-region-cleanup', category, reason: 'recognized-spatial-local-cleanup' });
      expect(JSON.stringify(result)).not.toContain(goal);
    }
  });

  it('accepts case, plurals, and Unicode punctuation', () => {
    expect(inspectLocalSpatialGoalPreflight('REMOVE ALL LOGOS—plus WATERMARKS—from the background.')).toMatchObject({ recommendation: 'local-region-cleanup', category: 'branding-or-text' });
    expect(inspectLocalSpatialGoalPreflight('Remove faces… then erase the dust spots.')).toMatchObject({ recommendation: 'local-region-cleanup', category: 'privacy-subject' });
    expect(inspectLocalSpatialGoalPreflight('Clean up the power lines; don’t crop the photo.')).toMatchObject({ recommendation: 'local-region-cleanup', category: 'physical-artifact' });
    expect(inspectLocalSpatialGoalPreflight('Remove the plates, wires, and signs.')).toMatchObject({ recommendation: 'local-region-cleanup', category: 'privacy-subject' });
    expect(inspectLocalSpatialGoalPreflight('Erase wires from the sky.')).toMatchObject({ recommendation: 'local-region-cleanup', category: 'physical-artifact' });
  });

  it('routes location-sensitive hiding and removal variants into human-marked local review', () => {
    for (const goal of [
      'Make every logo invisible.',
      'Get rid of the red logos in the background.',
      'Strip the watermark from the corner.',
      'Hide the text in the background.',
      'Erase the background.',
      'Ｍａｋｅ　ｅｖｅｒｙ　ｌｏｇｏ　ｉｎｖｉｓｉｂｌｅ…',
    ]) {
      expect(inspectLocalSpatialGoalPreflight(goal)).toMatchObject({
        recommendation: 'local-region-cleanup',
        reason: 'recognized-spatial-local-cleanup',
      });
    }
  });

  it('does not route global adjustments or editor-layer instructions into local cleanup', () => {
    const globalGoals = [
      'Remove noise and haze from the entire photo.',
      'Delete the colour cast and lower saturation.',
      'Erase harsh shadows, then improve contrast.',
    ];
    for (const goal of globalGoals) expect(inspectLocalSpatialGoalPreflight(goal)).toMatchObject({ recommendation: 'none', reason: 'global-adjustment' });
    for (const goal of ['Remove the text layer.', 'Delete the logo layer and adjust its opacity.', 'Blur the faces layer.']) {
      expect(inspectLocalSpatialGoalPreflight(goal)).toMatchObject({ recommendation: 'none', reason: 'layer-instruction' });
    }
  });

  it('requires a removal verb paired with a recognized spatial noun', () => {
    for (const goal of ['The logo looks busy.', 'Make the image warm and saturated.', 'Add a logo to the corner.', 'Crop around the face.', 'Blur faces.', 'Redact license plates.']) {
      expect(inspectLocalSpatialGoalPreflight(goal)).toMatchObject({ recommendation: 'none' });
    }
    expect(inspectLocalSpatialGoalPreflight('Remove faces.')).toMatchObject({ recommendation: 'local-region-cleanup', category: 'privacy-subject' });
    expect(inspectLocalSpatialGoalPreflight('Erase plates.')).toMatchObject({ recommendation: 'local-region-cleanup', category: 'privacy-subject' });
  });

  it('does not mistake content creation, discussion, global correction, negation, or bounded long prose for a local removal instruction', () => {
    for (const goal of [
      'Make a logo.',
      'Explain watermarks.',
      'Correct the global color balance.',
      'Do not make every logo invisible.',
      'Make the logo not invisible.',
    ]) expect(inspectLocalSpatialGoalPreflight(goal)).toMatchObject({ recommendation: 'none' });

    const longGoalPrefix = 'Make every logo invisible. ';
    const boundedLongGoal = longGoalPrefix + 'x'.repeat(2_000 - longGoalPrefix.length);
    expect(boundedLongGoal).toHaveLength(2_000);
    expect(inspectLocalSpatialGoalPreflight(boundedLongGoal)).toMatchObject({
      recommendation: 'local-region-cleanup',
      category: 'branding-or-text',
    });
  });

  it('binds removal to the same short clause and rejects negated removal requests', () => {
    expect(inspectLocalSpatialGoalPreflight('Keep the logo, remove noise.')).toMatchObject({ recommendation: 'none', reason: 'global-adjustment' });
    expect(inspectLocalSpatialGoalPreflight('Keep the logo; then remove noise.')).toMatchObject({ recommendation: 'none', reason: 'global-adjustment' });
    for (const goal of ['Do not remove the logo.', 'Don’t remove text.', 'Never erase the sign.', 'Without removing people, improve contrast.']) {
      expect(inspectLocalSpatialGoalPreflight(goal)).toMatchObject({ recommendation: 'none' });
    }
  });

  it('does not let a layer-management target hide a later valid local cleanup target', () => {
    expect(inspectLocalSpatialGoalPreflight('Remove the text layer, then remove the logo from the background.')).toMatchObject({
      recommendation: 'local-region-cleanup', category: 'branding-or-text',
    });
    expect(inspectLocalSpatialGoalPreflight('Remove the text layer and erase the wires.')).toMatchObject({
      recommendation: 'local-region-cleanup', category: 'physical-artifact',
    });
  });

  it('fails closed for non-primitive strings, accessors, and bounded length', () => {
    let getterCalled = false;
    const hostile = Object.defineProperty({}, 'goal', { enumerable: true, get: () => { getterCalled = true; return 'remove logo'; } });
    for (const value of [null, undefined, 4, new String('remove logo'), hostile]) {
      expect(inspectLocalSpatialGoalPreflight(value)).toMatchObject({ recommendation: 'none', reason: 'not-a-primitive-string' });
    }
    expect(getterCalled).toBe(false);
    expect(inspectLocalSpatialGoalPreflight('remove logo ' + 'x'.repeat(LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH))).toMatchObject({ recommendation: 'none', reason: 'goal-too-long' });
    expect(inspectLocalSpatialGoalPreflight('remove logo' + ' '.repeat(LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH - 'remove logo'.length))).toMatchObject({ recommendation: 'local-region-cleanup' });
  });
});

describe('local spatial treatment preflight', () => {
  it('exports the closed treatment vocabulary and recommends only clear local intents', () => {
    expect(LOCAL_SPATIAL_TREATMENTS).toEqual(['content-aware-fill', 'opaque-cover', 'regional-gaussian-blur']);
    expect(inspectLocalSpatialTreatmentPreflight('Remove logos and dust spots.')).toMatchObject({
      recommendation: 'suggest-treatment', suggestedTreatment: 'content-aware-fill', reason: 'recognized-local-removal',
    });
    expect(inspectLocalSpatialTreatmentPreflight('Redact the license plates.')).toMatchObject({
      recommendation: 'suggest-treatment', suggestedTreatment: 'opaque-cover', reason: 'recognized-explicit-opaque-cover',
    });
    expect(inspectLocalSpatialTreatmentPreflight('BLACK OUT faces.')).toMatchObject({
      recommendation: 'suggest-treatment', suggestedTreatment: 'opaque-cover', reason: 'recognized-explicit-opaque-cover',
    });
  });

  it('never chooses a treatment for negated, mixed, unsupported, or ambiguous wording', () => {
    for (const goal of [
      'Do not remove the logo.', 'Never redact faces.', 'Without blacking out plates, improve the image.',
      'Do not remove or redact faces.', 'Do not ever remove the logo.', 'Avoid removing the logo.',
      'Remove no logos.', 'Remove everything except faces.', 'Do not blur or redact faces.',
      'Neither remove nor redact faces.', 'Remove nothing instead.',
    ]) {
      expect(inspectLocalSpatialTreatmentPreflight(goal)).toMatchObject({ recommendation: 'none', suggestedTreatment: null });
    }
    expect(inspectLocalSpatialTreatmentPreflight('Remove the logo and redact the license plate.')).toMatchObject({
      recommendation: 'review-without-suggestion', suggestedTreatment: null, reason: 'mixed-supported-treatments',
    });
    for (const goal of ['Pixelate license plates.', 'Mosaic the people.', 'Smudge the watermark.']) {
      expect(inspectLocalSpatialTreatmentPreflight(goal)).toMatchObject({ recommendation: 'none', suggestedTreatment: null });
    }
    for (const goal of ['Hide the logo.', 'Cover faces.', 'Obscure the license plates.', 'Mask people.', 'Anonymize faces.']) {
      expect(inspectLocalSpatialTreatmentPreflight(goal)).toMatchObject({ recommendation: 'none', suggestedTreatment: null });
    }
  });

  it('supports bounded comma lists but never infers a target from a pronoun', () => {
    expect(inspectLocalSpatialTreatmentPreflight('Remove the plates, wires, and signs.')).toMatchObject({
      recommendation: 'suggest-treatment', suggestedTreatment: 'content-aware-fill',
    });
    expect(inspectLocalSpatialTreatmentPreflight('Redact faces, license plates, and people.')).toMatchObject({
      recommendation: 'suggest-treatment', suggestedTreatment: 'opaque-cover',
    });
    expect(inspectLocalSpatialTreatmentPreflight('Remove the logo. Redact it.')).toMatchObject({ recommendation: 'none', suggestedTreatment: null });
    expect(inspectLocalSpatialTreatmentPreflight('Redact it.')).toMatchObject({
      recommendation: 'none', suggestedTreatment: null, reason: 'no-spatial-treatment-pair',
    });
  });

  it('fails closed for layer and global work even when local wording is also present', () => {
    for (const goal of [
      'Remove the logo layer, then remove the wire.',
      'Redact the faces layer.',
      'Move to a new layer and redact faces.',
    ]) expect(inspectLocalSpatialTreatmentPreflight(goal)).toMatchObject({ recommendation: 'none' });
    for (const goal of [
      'Remove the wire and improve contrast.',
      'Redact faces, then fix the colour balance.',
      'Crop the whole image, then remove the logo.',
      'Sharpen the entire photo, then redact faces.',
    ]) expect(inspectLocalSpatialTreatmentPreflight(goal)).toMatchObject({ recommendation: 'none' });
  });

  it('normalizes Unicode, bounds work, rejects hostile values, and leaks no submitted text', () => {
    const normalized = inspectLocalSpatialTreatmentPreflight('Ｒｅｄａｃｔ　ｔｈｅ　ｆａｃｅｓ…');
    expect(normalized).toMatchObject({ recommendation: 'suggest-treatment', suggestedTreatment: 'opaque-cover' });
    const secret = 'remove logo SECRET-LOCAL-TEXT-DO-NOT-RETAIN';
    const output = inspectLocalSpatialTreatmentPreflight(secret);
    expect(JSON.stringify(output)).not.toContain('SECRET-LOCAL-TEXT-DO-NOT-RETAIN');
    expect(Object.isFrozen(output)).toBe(true);
    expect(Object.getPrototypeOf(output)).toBe(null);
    expect(Object.isFrozen(LOCAL_SPATIAL_TREATMENTS)).toBe(true);
    expect(Object.isFrozen(inspectLocalSpatialTreatmentPreflight('blur faces'))).toBe(true);
    expect(inspectLocalSpatialTreatmentPreflight('remove logo ' + 'x'.repeat(LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH))).toMatchObject({ reason: 'goal-too-long' });
    expect(inspectLocalSpatialTreatmentPreflight('remove logo' + ' '.repeat(LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH - 'remove logo'.length))).toMatchObject({ suggestedTreatment: 'content-aware-fill' });

    let trapCalled = false;
    const hostile = new Proxy({}, { get: () => { trapCalled = true; throw new Error('must not read'); } });
    for (const value of [new String('remove logo'), hostile, { toString: () => 'redact faces' }]) {
      expect(inspectLocalSpatialTreatmentPreflight(value)).toMatchObject({ recommendation: 'none', reason: 'not-a-primitive-string' });
    }
    expect(trapCalled).toBe(false);
  });

  it('does not mistake reported commands or descriptive color words for executable local treatment', () => {
    for (const goal of [
      'Please add the words “remove logo”.', 'Can you explain how to remove a logo?',
      'Type “redact faces”.', 'Say remove logo.', 'Put “remove logo” in a caption title.',
    ]) {
      expect(inspectLocalSpatialTreatmentPreflight(goal)).toMatchObject({ recommendation: 'none', suggestedTreatment: null });
    }
    expect(inspectLocalSpatialTreatmentPreflight('Remove the white license plate.')).toMatchObject({
      recommendation: 'suggest-treatment', suggestedTreatment: 'content-aware-fill',
    });
    expect(inspectLocalSpatialTreatmentPreflight('Redact the color label.')).toMatchObject({
      recommendation: 'suggest-treatment', suggestedTreatment: 'opaque-cover',
    });
    expect(inspectLocalSpatialTreatmentPreflight('Delete the printed words from the poster.')).toMatchObject({
      recommendation: 'suggest-treatment', suggestedTreatment: 'content-aware-fill',
    });
  });

  it('fails closed for any layer token or non-local editor operation anywhere in the goal', () => {
    for (const goal of [
      'Remove the logo; keep the layers unchanged.', 'Redact faces, then crop.', 'Rotate and remove the logo.',
      'Resize then redact faces.', 'Flip and remove logo.', 'Straighten, then redact faces.',
      'Sharpen and remove logo.', 'Scale then redact faces.', 'Brighten and remove logo.',
      'Darken then redact faces.', 'Desaturate and remove logo.', 'Saturate then redact faces.', 'Denoise and remove logo.',
    ]) expect(inspectLocalSpatialTreatmentPreflight(goal)).toMatchObject({ recommendation: 'none' });
  });

  it('accepts only fully consumed anchored action clauses', () => {
    expect(inspectLocalSpatialTreatmentPreflight('Redact faces and black out license plates.')).toMatchObject({ recommendation: 'suggest-treatment', suggestedTreatment: 'opaque-cover' });
    expect(inspectLocalSpatialTreatmentPreflight('Remove people but redact plates.')).toMatchObject({ recommendation: 'review-without-suggestion' });
    for (const goal of [
      'Pixelate faces, then redact plates.', 'Hide faces and redact plates.',
      'Mosaic the background and remove logos.', 'Remove logos with no trace.', 'Redact plates without changing background.',
      'Display remove logo.', 'Insert redact faces.', 'A slogan: remove logo.', 'Remove logo and add vignette.',
      'Remove logo in grayscale.', 'Redact faces at a warmer temperature.',
    ]) expect(inspectLocalSpatialTreatmentPreflight(goal)).toMatchObject({ recommendation: 'none' });
  });

  it('never suggests when an unsupported leading or trailing clause is present', () => {
    for (const prefix of ['blur faces then', 'display this:', 'rotate photo and']) {
      expect(inspectLocalSpatialTreatmentPreflight(`${prefix} remove logos.`)).toMatchObject({ recommendation: 'none' });
    }
    for (const suffix of ['then blur faces', 'with a vignette', 'at grayscale']) {
      expect(inspectLocalSpatialTreatmentPreflight(`Remove logos ${suffix}.`)).toMatchObject({ recommendation: 'none' });
    }
  });

  it('suggests only explicit imperative regional blur and keeps all three treatment families advisory', () => {
    for (const goal of ['Blur faces.', 'Blur license plates.']) {
      const result = inspectLocalSpatialTreatmentPreflight(goal);
      expect(result).toMatchObject({ recommendation: 'suggest-treatment', suggestedTreatment: 'regional-gaussian-blur', reason: 'recognized-regional-gaussian-blur' });
      expect(result.message).toContain('cosmetic only');
      expect(result.message).toContain('not secure redaction');
    }
    expect(inspectLocalSpatialTreatmentPreflight('Remove logos, redact faces, and blur license plates.')).toMatchObject({
      recommendation: 'review-without-suggestion', suggestedTreatment: null, reason: 'mixed-supported-treatments',
    });
    for (const goal of ['Blurred faces.', 'Anonymize faces.', 'Hide faces.', 'Obscure faces.', 'Cover faces.', 'Mask faces.', 'Do not blur faces.', 'Explain how to blur faces.']) {
      expect(inspectLocalSpatialTreatmentPreflight(goal)).toMatchObject({ recommendation: 'none', suggestedTreatment: null });
    }
  });

  it('rejects normalized quote and backtick boundaries before parsing a command', () => {
    for (const quote of ["'", '‘', '’', '‚', '“', '”', '«', '»', '‹', '›', '「', '」', '『', '』', '｀', '`']) {
      expect(inspectLocalSpatialTreatmentPreflight(`${quote}remove logo${quote}`)).toMatchObject({ recommendation: 'none' });
    }
  });

  it('does not inherit a polluted then property on classifier records', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(Object.prototype, 'then');
    let thenCalled = false;
    Object.defineProperty(Object.prototype, 'then', { configurable: true, value: () => { thenCalled = true; } });
    try {
      const result = inspectLocalSpatialTreatmentPreflight('Redact faces.');
      expect(await Promise.resolve(result)).toBe(result);
      expect(thenCalled).toBe(false);
    } finally {
      if (descriptor) Object.defineProperty(Object.prototype, 'then', descriptor);
      else delete (Object.prototype as { then?: unknown }).then;
    }
  });
});
