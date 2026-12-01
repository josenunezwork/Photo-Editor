import { createHash } from 'node:crypto';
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
export const GENERAL_IMAGE_HARMONIZE_HELPER_REVISION = 'harmonize-subject-to-scene-v4' as const;
export const GENERAL_IMAGE_HARMONIZE_HELPER_NAME = 'harmonize_subject_to_scene' as const;
export const GENERAL_IMAGE_CONTACT_SHADOW_HELPER_REVISION = 'add-contact-shadow-v11' as const;
export const GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME = 'add_contact_shadow' as const;
export const GENERAL_IMAGE_PRODUCT_FRAME_HELPER_REVISION = 'product-frame-v2' as const;
export const GENERAL_IMAGE_MEASURE_PRODUCT_FRAME_HELPER_NAME = 'measure_product_frame' as const;
export const GENERAL_IMAGE_FIT_PRODUCT_TO_FRAME_HELPER_NAME = 'fit_product_to_frame' as const;
export const GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_REVISION = 'recolor-to-target-v11' as const;
export const GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME = 'recolor_to_target' as const;
export const GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_REVISION = 'refine-mask-edges-v1' as const;
export const GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME = 'refine_mask_edges' as const;
export const GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_REVISION = 'unmix-overlay-text-v7' as const;
export const GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME = 'unmix_overlay_text' as const;
export const GENERAL_IMAGE_REFINE_OVERLAY_RESIDUE_HELPER_REVISION = 'refine-overlay-residue-v4' as const;
export const GENERAL_IMAGE_REFINE_OVERLAY_RESIDUE_HELPER_NAME = 'refine_overlay_residue' as const;
export const GENERAL_IMAGE_GLASS_RECESS_HELPER_REVISION = 'glass-recess-v6' as const;
export const GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME = 'glass_recess' as const;
export const GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_REVISION = 'composite-floor-shadow-v1' as const;
export const GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_NAME = 'composite_floor_shadow' as const;
export const GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_REVISION = 'merge-candidate-regions-v1' as const;
export const GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_NAME = 'merge_candidate_regions' as const;
export type GeneralImagePythonHelperName = typeof GENERAL_IMAGE_DEFRINGE_HELPER_NAME | typeof GENERAL_IMAGE_HARMONIZE_HELPER_NAME | typeof GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME
  | typeof GENERAL_IMAGE_MEASURE_PRODUCT_FRAME_HELPER_NAME | typeof GENERAL_IMAGE_FIT_PRODUCT_TO_FRAME_HELPER_NAME | typeof GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME
  | typeof GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME | typeof GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME | typeof GENERAL_IMAGE_REFINE_OVERLAY_RESIDUE_HELPER_NAME
  | typeof GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME | typeof GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_NAME | typeof GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_NAME;

/** Injection order is registry order, so the prepared program is deterministic for a given set of named helpers. */
const HELPER_SOURCES = {
  [GENERAL_IMAGE_DEFRINGE_HELPER_NAME]: 'defringeSubjectEdges.py',
  [GENERAL_IMAGE_HARMONIZE_HELPER_NAME]: 'harmonizeSubject.py',
  [GENERAL_IMAGE_CONTACT_SHADOW_HELPER_NAME]: 'contactShadow.py',
  [GENERAL_IMAGE_MEASURE_PRODUCT_FRAME_HELPER_NAME]: 'productFrame.py',
  [GENERAL_IMAGE_FIT_PRODUCT_TO_FRAME_HELPER_NAME]: 'productFrame.py',
  [GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME]: 'recolorToTarget.py',
  [GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME]: 'refineMaskEdges.py',
  [GENERAL_IMAGE_UNMIX_OVERLAY_TEXT_HELPER_NAME]: 'unmixOverlayText.py',
  [GENERAL_IMAGE_REFINE_OVERLAY_RESIDUE_HELPER_NAME]: 'unmixOverlayText.py',
  [GENERAL_IMAGE_GLASS_RECESS_HELPER_NAME]: 'glassRecess.py',
  [GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_NAME]: 'floorShadowComposite.py',
  [GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_NAME]: 'mergeCandidateRegions.py',
} as const satisfies Record<GeneralImagePythonHelperName, string>;

const ENTRYPOINT_SOURCES = ['donorInpaint.py', 'measuredMarkRemoval.py', 'operationLocalSkillProgram.py', 'groundLocalSkillProgram.py'] as const;
type ShippedPythonFile = typeof HELPER_SOURCES[GeneralImagePythonHelperName] | typeof ENTRYPOINT_SOURCES[number];
const hostSources = new Map([...new Set([...Object.values(HELPER_SOURCES), ...ENTRYPOINT_SOURCES])].map(file =>
  [file, readFileSync(resolve(import.meta.dirname, file))] as const));

// Hash the same source bytes that the packer uses, even if files change after the worker starts.
export const GENERAL_IMAGE_HOST_PYTHON_SHA256 = Object.freeze(Object.fromEntries(
  [...hostSources].map(([file, bytes]) => [file, createHash('sha256').update(bytes).digest('hex')]),
));
export const GENERAL_IMAGE_HOST_PYTHON_HEADER = 'X-GIMPshop-Host-Python-SHA256';

export const GENERAL_IMAGE_PYTHON_HELPER_NAMES = Object.keys(HELPER_SOURCES) as readonly GeneralImagePythonHelperName[];
/** A helper whose source calls another shipped helper names it here, so a program that names only the first still gets both. */
const HELPER_DEPENDENCIES: Readonly<Partial<Record<GeneralImagePythonHelperName, readonly GeneralImagePythonHelperName[]>>> = {
  [GENERAL_IMAGE_RECOLOR_TO_TARGET_HELPER_NAME]: [GENERAL_IMAGE_REFINE_MASK_EDGES_HELPER_NAME],
  [GENERAL_IMAGE_FLOOR_SHADOW_COMPOSITE_HELPER_NAME]: [GENERAL_IMAGE_MERGE_CANDIDATE_REGIONS_HELPER_NAME],
};
const USES = new Map(GENERAL_IMAGE_PYTHON_HELPER_NAMES.map(name => [name, new RegExp(`\\b${name}\\b`)]));
/** Packed sources keyed by file so repeated preparations skip re-reading disk. */
const shippedSources = new Map<ShippedPythonFile, string>();
/** Cached joint prelude lines keyed by sorted-registry file list. */
const jointPreludes = new Map<string, string>();

const B85_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+-;<=>?@^_`{|}~';

/** Encodes bytes in Python's RFC 1924 base85 format (`base64.b85decode`), which has 25% overhead and no quotes or backslashes. */
export function encodePythonBase85(bytes: Uint8Array): string {
  const out: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 4) {
    const rem = Math.min(4, bytes.length - offset);
    const b0 = bytes[offset]!;
    const b1 = rem > 1 ? bytes[offset + 1]! : 0;
    const b2 = rem > 2 ? bytes[offset + 2]! : 0;
    const b3 = rem > 3 ? bytes[offset + 3]! : 0;
    let value = ((b0 * 256 + b1) * 256 + b2) * 256 + b3;
    const digits = new Array<string>(5);
    for (let i = 4; i >= 0; i -= 1) {
      digits[i] = B85_ALPHABET[value % 85]!;
      value = Math.floor(value / 85);
    }
    const take = rem === 4 ? 5 : rem + 1;
    for (let i = 0; i < take; i += 1) out.push(digits[i]!);
  }
  return out.join('');
}

/** Each word fits in one Python character. Skip controls, quotes, and the surrogate range. */
function encodePythonPackedWords(bytes: Uint8Array): string {
  const out: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 2) {
    const word = (bytes[offset]! << 8) | (bytes[offset + 1] ?? 0);
    out.push(String.fromCodePoint(word + (word < 0xd700 ? 0x100 : 0x900)));
  }
  return out.join('');
}

export function generalImagePythonHelperSource(name: GeneralImagePythonHelperName): string {
  return hostSources.get(HELPER_SOURCES[name])!.toString('utf8');
}

export function generalImageDefringeHelperSource(): string {
  return generalImagePythonHelperSource(GENERAL_IMAGE_DEFRINGE_HELPER_NAME);
}

/**
 * The helper source as shipped: comment-only lines and standalone triple-quoted docstrings become empty lines.
 * Blanking rather than deleting keeps every line number (tracebacks still point at the file's own lines) and the
 * executable statements intact while freeing thousands of characters when several helpers ship together.
 */
export function generalImageShippedHelperSource(source: string): string {
  let insideString: string | null = null;
  let insideDocstring: string | null = null;
  return source.split('\n').map(line => {
    if (insideDocstring !== null) {
      if (line.includes(insideDocstring)) insideDocstring = null;
      return '';
    }
    if (insideString === null) {
      if (/^\s*#/.test(line)) return '';
      const docMatch = /^\s*("""|''')/.exec(line);
      if (docMatch) {
        const quote = docMatch[1]!;
        const rest = line.slice(docMatch[0].length);
        // Only blank standalone docstring statements (nothing after the closing quote except whitespace/comment).
        const closeIndex = rest.indexOf(quote);
        if (closeIndex !== -1) {
          if (/^\s*(?:#.*)?$/.test(rest.slice(closeIndex + 3))) return '';
        } else {
          insideDocstring = quote;
          return '';
        }
      }
    }
    for (const quote of line.match(/"""|'''/g) ?? []) {
      insideString = insideString === null ? quote : insideString === quote ? null : insideString;
    }
    return line;
  }).join('\n');
}

export function packedWorkerPythonSource(file: ShippedPythonFile): string {
  let source = shippedSources.get(file);
  if (source === undefined) {
    source = generalImageShippedHelperSource(hostSources.get(file)!.toString('utf8'));
    shippedSources.set(file, source);
  }
  return source;
}

export function measuredMarkRemovalProgram(inpaintQualified: boolean, ventGuard: boolean): string {
  const entrypoint = 'measuredMarkRemoval.py';
  const helpers = generalImageReferencedPythonHelpers(packedWorkerPythonSource(entrypoint));
  return [
    jointHelperPrelude(helpers, entrypoint).trimEnd(),
    `_MEASURED_REMOVAL_INPAINT_QUALIFIED = ${inpaintQualified ? 'True' : 'False'}`,
    `_MEASURED_REMOVAL_VENT_GUARD = ${ventGuard ? 'True' : 'False'}`,
  ].join('\n');
}

export function donorInpaintProgram(requireVerified: boolean): string {
  return jointHelperPrelude([], 'donorInpaint.py') + [
    'def edit(images, context):',
    `    return _edit_donor(images, context, require_verified=${requireVerified ? 'True' : 'False'})`,
  ].join('\n');
}

/**
 * Packs all referenced helper files into one line using a shared zlib stream. Each helper
 * executes under its own `<helper_name>` filename in registry order. Long preludes use packed
 * words to preserve room for the caller within the worker's character limit.
 */
function jointHelperPrelude(used: readonly GeneralImagePythonHelperName[], entrypoint?: ShippedPythonFile): string {
  const files: Array<readonly [ShippedPythonFile, string]> = [];
  const seen = new Set<string>();
  for (const name of used) {
    const file = HELPER_SOURCES[name];
    if (seen.has(file)) continue;
    seen.add(file);
    // The compile name is the file's first registered helper so diagnostics stay stable.
    const label = GENERAL_IMAGE_PYTHON_HELPER_NAMES.find(other => HELPER_SOURCES[other] === file)!;
    files.push([file, label]);
  }
  // The closed removal entrypoint shares the helper stream; its call-time flags stay outside.
  if (entrypoint) files.push([entrypoint, entrypoint]);
  const cacheKey = files.map(([file]) => file).join('|');
  let prelude = jointPreludes.get(cacheKey);
  if (prelude === undefined) {
    const payload = files.flatMap(([file, label]) => [label, packedWorkerPythonSource(file)]).join('\0');
    const compressed = deflateSync(Buffer.from(payload, 'utf8'), { level: 9 });
    const execute = `.decode('utf-8').split('\\x00');[exec(compile(_gp_p[i+1],f'<{_gp_p[i]}>','exec'),globals())for i in range(0,len(_gp_p),2)];`;
    const ascii = `import zlib as _gp_z,base64 as _gp_b;_gp_p=_gp_z.decompress(_gp_b.b85decode('${encodePythonBase85(compressed)}'))${execute}del _gp_z,_gp_b,_gp_p\n`;
    // Switch before the helper source uses half the budget, leaving room for longer caller programs.
    if (ascii.length >= GENERAL_IMAGE_LIMITS.maxProgramCharacters / 2) {
      const words = encodePythonPackedWords(compressed);
      // zlib ignores the last padding byte when the compressed stream has an odd length.
      const unpack = `b''.join((ord(c)-(0x100 if ord(c)<0xe000 else 0x900)).to_bytes(2,'big') for c in '${words}')`;
      prelude = `import zlib as _gp_z;_gp_p=_gp_z.decompress(${unpack})${execute}del _gp_z,_gp_p\n`;
    } else {
      prelude = ascii;
    }
    jointPreludes.set(cacheKey, prelude);
  }
  return prelude;
}

export interface GeneralImagePreparedProgram { readonly program: string; readonly lineOffset: number }

/**
 * Replaces Python comments and non-f-string literals with spaces while keeping executable code (and `{...}`
 * expressions inside f-strings) intact. Prevents a comment like `# do NOT run defringe_subject_edges` or a
 * summary string from injecting an unused multi-kilobyte helper prelude.
 */
export function stripPythonCommentsAndStrings(program: string): string {
  const out: string[] = [];
  const len = program.length;
  let i = 0;
  while (i < len) {
    const ch = program[i]!;
    if (ch === '#') {
      while (i < len && program[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '\'' || ch === '"') {
      // Check optional string prefix (r, u, b, f, rb, br, rf, fr) immediately preceding the opening quote.
      let pStart = i;
      while (pStart > 0 && i - pStart < 2 && /[rRuUbBfF]/.test(program[pStart - 1]!)) pStart -= 1;
      const validPrefix = pStart < i && (pStart === 0 || !/[A-Za-z0-9_]/.test(program[pStart - 1]!));
      const prefix = validPrefix ? program.slice(pStart, i) : '';
      const isFString = /[fF]/.test(prefix);
      const triple = program.slice(i, i + 3) === ch.repeat(3);
      const quote = triple ? ch.repeat(3) : ch;
      i += quote.length;
      out.push(' ');
      let braceDepth = 0;
      while (i < len) {
        if (isFString) {
          if (braceDepth === 0 && program.startsWith(quote, i)) {
            i += quote.length;
            break;
          }
          if (program[i] === '{') {
            if (braceDepth === 0 && program[i + 1] === '{') {
              i += 2;
              continue;
            }
            braceDepth += 1;
            out.push(' ');
            i += 1;
            continue;
          }
          if (program[i] === '}') {
            if (braceDepth === 0 && program[i + 1] === '}') {
              i += 2;
              continue;
            }
            if (braceDepth > 0) braceDepth -= 1;
            out.push(' ');
            i += 1;
            continue;
          }
          if (braceDepth > 0) {
            out.push(program[i]!);
            i += 1;
            continue;
          }
          if (program[i] === '\\' && i + 1 < len) {
            i += 2;
            continue;
          }
          if (program[i] === '\n') out.push('\n');
          i += 1;
        } else {
          if (program[i] === '\\' && i + 1 < len) {
            if (program[i + 1] === '\n') out.push('\n');
            i += 2;
            continue;
          }
          if (program.startsWith(quote, i)) {
            i += quote.length;
            break;
          }
          if (program[i] === '\n') out.push('\n');
          i += 1;
        }
      }
      out.push(' ');
      continue;
    }
    out.push(ch);
    i += 1;
  }
  return out.join('');
}

/** Shipped helpers referenced in executable code of `program` (plus their declared dependencies), in registry order. */
export function generalImageReferencedPythonHelpers(program: string): readonly GeneralImagePythonHelperName[] {
  const code = stripPythonCommentsAndStrings(program);
  const named = GENERAL_IMAGE_PYTHON_HELPER_NAMES.filter(name => USES.get(name)!.test(code));
  const needed = new Set([...named, ...named.flatMap(name => HELPER_DEPENDENCIES[name] ?? [])]);
  return GENERAL_IMAGE_PYTHON_HELPER_NAMES.filter(name => needed.has(name));
}

/** Exact packed prelude length in characters for the given helper set (including declared dependencies). */
export function generalImagePythonHelperPreludeLength(helpers: readonly GeneralImagePythonHelperName[]): number {
  const needed = new Set([...helpers, ...helpers.flatMap(name => HELPER_DEPENDENCIES[name] ?? [])]);
  const used = GENERAL_IMAGE_PYTHON_HELPER_NAMES.filter(name => needed.has(name));
  return used.length === 0 ? 0 : jointHelperPrelude(used).length;
}

export interface GeneralImageProgramCharacterBudget {
  readonly maxProgramCharacters: number;
  readonly preludeCharactersByHelper: Readonly<Record<GeneralImagePythonHelperName, number>>;
  readonly remainingProgramCharactersByHelper: Readonly<Record<GeneralImagePythonHelperName, number>>;
  readonly previousProgramCharacters?: number;
  readonly previousProgramHelpers?: readonly GeneralImagePythonHelperName[];
  readonly previousProgramPreludeCharacters?: number;
  readonly previousProgramRemainingCharacters?: number;
}

let cachedHelperBudgets: Readonly<{
  preludeCharactersByHelper: Readonly<Record<GeneralImagePythonHelperName, number>>;
  remainingProgramCharactersByHelper: Readonly<Record<GeneralImagePythonHelperName, number>>;
}> | null = null;

/** Character budget exposed to the planner before writing a program so scripts stay inside the 32,768-char worker cap. */
export function generalImageProgramCharacterBudget(previousProgram?: string | null): GeneralImageProgramCharacterBudget {
  if (cachedHelperBudgets === null) {
    const prelude = {} as Record<GeneralImagePythonHelperName, number>;
    const remaining = {} as Record<GeneralImagePythonHelperName, number>;
    for (const name of GENERAL_IMAGE_PYTHON_HELPER_NAMES) {
      const len = generalImagePythonHelperPreludeLength([name]);
      prelude[name] = len;
      remaining[name] = Math.max(0, GENERAL_IMAGE_LIMITS.maxProgramCharacters - len);
    }
    cachedHelperBudgets = Object.freeze({
      preludeCharactersByHelper: Object.freeze(prelude),
      remainingProgramCharactersByHelper: Object.freeze(remaining),
    });
  }
  if (typeof previousProgram === 'string' && previousProgram.length > 0) {
    const helpers = generalImageReferencedPythonHelpers(previousProgram);
    const preludeChars = helpers.length === 0 ? 0 : jointHelperPrelude(helpers).length;
    return Object.freeze({
      maxProgramCharacters: GENERAL_IMAGE_LIMITS.maxProgramCharacters,
      ...cachedHelperBudgets,
      previousProgramCharacters: previousProgram.length,
      previousProgramHelpers: Object.freeze([...helpers]),
      previousProgramPreludeCharacters: preludeChars,
      previousProgramRemainingCharacters: GENERAL_IMAGE_LIMITS.maxProgramCharacters - preludeChars - previousProgram.length,
    });
  }
  return Object.freeze({
    maxProgramCharacters: GENERAL_IMAGE_LIMITS.maxProgramCharacters,
    ...cachedHelperBudgets,
  });
}

/** Returns null when the referenced helper prelude together with `program` would push past the worker's character limit. */
export function prepareGeneralImageProgram(program: string): GeneralImagePreparedProgram | null {
  const used = generalImageReferencedPythonHelpers(program);
  if (used.length === 0) return { program, lineOffset: 0 };
  // Keep the host-generated measured solver and its overlay helpers in the same packed stream.
  // Compiler tracebacks keep the source filename and lines, and caller flags run after the solver loads.
  const measuredRemoval = packedWorkerPythonSource('measuredMarkRemoval.py');
  const packMeasuredRemoval = program.startsWith(measuredRemoval) && program[measuredRemoval.length] === '\n';
  const prelude = jointHelperPrelude(used, packMeasuredRemoval ? 'measuredMarkRemoval.py' : undefined);
  const combined = prelude + (packMeasuredRemoval ? program.slice(measuredRemoval.length + 1) : program);
  return combined.length <= GENERAL_IMAGE_LIMITS.maxProgramCharacters ? { program: combined, lineOffset: 1 } : null;
}

/** Maps a worker-reported line back to the caller's program; prelude lines have no program line. */
export function programLineWithoutPrelude(line: number | null, lineOffset: number): number | null {
  if (line === null || lineOffset === 0) return line;
  return line > lineOffset ? line - lineOffset : null;
}
