/**
 * A deliberately small, local-only hint for requests that need a human-drawn
 * spatial mask. This is not an execution gate: it never authorizes a tool,
 * changes a provider request, or retains the submitted goal.
 */
export const LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH = 4_096;

export const LOCAL_SPATIAL_GOAL_PREFLIGHT_CATEGORIES = Object.freeze([
  'branding-or-text',
  'privacy-subject',
  'physical-artifact',
  'region-or-coordinate',
] as const);

export type LocalSpatialGoalPreflightCategory = typeof LOCAL_SPATIAL_GOAL_PREFLIGHT_CATEGORIES[number];

export const LOCAL_SPATIAL_GOAL_PREFLIGHT_REASONS = Object.freeze([
  'recognized-spatial-local-cleanup',
  'not-a-primitive-string',
  'empty-goal',
  'goal-too-long',
  'layer-instruction',
  'global-adjustment',
  'no-spatial-cleanup-pair',
] as const);

export type LocalSpatialGoalPreflightReason = typeof LOCAL_SPATIAL_GOAL_PREFLIGHT_REASONS[number];

/**
 * Local region treatments that can be suggested by the deliberately advisory
 * preflight. A suggestion never selects a treatment, creates a mask, or
 * authorizes a pixel operation.
 */
export const LOCAL_SPATIAL_TREATMENTS = Object.freeze(['content-aware-fill', 'opaque-cover', 'regional-gaussian-blur'] as const);

export type LocalSpatialTreatment = typeof LOCAL_SPATIAL_TREATMENTS[number];

export const LOCAL_SPATIAL_TREATMENT_PREFLIGHT_REASONS = Object.freeze([
  'recognized-local-removal',
  'recognized-explicit-opaque-cover',
  'recognized-regional-gaussian-blur',
  'mixed-supported-treatments',
  'not-a-primitive-string',
  'empty-goal',
  'goal-too-long',
  'layer-instruction',
  'global-adjustment',
  'unsupported-spatial-treatment',
  'ambiguous-spatial-treatment',
  'no-spatial-treatment-pair',
] as const);

export type LocalSpatialTreatmentPreflightReason = typeof LOCAL_SPATIAL_TREATMENT_PREFLIGHT_REASONS[number];

type RecognizedLocalSpatialTreatmentPreflightReason =
  | 'recognized-local-removal'
  | 'recognized-explicit-opaque-cover'
  | 'recognized-regional-gaussian-blur'
  | 'mixed-supported-treatments';

/**
 * A closed, fixed-copy classification for choosing what to review locally.
 * No branch includes submitted prose, token positions, coordinates, or model
 * output. Consumers must keep the human treatment choice unselected.
 */
export type LocalSpatialTreatmentPreflight =
  | Readonly<{
    recommendation: 'suggest-treatment';
    suggestedTreatment: 'content-aware-fill';
    reason: 'recognized-local-removal';
    title: 'Content-Aware Fill May Fit';
    message: 'Review the marked region and choose a local treatment before previewing. This suggestion does not select or run a treatment.';
  }>
  | Readonly<{
    recommendation: 'suggest-treatment';
    suggestedTreatment: 'regional-gaussian-blur';
    reason: 'recognized-regional-gaussian-blur';
    title: 'Regional Blur May Fit';
    message: 'Regional Blur is cosmetic only, not secure redaction: details may remain recognizable or recoverable. Review the marked region and choose a local treatment before previewing. This suggestion does not select or run a treatment.';
  }>
  | Readonly<{
    recommendation: 'suggest-treatment';
    suggestedTreatment: 'opaque-cover';
    reason: 'recognized-explicit-opaque-cover';
    title: 'Opaque Cover May Fit';
    message: 'Review the marked region and choose a local treatment before previewing. This suggestion does not select or run a treatment.';
  }>
  | Readonly<{
    recommendation: 'review-without-suggestion';
    suggestedTreatment: null;
    reason: 'mixed-supported-treatments';
    title: 'Choose a Local Treatment';
    message: 'This request mixes local treatment intents. Review the marked region and choose a treatment before previewing.';
  }>
  | Readonly<{
    recommendation: 'none';
    suggestedTreatment: null;
    reason: Exclude<LocalSpatialTreatmentPreflightReason, RecognizedLocalSpatialTreatmentPreflightReason>;
    title: 'No Local Treatment Recommendation';
    message: 'This goal does not clearly describe a supported local treatment request.';
  }>;

export type LocalSpatialGoalPreflight =
  | Readonly<{
    recommendation: 'local-region-cleanup';
    category: LocalSpatialGoalPreflightCategory;
    reason: 'recognized-spatial-local-cleanup';
    title: 'Mark Regions Locally';
    message: 'Mark each removal region locally, preview the result, and download an approved PNG copy. No image is sent to Gemini.';
  }>
  | Readonly<{
    recommendation: 'none';
    category: null;
    reason: Exclude<LocalSpatialGoalPreflightReason, 'recognized-spatial-local-cleanup'>;
    title: 'No Local Region Cleanup Recommendation';
    message: 'This goal does not clearly describe a local region cleanup request.';
  }>;

const MATCH_WINDOW_TOKENS = 12;
const COPY = {
  none: {
    title: 'No Local Region Cleanup Recommendation',
    message: 'This goal does not clearly describe a local region cleanup request.',
  },
  local: {
    title: 'Mark Regions Locally',
    message: 'Mark each removal region locally, preview the result, and download an approved PNG copy. No image is sent to Gemini.',
  },
} as const;

type TokenPattern = readonly string[];

/** Explicit inflections avoid lossy suffix stripping (for example, "plates"). */
const WORD_FORMS: Readonly<Record<string, readonly string[]>> = {
  logo: ['logo', 'logos'], watermark: ['watermark', 'watermarks'], text: ['text', 'texts'], word: ['word', 'words'],
  signage: ['signage'], sign: ['sign', 'signs'], label: ['label', 'labels'], license: ['license', 'licenses'],
  plate: ['plate', 'plates'], face: ['face', 'faces'], person: ['person', 'persons'], people: ['people'],
  unwanted: ['unwanted'], object: ['object', 'objects'], blemish: ['blemish', 'blemishes'], dust: ['dust'],
  spot: ['spot', 'spots'], wire: ['wire', 'wires'], power: ['power'], line: ['line', 'lines'],
  background: ['background', 'backgrounds'], corner: ['corner', 'corners'],
  region: ['region', 'regions'], coordinate: ['coordinate', 'coordinates'],
};

const SPATIAL_NOUNS: readonly Readonly<{ category: LocalSpatialGoalPreflightCategory; pattern: TokenPattern }>[] = [
  { category: 'branding-or-text', pattern: ['logo'] },
  { category: 'branding-or-text', pattern: ['watermark'] },
  { category: 'branding-or-text', pattern: ['printed', 'text'] },
  { category: 'branding-or-text', pattern: ['printed', 'word'] },
  { category: 'branding-or-text', pattern: ['text'] },
  { category: 'branding-or-text', pattern: ['word'] },
  { category: 'branding-or-text', pattern: ['signage'] },
  { category: 'branding-or-text', pattern: ['sign'] },
  { category: 'branding-or-text', pattern: ['label'] },
  { category: 'privacy-subject', pattern: ['license', 'plate'] },
  { category: 'privacy-subject', pattern: ['plate'] },
  { category: 'privacy-subject', pattern: ['face'] },
  { category: 'privacy-subject', pattern: ['person'] },
  { category: 'privacy-subject', pattern: ['people'] },
  { category: 'physical-artifact', pattern: ['unwanted', 'object'] },
  { category: 'physical-artifact', pattern: ['blemish'] },
  { category: 'physical-artifact', pattern: ['dust', 'spot'] },
  { category: 'physical-artifact', pattern: ['wire'] },
  { category: 'physical-artifact', pattern: ['power', 'line'] },
  { category: 'region-or-coordinate', pattern: ['background'] },
  { category: 'region-or-coordinate', pattern: ['corner'] },
  { category: 'region-or-coordinate', pattern: ['region'] },
  { category: 'region-or-coordinate', pattern: ['coordinate'] },
];

const GLOBAL_ADJUSTMENT_WORDS = new Set([
  'noise', 'haze', 'saturation', 'shadow', 'colour', 'color', 'contrast', 'exposure', 'white', 'balance',
]);

function none(reason: Exclude<LocalSpatialGoalPreflightReason, 'recognized-spatial-local-cleanup'>): LocalSpatialGoalPreflight {
  return Object.freeze({ recommendation: 'none', category: null, reason, ...COPY.none });
}

function local(category: LocalSpatialGoalPreflightCategory): LocalSpatialGoalPreflight {
  return Object.freeze({ recommendation: 'local-region-cleanup', category, reason: 'recognized-spatial-local-cleanup', ...COPY.local });
}

interface GoalClause { readonly words: readonly string[]; readonly followsComma: boolean; }

/**
 * Splits bounded user prose into clauses while retaining comma-list continuity:
 * “remove plates, wires, and signs” is one removal request, whereas a period
 * or semicolon starts a fresh request.
 */
function clauses(value: string): readonly GoalClause[] {
  const parts = value
    .normalize('NFKC')
    .toLocaleLowerCase('en-US')
    // Apostrophes belong inside negations: “don’t” must become the one token
    // “dont”, rather than two unrelated words.
    .replace(/[\u0027\u2019]/gu, '')
    .split(/([,.;:!?\u2026\u2013\u2014])/u);
  const result: GoalClause[] = [];
  let followsComma = false;
  for (const part of parts) {
    if (part === ',') { followsComma = true; continue; }
    if (/^[.;:!?\u2026\u2013\u2014]$/u.test(part)) { followsComma = false; continue; }
    const words = part.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/ +/u).filter(Boolean);
    if (words.length > 0) result.push({ words, followsComma });
  }
  return result;
}

function isRemovalVerbAt(words: readonly string[], index: number): boolean {
  const word = words[index];
  // The local lane currently performs Content-Aware Fill only. Blur/redact
  // wording must wait for a separately reviewed capability rather than being
  // silently treated as a removal request.
  if (word === 'remove' || word === 'removing' || word === 'erase' || word === 'erasing' || word === 'delete' || word === 'deleting') return true;
  if (word === 'hide' || word === 'hiding' || word === 'strip' || word === 'stripping') return true;
  if (word === 'get' && words[index + 1] === 'rid' && words[index + 2] === 'of') return true;
  // Keep the phrase narrow: “make a logo” creates content, while “make every
  // logo invisible” is a location-sensitive hiding request that needs a
  // human-marked region.
  if (word === 'make') return words.slice(index + 1, index + 5).includes('invisible');
  return word === 'cleanup' || (word === 'clean' && words[index + 1] === 'up');
}

function matchesPatternWord(word: string | undefined, expected: string): boolean {
  return word !== undefined && (WORD_FORMS[expected] ?? [expected]).includes(word);
}

function patternAt(words: readonly string[], start: number, pattern: TokenPattern): boolean {
  return pattern.every((word, offset) => matchesPatternWord(words[start + offset], word));
}

function hasLayerInstruction(words: readonly string[], start: number, pattern: TokenPattern): boolean {
  const end = start + pattern.length;
  // Adjacent forms are editor instructions (“text layer”), while a distant
  // mention of a layer must not suppress a later valid cleanup target.
  return words[start - 1] === 'layer' || words[end] === 'layer';
}

function isNegatedRemovalAt(words: readonly string[], verbIndex: number): boolean {
  const preceding = words.slice(Math.max(0, verbIndex - 4), verbIndex);
  if (preceding.some((word) => word === 'not' || word === 'never' || word === 'dont' || word === 'without' || word === 'avoid')) return true;
  if (preceding.includes('no')) return true;
  // “Make the logo not invisible” is not a hiding instruction.
  return words[verbIndex] === 'make'
    && words.slice(verbIndex + 1, verbIndex + 5).includes('not');
}

function hasRemovalWithinWindow(words: readonly string[], start: number): boolean {
  const left = Math.max(0, start - MATCH_WINDOW_TOKENS);
  const right = Math.min(words.length, start + MATCH_WINDOW_TOKENS + 1);
  for (let index = left; index < right; index += 1) {
    if (isRemovalVerbAt(words, index) && !isNegatedRemovalAt(words, index)) return true;
  }
  return false;
}

/**
 * Recognizes a bounded English request for a human-reviewed local cleanup.
 * The closed response deliberately contains only fixed labels, categories, and
 * copy; callers must not treat it as authorization or a provider decision.
 */
export function inspectLocalSpatialGoalPreflight(value: unknown): LocalSpatialGoalPreflight {
  // Do not coerce or inspect objects: String objects, proxies, and accessors
  // are not a goal primitive and must not run user-controlled code here.
  if (typeof value !== 'string') return none('not-a-primitive-string');
  if (value.length > LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH) return none('goal-too-long');
  const goalClauses = clauses(value);
  if (goalClauses.length === 0) return none('empty-goal');

  let foundGlobalAdjustment = false;
  for (const clause of goalClauses) for (const word of clause.words) if (GLOBAL_ADJUSTMENT_WORDS.has(word)) foundGlobalAdjustment = true;

  let foundLayerInstruction = false;
  let carriesPositiveRemoval = false;
  for (const clause of goalClauses) {
    const words = clause.words;
    const hasAnyRemoval = words.some((_, index) => isRemovalVerbAt(words, index));
    const hasPositiveRemoval = words.some((_, index) => isRemovalVerbAt(words, index) && !isNegatedRemovalAt(words, index));
    const inheritedRemoval = clause.followsComma && carriesPositiveRemoval && !hasAnyRemoval;
    for (let index = 0; index < words.length; index += 1) {
      for (const noun of SPATIAL_NOUNS) {
        if (!patternAt(words, index, noun.pattern)) continue;
        if (hasLayerInstruction(words, index, noun.pattern)) {
          foundLayerInstruction = true;
          continue;
        }
        if (hasRemovalWithinWindow(words, index) || inheritedRemoval) return local(noun.category);
      }
    }
    carriesPositiveRemoval = hasAnyRemoval ? hasPositiveRemoval : clause.followsComma && carriesPositiveRemoval;
  }
  if (foundLayerInstruction) return none('layer-instruction');
  return none(foundGlobalAdjustment ? 'global-adjustment' : 'no-spatial-cleanup-pair');
}

const LOCAL_TREATMENT_COPY = {
  contentAwareFill: {
    title: 'Content-Aware Fill May Fit',
    message: 'Review the marked region and choose a local treatment before previewing. This suggestion does not select or run a treatment.',
  },
  opaqueCover: {
    title: 'Opaque Cover May Fit',
    message: 'Review the marked region and choose a local treatment before previewing. This suggestion does not select or run a treatment.',
  },
  regionalGaussianBlur: {
    title: 'Regional Blur May Fit',
    message: 'Regional Blur is cosmetic only, not secure redaction: details may remain recognizable or recoverable. Review the marked region and choose a local treatment before previewing. This suggestion does not select or run a treatment.',
  },
  mixed: {
    title: 'Choose a Local Treatment',
    message: 'This request mixes local treatment intents. Review the marked region and choose a treatment before previewing.',
  },
  none: {
    title: 'No Local Treatment Recommendation',
    message: 'This goal does not clearly describe a supported local treatment request.',
  },
} as const;

function frozenTreatmentRecord<T extends object>(value: T): Readonly<T> {
  // A null prototype keeps a polluted Object.prototype.then from turning an
  // otherwise harmless classifier response into a thenable when callers wrap
  // it in Promise machinery.
  return Object.freeze(Object.assign(Object.create(null) as object, value)) as Readonly<T>;
}

function noLocalTreatment(reason: Exclude<LocalSpatialTreatmentPreflightReason, 'recognized-local-removal' | 'recognized-explicit-opaque-cover' | 'recognized-regional-gaussian-blur' | 'mixed-supported-treatments'>): LocalSpatialTreatmentPreflight {
  return frozenTreatmentRecord({ recommendation: 'none' as const, suggestedTreatment: null, reason, ...LOCAL_TREATMENT_COPY.none }) as LocalSpatialTreatmentPreflight;
}

function suggestedLocalTreatment(treatment: LocalSpatialTreatment): LocalSpatialTreatmentPreflight {
  if (treatment === 'regional-gaussian-blur') {
    return frozenTreatmentRecord({ recommendation: 'suggest-treatment' as const, suggestedTreatment: treatment, reason: 'recognized-regional-gaussian-blur' as const, ...LOCAL_TREATMENT_COPY.regionalGaussianBlur });
  }
  if (treatment === 'opaque-cover') {
    return frozenTreatmentRecord({ recommendation: 'suggest-treatment' as const, suggestedTreatment: treatment, reason: 'recognized-explicit-opaque-cover' as const, ...LOCAL_TREATMENT_COPY.opaqueCover });
  }
  return frozenTreatmentRecord({ recommendation: 'suggest-treatment' as const, suggestedTreatment: treatment, reason: 'recognized-local-removal' as const, ...LOCAL_TREATMENT_COPY.contentAwareFill });
}

function mixedLocalTreatment(): LocalSpatialTreatmentPreflight {
  return frozenTreatmentRecord({ recommendation: 'review-without-suggestion' as const, suggestedTreatment: null, reason: 'mixed-supported-treatments' as const, ...LOCAL_TREATMENT_COPY.mixed });
}

/**
 * Classifies only clear, local, human-reviewable treatment wording. This is a
 * local lexical hint: it cannot infer a pronoun, resolve a coordinate, select
 * the UI control, or authorize preview/execution. Unsupported and ambiguous
 * wording intentionally produces no treatment suggestion.
 */
export function inspectLocalSpatialTreatmentPreflight(value: unknown): LocalSpatialTreatmentPreflight {
  // `typeof` is deliberately the only operation before rejecting objects so
  // proxies, boxed strings, accessors, and hostile coercion hooks cannot run.
  if (typeof value !== 'string') return noLocalTreatment('not-a-primitive-string');
  if (value.length > LOCAL_SPATIAL_GOAL_PREFLIGHT_MAX_LENGTH) return noLocalTreatment('goal-too-long');
  const normalized = value.normalize('NFKC');
  // Quotes/backticks are commonly reported commands. Any punctuation outside
  // the anchored grammar is also rejected rather than silently discarded.
  if (/["'`\u2018\u2019\u201a\u201b\u201c\u201d\u201e\u201f\u00ab\u00bb\u2039\u203a\u300c\u300d\u300e\u300f]/u.test(normalized)
    || /[^\p{L}\p{N}\s,.;:!?\u2026\u2013\u2014]/u.test(normalized)) return noLocalTreatment('no-spatial-treatment-pair');
  const strictClauses = strictTreatmentClauses(normalized);
  if (strictClauses.length === 0) return noLocalTreatment('empty-goal');
  const supported = new Set<LocalSpatialTreatment>();
  for (const strictClause of strictClauses) {
    const parsed = parseStrictTreatmentClause(strictClause);
    if (parsed === null) return noLocalTreatment('no-spatial-treatment-pair');
    for (const treatment of parsed) supported.add(treatment);
  }
  if (supported.size > 1) return mixedLocalTreatment();
  const [treatment] = supported;
  return treatment ? suggestedLocalTreatment(treatment) : noLocalTreatment('no-spatial-treatment-pair');
}

function strictTreatmentClauses(value: string): readonly (readonly string[])[] {
  return value.toLocaleLowerCase('en-US').split(/[.;:!?\u2026\u2013\u2014]+/u)
    .map((part) => part.match(/[\p{L}\p{N}]+|,/gu) ?? [])
    .filter((tokens) => tokens.length > 0);
}

function strictActionAt(words: readonly string[], index: number): readonly [LocalSpatialTreatment, number] | null {
  const word = words[index];
  if (word === 'remove' || word === 'removing' || word === 'erase' || word === 'erasing' || word === 'delete' || word === 'deleting') return ['content-aware-fill', 1];
  if (word === 'clean' && words[index + 1] === 'up') return ['content-aware-fill', 2];
  if (word === 'redact' || word === 'redacted' || word === 'redacting' || word === 'blackout') return ['opaque-cover', 1];
  if (word === 'black' && words[index + 1] === 'out') return ['opaque-cover', 2];
  if (word === 'blur') return ['regional-gaussian-blur', 1];
  return null;
}

function strictNounAt(words: readonly string[], start: number): number | null {
  let index = start;
  while (words[index] === 'the' || words[index] === 'a' || words[index] === 'an' || words[index] === 'white' || words[index] === 'color' || words[index] === 'colour' || words[index] === 'title' || words[index] === 'caption' || words[index] === 'printed') index += 1;
  for (const noun of SPATIAL_NOUNS) if (patternAt(words, index, noun.pattern)) return index + noun.pattern.length;
  return null;
}

function strictScopeSuffixEnd(words: readonly string[], start: number): number | null {
  if (words[start] !== 'from' && words[start] !== 'in' && words[start] !== 'on') return null;
  let index = start + 1;
  if (words[index] === 'the' || words[index] === 'each' || words[index] === 'every') index += 1;
  return words[index] === 'photo' || words[index] === 'image' || words[index] === 'picture' || words[index] === 'poster' ? index + 1 : null;
}

/** Strict anchored grammar: [polite prefix] action noun-list [scope], repeated actions only. */
function parseStrictTreatmentClause(words: readonly string[]): readonly LocalSpatialTreatment[] | null {
  let index = 0;
  if (words[index] === 'please') index += 1;
  if ((words[index] === 'can' || words[index] === 'could' || words[index] === 'would') && words[index + 1] === 'you') index += 2;
  const treatments: LocalSpatialTreatment[] = [];
  while (index < words.length) {
    const action = strictActionAt(words, index);
    if (action === null) return null;
    treatments.push(action[0]);
    index += action[1];
    const firstNounEnd = strictNounAt(words, index);
    if (firstNounEnd === null) return null;
    index = firstNounEnd;
    while (index < words.length && (words[index] === ',' || words[index] === 'and' || words[index] === 'or')) {
      const connector = words[index];
      const nextIndex = connector === ',' && (words[index + 1] === 'and' || words[index + 1] === 'or') ? index + 2 : index + 1;
      const nextAction = strictActionAt(words, nextIndex);
      if (nextAction !== null) { index = nextIndex; break; }
      index += 1;
      if (connector === ',' && (words[index] === 'and' || words[index] === 'or')) index += 1;
      const nounEnd = strictNounAt(words, index);
      if (nounEnd === null) return null;
      index = nounEnd;
      if (connector === ',') continue;
    }
    if (index >= words.length) return treatments;
    const suffixEnd = strictScopeSuffixEnd(words, index);
    if (suffixEnd !== null) return suffixEnd === words.length ? treatments : null;
    if (words[index] === 'but' && strictActionAt(words, index + 1) !== null) { index += 1; continue; }
    if (strictActionAt(words, index) !== null) continue;
    return null;
  }
  return treatments.length > 0 ? treatments : null;
}
