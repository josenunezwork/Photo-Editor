/**
 * Provider-neutral, data-only boundary for interpreting a short Project Mission
 * criteria sentence. This is deliberately not a target resolver: it carries no
 * project identity, document identity, pixels, source handles, or execution
 * authority. The caller resolves a compiled criterion locally and only after
 * the normal human review flow.
 */
import {
  createProjectTargetCriteriaV1,
  type ProjectTargetCriteriaV1,
  type ProjectTargetPredicateV1,
} from './projectTargetCriteria';
import { inspectPortableStringSafety, snapshotPlainData } from '@/lib/automation/core/planningGoalSafety';

export const PROJECT_TARGET_CRITERIA_PLANNING_MAX_TEXT_CHARS = 512;
export const PROJECT_TARGET_CRITERIA_PLANNING_MAX_REASON_CHARS = 256;

export const PROJECT_TARGET_CRITERIA_PLANNING_OUTCOMES = [
  'criteria',
  'requires-visual-review',
  'unsupported-criteria',
] as const;

export type ProjectTargetCriteriaPlanningOutcome = typeof PROJECT_TARGET_CRITERIA_PLANNING_OUTCOMES[number];

/** The entire provider request. Nothing else may be attached by an adapter. */
export interface ProjectTargetCriteriaPlanningRequest {
  readonly criteriaText: string;
}

/** Closed provider response. `criteria` is always locally revalidated. */
export type ProjectTargetCriteriaPlanningProviderPredicate = Exclude<ProjectTargetPredicateV1, Readonly<{ field: 'title'; operator: string; value: string }>>;
export type ProjectTargetCriteriaPlanningProviderCriteria = Readonly<{
  match: ProjectTargetCriteriaV1['match'];
  predicates: readonly ProjectTargetCriteriaPlanningProviderPredicate[];
  order: Exclude<ProjectTargetCriteriaV1['order'], 'title-asc'>;
  take: ProjectTargetCriteriaV1['take'];
}>;

export type ProjectTargetCriteriaPlanningProviderDto =
  | Readonly<{ outcome: 'criteria'; criteria: ProjectTargetCriteriaPlanningProviderCriteria }>
  | Readonly<{ outcome: 'requires-visual-review'; reason: string }>
  | Readonly<{ outcome: 'unsupported-criteria'; reason: string }>;

export type ProjectTargetCriteriaPlanningResult =
  | Readonly<{ kind: 'criteria'; criteria: ProjectTargetCriteriaV1 }>
  | Readonly<{ kind: 'requires-visual-review'; reason: string }>
  | Readonly<{ kind: 'unsupported-criteria'; reason: string }>;

export interface ProjectTargetCriteriaPlanningParseResult {
  readonly dto: ProjectTargetCriteriaPlanningProviderDto | null;
  readonly errors: readonly string[];
}

export interface ProjectTargetCriteriaPlanningCompileResult {
  readonly errors: readonly string[];
  readonly result: ProjectTargetCriteriaPlanningResult | null;
}

const OWN = Object.prototype.hasOwnProperty;
const CONTROL_OR_BIDI = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
const PATH_LIKE = /(?:^|[\s"'`])(?:~[\\/]|\.{1,2}[\\/]|[A-Za-z]:[\\/]|[\\/]{1,2})|\b[A-Za-z][A-Za-z0-9+.-]*:\/\//u;
const EXPLICIT_VISUAL_CONTENT = /\b(?:visual(?:ly)?|appearance|looks|looking|bright(?:er|ness)?|dark(?:er|ness)?|light(?:ing|ed)?|exposure|contrast|color(?:ful|s|ed)?|colour(?:ful|s|ed)?|saturat(?:ed|ion)|warm(?:er|th)?|cool(?:er|ness)?|vivid|muted|blurry|sharp(?:ness)?|focus(?:ed)?|smil(?:e|ing)|face|person|people|headshot|selfie|sky|beach|animal|object|logo|subject|contains?|content)\b/i;
const METADATA_WORDS = new Set([
  'a', 'added', 'all', 'and', 'any', 'are', 'as', 'at', 'by', 'document', 'documents', 'equal', 'files', 'first', 'five', 'flag', 'flagged', 'for', 'four', 'from', 'greater', 'handle', 'handles', 'height', 'images', 'image', 'in', 'is', 'landscape', 'layer', 'layers', 'least', 'less', 'limit', 'look', 'matching', 'match', 'max', 'maximum', 'megapixel', 'megapixels', 'most', 'newest', 'latest', 'no', 'not', 'of', 'one', 'only', 'or', 'order', 'orientation', 'photo', 'photos', 'pick', 'picked', 'picks', 'portrait', 'project', 'ratio', 'rated', 'rating', 'ratings', 'reject', 'rejected', 'snapshot', 'snapshots', 'sort', 'sorted', 'square', 'star', 'stars', 'than', 'the', 'three', 'to', 'top', 'two', 'unflagged', 'under', 'vertical', 'horizontal', 'width', 'with', 'without',
]);

function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(value); }

function ownPlainRecord(value: unknown): Record<string, unknown> | null {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length !== 0) return null;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (!Object.values(descriptors).every((descriptor) => descriptor.enumerable && 'value' in descriptor && descriptor.get === undefined && descriptor.set === undefined)) return null;
    return value as Record<string, unknown>;
  } catch { return null; }
}

function exactKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
  try {
    const actual = Object.keys(record);
    return actual.length === keys.length && keys.every((key) => OWN.call(record, key));
  } catch { return false; }
}

function ownData(record: Record<string, unknown>, key: string): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    return descriptor && 'value' in descriptor ? descriptor.value : undefined;
  } catch { return undefined; }
}

function safeText(value: unknown, maximum: number): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.normalize('NFC').trim();
  if (normalized.length === 0 || normalized.length > maximum || CONTROL_OR_BIDI.test(normalized) || PATH_LIKE.test(normalized)) return null;
  return inspectPortableStringSafety(normalized, maximum).safe ? normalized : null;
}

function rehomePlainData(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(rehomePlainData);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, rehomePlainData(entry)]));
  return value;
}

/** True means the sentence depends on image content, not locally stored cull metadata. */
export function projectTargetCriteriaRequiresVisualReview(criteriaText: unknown): boolean {
  if (typeof criteriaText !== 'string') return false;
  const normalized = criteriaText.normalize('NFC').toLocaleLowerCase('en-US');
  if (EXPLICIT_VISUAL_CONTENT.test(normalized)) return true;
  // “Portrait” is safely metadata only when the writer explicitly says
  // orientation. “Portrait photos” could mean people and must not be guessed.
  if (/\bportrait\b/u.test(normalized) && !/\b(?:portrait\s+orientation|orientation\s+(?:is\s+)?portrait)\b/u.test(normalized)) return true;
  const words = normalized.replace(/[-–—]/gu, ' ').match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.some((word) => !METADATA_WORDS.has(word) && !/^\d+(?:mp)?$/u.test(word));
}

/** Parses the sole detached, bounded text value an adapter may send to a provider. */
export function parseProjectTargetCriteriaPlanningRequest(value: unknown): { errors: readonly string[]; request: ProjectTargetCriteriaPlanningRequest | null } {
  const record = ownPlainRecord(value);
  if (!record || !exactKeys(record, ['criteriaText'])) return frozen({ errors: frozen(['Project target criteria request must be a closed plain record.']), request: null });
  const criteriaText = safeText(ownData(record, 'criteriaText'), PROJECT_TARGET_CRITERIA_PLANNING_MAX_TEXT_CHARS);
  if (!criteriaText) return frozen({ errors: frozen(['Project target criteria text must be safe, non-empty text within the planning limit.']), request: null });
  return frozen({ errors: frozen([]), request: frozen({ criteriaText }) });
}

function providerCriteria(value: unknown): ProjectTargetCriteriaPlanningProviderCriteria | null {
  const snapshot = snapshotPlainData(value);
  if (!snapshot.ok) return null;
  const candidate = rehomePlainData(snapshot.value);
  const record = ownPlainRecord(candidate);
  if (!record) return null;
  const predicates = ownData(record, 'predicates');
  if (!Array.isArray(predicates) || predicates.some((predicate) => {
    const predicateRecord = ownPlainRecord(predicate);
    return predicateRecord !== null && ownData(predicateRecord, 'field') === 'title';
  })) return null;
  try {
    const criteria = createProjectTargetCriteriaV1(candidate);
    if (criteria.order === 'title-asc' || criteria.predicates.some((predicate) => predicate.field === 'title')) return null;
    return criteria as ProjectTargetCriteriaPlanningProviderCriteria;
  } catch { return null; }
}

/**
 * Strictly parses a provider response. The criteria branch intentionally does
 * not accept the AST's `title` predicate: a provider never receives project
 * titles, and visual intent must be handed back for explicit visual review.
 */
export function parseProjectTargetCriteriaPlanningDto(value: unknown): ProjectTargetCriteriaPlanningParseResult {
  const record = ownPlainRecord(value);
  if (!record) return frozen({ dto: null, errors: frozen(['Project target criteria response must be a closed plain record.']) });
  const outcome = ownData(record, 'outcome');
  if (outcome === 'criteria' && exactKeys(record, ['outcome', 'criteria'])) {
    const criteria = providerCriteria(ownData(record, 'criteria'));
    return criteria
      ? frozen({ dto: frozen({ outcome, criteria }), errors: frozen([]) })
      : frozen({ dto: null, errors: frozen(['Project target criteria response contains invalid or private criteria data.']) });
  }
  if ((outcome === 'requires-visual-review' || outcome === 'unsupported-criteria') && exactKeys(record, ['outcome', 'reason'])) {
    const reason = safeText(ownData(record, 'reason'), PROJECT_TARGET_CRITERIA_PLANNING_MAX_REASON_CHARS);
    return reason
      ? frozen({ dto: frozen({ outcome, reason }), errors: frozen([]) })
      : frozen({ dto: null, errors: frozen(['Project target criteria response reason must be safe, non-empty text within the planning limit.']) });
  }
  return frozen({ dto: null, errors: frozen(['Project target criteria response has an unsupported closed shape.']) });
}

/** Compiles a parsed response without provider, project, document, or execution side effects. */
export function compileProjectTargetCriteriaPlanningDto(requestValue: unknown, dtoValue: unknown): ProjectTargetCriteriaPlanningCompileResult {
  const request = parseProjectTargetCriteriaPlanningRequest(requestValue);
  if (!request.request) return frozen({ errors: request.errors, result: null });
  const parsed = parseProjectTargetCriteriaPlanningDto(dtoValue);
  if (!parsed.dto) return frozen({ errors: parsed.errors, result: null });
  if (projectTargetCriteriaRequiresVisualReview(request.request.criteriaText) && parsed.dto.outcome === 'criteria') {
    return frozen({ errors: frozen([]), result: frozen({ kind: 'requires-visual-review', reason: PROJECT_TARGET_CRITERIA_VISUAL_REVIEW_COPY }) });
  }
  return frozen({ errors: frozen([]), result: parsed.dto.outcome === 'criteria'
    ? frozen({ kind: 'criteria', criteria: parsed.dto.criteria })
    : frozen({ kind: parsed.dto.outcome, reason: parsed.dto.reason }) });
}

/** Parses the route's compiled wire result before a browser consumes it. */
export function parseProjectTargetCriteriaPlanningResult(requestValue: unknown, value: unknown): ProjectTargetCriteriaPlanningCompileResult {
  const record = ownPlainRecord(value);
  if (!record) return frozen({ errors: frozen(['Project target criteria result must be a closed plain record.']), result: null });
  const kind = ownData(record, 'kind');
  if (kind === 'criteria' && exactKeys(record, ['kind', 'criteria'])) {
    return compileProjectTargetCriteriaPlanningDto(requestValue, { outcome: 'criteria', criteria: ownData(record, 'criteria') });
  }
  if ((kind === 'requires-visual-review' || kind === 'unsupported-criteria') && exactKeys(record, ['kind', 'reason'])) {
    return compileProjectTargetCriteriaPlanningDto(requestValue, { outcome: kind, reason: ownData(record, 'reason') });
  }
  return frozen({ errors: frozen(['Project target criteria result has an unsupported closed shape.']), result: null });
}

export const PROJECT_TARGET_CRITERIA_VISUAL_REVIEW_COPY = 'This criterion depends on visual image content. Review the matching images before selecting targets.';
export const PROJECT_TARGET_CRITERIA_PLANNING_SYSTEM_COPY = 'Interpret exactly the submitted short criteria sentence after the user explicitly consents to remote planning. No project or document metadata is attached. Return one closed result: local metadata criteria, requires-visual-review for image appearance or subject matter, or unsupported-criteria. Never infer title, filename, path, project, image, treatment, script, handle, identifier, or execution data.';
export const PROJECT_TARGET_CRITERIA_PLANNING_FOLLOW_UP_COPY = 'Use only rating, flag, dimensions, layer count, orientation, source kind, megapixels, aspect ratio, match mode, ordering, and maximum matches. Return requires-visual-review whenever the sentence depends on what an image looks like or contains.';
export const PROJECT_TARGET_CRITERIA_PLANNING_CORRECTION_COPY = 'Return the closed result shape only. Do not add fields. Do not convert visual wording into a title or filename filter.';
export const PROJECT_TARGET_CRITERIA_PLANNING_RESULT_RULES_COPY = 'Submit exactly one gimpshop_submit_project_target_criteria call and no prose. For outcome criteria, include only outcome and criteria; omit reason. For outcome requires-visual-review or unsupported-criteria, include only outcome and a safe non-empty reason; omit criteria. A criteria object must include match, order, predicates, and take. Each predicate must include field and operator; include value only when that field/operator requires it. Allowed fields are rating, flag, width, height, layer-count, orientation, source-kind, megapixels, and aspect-ratio. Use rating 1 through 5; flag pick, reject, or unflagged; width/height 0 through 16384; layer-count 0 through 1024; orientation landscape, portrait, or square; source-kind handle or snapshot; megapixels 0 through 268435456 exclusive of zero; aspect-ratio 0 through 16384 exclusive of zero. Use take as null or an integer from 1 through 1000. Never use title or title-asc.';

/** Stateless instructions: correction does not carry rejected arguments or provider output forward. */
export function projectTargetCriteriaPlanningInstruction(round: 'initial' | 'correction'): string {
  return round === 'correction'
    ? [PROJECT_TARGET_CRITERIA_PLANNING_SYSTEM_COPY, PROJECT_TARGET_CRITERIA_PLANNING_FOLLOW_UP_COPY, PROJECT_TARGET_CRITERIA_PLANNING_RESULT_RULES_COPY, PROJECT_TARGET_CRITERIA_PLANNING_CORRECTION_COPY].join('\n\n')
    : [PROJECT_TARGET_CRITERIA_PLANNING_SYSTEM_COPY, PROJECT_TARGET_CRITERIA_PLANNING_FOLLOW_UP_COPY, PROJECT_TARGET_CRITERIA_PLANNING_RESULT_RULES_COPY].join('\n\n');
}

/**
 * One Gemini-compatible terminal function tool. GenerateContent's supported
 * schema subset cannot express this discriminated union reliably, so the
 * branch requirement and nullable `take` remain documented here and enforced
 * by the local parser. The adapter deliberately sends no oneOf/anyOf.
 */
export const PROJECT_TARGET_CRITERIA_PLANNING_TOOL_DEFINITION = {
  description: 'Submit exactly one closed interpretation of short local target criteria. This does not select documents or execute work.',
  name: 'gimpshop_submit_project_target_criteria',
  parameters: {
    additionalProperties: false,
    properties: {
      criteria: {
        additionalProperties: false,
        description: 'Required only when outcome is criteria. Then omit reason. Include match, order, predicates, and take exactly.',
        properties: {
          match: { enum: ['all', 'any'], type: 'string' },
          order: { enum: ['project-order', 'rating-desc', 'added-newest'], type: 'string' },
          predicates: {
            items: {
              additionalProperties: false,
              properties: {
                field: { enum: ['rating', 'flag', 'width', 'height', 'layer-count', 'orientation', 'source-kind', 'megapixels', 'aspect-ratio'], type: 'string' },
                operator: { enum: ['eq', 'gte', 'lte', 'unset'], type: 'string' },
                value: { description: 'Omit only for rating unset. Otherwise use the exact field/operator domain: rating integer 1..5; flag pick/reject/unflagged; width/height/layer-count integer within their stated limits; orientation landscape/portrait/square; source-kind handle/snapshot; megapixels or aspect-ratio positive finite number within their stated limits.' },
              },
              required: ['field', 'operator'],
              type: 'object',
            },
            maxItems: 12, minItems: 0,
            type: 'array',
          },
          // GenerateContent projection has no reliable nullable/multi-type form;
          // preserve the exact nullable domain in description and local parsing.
          take: { description: 'Required: null or an integer from 1 through 1000. Local validation enforces this exact nullable integer domain.' },
        },
        required: ['match', 'predicates', 'order', 'take'],
        type: 'object',
      },
      outcome: { description: 'Required discriminant. criteria requires criteria and omits reason; requires-visual-review or unsupported-criteria requires reason and omits criteria.', enum: PROJECT_TARGET_CRITERIA_PLANNING_OUTCOMES, type: 'string' },
      reason: { description: 'Required only for requires-visual-review or unsupported-criteria; safe non-empty text up to 256 characters, and omit criteria.', maxLength: PROJECT_TARGET_CRITERIA_PLANNING_MAX_REASON_CHARS, type: 'string' },
    },
    required: ['outcome'],
    type: 'object',
  },
} as const;
