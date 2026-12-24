import { cleanRemovalTarget, shortenRemovalTarget } from './removalTargetWords';

export const PAID_PATCH_PROMPT_LIMIT = 480;

export const PAID_PATCH_KINDS = [
  'remove',
  'clean-plate',
  'composite-relight',
  'surgical-repair',
  'add-integrate',
  'outpaint-frame',
  'paste-harmonize',
] as const;

export type PaidPatchKind = (typeof PAID_PATCH_KINDS)[number];

export const PAID_TASK_CLASSES = ['remove-mark', 'remove-object', 'remove-text', 'repair-damage', 'clean-plate'] as const;

export type PaidTaskClass = (typeof PAID_TASK_CLASSES)[number];

export interface PaidPatchPromptOptions {
  readonly kind?: PaidPatchKind;
  /** Structured source-grounded brief: what the target is, what surrounds it and what must stay. */
  readonly taskClass?: PaidTaskClass;
  readonly target?: string;
  readonly surface?: string;
  readonly preserve?: string;
  readonly width?: number;
  readonly height?: number;
  readonly detail?: string;
  readonly defectKind?: string;
  /**
   * Sides where the regional crop is clamped to the photo frame and the edit zone runs into it (see
   * focusWindowFrameCutSides): a neighbour cut there cannot be framed whole or left out, so removal briefs name it.
   */
  readonly frameEdges?: readonly PaidFrameEdge[];
  /** Why the app dropped this removal's first paid try; set on its second try only, never on a first request. */
  readonly secondTry?: PaidSecondTryReason;
}

/**
 * What the app's own check found wrong with a removal's first paid try, and the one fixed sentence its second request
 * adds for it. The words come from this list alone, never from a model's reply or the person's request.
 */
const SECOND_TRY_SENTENCES = {
  'still-there': ['An earlier try left it there; remove all of it.', 'Remove all of it.'],
  'neighbour-changed': ['An earlier try changed other details; keep them.', 'Keep all other details.'],
  'something-new': ['An earlier try drew something new; add nothing.', 'Add nothing new.'],
  'tone-changed': ['An earlier try changed the tones; match them.', 'Match the tones.'],
  'shadow-left': ['An earlier try left a shadow; remove it too.', 'Remove its shadow too.'],
} as const satisfies Readonly<Record<string, readonly [whole: string, short: string]>>;
export type PaidSecondTryReason = keyof typeof SECOND_TRY_SENTENCES;
export const PAID_SECOND_TRY_REASONS = Object.freeze(Object.keys(SECOND_TRY_SENTENCES) as PaidSecondTryReason[]);

export const PAID_FRAME_EDGES = ['top', 'right', 'bottom', 'left'] as const;
export type PaidFrameEdge = (typeof PAID_FRAME_EDGES)[number];

export class PaidPatchSubjectError extends Error {
  constructor() {
    super('An addition needs a concrete subject description.');
  }
}

const PAID_PATCH_KIND_SET: ReadonlySet<string> = new Set(PAID_PATCH_KINDS);

const NEGATIVE_CLAUSE_RE =
  /^(?:please\s+)?(?:remove|erase|delete|strip|clear|eliminate|wipe\s+out|take\s+out|get\s+rid\s+of|do\s+not\s+(?:leave|keep|show|include|render|draw|add)|don['’]t\s+(?:leave|keep|show|include|render|draw|add)|no\s+(?:mark|marks|text|logo|logos|badge|badges|sticker|stickers|watermark|watermarks|label|labels|caption|captions|stamp|stamps))\b/iu;
const POSITIVE_CONTINUATION_RE =
  /\b(?:and|then)\s+((?:continue|reconstruct|match|preserve|keep|blend|restore|fill|extend|ground|integrate|recreate|rebuild)\b.+)$/iu;
const LEADING_ADD_VERB_RE = /^(?:please\s+)?(?:(?:add|integrate|insert|place|put)\s+|replace\s+.+?\s+with\s+)/iu;
const PLACEHOLDER_SUBJECT_RE = /\b(?:(?:requested|added|desired|specified|new|replacement)\s+(?:surface\s+)?(?:subject|graphic|object|logo|mark)|(?:some|any|no)thing\b|whatever\b|some\s+(?:subject|graphic|object)\b)/iu;
const SUBJECT_FILLER_WORDS = new Set(['a', 'an', 'the', 'as', 'of', 'or', 'and', 'for', 'to', 'on', 'at', 'in', 'it', 'with', 'please', 'here', 'there', 'replace', 'instead']);
const OUTPUT_LEAD_RE = /^(?:Edit Image 1 in place to return the|Generate the edited) (?:([1-9]\d*)x([1-9]\d*) px )?photograph(?: from Image 1)?\. /u;
const DIMENSIONS_RE = /\b\d+\s*(?:x|×|by)\s*\d+\s*(?:px\b|pixels\b)?/giu;
const LEGACY_CROP_LEAD_RE =
  /^Magnified crop(?: \((\d+)x(\d+) px\))? of a (?:real )?photograph; keep exact framing, scale, and every pixel outside the white mask unchanged\. /u;
const LEGACY_OUTPAINT_LEAD_RE =
  /^Full-bleed canvas(?: \((\d+)x(\d+) px\))? extending an existing photograph; keep every pixel in the black protected interior unchanged at exact scale and position\. /u;

const DEFECT_PHRASES: ReadonlyMap<string, string> = new Map([
  ['residual-ink-sliver', 'the edge where a residual ink sliver remains'],
  ['broken-rail-or-silhouette', 'the broken crossing rail, divider, or silhouette edge'],
  ['broken-rail-and-junction', 'the broken crossing rail, divider, or silhouette edge'],
  ['knockout-shadow-cloud', 'a clean, even surface across the dark shadow smudge'],
  ['erased-or-duplicated-hardware', 'damaged hardware, fasteners, or printing to match intact neighbouring units'],
  ['erased-and-duplicated-hardware', 'damaged hardware, fasteners, or printing to match intact neighbouring units'],
  ['smooth-seam-step', 'the visible seam step and surface discontinuity'],
  ['silhouette-notch-and-seam-step', 'the notched silhouette and visible seam step'],
  ['wiped-grain', 'the missing surface texture and fine grain'],
  ['wiped-grain-and-rim-halo', 'the rim halo and wiped surface grain'],
  ['rim-halo-or-wiped-grain', 'the rim halo and wiped surface grain'],
]);
const COMPILED_DEFECT_PHRASES = new Set(DEFECT_PHRASES.values());
const LEGACY_DEFECT_KINDS: ReadonlyMap<string, string> = new Map([
  ['edge where a residual ink sliver remains', 'residual-ink-sliver'],
  ['crossing rail, door divider, or product silhouette edge', 'broken-rail-or-silhouette'],
  ['surface under the dark shadow cloud', 'knockout-shadow-cloud'],
  ['panel hardware, fastener, or printed plate', 'erased-or-duplicated-hardware'],
  ['seam step and local surface discontinuity', 'smooth-seam-step'],
  ['rim halo and wiped surface grain', 'rim-halo-or-wiped-grain'],
]);
const INTERNAL_SLUG_RE = new RegExp(
  `\\b(?:${[...PAID_PATCH_KINDS.filter(kind => kind.includes('-')), ...DEFECT_PHRASES.keys(), 'layer-paste-harmonize', 'mark-replace', 'surface-graphic-add'].join('|')})\\b`,
  'giu',
);
const DEFAULT_DEFECT = 'the damaged surface, crossing edges, and seams';

/** Removal kinds whose carriers were measured completing, enlarging or erasing an object the frame cuts beside the zone. */
const FRAME_EDGE_KINDS: ReadonlySet<PaidPatchKind> = new Set(['remove', 'clean-plate']);
const FRAME_EDGE_RE = / Leave anything cut off by the ((?:top|right|bottom|left)(?:(?:, | and )(?:top|right|bottom|left))*) edges? as it is\.$/u;

function frameEdgeSentence(edges: readonly PaidFrameEdge[] | undefined): string {
  const sides = PAID_FRAME_EDGES.filter(side => edges?.includes(side));
  if (sides.length === 0) return '';
  const list = sides.length === 1 ? sides[0]! : `${sides.slice(0, -1).join(', ')} and ${sides.at(-1)!}`;
  return ` Leave anything cut off by the ${list} edge${sides.length > 1 ? 's' : ''} as it is.`;
}

function readFrameEdges(text: string): Readonly<{ body: string; edges: readonly PaidFrameEdge[] }> {
  const found = FRAME_EDGE_RE.exec(text);
  if (!found) return { body: text, edges: [] };
  return { body: text.slice(0, found.index), edges: PAID_FRAME_EDGES.filter(side => found[1]!.includes(side)) };
}

/** The second-try sentence at the end of a removal request, once its frame-edge sentence is off. */
function readSecondTry(text: string): Readonly<{ body: string; reason?: PaidSecondTryReason }> {
  for (const reason of PAID_SECOND_TRY_REASONS) for (const sentence of SECOND_TRY_SENTENCES[reason]) {
    if (text.endsWith(` ${sentence}`)) return { body: text.slice(0, -sentence.length - 1), reason };
  }
  return { body: text };
}

const TONE_ANCHOR = 'Match the unmasked surround’s brightness, contrast, and white balance.';
const FRAME_LOCK = 'Keep framing, scale, perspective, and everything else identical.';
const LEGACY_FRAME_LOCK = 'Keep framing, scale, perspective, and all unmasked pixels identical.';

/** Prose that describes a defect in the local draft, which the image model never sees. */
const DRAFT_DEFECT_RE =
  /\b(?:residues?|residual|smears?|smeared|lama|inpaint\w*|patched|blotch\w*|stippl\w*|drafts?|smudg\w*|ghost\w*|artefacts?|artifacts?|mismatch\w*|leftover|filled\s+with|does\s+not\s+match|doesn['’]t\s+match|flat\s+(?:dark|colou?r|fill))\b/iu;
const NO_TRACE_RE = /\s*,?\s*(?:with\s+)?no\s+trace\s+of\b.*$/iu;

interface PatchTemplate {
  readonly target: string;
  readonly match: string;
  readonly preserve: string;
  readonly slot?: Readonly<{ before: string; after: string }>;
}

const TEMPLATES: Readonly<Record<PaidPatchKind, PatchTemplate>> = {
  // Task-class briefs only (catalogue clean plates); every other removal is written by removalRequest.
  remove: {
    target: 'Inside the white mask of Image 2, remove what is marked and continue the surrounding surface',
    slot: { before: ', with ', after: '' },
    match: TONE_ANCHOR,
    preserve: FRAME_LOCK,
  },
  'clean-plate': {
    target: 'Inside the white mask of Image 2, rebuild a blank, unmarked substrate that continues the surrounding finish, shading, and grain',
    slot: { before: ', with ', after: '' },
    match: TONE_ANCHOR,
    preserve: 'Keep framing, scale, perspective, and everything else identical, leaving the reconstructed surface blank.',
  },
  'composite-relight': {
    target: 'Inside the white floor and rim mask of Image 2, ground the subject with contact occlusion, a soft directional cast shadow, and subtle ambient colour wrap',
    match: 'Match the scene light, floor texture, reflections, and grain.',
    preserve: 'Keep framing, scale, subject position, shape, and all unmasked pixels identical.',
  },
  'surgical-repair': {
    target: 'Inside the white repair mask of Image 2, reconstruct',
    slot: { before: ' ', after: ', joining edges and grain to the intact surround' },
    match: TONE_ANCHOR,
    preserve: FRAME_LOCK,
  },
  'add-integrate': {
    target: 'Inside the white mask of Image 2, integrate',
    slot: { before: ' ', after: ' naturally onto the surface' },
    match: 'Match perspective, curvature, directional light, contact shadow, colour temperature, and grain.',
    preserve: 'Keep framing, adjacent seams, hardware, labels, and all unmasked pixels identical.',
  },
  'outpaint-frame': {
    target: 'Inside the white border mask of Image 2, extend the existing background, architecture, lighting falloff, perspective, and grain',
    slot: { before: ', with ', after: '' },
    match: TONE_ANCHOR,
    preserve: 'Keep the protected interior identical at its original scale and position, extending the scene to the canvas edge.',
  },
  'paste-harmonize': {
    target: 'Inside the white patch mask of Image 2, harmonise exposure, white balance, shading, and micro-grain with the surrounding surface',
    match: 'Preserve the patch’s existing grain, lines, and structural detail, keeping the unmasked surround’s brightness, contrast, and white balance unchanged.',
    preserve: FRAME_LOCK,
  },
};

/** Compiled prompts from earlier releases, recognised so a stored brief is re-framed with the current wording. */
const LEGACY_TEMPLATES: Readonly<Partial<Record<PaidPatchKind, readonly PatchTemplate[]>>> = {
  remove: [{
    target: 'Inside the white mask of Image 2, reconstruct the clean underlying surface, rails, seams, bevels, and camera grain',
    slot: { before: ', with ', after: '' },
    match: TONE_ANCHOR,
    preserve: 'Keep framing, scale, perspective, and all unmasked pixels, including locks, labels, and hardware, identical.',
  }],
  'clean-plate': [{
    target: 'Inside the white mask of Image 2, rebuild a blank, unmarked substrate with continuous finish, seams, bevels, shading, and fine grain',
    match: TONE_ANCHOR,
    preserve: 'Keep framing, scale, perspective, and all unmasked pixels identical, leaving the reconstructed surface blank.',
  }],
  'surgical-repair': [{ ...TEMPLATES['surgical-repair'], preserve: LEGACY_FRAME_LOCK }],
  'paste-harmonize': [{ ...TEMPLATES['paste-harmonize'], preserve: LEGACY_FRAME_LOCK }],
};

const CLASS_KIND: Readonly<Record<PaidTaskClass, PaidPatchKind>> = {
  'remove-mark': 'remove',
  'remove-object': 'remove',
  'remove-text': 'remove',
  'repair-damage': 'surgical-repair',
  'clean-plate': 'clean-plate',
};

export function isPaidPatchKind(value: unknown): value is PaidPatchKind {
  return typeof value === 'string' && PAID_PATCH_KIND_SET.has(value);
}

function normalizeText(value: string | undefined): string {
  return typeof value === 'string' ? value.replace(/[\uD800-\uDFFF]/gu, ' ').replace(/\s+/gu, ' ').trim() : '';
}

export function describeSurgicalDefect(defectKind: string): string {
  const defect = normalizeText(defectKind).replace(/[.!?;:,]+$/u, '').trim();
  return DEFECT_PHRASES.get(defect) ?? (COMPILED_DEFECT_PHRASES.has(defect) ? defect : DEFAULT_DEFECT);
}

function validDimension(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function sanitizePositiveDetail(raw: string): string {
  const kept: string[] = [];
  for (const sentence of normalizeText(raw).split(/(?<=[.!?])\s+(?=[^”"])/u)) {
    if (!NEGATIVE_CLAUSE_RE.test(sentence)) {
      kept.push(sentence);
    } else {
      const continuation = POSITIVE_CONTINUATION_RE.exec(sentence);
      if (continuation?.[1]) kept.push(continuation[1]);
    }
  }
  return kept.join(' ').trim();
}

export function isNegativeOnlyPaidInstruction(text: string): boolean {
  return sanitizePositiveDetail(text).length === 0;
}

interface ParsedPaidPatchPrompt extends PaidPatchPromptOptions {
  readonly kind: PaidPatchKind;
  /** Written by a task class, whose removal wording the worker must re-frame without re-wording. */
  readonly classed?: true;
}

function promptDimensions(lead: RegExpExecArray): { width?: number; height?: number } {
  return lead[1] && lead[2] ? { width: Number(lead[1]), height: Number(lead[2]) } : {};
}

function parseLegacyPaidPatchPrompt(text: string): ParsedPaidPatchPrompt | undefined {
  const outpaint = LEGACY_OUTPAINT_LEAD_RE.exec(text);
  if (outpaint) {
    const detail = text.split('without borders, frames, text, or new foreground objects. ')[1];
    return { kind: 'outpaint-frame', ...promptDimensions(outpaint), detail };
  }
  const lead = LEGACY_CROP_LEAD_RE.exec(text);
  if (!lead) return undefined;
  const dims = promptDimensions(lead);
  const body = text.slice(lead[0].length);
  if (body.startsWith('Inside the mask, reconstruct the clean, unmarked underlying panel surface')) return { kind: 'clean-plate', ...dims };
  if (body.startsWith('Inside the mask, ground the subject onto the surface')) return { kind: 'composite-relight', ...dims };
  if (body.startsWith('Inside the mask, seamlessly continue the surrounding surface material')) {
    const detail = body.split('Add no new text, numbers, or objects. ')[1];
    return { kind: 'remove', ...dims, detail };
  }
  const defect = /^Inside the small white repair mask, reconstruct the damaged (.+?) so crossing rails/u.exec(body)?.[1];
  if (defect) return { kind: 'surgical-repair', ...dims, defectKind: LEGACY_DEFECT_KINDS.get(defect) ?? defect };
  const subject = /^Inside the mask, integrate (.+?) onto the surface matching perspective/u.exec(body)?.[1];
  return subject ? { kind: 'add-integrate', ...dims, detail: subject } : undefined;
}

function parsePaidPatchPrompt(text: string): ParsedPaidPatchPrompt | undefined {
  const lead = OUTPUT_LEAD_RE.exec(text);
  if (!lead) return parseLegacyPaidPatchPrompt(text);

  const { body, edges } = readFrameEdges(text.slice(lead[0].length));
  const frameEdges = edges.length > 0 ? { frameEdges: edges } : {};
  const { body: request, reason: secondTry } = readSecondTry(body);
  const removal = REMOVAL_REQUEST_RE.exec(request);
  if (removal) {
    const [, target, kept, surface] = removal;
    const detail = `${surface ?? SURROUND} continuing unbroken where ${target!} was${kept ? `, and ${kept} left intact` : ''}`;
    return { kind: 'remove', ...promptDimensions(lead), detail, ...frameEdges, ...(secondTry ? { secondTry } : {}) };
  }
  for (const kind of PAID_PATCH_KINDS) {
    for (const template of [TEMPLATES[kind], ...(LEGACY_TEMPLATES[kind] ?? [])]) {
      const { target, slot, match, preserve } = template;
      const classed = template === TEMPLATES.remove ? { classed: true as const } : {};
      const ending = `. ${match} ${preserve}`;
      if (!body.endsWith(ending)) continue;
      const clause = body.slice(0, -ending.length);
      const dims = promptDimensions(lead);
      if (clause === target) return { kind, ...dims, ...frameEdges, ...classed };
      if (slot && clause.startsWith(target + slot.before) && clause.endsWith(slot.after)) {
        const detail = clause.slice(target.length + slot.before.length, clause.length - slot.after.length);
        return { kind, ...dims, detail, ...frameEdges, ...classed };
      }
    }
  }
  return undefined;
}

export function detectPaidPatchKind(prompt: string): PaidPatchKind | undefined {
  return parsePaidPatchPrompt(normalizeText(prompt))?.kind;
}

function cleanSlot(text: string): string {
  return normalizeText(
    text.split(/\b(?:Edit Image 1 in place to return the|Generate the edited)\b/iu, 1)[0]!
      .replace(DIMENSIONS_RE, ' ')
      .replace(INTERNAL_SLUG_RE, ' '),
  )
    .replace(/^[\s,;:.!?]+|[\s,;:.!?]+$/gu, '');
}

function firstClause(text: string): string {
  // Quoted lettering can contain punctuation that belongs to the design.
  const tokens = text.match(/"[^"]*"|“[^”]*”|[^"“”\s]+/gu) ?? [];
  const end = tokens.findIndex(token => !/^["“]/u.test(token) && /[.!?;]$/u.test(token));
  return (end === -1 ? tokens : tokens.slice(0, end + 1)).join(' ');
}

/** Drops what describes the local draft's flaws, keeping only wording about the source target. */
export function stripDraftDefectProse(raw: string): string {
  const kept: string[] = [];
  for (const sentence of normalizeText(raw).split(/(?<=[.!?])\s+(?=[^”"])/u)) {
    const clause = sentence.replace(NO_TRACE_RE, '').replace(/[\s,;:]+$/u, '');
    if (clause && !DRAFT_DEFECT_RE.test(clause)) kept.push(clause);
  }
  return kept.join(' ').trim();
}

/** "<surface> with no trace of <target>": the flow's removal detail, which carries the only name of the target. */
const NAMED_TARGET_RE = /^(.*?)[\s,]*(?:with\s+)?no\s+trace\s+of\s+(.+?)[\s.!?]*$/iu;
/** A finding sentence ("the cable is still visible ...") rather than a target noun phrase. */
const NOT_A_NOUN_PHRASE_RE = /\b(?:is|are|was|were|remains?|still|visible|appears?|shows?|left|can|has|have)\b/iu;
const NAMED_TARGET_MAX_WORDS = 10;

function surfaceOf(text: string): string {
  return cleanSlot(firstClause(stripDraftDefectProse(text)).replace(/^(?:continue|match|preserve|extend)\s+/iu, ''));
}

/**
 * The named target, turned positive: "<surface> continuing unbroken where <target> was" (the task-class wording). Stripping
 * "no trace of <target>" as draft prose dropped the cable's name and left the model only "what is marked"; mask-free, it
 * then removed nothing (live check 10). Draft-defect or sentence-shaped targets still drop out.
 */
function namedTargetHint(text: string): string | null {
  const named = NAMED_TARGET_RE.exec(normalizeText(text));
  const target = named ? cleanSlot(named[2]!) : '';
  if (!target || DRAFT_DEFECT_RE.test(target) || NOT_A_NOUN_PHRASE_RE.test(target) || target.split(' ').length > NAMED_TARGET_MAX_WORDS) return null;
  return `${surfaceOf(named![1]!) || 'surrounding surface'} continuing unbroken where ${target} was`;
}

function surfaceHint(text: string): string {
  const sanitized = sanitizePositiveDetail(text);
  return namedTargetHint(sanitized) ?? surfaceOf(sanitized);
}

function boundSlot(text: string, available: number): string {
  const tokens = text.match(/"[^"]*"|“[^”]*”|\S+/gu) ?? [];
  const kept: string[] = [];
  let length = 0;
  for (const token of tokens) {
    const nextLength = length + token.length + (kept.length ? 1 : 0);
    if (nextLength > available) break;
    kept.push(token);
    length = nextLength;
  }
  return kept.join(' ').replace(/[.,;:!?-]+$/u, '');
}

function field(value: string | undefined, fallback: string): string {
  const text = cleanSlot(firstClause(stripDraftDefectProse(sanitizePositiveDetail(normalizeText(value)))));
  return text || fallback;
}

/** One positive clause from the structured fields; draft-defect prose is dropped from every field. */
function structuredClause(options: PaidPatchPromptOptions & { readonly taskClass: PaidTaskClass }): string {
  const target = field(options.target, 'marked area');
  const surface = field(options.surface, 'surrounding surface');
  const kept = field(options.preserve, '');
  const core = options.taskClass === 'repair-damage'
    ? `the ${target}, matching the intact ${surface}`
    : `the ${surface} continuing unbroken where the ${target} was`;
  return kept ? `${core}, and ${kept} left intact` : core;
}

interface RemovalParts {
  readonly target: string | null;
  readonly keep: readonly string[];
  readonly surface: string | null;
}

/** Names for this app's own failed repair, which the image model is not shown. */
const OWN_WORK_RE = /\b(?:lama|inpaint\w*|drafts?|patched|artefacts?|artifacts?)\b/iu;
const SURROUND = 'the surface';
/** The flow's removal brief (paidRemovalBrief, regionalRemovalBrief), and what a stored request parses back to. */
const REMOVAL_BRIEF_RE = /^(.+?) continuing(?: unbroken)? where (.+?) was(?:, and (.+) left intact|, keeping (.+) unchanged)?$/iu;
const UNNAMED_TARGET_RE = /^(?:(?:marked|removed) (?:object|area)|mark|what is marked)$/iu;
const UNNAMED_SURFACE_RE = /^(?:the )?(?:surrounding )?surface(?: texture)?$/iu;
const UNNAMED_TARGET = 'what is marked';
const ANY_SHADOW = ', together with any shadow';
const SURFACE_AROUND = ' already visible around it';
const REMOVAL_LEAD = 'Inside the white mask of Image 2, remove ';
const REMOVAL_CLOSE = ', continuing its lines, texture and grain in the same light. Keep every other object, any other text and the framing exactly as they are.';
const REMOVAL_REQUEST_RE = new RegExp(`^${REMOVAL_LEAD}(.+?)(?:${ANY_SHADOW})?(?:, leaving (.+?) untouched)?\\. Fill the space with (.+?)(?:${SURFACE_AROUND})?${REMOVAL_CLOSE.replaceAll('.', '\\.')}$`, 'u');

function removalParts(detail: string): RemovalParts {
  const brief = REMOVAL_BRIEF_RE.exec(cleanSlot(detail));
  if (brief) {
    const target = cleanRemovalTarget(brief[2]!);
    const keep = (brief[3] ?? brief[4] ?? '').split(/,\s+(?:and\s+)?|\s+and\s+(?=the\s)/u).map(name => name.trim()).filter(Boolean);
    return { target: !target || UNNAMED_TARGET_RE.test(target) ? null : target, keep, surface: UNNAMED_SURFACE_RE.test(brief[1]!) ? null : brief[1]! };
  }
  const named = REMOVAL_BRIEF_RE.exec(namedTargetHint(detail) ?? '');
  const surface = named ? named[1]! : surfaceHint(detail);
  // Free text never gives a name: it can be a copy of what the person typed, or be about another object.
  const words = named ? cleanRemovalTarget(named[2]!) : null;
  return { target: words && !OWN_WORK_RE.test(words) ? words : null, keep: [],
    surface: !surface || UNNAMED_SURFACE_RE.test(surface) ? null : surface };
}

/**
 * The removal request as plain instructions: the object by name, what to fill the space with, what to leave. When it is
 * too long the neighbours go first, then the described surface; the name is only shortened, never dropped.
 *
 * `reason` adds a second try's sentence, which never costs a name or the surface that request has without it: the filler
 * goes first, then the sentence is shortened, then left out.
 */
function removalRequest(detail: string, available: number, reason?: PaidSecondTryReason): string {
  const { target, keep, surface } = removalParts(detail);
  const own = surface?.replace(/^(?:the\s+)?surrounding\s+/iu, '') || null;
  const build = (name: string | null, kept: readonly string[], fill: string | null, anyShadow = ANY_SHADOW, around = SURFACE_AROUND): string => {
    const what = name ? `the ${name}${/\bshadows?\b/iu.test(name) ? '' : anyShadow}` : UNNAMED_TARGET;
    const list = kept.length > 1 ? `${kept.slice(0, -1).join(', ')} and ${kept.at(-1)!}` : kept[0];
    const ground = fill === null ? SURROUND + around
      : /[,;]|\b(?:around|surrounding|visible)\b/iu.test(fill) ? fill : `${/^(?:the|an?)\s/iu.test(fill) ? fill : `the ${fill}`}${around}`;
    return `${REMOVAL_LEAD}${what}${list ? `, leaving ${list} untouched` : ''}. Fill the space with ${ground}${REMOVAL_CLOSE}`;
  };
  const say = (name: string | null, kept: readonly string[], fill: string | null): string => {
    if (reason) for (const sentence of SECOND_TRY_SENTENCES[reason]) for (const filler of [[], [ANY_SHADOW, ''], ['', '']] as const) {
      const text = `${build(name, kept, fill, ...filler)} ${sentence}`;
      if (text.length <= available) return text;
    }
    return build(name, kept, fill);
  };
  const name = target && shortenRemovalTarget(target);
  for (const fill of own === null ? [null] : [own, null]) {
    for (let count = keep.length; count >= 0; count -= 1) {
      if (build(name, keep.slice(0, count), fill).length <= available) return say(name, keep.slice(0, count), fill);
    }
  }
  const over = build(name, [], null).length - available;
  return say(name && shortenRemovalTarget(name, Math.max(1, name.length - over)), [], null);
}

function concreteSubject(subject: string): boolean {
  if (PLACEHOLDER_SUBJECT_RE.test(subject)) return false;
  const words = subject.toLowerCase().match(/\p{L}[\p{L}\p{M}\p{N}]*/gu) ?? [];
  return words.filter(word => !SUBJECT_FILLER_WORDS.has(word)).length >= 3;
}

/** Re-frames an already compiled brief at carrier size without stacking a second prompt. */
export function paidPatchPrompt(
  promptOrOptions: string | PaidPatchPromptOptions,
  options?: PaidPatchPromptOptions,
): string {
  const merged: PaidPatchPromptOptions = typeof promptOrOptions === 'string'
    ? { ...options, detail: options?.detail ?? promptOrOptions }
    : promptOrOptions;
  if (merged.kind !== undefined && !isPaidPatchKind(merged.kind)) {
    throw new TypeError(`Unsupported paid patch prompt kind: ${String(merged.kind)}`);
  }

  const raw = normalizeText(merged.detail);
  const parsed = parsePaidPatchPrompt(raw);
  if (merged.taskClass !== undefined && !(PAID_TASK_CLASSES as readonly string[]).includes(merged.taskClass)) {
    throw new TypeError(`Unsupported paid task class: ${String(merged.taskClass)}`);
  }
  const kind = merged.kind ?? (merged.taskClass ? CLASS_KIND[merged.taskClass] : undefined) ?? parsed?.kind ?? 'remove';
  const width = merged.width ?? parsed?.width;
  const height = merged.height ?? parsed?.height;
  const dims = validDimension(width) && validDimension(height) ? `${width}x${height} px ` : '';
  const lead = `Edit Image 1 in place to return the ${dims}photograph.`;
  if (kind === 'remove' && !merged.taskClass && !parsed?.classed) {
    const edges = frameEdgeSentence(merged.frameEdges ?? parsed?.frameEdges);
    const asked = parsed?.kind === kind ? parsed.detail ?? '' : parsed ? '' : raw;
    return `${lead} ${removalRequest(asked, PAID_PATCH_PROMPT_LIMIT - lead.length - 1 - edges.length, merged.secondTry ?? parsed?.secondTry)}${edges}`;
  }
  const { target, slot, match, preserve } = TEMPLATES[kind];
  const prefix = `${lead} ${target}`;
  const suffix = `. ${match} ${preserve}${FRAME_EDGE_KINDS.has(kind) ? frameEdgeSentence(merged.frameEdges ?? parsed?.frameEdges) : ''}`;
  if (!slot) return prefix + suffix;

  const parsedDetail = parsed?.kind === kind && parsed.detail ? cleanSlot(parsed.detail) : undefined;
  const detail = parsed ? '' : raw;
  let text: string;
  if (merged.taskClass && (kind === 'remove' || kind === 'clean-plate' || kind === 'surgical-repair')) {
    text = structuredClause({ ...merged, taskClass: merged.taskClass });
  } else if (kind === 'surgical-repair') {
    const defect = merged.defectKind ?? parsed?.defectKind ?? detail;
    text = DEFECT_PHRASES.get(defect) ?? parsedDetail ?? describeSurgicalDefect(defect);
  } else if (kind === 'add-integrate') {
    const description = parsedDetail ?? sanitizePositiveDetail(detail).replace(LEADING_ADD_VERB_RE, '');
    // A framing sentence can precede the placeholder in an older insertion brief.
    if (PLACEHOLDER_SUBJECT_RE.test(description)) throw new PaidPatchSubjectError();
    text = cleanSlot(firstClause(description));
  } else {
    // A clean plate takes its wording from structured fields only; free text never joins it.
    text = parsedDetail ?? (kind === 'clean-plate' ? '' : surfaceHint(detail));
  }
  const bounded = boundSlot(text, PAID_PATCH_PROMPT_LIMIT - prefix.length - suffix.length - slot.before.length - slot.after.length);
  if (kind === 'add-integrate' && (!concreteSubject(text) || !concreteSubject(bounded))) {
    throw new PaidPatchSubjectError();
  }
  return bounded ? prefix + slot.before + bounded + slot.after + suffix : prefix + suffix;
}

/** The Images API uses a transparent edit mask instead of a numbered white-on-black reference. */
export function openAIPaidPatchPrompt(prompt: string): string {
  return prompt
    .replace(/^Edit Image 1 in place to return the /u, 'Edit this photograph in place to return the ')
    .replace('photograph from Image 1.', 'photograph.')
    .replace(/white (.*?)mask of Image 2/u, 'transparent $1mask area');
}
