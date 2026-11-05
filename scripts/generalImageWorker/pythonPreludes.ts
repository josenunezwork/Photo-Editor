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
export const GENERAL_IMAGE_CONTACT_SHADOW_HELPER_REVISION = 'add-contact-shadow-v1' as const;
export const GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME = 'add_contact_shadow' as const;
export type GeneralImagePythonHelperName = typeof GENERAL_IMAGE_DEFRINGE_HELPER_NAME | typeof GENERAL_IMAGE_HARMONIZE_HELPER_NAME | typeof GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME;

/** Injection order is registry order, so the prepared program is deterministic for a given set of named helpers. */
const HELPER_SOURCES: Readonly<Record<GeneralImagePythonHelperName, string>> = {
  [GENERAL_IMAGE_DEFRINGE_HELPER_NAME]: 'defringeSubjectEdges.py',
  [GENERAL_IMAGE_HARMONIZE_HELPER_NAME]: 'harmonizeSubject.py',
  [GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME]: 'contactShadow.py',
};
export const GENERAL_IMAGE_PYTHON_HELPER_NAMES = Object.keys(HELPER_SOURCES) as readonly GeneralImagePythonHelperName[];
const USES = new Map(GENERAL_IMAGE_PYTHON_HELPER_NAMES.map(name => [name, new RegExp(`\\b${name}\\b`)]));
const preludes = new Map<GeneralImagePythonHelperName, string>();

export function generalImagePythonHelperSource(name: GeneralImagePythonHelperName): string {
  return readFileSync(resolve(import.meta.dirname, HELPER_SOURCES[name]), 'utf8');
}

export function generalImageDefringeHelperSource(): string {
  return generalImagePythonHelperSource(GENERAL_IMAGE_DEFRINGE_HELPER_NAME);
}

/** Each prelude is exactly one line, so program diagnostics shift by one line per shipped helper. */
function helperPrelude(name: GeneralImagePythonHelperName): string {
  let prelude = preludes.get(name);
  if (prelude === undefined) {
    const packed = deflateSync(Buffer.from(generalImagePythonHelperSource(name), 'utf8'), { level: 9 }).toString('base64');
    prelude = `import zlib as _gp_z, base64 as _gp_b; exec(compile(_gp_z.decompress(_gp_b.b64decode('${packed}')).decode('utf-8'), '<${name}>', 'exec'), globals()); del _gp_z, _gp_b\n`;
    preludes.set(name, prelude);
  }
  return prelude;
}

export interface GeneralImagePreparedProgram { readonly program: string; readonly lineOffset: number }

/** Returns null when the referenced helper preludes together would push the program past the worker's character limit. */
export function prepareGeneralImageProgram(program: string): GeneralImagePreparedProgram | null {
  const used = GENERAL_IMAGE_PYTHON_HELPER_NAMES.filter(name => USES.get(name)!.test(program));
  if (used.length === 0) return { program, lineOffset: 0 };
  const combined = used.map(helperPrelude).join('') + program;
  return combined.length <= GENERAL_IMAGE_LIMITS.maxProgramCharacters ? { program: combined, lineOffset: used.length } : null;
}

/** Maps a worker-reported line back to the caller's program; prelude lines have no program line. */
export function programLineWithoutPrelude(line: number | null, lineOffset: number): number | null {
  if (line === null || lineOffset === 0) return line;
  return line > lineOffset ? line - lineOffset : null;
}
