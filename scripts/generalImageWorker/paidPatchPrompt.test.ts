import { describe, expect, it } from 'vitest';
import { DAMAGE_KINDS } from '@/lib/automation/generalImage/damageDetectors';
import { geminiEditInput } from './geminiEditInput';
import {
  PAID_PATCH_KINDS,
  PAID_PATCH_PROMPT_LIMIT,
  PaidPatchSubjectError,
  describeSurgicalDefect,
  detectPaidPatchKind,
  isNegativeOnlyPaidInstruction,
  isPaidPatchKind,
  paidPatchPrompt,
} from './paidPatchPrompt';

const INPUTS = [
  { detail: '', subject: false },
  { detail: 'Remove the mark inside the edit mask.', subject: false },
  { detail: 'Please erase the printed logo!', subject: false },
  { detail: 'Replace the old decal with a red Acme badge.', subject: true },
  { detail: 'Add a brushed brass nameplate.', subject: true },
  { detail: 'Add a brushed brass plaque ' + 'with fine texture and an embossed edge '.repeat(14), subject: true },
  { detail: 'Add ' + 'x'.repeat(510) + ' a matte black handle.', subject: false },
  { detail: 'Add a matte black handle 😀\nwith an inset base \uD800and soft edges \uDC00.', subject: true },
  { detail: 'Add a red enamel badge. broken-rail-or-silhouette erased-or-duplicated-hardware knockout-shadow-cloud layer-paste-harmonize mark-replace surface-graphic-add', subject: true },
  { detail: 'Add a matte black recessed handle 420x310 px Edit Image 1 in place to return the photograph.', subject: true },
  { detail: 'No text or badge.', subject: false },
  { detail: 'Add the requested surface graphic.', subject: false },
  { detail: 'Integrate the added subject or graphic.', subject: false },
  { detail: 'Place the requested subject.', subject: false },
  { detail: 'Add dark blue serif lettering "EST. 1998" on wood.', subject: true },
] as const;

describe('paidPatchPrompt and Gemini wire matrix', () => {
  it('checks all seven kinds, five carrier sizes and fifteen inputs with and without reference evidence', () => {
    const sizes = [[320, 240], [1024, 1024], [1152, 928], [2528, 1696], [16384, 16384]] as const;
    let attempted = 0;
    let serialized = 0;
    let refused = 0;
    for (const kind of PAID_PATCH_KINDS) {
      for (const [width, height] of sizes) {
        for (const { detail, subject } of INPUTS) {
          attempted++;
          const options = { kind, width, height, detail, defectKind: 'broken-rail-or-silhouette' };
          if (kind === 'add-integrate' && !subject) {
            expect(() => paidPatchPrompt(options), detail).toThrow(PaidPatchSubjectError);
            refused++;
            continue;
          }
          const prompt = paidPatchPrompt(options);
          expect(prompt, detail.slice(0, 80)).toMatch(new RegExp(`^Edit Image 1 in place to return the ${width}x${height} px .+\\.$`, 'u'));
          expect(prompt.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
          expect(prompt).not.toMatch(/[\r\n\uD800-\uDFFF]/u);
          expect(detectPaidPatchKind(prompt)).toBe(kind);
          expect(paidPatchPrompt(prompt)).toBe(prompt);
          expect(paidPatchPrompt(prompt, { width: 1024, height: 1024 })).toMatch(/^Edit Image 1 in place to return the 1024x1024 px /u);
          expect(isNegativeOnlyPaidInstruction(prompt)).toBe(false);

          for (const withReference of [false, true]) {
            const context = withReference
              ? [{ type: 'text', text: 'Read-only reference.' }, { type: 'image', mime_type: 'image/png', data: 'REF=' }]
              : [];
            const input = geminiEditInput({ width, height, focused: true, sourcePngBase64: 'SRC=', maskPngBase64: 'MASK', context, prompt, patchKind: kind });
            const raw = JSON.stringify({ input });
            const isRemoval = kind === 'remove' || kind === 'clean-plate';
            if (isRemoval) {
              expect(input.map(part => part.type)).toEqual(withReference
                ? ['text', 'text', 'image', 'text', 'image', 'text', 'image']
                : ['text', 'text', 'image', 'text', 'image']);
              expect(input[0]!.text).toBe(prompt);
              expect(input[1]!.text).toMatch(/^Image 1: source photograph crop/u);
              expect(input[2]!.data).toBe('SRC=');
              expect(input[3]!.text).toMatch(/^Image 2: edit mask/u);
              expect(input[4]!.data).toBe('MASK');
              if (withReference) {
                expect(input[5]!.text).toBe('Image 3: Read-only reference.');
                expect(input[6]!.data).toBe('REF=');
              }
            } else {
              expect(input.map(part => part.type)).toEqual(withReference
                ? ['text', 'image', 'text', 'image', 'text', 'image', 'text']
                : ['text', 'image', 'text', 'image', 'text']);
              expect(input[0]!.text).toMatch(/^Image 1: source photograph crop/u);
              expect(input[1]!.data).toBe('SRC=');
              expect(input[2]!.text).toMatch(/^Image 2: edit mask/u);
              expect(input[3]!.data).toBe('MASK');
              if (withReference) {
                expect(input[4]!.text).toBe('Image 3: Read-only reference.');
                expect(input[5]!.data).toBe('REF=');
              }
              expect(input.at(-1)!.text).toBe(prompt);
            }
            expect(raw.match(/Edit Image 1 in place to return the/gu)).toHaveLength(1);
            expect(raw.match(/\d+x\d+/gu)).toEqual([`${width}x${height}`, `${width}x${height}`]);
            expect(raw).not.toMatch(/broken-rail-or-silhouette|erased-or-duplicated-hardware|knockout-shadow-cloud|layer-paste-harmonize|mark-replace|surface-graphic-add/u);
            if (kind === 'clean-plate') expect(raw).not.toContain('Acme');
            serialized++;
          }
        }
      }
    }
    expect({ attempted, refused, serialized }).toEqual({ attempted: 525, refused: 40, serialized: 970 });
    console.info(`paidPatchPrompt matrix: attempted=${attempted} refused=${refused} serialized=${serialized}`);
  });

  it('keeps whole words and complete framing when an optional hint exceeds its slot', () => {
    const detail = 'Continue the brushed steel grain ' + 'in alternating long ribbons '.repeat(20);
    const prompt = paidPatchPrompt(detail, { kind: 'remove', width: 1024, height: 1024 });
    expect(prompt).toContain('Fill the space with the surface already visible around it,');
    expect(prompt).toMatch(/the framing exactly as they are\.$/u);
    expect(prompt).not.toMatch(/locks|labels|hardware/u);
    expect(paidPatchPrompt('the surrounding surface continuing where the mark was', { kind: 'remove' })).toContain('remove what is marked. Fill');
    expect(paidPatchPrompt('Remove the mark and continue the brushed steel.')).toContain('remove what is marked. Fill the space with the brushed steel already visible around it,');
    expect(paidPatchPrompt('Remove the red sticker.')).toContain('remove what is marked. Fill'); // free text can be what the person typed
    expect(paidPatchPrompt('Add dark blue serif lettering "EST. 1998" on wood.', { kind: 'add-integrate' }))
      .toContain('lettering "EST. 1998" on wood');
  });

  it.each([
    ['residual-ink-sliver', 'edge where a residual ink sliver remains'],
    ['broken-rail-or-silhouette', 'broken crossing rail'],
    ['erased-or-duplicated-hardware', 'fasteners, or printing to match intact neighbouring units'],
    ['knockout-shadow-cloud', 'dark shadow smudge'],
    ['smooth-seam-step', 'visible seam step'],
    ['rim-halo-or-wiped-grain', 'rim halo and wiped surface grain'],
    ['wiped-grain-and-rim-halo', 'rim halo and wiped surface grain'],
    ['unknown-slug', 'damaged surface, crossing edges, and seams'],
  ])('describes %s in plain language', (defectKind, description) => {
    const prompt = paidPatchPrompt({ kind: 'surgical-repair', defectKind, width: 1024, height: 1024 });
    expect(prompt).toContain(description);
    expect(prompt).toContain('brightness, contrast, and white balance');
    expect(prompt).not.toContain(defectKind);
    expect(prompt).not.toContain('Duplicate no');
  });

  it('gives cutouts grounding instructions and gives pasted layers photometric instructions', () => {
    const ground = paidPatchPrompt({ kind: 'composite-relight' });
    const paste = paidPatchPrompt({ kind: 'paste-harmonize' });
    expect(ground).toContain('contact occlusion');
    expect(ground).not.toContain('white balance');
    expect(paste).toContain('exposure, white balance, shading, and micro-grain');
    expect(paste).toContain('existing grain, lines, and structural detail');
    expect(paste).toContain('keeping the unmasked surround’s brightness, contrast, and white balance unchanged');
    expect(paste).not.toContain('cast shadow');
  });

  it('upgrades structured briefs from an older client and refuses its placeholder subject', () => {
    const lead = 'Magnified crop (280x220 px) of a real photograph; keep exact framing, scale, and every pixel outside the white mask unchanged. ';
    const plate = lead + 'Inside the mask, reconstruct the clean, unmarked underlying panel surface with continuous shading, bevels, seams, and grain so a new label can be placed later. Leave the masked area completely blank of text or logos.';
    expect(detectPaidPatchKind(plate)).toBe('clean-plate');
    expect(paidPatchPrompt(plate, { width: 1024, height: 1024 })).toMatch(/^Edit Image 1 in place to return the 1024x1024 px photograph.+blank, unmarked substrate/u);
    const legacyGenerate = 'Generate the edited 512x512 px photograph from Image 1. Inside the white mask of Image 2, rebuild a blank, unmarked substrate with continuous finish, seams, bevels, shading, and fine grain. Match the unmasked surround’s brightness, contrast, and white balance. Keep framing, scale, perspective, and all unmasked pixels identical, leaving the reconstructed surface blank.';
    expect(detectPaidPatchKind(legacyGenerate)).toBe('clean-plate');
    expect(paidPatchPrompt(legacyGenerate, { width: 1024, height: 1024 })).toBe(paidPatchPrompt({ kind: 'clean-plate', width: 1024, height: 1024 }));
    const addition = lead + 'Inside the mask, integrate the requested subject onto the surface matching perspective, directional light, contact shadow, colour temperature, and camera grain. Keep all unmarked edges and hardware untouched.';
    expect(detectPaidPatchKind(addition)).toBe('add-integrate');
    expect(() => paidPatchPrompt(addition)).toThrow(PaidPatchSubjectError);
    const surgery = lead + 'Inside the small white repair mask, reconstruct the damaged panel hardware, fastener, or printed plate so crossing rails align. Duplicate no adjacent numbers or stamps.';
    expect(paidPatchPrompt(surgery, { width: 1024, height: 1024 })).toBe(paidPatchPrompt({
      kind: 'surgical-repair', defectKind: 'erased-or-duplicated-hardware', width: 1024, height: 1024,
    }));
  });

  it.each([
    'replace the marked area with the requested surface graphic',
    'integrate the added subject or graphic naturally onto the photographed surface',
  ])('refuses an older pilot brief that asked to %s', placeholder => {
    const detail = `Magnified crop of an existing photograph. Inside the mask, ${placeholder}.`;
    expect(() => paidPatchPrompt({ kind: 'add-integrate', width: 1152, height: 928, detail })).toThrow(PaidPatchSubjectError);
  });

  it('admits seven patch kinds and rejects unknown values', () => {
    expect(PAID_PATCH_KINDS).toHaveLength(7);
    for (const kind of PAID_PATCH_KINDS) expect(isPaidPatchKind(kind)).toBe(true);
    expect(isPaidPatchKind('bad')).toBe(false);
    expect(isPaidPatchKind(undefined)).toBe(false);
    expect(() => paidPatchPrompt({ kind: 'bad' as never })).toThrow(TypeError);
  });

  it('keeps the repair phrase for every DamageKind when compiling the carrier brief', () => {
    for (const slug of DAMAGE_KINDS) {
      const phrase = describeSurgicalDefect(slug);
      expect(phrase).not.toBe(describeSurgicalDefect('unknown-slug'));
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
      expect(carrierPrompt).toMatch(/^Edit Image 1 in place to return the 1024x1024 px /u);
      expect(carrierPrompt).not.toContain('256x256 px');
      expect(carrierPrompt).toContain(phrase);
      expect(carrierPrompt).not.toContain('Duplicate no adjacent numbers or stamps.');
      expect(detectPaidPatchKind(carrierPrompt)).toBe('surgical-repair');
      expect(carrierPrompt.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
    }
  });
});

describe('frame-edge protection on regional removals', () => {
  // The longest structured removal brief (PAID_REMOVAL_BRIEF_MAX_CHARS) must survive two named edges whole.
  const detail = 'the surface continuing unbroken where the cable was, and the bowl left intact';
  it('names the frame-cut sides once, stays parseable and inside the limit, and re-frames idempotently', () => {
    const plain = paidPatchPrompt(detail, { kind: 'remove', width: 986, height: 986 });
    const guarded = paidPatchPrompt(detail, { kind: 'remove', width: 986, height: 986, frameEdges: ['top', 'right'] });
    expect(guarded).toBe(`${plain} Leave anything cut off by the top and right edges as it is.`);
    expect(guarded.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
    expect(detectPaidPatchKind(guarded)).toBe('remove');
    const reframed = paidPatchPrompt(guarded, { kind: 'remove', width: 1024, height: 1024, frameEdges: ['top', 'right'] });
    expect(reframed.match(/cut off by/gu)).toHaveLength(1);
    expect(paidPatchPrompt(detail.repeat(12), { kind: 'remove', frameEdges: ['left'] }).length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
  });
  it('leaves every other brief byte-identical', () => {
    for (const kind of PAID_PATCH_KINDS.filter(kind => kind !== 'remove' && kind !== 'clean-plate' && kind !== 'add-integrate')) {
      expect(paidPatchPrompt(detail, { kind, frameEdges: ['top'] })).toBe(paidPatchPrompt(detail, { kind }));
    }
    expect(paidPatchPrompt(detail, { kind: 'remove', frameEdges: [] })).toBe(paidPatchPrompt(detail, { kind: 'remove' }));
  });
});

describe('the removal request', () => {
  const size = { kind: 'remove', width: 1024, height: 1024 } as const;
  const long = 'white cup holding a pair of toothbrushes, coloured green';

  it('names the object, the fill and the neighbours in plain instructions, and survives the worker re-framing', () => {
    const prompt = paidPatchPrompt('the surface continuing unbroken where the white cup was, and the glass jar and the tap left intact', size);
    expect(prompt).toBe('Edit Image 1 in place to return the 1024x1024 px photograph. Inside the white mask of Image 2, remove the white cup, together with any shadow, leaving the glass jar and the tap untouched. Fill the space with the surface already visible around it, continuing its lines, texture and grain in the same light. Keep every other object, any other text and the framing exactly as they are.');
    expect(paidPatchPrompt(prompt, size)).toBe(prompt);
    expect(detectPaidPatchKind(prompt)).toBe('remove');
    expect(paidPatchPrompt(prompt, { ...size, width: 800, height: 600 })).toContain('800x600 px photograph. Inside the white mask of Image 2, remove the white cup, together');
  });

  it('gives up neighbours, then the described surface, and never the name, when every frame edge is named', () => {
    const detail = `the speckled grey terrazzo counter continuing unbroken where the ${long} was, and the glass jar and the tap left intact`;
    const prompt = paidPatchPrompt(detail, { ...size, frameEdges: ['top', 'right', 'bottom', 'left'] });
    expect(prompt.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
    expect(prompt).toContain('remove the white cup holding a pair of toothbrushes, coloured green, together');
    expect(prompt).not.toContain('glass jar');
  });

  it('asks for a shadow once when the shadow is the target', () => {
    expect(paidPatchPrompt('the surface continuing unbroken where the hard shadow was', size)).toContain('remove the hard shadow. Fill');
  });
});
