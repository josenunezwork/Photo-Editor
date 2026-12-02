export const PAID_PATCH_PROMPT_LIMIT = 400;

export const PAID_PATCH_KINDS = [
  'remove',
  'clean-plate',
  'composite-relight',
  'surgical-repair',
  'add-integrate',
  'outpaint-frame',
] as const;

export type PaidPatchKind = (typeof PAID_PATCH_KINDS)[number];

export interface PaidPatchPromptOptions {
  readonly kind?: PaidPatchKind;
  readonly width?: number;
  readonly height?: number;
  readonly detail?: string;
  readonly defectKind?: string;
}

const PAID_PATCH_KIND_SET: ReadonlySet<string> = new Set(PAID_PATCH_KINDS);

const NEGATIVE_CLAUSE_RE =
  /^(?:remove|erase|delete|strip|clear|eliminate|wipe\s+out|take\s+out|get\s+rid\s+of|do\s+not\s+(?:leave|keep|show|include|render|draw|add)|don't\s+(?:leave|keep|show|include|render|draw|add)|no\s+(?:mark|marks|text|logo|logos|badge|badges|sticker|stickers|watermark|watermarks|label|labels|caption|captions|stamp|stamps))\b/iu;

const POSITIVE_CONTINUATION_RE =
  /\b(?:and|then)\s+((?:continue|reconstruct|match|preserve|keep|blend|restore|fill|extend|ground|integrate|recreate|rebuild)\b.+)$/iu;

const LEADING_ADD_VERB_RE = /^(?:please\s+)?(?:add|integrate|insert|place|put)\s+(?=\S)/iu;

const DEFAULT_DEFECT_KIND = 'surface';
const DEFAULT_ADD_SUBJECT = 'the requested subject';

const REMOVE_BODY =
  'Inside the mask, seamlessly continue the surrounding surface material, lighting gradient, micro-grain, and crossing rails or seams. Preserve all unmarked locks, labels, and hardware in place. Add no new text, numbers, or objects.';
const CLEAN_PLATE_BODY =
  'Inside the mask, reconstruct the clean, unmarked underlying panel surface with continuous shading, bevels, seams, and grain so a new label can be placed later. Leave the masked area completely blank of text or logos.';
const COMPOSITE_RELIGHT_BODY =
  'Inside the mask, ground the subject onto the surface with physically accurate contact occlusion, directional cast shadow, and ambient colour wrap matching the scene light. Do not move or reshape the subject.';
const SURGICAL_REPAIR_PREFIX = 'Inside the small white repair mask, reconstruct the damaged ';
const SURGICAL_REPAIR_SUFFIX =
  ' so crossing rails, panel edges, tone, and fine grain align continuously with the intact surround. Duplicate no adjacent numbers or stamps.';
const SURGICAL_REPAIR_HARDWARE_SUFFIX =
  ' so crossing rails, panel edges, tone, and fine grain align continuously with the intact surround. Restore crisp, symmetrical hardware matching intact units.';

/** Maps structured detector damage slugs to plain-English visual repair phrases so raw kebab slugs never reach providers. */
export const SURGICAL_DEFECT_PHRASES: Readonly<Record<string, string>> = Object.freeze({
  'broken-rail-or-silhouette': 'crossing rail, door divider, or product silhouette edge',
  'knockout-shadow-cloud': 'surface under the dark shadow cloud',
  'erased-or-duplicated-hardware': 'panel hardware, fastener, or printed plate',
  'smooth-seam-step': 'seam step and local surface discontinuity',
  'residual-ink-sliver': 'edge where a residual ink sliver remains',
  'rim-halo-or-wiped-grain': 'rim halo and wiped surface grain',
});

const HARDWARE_DEFECT_SLUG = 'erased-or-duplicated-hardware';
const HARDWARE_DEFECT_PHRASE = SURGICAL_DEFECT_PHRASES[HARDWARE_DEFECT_SLUG]!;

/** Translates a structured surgical defect kind to plain English; human phrases pass through unchanged. */
export function describeSurgicalDefect(defectKind: string): string {
  const cleaned = normalizeText(defectKind).replace(/[.!?;:,]+$/u, '').trim();
  if (!cleaned) return '';
  return SURGICAL_DEFECT_PHRASES[cleaned] ?? cleaned;
}

function isHardwareSurgicalDefect(defectKind: string): boolean {
  const cleaned = normalizeText(defectKind).replace(/[.!?;:,]+$/u, '').trim();
  return cleaned === HARDWARE_DEFECT_SLUG || cleaned === HARDWARE_DEFECT_PHRASE;
}
const ADD_INTEGRATE_PREFIX = 'Inside the mask, integrate ';
const ADD_INTEGRATE_SUFFIX =
  ' onto the surface matching perspective, directional light, contact shadow, colour temperature, and camera grain. Keep all unmarked edges and hardware untouched.';
const OUTPAINT_FRAME_BODY =
  'In the white border area, naturally continue the surrounding background surface, lighting falloff, and perspective without borders, frames, text, or new foreground objects.';

const REAL_CROP_HEADER_RE =
  /^Magnified crop(?: \((\d+)x(\d+) px\))? of a real photograph; keep exact framing, scale, and every pixel outside the white mask unchanged\. /u;
const PHOTO_CROP_HEADER_RE =
  /^Magnified crop(?: \((\d+)x(\d+) px\))? of a photograph; keep exact framing, scale, and every pixel outside the white mask unchanged\. /u;
const OUTPAINT_HEADER_RE =
  /^Full-bleed canvas(?: \((\d+)x(\d+) px\))? extending an existing photograph; keep every pixel in the black protected interior unchanged at exact scale and position\. /u;

export function isPaidPatchKind(value: unknown): value is PaidPatchKind {
  return typeof value === 'string' && PAID_PATCH_KIND_SET.has(value);
}

function normalizeText(value: string | undefined): string {
  return typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
}

function boundText(value: string, maxLength: number): string {
  if (maxLength <= 0) return '';
  if (value.length <= maxLength) return value;
  return value.slice(0, maxLength).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
}

function validDimension(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function dimensionTag(width: number | undefined, height: number | undefined): string {
  return validDimension(width) && validDimension(height) ? ` (${width}x${height} px)` : '';
}

function capitalizeLeading(text: string): string {
  return text.length > 0 ? text[0]!.toUpperCase() + text.slice(1) : text;
}

/**
 * Strips negative-only removal directives while keeping any positive finished-surface clause
 * (such as "and continue the adjacent surface" or a subsequent sentence).
 */
function sanitizePositiveDetail(raw: string): string {
  const normalized = normalizeText(raw);
  if (!normalized) return '';
  const sentences = normalized.split(/(?<=[.!?])\s+/u);
  const kept: string[] = [];
  for (const sentence of sentences) {
    const trimmed = sentence.trim();
    if (!trimmed) continue;
    if (NEGATIVE_CLAUSE_RE.test(trimmed)) {
      const continuation = POSITIVE_CONTINUATION_RE.exec(trimmed);
      if (continuation?.[1]) kept.push(capitalizeLeading(continuation[1].trim()));
      continue;
    }
    kept.push(trimmed);
  }
  return kept.join(' ').trim();
}

/** True when a prompt string contains no positive finished-surface instruction (empty or removal-only). */
export function isNegativeOnlyPaidInstruction(text: string): boolean {
  return sanitizePositiveDetail(text).length === 0;
}

interface ParsedPaidPatchPrompt {
  readonly kind: PaidPatchKind;
  readonly width?: number;
  readonly height?: number;
  readonly detail?: string;
  readonly defectKind?: string;
  readonly hardwareRestore?: boolean;
}

function parseDimensions(match: RegExpExecArray): { width?: number; height?: number } {
  if (!match[1] || !match[2]) return {};
  const width = Number(match[1]);
  const height = Number(match[2]);
  return validDimension(width) && validDimension(height) ? { width, height } : {};
}

function parsePaidPatchPrompt(text: string): ParsedPaidPatchPrompt | null {
  const normalized = normalizeText(text);
  if (!normalized) return null;

  const realMatch = REAL_CROP_HEADER_RE.exec(normalized);
  if (realMatch) {
    const rest = normalized.slice(realMatch[0].length);
    const dims = parseDimensions(realMatch);
    if (rest === REMOVE_BODY || rest.startsWith(`${REMOVE_BODY} `)) {
      const detail = rest.slice(REMOVE_BODY.length).trim();
      return { kind: 'remove', ...dims, ...(detail ? { detail } : {}) };
    }
    if (rest === CLEAN_PLATE_BODY) {
      return { kind: 'clean-plate', ...dims };
    }
    if (rest === COMPOSITE_RELIGHT_BODY) {
      return { kind: 'composite-relight', ...dims };
    }
    if (rest.startsWith(ADD_INTEGRATE_PREFIX) && rest.endsWith(ADD_INTEGRATE_SUFFIX)) {
      const subject = rest.slice(ADD_INTEGRATE_PREFIX.length, rest.length - ADD_INTEGRATE_SUFFIX.length).trim();
      if (subject.length > 0) {
        return { kind: 'add-integrate', ...dims, detail: subject };
      }
    }
    return null;
  }

  const photoMatch = PHOTO_CROP_HEADER_RE.exec(normalized);
  if (photoMatch) {
    const rest = normalized.slice(photoMatch[0].length);
    const dims = parseDimensions(photoMatch);
    for (const [suffix, hardwareRestore] of [
      [SURGICAL_REPAIR_SUFFIX, false],
      [SURGICAL_REPAIR_HARDWARE_SUFFIX, true],
    ] as const) {
      if (rest.startsWith(SURGICAL_REPAIR_PREFIX) && rest.endsWith(suffix)) {
        const defect = rest.slice(SURGICAL_REPAIR_PREFIX.length, rest.length - suffix.length).trim();
        if (defect.length > 0) {
          return { kind: 'surgical-repair', ...dims, defectKind: defect, ...(hardwareRestore ? { hardwareRestore: true } : {}) };
        }
      }
    }
    return null;
  }

  const outpaintMatch = OUTPAINT_HEADER_RE.exec(normalized);
  if (outpaintMatch) {
    const rest = normalized.slice(outpaintMatch[0].length);
    const dims = parseDimensions(outpaintMatch);
    if (rest === OUTPAINT_FRAME_BODY || rest.startsWith(`${OUTPAINT_FRAME_BODY} `)) {
      const detail = rest.slice(OUTPAINT_FRAME_BODY.length).trim();
      return { kind: 'outpaint-frame', ...dims, ...(detail ? { detail } : {}) };
    }
  }

  return null;
}

/** Detects the template kind when a prompt was already formatted by `paidPatchPrompt`. */
export function detectPaidPatchKind(prompt: string): PaidPatchKind | undefined {
  return parsePaidPatchPrompt(prompt)?.kind;
}

function appendBoundedDetail(base: string, rawDetail: string): string {
  const detail = sanitizePositiveDetail(rawDetail);
  if (!detail) return boundText(base, PAID_PATCH_PROMPT_LIMIT);
  const available = PAID_PATCH_PROMPT_LIMIT - base.length - 1;
  if (available <= 0) return boundText(base, PAID_PATCH_PROMPT_LIMIT);
  const bounded = boundText(detail, available);
  return bounded ? `${base} ${bounded}` : boundText(base, PAID_PATCH_PROMPT_LIMIT);
}

function formatInlineSlot(prefix: string, rawSlot: string, fallback: string, suffix: string): string {
  const available = PAID_PATCH_PROMPT_LIMIT - prefix.length - suffix.length;
  if (available <= 0) return boundText(`${prefix}${fallback}${suffix}`, PAID_PATCH_PROMPT_LIMIT);
  const cleaned = rawSlot.replace(/[.!?;:,]+$/u, '').trim();
  const slot = boundText(cleaned || fallback, available) || boundText(fallback, available);
  return `${prefix}${slot}${suffix}`;
}

/**
 * Formats one of the six positive finished-region templates (bounded to 400 characters) with an
 * explicit `{W}x{H}` framing lock. Idempotent when re-invoked at provider carrier dimensions so
 * downstream adapters never double-wrap or downgrade a task-typed template back to `remove`.
 */
export function paidPatchPrompt(
  promptOrOptions: string | PaidPatchPromptOptions,
  options?: PaidPatchPromptOptions,
): string {
  const merged: PaidPatchPromptOptions = typeof promptOrOptions === 'string'
    ? { ...(options ?? {}), detail: options?.detail ?? promptOrOptions }
    : promptOrOptions;

  if (merged.kind !== undefined && !isPaidPatchKind(merged.kind)) {
    throw new TypeError(`Unsupported paid patch prompt kind: ${String(merged.kind)}`);
  }

  const parsed = typeof merged.detail === 'string' ? parsePaidPatchPrompt(merged.detail) : null;
  const kind: PaidPatchKind = merged.kind ?? parsed?.kind ?? 'remove';
  const width = validDimension(merged.width) ? merged.width : parsed?.width;
  const height = validDimension(merged.height) ? merged.height : parsed?.height;
  const detail = parsed ? (parsed.detail ?? '') : normalizeText(merged.detail);
  const defectKind = normalizeText(merged.defectKind) || (parsed?.defectKind ?? '');
  const dims = dimensionTag(width, height);

  const realCropHeader =
    `Magnified crop${dims} of a real photograph; keep exact framing, scale, and every pixel outside the white mask unchanged.`;
  const photoCropHeader =
    `Magnified crop${dims} of a photograph; keep exact framing, scale, and every pixel outside the white mask unchanged.`;
  const outpaintHeader =
    `Full-bleed canvas${dims} extending an existing photograph; keep every pixel in the black protected interior unchanged at exact scale and position.`;

  switch (kind) {
    case 'remove':
      return appendBoundedDetail(`${realCropHeader} ${REMOVE_BODY}`, detail);
    case 'clean-plate':
      // Never append caller detail to clean-plate: replacement logo/brand wording must not leak into the blank plate.
      return boundText(`${realCropHeader} ${CLEAN_PLATE_BODY}`, PAID_PATCH_PROMPT_LIMIT);
    case 'composite-relight':
      return boundText(`${realCropHeader} ${COMPOSITE_RELIGHT_BODY}`, PAID_PATCH_PROMPT_LIMIT);
    case 'surgical-repair': {
      const rawDefect = defectKind || sanitizePositiveDetail(detail);
      const defect = describeSurgicalDefect(rawDefect);
      const hardwareRestore = parsed?.hardwareRestore === true || isHardwareSurgicalDefect(rawDefect);
      return formatInlineSlot(
        `${photoCropHeader} ${SURGICAL_REPAIR_PREFIX}`,
        defect,
        DEFAULT_DEFECT_KIND,
        hardwareRestore ? SURGICAL_REPAIR_HARDWARE_SUFFIX : SURGICAL_REPAIR_SUFFIX,
      );
    }
    case 'add-integrate': {
      const positive = sanitizePositiveDetail(detail);
      const subject = positive.replace(LEADING_ADD_VERB_RE, '').trim();
      return formatInlineSlot(
        `${realCropHeader} ${ADD_INTEGRATE_PREFIX}`,
        subject,
        DEFAULT_ADD_SUBJECT,
        ADD_INTEGRATE_SUFFIX,
      );
    }
    case 'outpaint-frame':
      return appendBoundedDetail(`${outpaintHeader} ${OUTPAINT_FRAME_BODY}`, detail);
  }
}
