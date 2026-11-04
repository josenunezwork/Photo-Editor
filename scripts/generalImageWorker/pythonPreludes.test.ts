import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_DEFRINGE_HELPER_REVISION, generalImageDefringeHelperSource, prepareGeneralImageProgram, programLineWithoutPrelude } from './pythonPreludes';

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
    expect(source).toBe(generalImageDefringeHelperSource());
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
});
