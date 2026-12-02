import { describe, expect, it } from 'vitest';
import { DAMAGE_KINDS } from '@/lib/automation/generalImage/damageDetectors';
import {
  PAID_PATCH_KINDS,
  PAID_PATCH_PROMPT_LIMIT,
  SURGICAL_DEFECT_PHRASES,
  describeSurgicalDefect,
  detectPaidPatchKind,
  isNegativeOnlyPaidInstruction,
  isPaidPatchKind,
  paidPatchPrompt,
  type PaidPatchKind,
} from './paidPatchPrompt';

const NEGATIVE_ONLY_INPUTS = [
  'Remove the mark inside the edit mask.',
  'Delete the red sticker.',
  'Erase the printed logo!',
  'Strip the promotional text.',
  'Do not leave any watermark.',
  'No text or badge.',
] as const;

const POSITIVE_MARKERS: Readonly<Record<PaidPatchKind, RegExp>> = {
  remove: /Inside the mask, seamlessly continue the surrounding surface material/u,
  'clean-plate': /Inside the mask, reconstruct the clean, unmarked underlying panel surface/u,
  'composite-relight': /Inside the mask, ground the subject onto the surface with physically accurate contact occlusion/u,
  'surgical-repair': /Inside the small white repair mask, reconstruct the damaged .+ so crossing rails/u,
  'add-integrate': /Inside the mask, integrate .+ onto the surface matching perspective/u,
  'outpaint-frame': /In the white border area, naturally continue the surrounding background surface/u,
};

describe('paidPatchPrompt six task-typed positive templates', () => {
  it('renders all six templates <= 400 chars with {W}x{H} framing headers and 0 negative-only instructions', () => {
    const sizes = [
      [320, 240],
      [1024, 1024],
      [1152, 928],
      [2528, 1696],
      [16384, 16384],
    ] as const;
    const details = [
      '',
      ...NEGATIVE_ONLY_INPUTS,
      'Remove the painted lettering.\nContinue the fine wood grain. '.repeat(25),
      'Brushed stainless steel with subtle vertical grain.',
      `Add a brushed brass nameplate ${'😀'.repeat(120)}`,
    ];

    let reached = 0;
    let triggered = 0;
    let negativeOnlyOutputs = 0;

    for (const kind of PAID_PATCH_KINDS) {
      for (const [width, height] of sizes) {
        for (const detail of details) {
          reached += 1;
          const prompt = paidPatchPrompt(detail, {
            kind,
            width,
            height,
            ...(kind === 'surgical-repair' ? { defectKind: 'broken rail and door junction' } : {}),
          });
          expect(prompt.length, `${kind} ${width}x${height}`).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
          expect(prompt).not.toMatch(/[\r\n]/u);
          expect(prompt).not.toMatch(/[\uD800-\uDBFF]$/u);
          expect(prompt).toContain(`(${width}x${height} px)`);
          expect(prompt).toMatch(POSITIVE_MARKERS[kind]);
          expect(prompt).not.toMatch(/^(?:remove|delete|erase|strip)\b/iu);
          expect(prompt).not.toContain('Remove the mark inside the edit mask.');
          expect(detectPaidPatchKind(prompt)).toBe(kind);
          if (isNegativeOnlyPaidInstruction(prompt)) negativeOnlyOutputs += 1;
          if (kind === 'outpaint-frame') {
            expect(prompt).toMatch(new RegExp(`^Full-bleed canvas \\(${width}x${height} px\\) extending an existing photograph;`));
          } else {
            expect(prompt).toMatch(new RegExp(`^Magnified crop \\(${width}x${height} px\\) of a `));
          }
          triggered += 1;
        }
      }
    }

    expect(negativeOnlyOutputs).toBe(0);
    console.info(`paidPatchPrompt matrix: reached=${reached} triggered=${triggered} negativeOnlyOutputs=${negativeOnlyOutputs}`);
  });

  it('keeps clean-plate strictly blank of replacement logo wording and strips negative-only removal clauses', () => {
    const cleanPlate = paidPatchPrompt('Replace the old decal with the Acme Brand logo in red.', {
      kind: 'clean-plate',
      width: 1024,
      height: 1024,
    });
    expect(cleanPlate).toContain('Magnified crop (1024x1024 px) of a real photograph;');
    expect(cleanPlate).toContain('Leave the masked area completely blank of text or logos.');
    expect(cleanPlate).not.toContain('Acme');
    expect(cleanPlate).not.toContain('Replace');
    expect(cleanPlate.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);

    const removeMixed = paidPatchPrompt('Remove the painted lettering.\nContinue the fine wood grain.', {
      kind: 'remove',
      width: 1152,
      height: 928,
    });
    expect(removeMixed).not.toContain('Remove the painted lettering.');
    expect(removeMixed).toContain('Continue the fine wood grain.');
    expect(removeMixed.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);

    const removeConjunction = paidPatchPrompt('Remove the printed mark and continue the brushed steel.', {
      kind: 'remove',
      width: 1024,
      height: 1024,
    });
    expect(removeConjunction).not.toContain('Remove the printed mark');
    expect(removeConjunction).toContain('Continue the brushed steel.');

    const removeNegativeOnly = paidPatchPrompt('Remove the red sticker.', {
      kind: 'remove',
      width: 1024,
      height: 1024,
    });
    expect(removeNegativeOnly.endsWith('Add no new text, numbers, or objects.')).toBe(true);
    expect(removeNegativeOnly).not.toContain('Remove the red sticker');
  });

  it('formats surgical-repair defectKind, add-integrate subject, composite-relight, and outpaint-frame cleanly', () => {
    const surgical = paidPatchPrompt('', {
      kind: 'surgical-repair',
      defectKind: 'erased lock bevel.',
      width: 1200,
      height: 896,
    });
    expect(surgical).toContain('Magnified crop (1200x896 px) of a photograph;');
    expect(surgical).toContain('reconstruct the damaged erased lock bevel so crossing rails');
    expect(surgical).toContain('Duplicate no adjacent numbers or stamps.');
    expect(surgical.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);

    const surgicalFallback = paidPatchPrompt('Remove the artifact.', {
      kind: 'surgical-repair',
      width: 1024,
      height: 1024,
    });
    expect(surgicalFallback).toContain('reconstruct the damaged surface so crossing rails');

    const add = paidPatchPrompt('Add a brushed brass plaque.', {
      kind: 'add-integrate',
      width: 1024,
      height: 1024,
    });
    expect(add).toContain('Inside the mask, integrate a brushed brass plaque onto the surface matching perspective');
    expect(add).not.toContain('integrate Add');
    expect(add.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);

    const relight = paidPatchPrompt('Move the product left.', {
      kind: 'composite-relight',
      width: 1264,
      height: 848,
    });
    expect(relight).toContain('Magnified crop (1264x848 px) of a real photograph;');
    expect(relight).toContain('Do not move or reshape the subject.');
    expect(relight).not.toContain('Move the product left');

    const outpaint = paidPatchPrompt('Soft studio cyclorama wall.', {
      kind: 'outpaint-frame',
      width: 2528,
      height: 1696,
    });
    expect(outpaint).toContain('Full-bleed canvas (2528x1696 px) extending an existing photograph;');
    expect(outpaint).toContain('Soft studio cyclorama wall.');
    expect(outpaint.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
  });

  it('is idempotent and re-frames crop templates cleanly to provider carrier dimensions without double-wrapping', () => {
    const cases: readonly { readonly kind: PaidPatchKind; readonly detail: string; readonly defectKind?: string }[] = [
      { kind: 'remove', detail: 'Vertical brushed metal.' },
      { kind: 'clean-plate', detail: 'Replace old badge with new brand.' },
      { kind: 'composite-relight', detail: 'Studio floor.' },
      { kind: 'surgical-repair', detail: '', defectKind: 'broken horizontal rail' },
      { kind: 'add-integrate', detail: 'a matte black handle' },
      { kind: 'outpaint-frame', detail: 'Warm concrete floor.' },
    ];

    for (const entry of cases) {
      const cropPrompt = paidPatchPrompt(entry.detail, {
        kind: entry.kind,
        width: 420,
        height: 310,
        ...(entry.defectKind ? { defectKind: entry.defectKind } : {}),
      });
      // Idempotent when called again without options.
      expect(paidPatchPrompt(cropPrompt)).toBe(cropPrompt);
      // Carrier re-framing preserves kind and detail/defectKind while updating only {W}x{H}.
      const carrierPrompt = paidPatchPrompt(cropPrompt, { width: 1152, height: 928 });
      expect(carrierPrompt).toContain('(1152x928 px)');
      expect(carrierPrompt).not.toContain('(420x310 px)');
      expect(detectPaidPatchKind(carrierPrompt)).toBe(entry.kind);
      expect(carrierPrompt.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
      expect((carrierPrompt.match(/Magnified crop|Full-bleed canvas/gu) ?? []).length).toBe(1);
    }
  });

  it('rejects invalid kinds fail-closed and classifies negative-only strings accurately', () => {
    const invalidKinds = ['invalid', 'replace', '', null, 42];
    let adversarialRejected = 0;

    for (const bad of invalidKinds) {
      expect(isPaidPatchKind(bad)).toBe(false);
      expect(() => paidPatchPrompt('Surface grain.', { kind: bad as PaidPatchKind })).toThrow(TypeError);
      adversarialRejected += 1;
    }

    for (const negative of NEGATIVE_ONLY_INPUTS) {
      expect(isNegativeOnlyPaidInstruction(negative)).toBe(true);
    }
    expect(isNegativeOnlyPaidInstruction('Continue the brushed aluminum surface.')).toBe(false);
    expect(adversarialRejected).toBe(invalidKinds.length);
    console.info(`paidPatchPrompt guard: reached=${invalidKinds.length} triggered=${invalidKinds.length} adversarialRejected=${adversarialRejected}`);
  });

  it('maps every DamageKind slug to plain English and removes the contradictory stamp clause on hardware repair', () => {
    let reached = 0;
    for (const slug of DAMAGE_KINDS) {
      reached += 1;
      const phrase = describeSurgicalDefect(slug);
      expect(phrase).toBe(SURGICAL_DEFECT_PHRASES[slug]);
      expect(phrase).not.toContain('-');
      const cropPrompt = paidPatchPrompt('Repair the measured damage.', {
        kind: 'surgical-repair',
        defectKind: slug,
        width: 256,
        height: 256,
      });
      expect(cropPrompt).not.toContain(slug);
      expect(cropPrompt).toContain(phrase);
      expect(cropPrompt.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
      expect(detectPaidPatchKind(cropPrompt)).toBe('surgical-repair');

      const carrierPrompt = paidPatchPrompt(cropPrompt, { width: 1024, height: 1024 });
      expect(carrierPrompt).not.toContain(slug);
      expect(carrierPrompt).toContain('(1024x1024 px)');
      expect(carrierPrompt).not.toContain('(256x256 px)');
      expect(detectPaidPatchKind(carrierPrompt)).toBe('surgical-repair');
      expect(carrierPrompt.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);

      if (slug === 'erased-or-duplicated-hardware') {
        expect(cropPrompt).not.toContain('Duplicate no adjacent numbers or stamps.');
        expect(cropPrompt).toContain('Restore crisp, symmetrical hardware matching intact units.');
        expect(carrierPrompt).not.toContain('Duplicate no adjacent numbers or stamps.');
        expect(carrierPrompt).toContain('Restore crisp, symmetrical hardware matching intact units.');
      } else {
        expect(cropPrompt).toContain('Duplicate no adjacent numbers or stamps.');
      }
    }
    expect(reached).toBe(DAMAGE_KINDS.length);
  });
});
