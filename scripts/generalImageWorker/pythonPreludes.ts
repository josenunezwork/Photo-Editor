import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';

/**
 * Host-shipped Python helpers that run inside the already-qualified toolkit image.
 * Shipping the source with the experiment avoids rebuilding (and re-pinning) the
 * immutable image: the helpers use only NumPy, SciPy and matte_foreground, which
 * that image already provides. A program that never names a helper is sent
 * byte-identical, so its diagnostics and line numbers are unchanged.
 */
export const GENERAL_IMAGE_DEFRINGE_HELPER_REVISION = 'defringe-subject-edges-v6' as const;
export const GENERAL_IMAGE_DEFRINGE_HELPER_NAME = 'defringe_subject_edges' as const;
export const GENERAL_IMAGE_HARMONIZE_HELPER_REVISION = 'harmonize-subject-to-scene-v1' as const;
export const GENERAL_IMAGE_HARMONIZE_HELPER_NAME = 'harmonize_subject_to_scene' as const;
export const GENERAL_IMAGE_CONTACT_SHADOW_HELPER_REVISION = 'add-contact-shadow-v4' as const;
export const GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME = 'add_contact_shadow' as const;
export const GENERAL_IMAGE_PRODUCT_FRAME_HELPER_REVISION = 'product-frame-v2' as const;
export const GENERAL_IMAGE_MEASURE_PRODUCT_FRAME_HELPER_NAME = 'measure_product_frame' as const;
export const GENERAL_IMAGE_FIT_PRODUCT_TO_FRAME_HELPER_NAME = 'fit_product_to_frame' as const;
export const GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_REVISION = 'recolor-to-target-v9' as const;
export const GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME = 'recolor_to_target' as const;
export const GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_REVISION = 'refine-mask-edges-v1' as const;
export const GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME = 'refine_mask_edges' as const;
export const GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_REVISION = 'unmix-overlay-text-v2' as const;
export const GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME = 'unmix_overlay_text' as const;
export const GENERAL_IMAGE_GLASS_RECESS_HELPER_REVISION = 'glass-recess-v2' as const;
export const GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME = 'glass_recess' as const;
export type GeneralImagePythonHelperName = typeof GENERAL_IMAGE_DEFRINGE_HELPER_NAME | typeof GENERAL_IMAGE_HARMONIZE_HELPER_NAME | typeof GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME
  | typeof GENERAL_IMAGE_MEASURE_PRODUCT_FRAME_HELPER_NAME | typeof GENERAL_IMAGE_FIT_PRODUCT_TO_FRAME_HELPER_NAME | typeof GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME
  | typeof GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME | typeof GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME | typeof GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME;

/** Injection order is registry order, so the prepared program is deterministic for a given set of named helpers. */
const HELPER_SOURCES: Readonly<Record<GeneralImagePythonHelperName, string>> = {
  [GENERAL_IMAGE_DEFRINGE_HELPER_NAME]: 'defringeSubjectEdges.py',
  [GENERAL_IMAGE_HARMONIZE_HELPER_NAME]: 'harmonizeSubject.py',
  [GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME]: 'contactShadow.py',
  [GENERAL_IMAGE_MEASURE_PRODUCT_FRAME_HELPER_NAME]: 'productFrame.py',
  [GENERAL_IMAGE_FIT_PRODUCT_TO_FRAME_HELPER_NAME]: 'productFrame.py',
  [GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME]: 'recolorToTarget.py',
  [GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME]: 'refineMaskEdges.py',
  [GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME]: 'unmixOverlayText.py',
  [GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME]: 'glassRecess.py',
};
export const GENERAL_IMAGE_PYTHON_HELPER_NAMES = Object.keys(HELPER_SOURCES) as readonly GeneralImagePythonHelperName[];
/** A helper whose source calls another shipped helper names it here, so a program that names only the first still gets both. */
const HELPER_DEPENDENCIES: Readonly<Partial<Record<GeneralImagePythonHelperName, readonly GeneralImagePythonHelperName[]>>> = {
  [GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME]: [GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME],
};
const USES = new Map(GENERAL_IMAGE_PYTHON_HELPER_NAMES.map(name => [name, new RegExp(`\\b${name}\\b`)]));
/** Keyed by source file: two helpers defined in one file share one prelude. */
const preludes = new Map<string, string>();

export function generalImagePythonHelperSource(name: GeneralImagePythonHelperName): string {
  return readFileSync(resolve(import.meta.dirname, HELPER_SOURCES[name]), 'utf8');
}

export function generalImageDefringeHelperSource(): string {
  return generalImagePythonHelperSource(GENERAL_IMAGE_DEFRINGE_HELPER_NAME);
}

/**
 * The helper source as shipped: each line that is only a comment, outside a triple-quoted string, becomes empty. The
 * comments are for people reading the file; blanking them keeps every line number (tracebacks still point at the
 * file's own lines) and the compiled code identical, and gives callers' programs about 1,250 more characters of room
 * when the three largest helpers ship together.
 */
export function generalImageShippedHelperSource(source: string): string {
  let inside: string | null = null;
  return source.split('\n').map(line => {
    if (inside === null && /^\s*#/.test(line)) return '';
    for (const quote of line.match(/"""|'''/g) ?? []) inside = inside === null ? quote : inside === quote ? null : inside;
    return line;
  }).join('\n');
}

/** Each prelude is exactly one line, so program diagnostics shift by one line per shipped helper. */
function helperPrelude(name: GeneralImagePythonHelperName): string {
  const file = HELPER_SOURCES[name];
  let prelude = preludes.get(file);
  if (prelude === undefined) {
    const packed = deflateSync(Buffer.from(generalImageShippedHelperSource(generalImagePythonHelperSource(name)), 'utf8'), { level: 9 }).toString('base64');
    // The compile name is the file's first registered helper, so an existing helper's prelude bytes do not change.
    const label = GENERAL_IMAGE_PYTHON_HELPER_NAMES.find(other => HELPER_SOURCES[other] === file)!;
    prelude = `import zlib as _gp_z, base64 as _gp_b;exec(compile(_gp_z.decompress(_gp_b.b64decode('${packed}')).decode('utf-8'), '<${label}>', 'exec'),globals());del _gp_z,_gp_b\n`;
    preludes.set(file, prelude);
  }
  return prelude;
}

export interface GeneralImagePreparedProgram { readonly program: string; readonly lineOffset: number }

/** Returns null when the referenced helper preludes together would push the program past the worker's character limit. */
export function prepareGeneralImageProgram(program: string): GeneralImagePreparedProgram | null {
  const named = GENERAL_IMAGE_PYTHON_HELPER_NAMES.filter(name => USES.get(name)!.test(program));
  const needed = new Set([...named, ...named.flatMap(name => HELPER_DEPENDENCIES[name] ?? [])]);
  const used = GENERAL_IMAGE_PYTHON_HELPER_NAMES.filter(name => needed.has(name));
  if (used.length === 0) return { program, lineOffset: 0 };
  const shipped = [...new Set(used.map(helperPrelude))];
  const combined = shipped.join('') + program;
  return combined.length <= GENERAL_IMAGE_LIMITS.maxProgramCharacters ? { program: combined, lineOffset: shipped.length } : null;
}

/** Maps a worker-reported line back to the caller's program; prelude lines have no program line. */
export function programLineWithoutPrelude(line: number | null, lineOffset: number): number | null {
  if (line === null || lineOffset === 0) return line;
  return line > lineOffset ? line - lineOffset : null;
}
