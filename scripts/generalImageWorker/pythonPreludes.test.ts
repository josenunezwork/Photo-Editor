import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME, GENERAL_IMAGE_GLASS_RECESS_HELPER_REVISION, GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME, GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_REVISION, GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME, GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_REVISION, GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME, GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_REVISION, GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME, GENERAL_IMAGE_CONTACT_SHADOW_HELPER_REVISION, GENERAL_IMAGE_DEFRINGE_HELPER_NAME, GENERAL_IMAGE_DEFRINGE_HELPER_REVISION, GENERAL_IMAGE_HARMONIZE_HELPER_NAME, GENERAL_IMAGE_HARMONIZE_HELPER_REVISION, GENERAL_IMAGE_PYTHON_HELPER_NAMES, generalImageDefringeHelperSource, generalImagePythonHelperSource, generalImageShippedHelperSource, prepareGeneralImageProgram, programLineWithoutPrelude } from './pythonPreludes';

function shipped(prelude: string): { name: string; source: string } {
  const packed = /b64decode\('([A-Za-z0-9+/=]+)'\)/.exec(prelude)![1]!;
  return { name: /'<([a-z_]+)>'/.exec(prelude)![1]!, source: inflateSync(Buffer.from(packed, 'base64')).toString('utf8') };
}
const uses = 'def edit(images, context):\n    return defringe_subject_edges(images["source"], images["mask"][..., 3] > 0)\n';

describe('host-shipped Python helper preludes', () => {
  it('sends programs that never name a helper byte-identical', () => {
    const program = 'def edit(images, context):\n    my_defringe_subject_edges_x = 1\n';
    expect(prepareGeneralImageProgram(program)).toEqual({ program, lineOffset: 0 });
  });

  it('prepends exactly one line that unpacks the shipped helper source', () => {
    const prepared = prepareGeneralImageProgram(uses)!;
    expect(prepared.lineOffset).toBe(1);
    const [prelude, ...rest] = prepared.program.split('\n');
    expect(rest.join('\n')).toBe(uses);
    const packed = /b64decode\('([A-Za-z0-9+/=]+)'\)/.exec(prelude!)?.[1];
    const source = inflateSync(Buffer.from(packed!, 'base64')).toString('utf8');
    expect(source).toBe(generalImageShippedHelperSource(generalImageDefringeHelperSource()));
    expect(source).toContain(`DEFRINGE_REVISION = "${GENERAL_IMAGE_DEFRINGE_HELPER_REVISION}"`);
    expect(source).toContain('def defringe_subject_edges(image_rgba, subject_mask, *, band_px="auto",');
    expect(source).toContain('matte_foreground(');
    expect(source).toContain('"residualSegments"');
    expect(source).toContain('"imageEditBoxes"');
    // The prelude leaves well over half of the worker's program limit to the caller.
    expect(prelude!.length).toBeLessThan(16_384);
  });

  it('refuses rather than truncating when the prelude would exceed the worker limit', () => {
    const fits = prepareGeneralImageProgram(uses)!.program.length - uses.length;
    const longest = uses + '#'.repeat(GENERAL_IMAGE_LIMITS.maxProgramCharacters - fits - uses.length);
    expect(prepareGeneralImageProgram(longest)?.program.length).toBe(GENERAL_IMAGE_LIMITS.maxProgramCharacters);
    expect(prepareGeneralImageProgram(longest + '#')).toBeNull();
  });

  it('maps worker lines back to the caller program', () => {
    expect(programLineWithoutPrelude(3, 1)).toBe(2);
    expect(programLineWithoutPrelude(1, 1)).toBeNull();
    expect(programLineWithoutPrelude(null, 1)).toBeNull();
    expect(programLineWithoutPrelude(4, 0)).toBe(4);
  });

  it('ships the product-frame file once for both of its helpers, and the recolour helper with its edge refiner', () => {
    const both = prepareGeneralImageProgram('def edit(images, context):\n    m = images["mask"][..., 3] > 0\n    before = measure_product_frame(images["source"], m)\n    return fit_product_to_frame(images["source"], m)\n')!;
    expect(both.lineOffset).toBe(1);
    expect(shipped(both.program.split('\n')[0]!)).toEqual({ name: 'measure_product_frame', source: generalImageShippedHelperSource(generalImagePythonHelperSource('fit_product_to_frame')) });
    const fitOnly = prepareGeneralImageProgram('def edit(images, context):\n    return fit_product_to_frame(images["source"], images["mask"][..., 3] > 0)\n')!;
    expect(fitOnly.program.split('\n')[0]).toBe(both.program.split('\n')[0]);
    const recolor = prepareGeneralImageProgram('def edit(images, context):\n    return recolor_to_target(images["source"], images["mask"][..., 3] > 0, (1, 2, 3))\n')!;
    // recolor_to_target calls refine_mask_edges, so both ship, in registry order, though the program names one.
    expect(recolor.lineOffset).toBe(2);
    expect(recolor.program.split('\n').slice(0, 2).map(shipped)).toEqual([
      { name: GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME, source: generalImageShippedHelperSource(generalImagePythonHelperSource(GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME)) },
      { name: GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME, source: generalImageShippedHelperSource(generalImagePythonHelperSource(GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME)) },
    ]);
    expect(generalImagePythonHelperSource(GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME)).toContain('refine_mask_edges(image, weight, radius_px=3)');
    const refineOnly = prepareGeneralImageProgram('def edit(images, context):\n    a = refine_mask_edges(images["source"], images["mask"][..., 3] > 0)\n')!;
    expect(refineOnly.lineOffset).toBe(1);
    expect(shipped(refineOnly.program.split('\n')[0]!).name).toBe(GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME);
    expect(prepareGeneralImageProgram('# recolor_to_target refine_mask_edges\n')!.lineOffset).toBe(2);
    // The four product helpers together leave most of the program budget.
    const three = prepareGeneralImageProgram('# measure_product_frame fit_product_to_frame recolor_to_target\n')!;
    expect(three.lineOffset).toBe(3);
    // refine_mask_edges (about 2.7k characters packed) rides with recolor_to_target, whose kept-detail unmixing (v6) added
    // about 4.3k, whose outer-contour unmixing and edge counts (v7) added about 6.9k and whose texture term (v8) adds
    // about 2k; the longest live program in the 2026-11-12 receipts was 3.8k characters, so 5.5k left still keeps it.
    expect(GENERAL_IMAGE_LIMITS.maxProgramCharacters - three.program.length).toBeGreaterThan(5_500);
  });
  it('ships each named helper once, in registry order, one line per helper', () => {
    expect(GENERAL_IMAGE_PYTHON_HELPER_NAMES).toEqual([GENERAL_IMAGE_DEFRINGE_HELPER_NAME, GENERAL_IMAGE_HARMONIZE_HELPER_NAME, GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME, 'measure_product_frame', 'fit_product_to_frame', 'recolor_to_target', 'refine_mask_edges', GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME, GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME]);
    const program = 'def edit(images, context):\n    m = images["mask"][..., 3] > 0\n    r = add_contact_shadow(images["source"], m)\n    r = harmonize_subject_to_scene(r["pixels"], m)\n    r = add_contact_shadow(r["pixels"], m)\n    return r\n';
    const prepared = prepareGeneralImageProgram(program)!;
    expect(prepared.lineOffset).toBe(2);
    const lines = prepared.program.split('\n');
    expect(lines.slice(2).join('\n')).toBe(program);
    expect(lines.slice(0, 2).map(shipped)).toEqual([
      { name: GENERAL_IMAGE_HARMONIZE_HELPER_NAME, source: generalImageShippedHelperSource(generalImagePythonHelperSource(GENERAL_IMAGE_HARMONIZE_HELPER_NAME)) },
      { name: GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME, source: generalImageShippedHelperSource(generalImagePythonHelperSource(GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME)) },
    ]);
    const all = prepareGeneralImageProgram(`${uses}# ${GENERAL_IMAGE_HARMONIZE_HELPER_NAME} ${GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME}\n`)!;
    expect(all.lineOffset).toBe(3);
    expect(all.program.split('\n').slice(0, 3).map(line => shipped(line).name)).toEqual(GENERAL_IMAGE_PYTHON_HELPER_NAMES.slice(0, 3));
    // Every composite helper together (defringe + harmonize + contactShadow) still leaves over 4k characters for the caller program.
    expect(GENERAL_IMAGE_LIMITS.maxProgramCharacters - all.program.length).toBeGreaterThan(4_000);
  });

  it('ships the new helpers only on a whole-word reference and pins their revisions to the Python sources', () => {
    for (const name of [GENERAL_IMAGE_HARMONIZE_HELPER_NAME, GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME]) {
      const near = `def edit(images, context):\n    my_${name} = 1\n    ${name}_x = 2\n`;
      expect(prepareGeneralImageProgram(near)).toEqual({ program: near, lineOffset: 0 });
      const single = prepareGeneralImageProgram(`def edit(images, context):\n    return ${name}(images["source"], images["mask"][..., 3] > 0)\n`)!;
      expect(single.lineOffset).toBe(1);
      expect(shipped(single.program.split('\n')[0]!).name).toBe(name);
    }
    const harmonize = generalImagePythonHelperSource(GENERAL_IMAGE_HARMONIZE_HELPER_NAME);
    expect(harmonize).toContain(`HARMONIZE_REVISION = "${GENERAL_IMAGE_HARMONIZE_HELPER_REVISION}"`);
    expect(harmonize).toContain('def harmonize_subject_to_scene(image_rgba, subject_mask, *, strength=1.0, band_px=24, edit_mask=None,');
    expect(harmonize).toContain('measurements (flat\n    numbers, <= 20 keys');
    const shadow = generalImagePythonHelperSource(GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME);
    expect(shadow).toContain(`CONTACT_SHADOW_REVISION = "${GENERAL_IMAGE_CONTACT_SHADOW_HELPER_REVISION}"`);
    expect(shadow).toContain('def add_contact_shadow(image_rgba, subject_mask, *, light_dir_deg=None, contact_strength=0.5, cast_strength=0.0,');
    expect(GENERAL_IMAGE_CONTACT_SHADOW_HELPER_REVISION).toBe('add-contact-shadow-v4');
    expect(shadow).toContain('ground_mask=None, edit_mask=None, components="all",\n                       bridge_gap_px=0):');
    expect(shadow).toContain('measurements (<= 18 keys');
    const refine = generalImagePythonHelperSource(GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME);
    expect(refine).toContain(`REFINE_MASK_EDGES_REVISION = "${GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_REVISION}"`);
    expect(refine).toContain('def refine_mask_edges(image_rgba, mask, *, radius_px=3):');
    const recolorSource = generalImagePythonHelperSource(GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME);
    expect(recolorSource).toContain(`RECOLOR_TO_TARGET_REVISION = "${GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_REVISION}"`);
    expect(GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_REVISION).toBe('recolor-to-target-v9');
    expect(recolorSource).toContain('keep_details=True, grow_px=4,\n                      refine_edges=True, protect_mask=None, unmix_edges=True, texture=1.0, exclude_white_holes=True):');
    const unmixSource = generalImagePythonHelperSource(GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME);
    expect(unmixSource).toContain(`UNMIX_OVERLAY_TEXT_REVISION = "${GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_REVISION}"`);
    expect(GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_REVISION).toBe('unmix-overlay-text-v2');
    expect(unmixSource).toContain('def unmix_overlay_text(');
    const glassSource = generalImagePythonHelperSource(GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME);
    expect(glassSource).toContain(`GLASS_RECESS_REVISION = "${GENERAL_IMAGE_GLASS_RECESS_HELPER_REVISION}"`);
    expect(GENERAL_IMAGE_GLASS_RECESS_HELPER_REVISION).toBe('glass-recess-v2');
    expect(glassSource).toContain('def glass_recess(');
    const glassOnly = prepareGeneralImageProgram('def edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)\n')!;
    expect(glassOnly.lineOffset).toBe(1);
    expect(shipped(glassOnly.program.split('\n')[0]!).name).toBe(GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME);
    for (const source of [harmonize, shadow, refine, recolorSource, unmixSource, glassSource]) expect(source).not.toMatch(/^(?:import|from) (?!numpy|scipy|math)/m);
  });

  it('ships each helper with its comment-only lines blanked and nothing else changed', () => {
    for (const name of GENERAL_IMAGE_PYTHON_HELPER_NAMES) {
      const source = generalImagePythonHelperSource(name), lines = source.split('\n'), sent = generalImageShippedHelperSource(source).split('\n');
      expect(sent).toHaveLength(lines.length);
      const changed = lines.filter((line, index) => line !== sent[index]);
      expect(changed.length).toBeGreaterThan(0);
      for (const [index, line] of lines.entries()) if (line !== sent[index]) { expect(line).toMatch(/^\s*#/); expect(sent[index]).toBe(''); }
    }
    // A comment-looking line inside a docstring is text, not a comment, and is kept.
    const docstring = 'def f():\n    """Usage:\n    # not a comment\n    """\n    # a comment\n    return 1\n';
    expect(generalImageShippedHelperSource(docstring)).toBe('def f():\n    """Usage:\n    # not a comment\n    """\n\n    return 1\n');
  });

  it('checks the combined length of every shipped prelude, not each one alone', () => {
    const both = `${uses}# ${GENERAL_IMAGE_HARMONIZE_HELPER_NAME}\n`;
    const preludes = prepareGeneralImageProgram(both)!.program.length - both.length;
    const defringeOnly = prepareGeneralImageProgram(uses)!.program.length - uses.length;
    expect(preludes).toBeGreaterThan(defringeOnly);
    const padded = both + '#'.repeat(GENERAL_IMAGE_LIMITS.maxProgramCharacters - preludes - both.length);
    expect(prepareGeneralImageProgram(padded)?.program.length).toBe(GENERAL_IMAGE_LIMITS.maxProgramCharacters);
    expect(prepareGeneralImageProgram(padded + '#')).toBeNull();
    // The same caller program fits with the defringe prelude alone.
    expect(prepareGeneralImageProgram(padded.replace(`# ${GENERAL_IMAGE_HARMONIZE_HELPER_NAME}`, '#'))).not.toBeNull();
  });

  it('maps worker lines back past several preludes', () => {
    expect(programLineWithoutPrelude(5, 3)).toBe(2);
    expect(programLineWithoutPrelude(3, 3)).toBeNull();
    expect(programLineWithoutPrelude(2, 2)).toBeNull();
  });
});
