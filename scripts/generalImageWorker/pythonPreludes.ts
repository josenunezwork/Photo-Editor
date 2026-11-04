import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';

/**
 * Host-shipped Python helpers that run inside the already-qualified toolkit image.
 * Shipping the source with the experiment avoids rebuilding (and re-pinning) the
 * immutable image: the helper uses only NumPy, SciPy and matte_foreground, which
 * that image already provides. A program that never names a helper is sent
 * byte-identical, so its diagnostics and line numbers are unchanged.
 */
export const GENERAL_IMAGE_DEFRINGE_HELPER_REVISION = 'defringe-subject-edges-v2' as const;
export const GENERAL_IMAGE_DEFRINGE_HELPER_NAME = 'defringe_subject_edges' as const;
const DEFRINGE_SOURCE = resolve(import.meta.dirname, 'defringeSubjectEdges.py');
const USES_DEFRINGE = new RegExp(`\\b${GENERAL_IMAGE_DEFRINGE_HELPER_NAME}\\b`);
/** The prelude is exactly one line, so program diagnostics shift by one line. */
const PRELUDE_LINES = 1;
let prelude: string | null = null;

export function generalImageDefringeHelperSource(): string {
  return readFileSync(DEFRINGE_SOURCE, 'utf8');
}

function defringePrelude(): string {
  if (prelude === null) {
    const packed = deflateSync(Buffer.from(generalImageDefringeHelperSource(), 'utf8'), { level: 9 }).toString('base64');
    prelude = `import zlib as _gp_z, base64 as _gp_b; exec(compile(_gp_z.decompress(_gp_b.b64decode('${packed}')).decode('utf-8'), '<${GENERAL_IMAGE_DEFRINGE_HELPER_NAME}>', 'exec'), globals()); del _gp_z, _gp_b\n`;
  }
  return prelude;
}

export interface GeneralImagePreparedProgram { readonly program: string; readonly lineOffset: number }

/** Returns null when the helper prelude would push the program past the worker's character limit. */
export function prepareGeneralImageProgram(program: string): GeneralImagePreparedProgram | null {
  if (!USES_DEFRINGE.test(program)) return { program, lineOffset: 0 };
  const combined = defringePrelude() + program;
  return combined.length <= GENERAL_IMAGE_LIMITS.maxProgramCharacters ? { program: combined, lineOffset: PRELUDE_LINES } : null;
}

/** Maps a worker-reported line back to the caller's program; prelude lines have no program line. */
export function programLineWithoutPrelude(line: number | null, lineOffset: number): number | null {
  if (line === null || lineOffset === 0) return line;
  return line > lineOffset ? line - lineOffset : null;
}
