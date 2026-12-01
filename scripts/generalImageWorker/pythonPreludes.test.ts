import { execFileSync } from 'node:child_process';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_NAME, GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_REVISION, GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME, GENERAL_IMAGE_GLASS_RECESS_HELPER_REVISION, GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_NAME, GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_REVISION, GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME, GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_REVISION, GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME, GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_REVISION, GENERAL_IMAGE_REFINE_OVERLAY_RESIDUE_HELPER_NAME, GENERAL_IMAGE_REFINE_OVERLAY_RESIDUE_HELPER_REVISION, GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME, GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_REVISION, GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME, GENERAL_IMAGE_CONTACT_SHADOW_HELPER_REVISION, GENERAL_IMAGE_DEFRINGE_HELPER_NAME, GENERAL_IMAGE_DEFRINGE_HELPER_REVISION, GENERAL_IMAGE_HARMONIZE_HELPER_NAME, GENERAL_IMAGE_HARMONIZE_HELPER_REVISION, GENERAL_IMAGE_PYTHON_HELPER_NAMES, encodePythonBase85, generalImageDefringeHelperSource, generalImagePythonHelperSource, generalImageShippedHelperSource, measuredMarkRemovalProgram, prepareGeneralImageProgram, programLineWithoutPrelude, generalImageProgramCharacterBudget, generalImageReferencedPythonHelpers, stripPythonCommentsAndStrings } from './pythonPreludes';

const B85_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+-;<=>?@^_`{|}~';
function decodePythonBase85(text: string): Buffer {
  const out: number[] = [];
  for (let offset = 0; offset < text.length; offset += 5) {
    const chunk = text.slice(offset, offset + 5);
    const pad = 5 - chunk.length;
    const padded = chunk + '~'.repeat(pad);
    let value = 0;
    for (let i = 0; i < 5; i += 1) value = value * 85 + B85_ALPHABET.indexOf(padded[i]!);
    const bytes = [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
    for (let i = 0; i < 4 - pad; i += 1) out.push(bytes[i]!);
  }
  return Buffer.from(out);
}

function shippedEntries(prelude: string): Array<{ name: string; source: string }> {
  const ascii = /b85decode\('([^']+)'\)/.exec(prelude)?.[1];
  const compressed = ascii === undefined
    ? Buffer.from(Array.from(/for c in '([^']+)'/.exec(prelude)![1]!).flatMap(character => {
      const code = character.codePointAt(0)!;
      const word = code - (code < 0xe000 ? 0x100 : 0x900);
      return [word >> 8, word & 0xff];
    }))
    : decodePythonBase85(ascii);
  const parts = inflateSync(compressed).toString('utf8').split('\0');
  const entries: Array<{ name: string; source: string }> = [];
  for (let i = 0; i < parts.length; i += 2) entries.push({ name: parts[i]!, source: parts[i + 1]! });
  return entries;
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
    const entries = shippedEntries(prelude!);
    expect(entries).toHaveLength(1);
    const { name, source } = entries[0]!;
    expect(name).toBe(GENERAL_IMAGE_DEFRINGE_HELPER_NAME);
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
    expect(shippedEntries(both.program.split('\n')[0]!)).toEqual([{ name: 'measure_product_frame', source: generalImageShippedHelperSource(generalImagePythonHelperSource('fit_product_to_frame')) }]);
    const fitOnly = prepareGeneralImageProgram('def edit(images, context):\n    return fit_product_to_frame(images["source"], images["mask"][..., 3] > 0)\n')!;
    expect(fitOnly.program.split('\n')[0]).toBe(both.program.split('\n')[0]);
    const recolor = prepareGeneralImageProgram('def edit(images, context):\n    return recolor_to_target(images["source"], images["mask"][..., 3] > 0, (1, 2, 3))\n')!;
    // recolor_to_target calls refine_mask_edges, so both ship in registry order inside the single joint prelude line.
    expect(recolor.lineOffset).toBe(1);
    expect(shippedEntries(recolor.program.split('\n')[0]!)).toEqual([
      { name: GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME, source: generalImageShippedHelperSource(generalImagePythonHelperSource(GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME)) },
      { name: GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME, source: generalImageShippedHelperSource(generalImagePythonHelperSource(GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME)) },
    ]);
    expect(generalImagePythonHelperSource(GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME)).toContain('refine_mask_edges(image, weight, radius_px=3)');
    const refineOnly = prepareGeneralImageProgram('def edit(images, context):\n    a = refine_mask_edges(images["source"], images["mask"][..., 3] > 0)\n')!;
    expect(refineOnly.lineOffset).toBe(1);
    expect(shippedEntries(refineOnly.program.split('\n')[0]!).map(entry => entry.name)).toEqual([GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME]);
    expect(shippedEntries(prepareGeneralImageProgram('recolor_to_target; refine_mask_edges\n')!.program.split('\n')[0]!).map(entry => entry.name)).toEqual([
      GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME,
      GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME,
    ]);
    // The four product helpers together leave well over 10k characters for the caller program.
    const three = prepareGeneralImageProgram('measure_product_frame; fit_product_to_frame; recolor_to_target\n')!;
    expect(three.lineOffset).toBe(1);
    expect(GENERAL_IMAGE_LIMITS.maxProgramCharacters - three.program.length).toBeGreaterThan(10_000);
  });
  it('ships each named helper once, in registry order, packed into one line with >10k room for 4-helper composites', () => {
    expect(GENERAL_IMAGE_PYTHON_HELPER_NAMES).toEqual([GENERAL_IMAGE_DEFRINGE_HELPER_NAME, GENERAL_IMAGE_HARMONIZE_HELPER_NAME, GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME, 'measure_product_frame', 'fit_product_to_frame', 'recolor_to_target', 'refine_mask_edges', GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME, GENERAL_IMAGE_REFINE_OVERLAY_RESIDUE_HELPER_NAME, GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME, GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_NAME, GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_NAME]);
    const program = 'def edit(images, context):\n    m = images["mask"][..., 3] > 0\n    r = add_contact_shadow(images["source"], m)\n    r = harmonize_subject_to_scene(r["pixels"], m)\n    r = add_contact_shadow(r["pixels"], m)\n    return r\n';
    const prepared = prepareGeneralImageProgram(program)!;
    expect(prepared.lineOffset).toBe(1);
    const lines = prepared.program.split('\n');
    expect(lines.slice(1).join('\n')).toBe(program);
    expect(shippedEntries(lines[0]!)).toEqual([
      { name: GENERAL_IMAGE_HARMONIZE_HELPER_NAME, source: generalImageShippedHelperSource(generalImagePythonHelperSource(GENERAL_IMAGE_HARMONIZE_HELPER_NAME)) },
      { name: GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME, source: generalImageShippedHelperSource(generalImagePythonHelperSource(GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME)) },
    ]);
    // The 4-helper composite stack (defringe + harmonize + contactShadow + refineMask) that hit compile:resource-limit on T2
    // must leave at least 10,000 characters for the caller's Python program inside the 32,768-character worker limit.
    const composite4Caller = `${uses}_ = (${GENERAL_IMAGE_HARMONIZE_HELPER_NAME}, ${GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME}, ${GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME})\n`;
    const composite4 = prepareGeneralImageProgram(composite4Caller)!;
    expect(composite4.lineOffset).toBe(1);
    expect(shippedEntries(composite4.program.split('\n')[0]!).map(entry => entry.name)).toEqual([
      GENERAL_IMAGE_DEFRINGE_HELPER_NAME,
      GENERAL_IMAGE_HARMONIZE_HELPER_NAME,
      GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME,
      GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME,
    ]);
    const composite4PreludeLen = composite4.program.length - composite4Caller.length;
    expect(GENERAL_IMAGE_LIMITS.maxProgramCharacters - composite4PreludeLen).toBeGreaterThan(10_000);
    // An 8,700-character caller program using all 4 composite helpers fits cleanly without compile:resource-limit.
    const largeCaller = composite4Caller + '#'.repeat(8_700) + '\n';
    expect(prepareGeneralImageProgram(largeCaller)).not.toBeNull();
    const fullCaller = composite4Caller + '#'.repeat(GENERAL_IMAGE_LIMITS.maxProgramCharacters - composite4.program.length);
    expect(prepareGeneralImageProgram(fullCaller)?.program.length).toBe(GENERAL_IMAGE_LIMITS.maxProgramCharacters);
    expect(prepareGeneralImageProgram(fullCaller + '#')).toBeNull();
  });

  it('round-trips base85 encoding and executes the packed 4-helper prelude cleanly in Python 3', () => {
    for (const sample of [Buffer.from([]), Buffer.from([1]), Buffer.from([1, 2]), Buffer.from([1, 2, 3]), Buffer.from('hello world 12345')]) {
      expect(decodePythonBase85(encodePythonBase85(sample))).toEqual(sample);
    }
    const prog = prepareGeneralImageProgram('def edit(images, context):\n    return (defringe_subject_edges, harmonize_subject_to_scene, add_contact_shadow, refine_mask_edges, composite_floor_shadow, merge_candidate_regions)\n')!;
    const out = execFileSync('python3', ['-I', '-c', `${prog.program}\nassert callable(defringe_subject_edges) and callable(harmonize_subject_to_scene) and callable(add_contact_shadow) and callable(refine_mask_edges) and callable(composite_floor_shadow) and callable(merge_candidate_regions)\nassert not any(k.startswith("_gp_") for k in globals())\nprint("OK")\n`], { encoding: 'utf8' });
    expect(out.trim()).toBe('OK');
    const overlayProg = prepareGeneralImageProgram('def edit(images, context):\n    return (unmix_overlay_text, refine_overlay_residue)\n')!;
    const overlayOut = execFileSync('python3', ['-I', '-c', `${overlayProg.program}\nassert callable(unmix_overlay_text) and callable(refine_overlay_residue)\nassert not any(k.startswith("_gp_") for k in globals())\nprint("OK")\n`], { encoding: 'utf8' });
    expect(overlayOut.trim()).toBe('OK');
  });

  it('ships the new helpers only on a whole-word reference and pins their revisions to the Python sources', () => {
    for (const name of [GENERAL_IMAGE_HARMONIZE_HELPER_NAME, GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME]) {
      const near = `def edit(images, context):\n    my_${name} = 1\n    ${name}_x = 2\n`;
      expect(prepareGeneralImageProgram(near)).toEqual({ program: near, lineOffset: 0 });
      const single = prepareGeneralImageProgram(`def edit(images, context):\n    return ${name}(images["source"], images["mask"][..., 3] > 0)\n`)!;
      expect(single.lineOffset).toBe(1);
      expect(shippedEntries(single.program.split('\n')[0]!).map(entry => entry.name)).toEqual([name]);
    }
    const harmonize = generalImagePythonHelperSource(GENERAL_IMAGE_HARMONIZE_HELPER_NAME);
    expect(harmonize).toContain(`HARMONIZE_REVISION = "${GENERAL_IMAGE_HARMONIZE_HELPER_REVISION}"`);
    expect(harmonize).toContain('def harmonize_subject_to_scene(image_rgba, subject_mask, *, strength=1.0, band_px=24, edit_mask=None,');
    expect(harmonize).toContain('measurements (flat\n    numbers, <= 20 keys');
    const shadow = generalImagePythonHelperSource(GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME);
    expect(shadow).toContain(`CONTACT_SHADOW_REVISION = "${GENERAL_IMAGE_CONTACT_SHADOW_HELPER_REVISION}"`);
    expect(shadow).toContain('def add_contact_shadow(image_rgba, subject_mask, *, light_dir_deg=None, contact_strength=0.5, cast_strength=None,');
    expect(GENERAL_IMAGE_CONTACT_SHADOW_HELPER_REVISION).toBe('add-contact-shadow-v11');
    expect(shadow).toContain('ground_mask=None, edit_mask=None, components="all",\n                       bridge_gap_px=0, protect_mask=None, fill_floor_holes_px=None, subject_matte=None):');
    expect(shadow).toContain('measurements (<= 18 keys');
    const refine = generalImagePythonHelperSource(GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME);
    expect(refine).toContain(`REFINE_MASK_EDGES_REVISION = "${GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_REVISION}"`);
    expect(refine).toContain('def refine_mask_edges(image_rgba, mask, *, radius_px=3):');
    const recolorSource = generalImagePythonHelperSource(GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME);
    expect(recolorSource).toContain(`RECOLOR_TO_TARGET_REVISION = "${GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_REVISION}"`);
    expect(GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_REVISION).toBe('recolor-to-target-v11');
    expect(recolorSource).toContain('keep_details=True, grow_px=4,\n                      refine_edges=True, protect_mask=None, unmix_edges=True, texture=1.0, exclude_white_holes=True, protect_hardware=True):');
    const unmixSource = generalImagePythonHelperSource(GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME);
    expect(unmixSource).toContain(`UNMIX_OVERLAY_TEXT_REVISION = "${GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_REVISION}"`);
    expect(GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_REVISION).toBe('unmix-overlay-text-v7');
    expect(unmixSource).toContain('def unmix_overlay_text(');
    expect(unmixSource).toContain(`REFINE_OVERLAY_RESIDUE_REVISION = "${GENERAL_IMAGE_REFINE_OVERLAY_RESIDUE_HELPER_REVISION}"`);
    expect(GENERAL_IMAGE_REFINE_OVERLAY_RESIDUE_HELPER_REVISION).toBe('refine-overlay-residue-v4');
    expect(unmixSource).toContain('def refine_overlay_residue(');
    const refineResidueOnly = prepareGeneralImageProgram('def edit(images, context):\n    return refine_overlay_residue(images["previous-candidate"], images["source"], images["mask"][..., 3] > 0)\n')!;
    expect(refineResidueOnly.lineOffset).toBe(1);
    expect(shippedEntries(refineResidueOnly.program.split('\n')[0]!).map(entry => entry.name)).toEqual([GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME]);
    const bothOverlay = prepareGeneralImageProgram('def edit(images, context):\n    r = unmix_overlay_text(images["source"], images["mask"][..., 3] > 0)\n    return refine_overlay_residue(r["pixels"], images["source"], images["mask"][..., 3] > 0)\n')!;
    expect(bothOverlay.program.split('\n')[0]).toBe(refineResidueOnly.program.split('\n')[0]);
    expect(GENERAL_IMAGE_LIMITS.maxProgramCharacters - refineResidueOnly.program.length).toBeGreaterThan(10_000);
    const glassSource = generalImagePythonHelperSource(GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME);
    expect(glassSource).toContain(`GLASS_RECESS_REVISION = "${GENERAL_IMAGE_GLASS_RECESS_HELPER_REVISION}"`);
    expect(GENERAL_IMAGE_GLASS_RECESS_HELPER_REVISION).toBe('glass-recess-v6');
    expect(glassSource).toContain('def glass_recess(');
    const glassOnly = prepareGeneralImageProgram('def edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)\n')!;
    expect(glassOnly.lineOffset).toBe(1);
    expect(shippedEntries(glassOnly.program.split('\n')[0]!).map(entry => entry.name)).toEqual([GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME]);
    const floorShadowSource = generalImagePythonHelperSource(GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_NAME);
    expect(floorShadowSource).toContain(`FLOOR_SHADOW_COMPOSITE_REVISION = "${GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_REVISION}"`);
    expect(GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_REVISION).toBe('composite-floor-shadow-v1');
    expect(floorShadowSource).toContain('def composite_floor_shadow(');
    const floorShadowOnly = prepareGeneralImageProgram('def edit(images, context):\n    return composite_floor_shadow(images["source"], images["previous-candidate"], images["region_2_1"][..., 3] > 0)\n')!;
    expect(floorShadowOnly.lineOffset).toBe(1);
    // composite_floor_shadow wraps merge_candidate_regions, so both ship together in registry order.
    expect(shippedEntries(floorShadowOnly.program.split('\n')[0]!).map(entry => entry.name)).toEqual([GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_NAME, GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_NAME]);
    const mergeSource = generalImagePythonHelperSource(GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_NAME);
    expect(mergeSource).toContain(`MERGE_CANDIDATE_REGIONS_REVISION = "${GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_REVISION}"`);
    expect(GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_REVISION).toBe('merge-candidate-regions-v1');
    expect(mergeSource).toContain('def merge_candidate_regions(');
    const mergeOnly = prepareGeneralImageProgram('def edit(images, context):\n    return merge_candidate_regions(images["REPAIR"], images["previous-candidate"], images["region_2_1"][..., 3] > 0, mode="darken_ratio")\n')!;
    expect(mergeOnly.lineOffset).toBe(1);
    expect(shippedEntries(mergeOnly.program.split('\n')[0]!).map(entry => entry.name)).toEqual([GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_NAME]);
    for (const source of [harmonize, shadow, refine, recolorSource, unmixSource, glassSource, floorShadowSource, mergeSource]) expect(source).not.toMatch(/^(?:import|from) (?!numpy|scipy|math)/m);
  });

  it('ships each helper with comment-only lines and standalone docstrings blanked while keeping line numbers intact', () => {
    for (const name of GENERAL_IMAGE_PYTHON_HELPER_NAMES) {
      const source = generalImagePythonHelperSource(name), lines = source.split('\n'), sent = generalImageShippedHelperSource(source).split('\n');
      expect(sent).toHaveLength(lines.length);
      const changed = lines.filter((line, index) => line !== sent[index]);
      expect(changed.length).toBeGreaterThan(0);
      for (const [index, line] of lines.entries()) if (line !== sent[index]) expect(sent[index]).toBe('');
    }
    // A standalone docstring is blanked while preserving line count; a triple-quoted string assigned to a variable is kept.
    const sample = 'def f():\n    """Usage:\n    # docstring line\n    """\n    s = """keep\n    # inside value\n    """\n    # a comment\n    return s\n';
    expect(generalImageShippedHelperSource(sample)).toBe('def f():\n\n\n\n    s = """keep\n    # inside value\n    """\n\n    return s\n');
  });

  it('packs measured removal with its overlay helper and leaves the flags as caller code', () => {
    const program = measuredMarkRemovalProgram(false, false);
    expect(generalImageReferencedPythonHelpers(program)).toEqual([
      GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME, GENERAL_IMAGE_REFINE_OVERLAY_RESIDUE_HELPER_NAME,
    ]);
    const prepared = prepareGeneralImageProgram(program);
    expect(prepared?.lineOffset).toBe(1);
    const [prelude, ...flags] = prepared!.program.split('\n');
    const entries = shippedEntries(prelude!);
    expect(entries.map(entry => entry.name)).toEqual([
      GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME, 'measuredMarkRemoval.py',
    ]);
    expect(program).toBe(`${entries[1]!.source}\n${flags.join('\n')}`);
    expect(flags).toEqual([
      '_MEASURED_REMOVAL_INPAINT_QUALIFIED = False', '_MEASURED_REMOVAL_VENT_GUARD = False',
    ]);
  });

  it('checks the combined length of every shipped prelude, not each one alone', () => {
    const refineOnly = `def edit(images, context):\n    return ${GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME}(images["source"], images["mask"][..., 3] > 0)\n`;
    const both = `${refineOnly}_ = ${GENERAL_IMAGE_HARMONIZE_HELPER_NAME}\n`;
    const preludes = prepareGeneralImageProgram(both)!.program.length - both.length;
    const singlePrelude = prepareGeneralImageProgram(refineOnly)!.program.length - refineOnly.length;
    expect(preludes).toBeGreaterThan(singlePrelude);
    const padded = both + '#'.repeat(GENERAL_IMAGE_LIMITS.maxProgramCharacters - preludes - both.length);
    expect(prepareGeneralImageProgram(padded)?.program.length).toBe(GENERAL_IMAGE_LIMITS.maxProgramCharacters);
    expect(prepareGeneralImageProgram(padded + '#')).toBeNull();
    // The same caller program fits with the mask-refinement prelude alone.
    expect(prepareGeneralImageProgram(padded.replace(`_ = ${GENERAL_IMAGE_HARMONIZE_HELPER_NAME}`, '_ = 1'))).not.toBeNull();
  });

  it('ignores helper names inside Python comments and non-f-string literals (fixing T2 EX3 and T4 EX2 resource-limit hits)', () => {
    // T4 EX2 pattern: 23,426-char custom script mentioning unmix_overlay_text only in a comment and summary string.
    const t4Ex2Style = [
      'def edit(images, context):',
      '    # Why did unmix_overlay_text leave dark blotches and ghost letter borders?',
      '    """Avoid defringe_subject_edges and unmix_overlay_text here."""',
      '    msg = "Replaced unmix_overlay_text with custom regression."',
      '    ' + '# '.padEnd(23_000, 'a'),
      '    return {"pixels": images["source"], "summary": msg, "measurements": {}}',
    ].join('\n');
    expect(generalImageReferencedPythonHelpers(t4Ex2Style)).toEqual([]);
    const preparedT4 = prepareGeneralImageProgram(t4Ex2Style);
    expect(preparedT4).toEqual({ program: t4Ex2Style, lineOffset: 0 });

    // T2 EX3 pattern: 13,393-char script calling harmonize + contact_shadow + refine_mask while commenting "do NOT run defringe_subject_edges".
    const t2Ex3Style = [
      'def edit(images, context):',
      '    # Do NOT run defringe_subject_edges — it caused jagged fringes.',
      '    a = refine_mask_edges(images["source"], images["region_1_3"][..., 3] > 0)',
      '    b = harmonize_subject_to_scene(images["source"], a)["pixels"]',
      '    c = add_contact_shadow(b, a)["pixels"]',
      '    ' + '# '.padEnd(13_100, 'x'),
      '    return {"pixels": c, "summary": "ok", "measurements": {}}',
    ].join('\n');
    expect(generalImageReferencedPythonHelpers(t2Ex3Style)).toEqual([
      GENERAL_IMAGE_HARMONIZE_HELPER_NAME,
      GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME,
      GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME,
    ]);
    const preparedT2 = prepareGeneralImageProgram(t2Ex3Style);
    expect(preparedT2).not.toBeNull();
    expect(preparedT2?.program.split('\n')[0]).toContain(".to_bytes(2,'big')");

    // F-string executable expressions are still scanned so a real call inside f"{...}" gets its prelude.
    const fStringCall = 'def edit(images, context):\n    s = f"{glass_recess}"\n    return s\n';
    expect(generalImageReferencedPythonHelpers(fStringCall)).toEqual([GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME]);
    expect(stripPythonCommentsAndStrings('x = "glass_recess" # glass_recess\ny = 1')).not.toContain('glass_recess');

    // Comment-blind detection also prevents composite_floor_shadow's merge_candidate_regions dependency from injecting on comments/strings.
    const floorCommentOnly = 'def edit(images, context):\n    # Skip composite_floor_shadow and merge_candidate_regions here.\n    msg = "composite_floor_shadow"\n    return {"pixels": images["source"], "summary": msg, "measurements": {}}\n';
    expect(generalImageReferencedPythonHelpers(floorCommentOnly)).toEqual([]);
    expect(prepareGeneralImageProgram(floorCommentOnly)).toEqual({ program: floorCommentOnly, lineOffset: 0 });
    const floorCodeCall = 'def edit(images, context):\n    return composite_floor_shadow(images["source"], images["previous-candidate"], images["mask"][..., 3] > 0)\n';
    expect(generalImageReferencedPythonHelpers(floorCodeCall)).toEqual([
      GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_NAME,
      GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_NAME,
    ]);
  });

  it('computes exact remaining character budgets per helper and for previousProgram', () => {
    const base = generalImageProgramCharacterBudget();
    expect(base.maxProgramCharacters).toBe(GENERAL_IMAGE_LIMITS.maxProgramCharacters);
    for (const name of GENERAL_IMAGE_PYTHON_HELPER_NAMES) {
      expect(base.preludeCharactersByHelper[name]).toBeGreaterThan(0);
      expect(base.remainingProgramCharactersByHelper[name]).toBe(
        GENERAL_IMAGE_LIMITS.maxProgramCharacters - base.preludeCharactersByHelper[name],
      );
    }
    const prev = 'def edit(images, context):\n    return unmix_overlay_text(images["source"], images["mask"][..., 3] > 0)\n';
    const withPrev = generalImageProgramCharacterBudget(prev);
    expect(withPrev.previousProgramCharacters).toBe(prev.length);
    expect(withPrev.previousProgramHelpers).toEqual([GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME]);
    expect(withPrev.previousProgramPreludeCharacters).toBe(base.preludeCharactersByHelper[GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME]);
    expect(withPrev.previousProgramRemainingCharacters).toBe(
      GENERAL_IMAGE_LIMITS.maxProgramCharacters - withPrev.previousProgramPreludeCharacters! - prev.length,
    );
  });

  it('maps worker lines back past the prelude', () => {
    expect(programLineWithoutPrelude(5, 3)).toBe(2);
    expect(programLineWithoutPrelude(3, 3)).toBeNull();
    expect(programLineWithoutPrelude(2, 2)).toBeNull();
  });
});
