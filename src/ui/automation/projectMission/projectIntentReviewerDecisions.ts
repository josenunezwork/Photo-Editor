import { inspectPortableStringSafety } from '@/lib/automation/core/planningGoalSafety';
import {
  parseProjectIntentPlanV1,
  serializeProjectIntentPlanV1,
  type ProjectIntentPlanV1,
} from '@/lib/automation/project/projectIntentPlan';

/** This local review state is intentionally not an approval or execution record. */
export type ProjectIntentReviewerDisposition = 'unreviewed' | 'agree' | 'disagree' | 'defer';
export type ProjectIntentReviewerOriginKind = 'generated-locally' | 'imported-plan';
export type ProjectIntentReviewerSubjectLane = 'replayable-batch-step' | 'one-time-action' | 'planning-only-action' | 'capability-gap';

export interface ProjectIntentReviewerSubject {
  readonly id: string;
  readonly key: string;
  readonly lane: ProjectIntentReviewerSubjectLane;
  /** Present only for the ordered replayable-batch lane. */
  readonly stepIndex?: number;
}

export interface ProjectIntentReviewerDecision {
  readonly disposition: ProjectIntentReviewerDisposition;
  readonly note: string;
}

export interface ProjectIntentReviewerDecisionSession {
  readonly decisions: Readonly<Record<string, Readonly<ProjectIntentReviewerDecision>>>;
  readonly origin: ProjectIntentReviewerOriginKind;
  readonly planFingerprint: string;
  /** Canonical plan bytes, retained only to prove decisions do not modify the plan. */
  readonly planJson: string;
  readonly sessionId: number;
  readonly subjects: readonly Readonly<ProjectIntentReviewerSubject>[];
}

export interface ProjectIntentReviewerSessionBinding {
  readonly origin: { readonly kind: ProjectIntentReviewerOriginKind };
  readonly planFingerprint: string;
  readonly sessionId: number;
}

export interface ProjectIntentReviewerDecisionSummary {
  readonly assessedCount: number;
  readonly dispositionCounts: Readonly<Record<ProjectIntentReviewerDisposition, number>>;
  readonly totalCount: number;
}

export type ProjectIntentReviewerNoteResult =
  | { readonly kind: 'saved'; readonly session: ProjectIntentReviewerDecisionSession }
  | { readonly kind: 'rejected'; readonly message: typeof PROJECT_INTENT_REVIEWER_NOTE_REJECTED_MESSAGE; readonly session: ProjectIntentReviewerDecisionSession };

export const PROJECT_INTENT_REVIEWER_NOTE_MAX_BYTES = 256;
export const PROJECT_INTENT_REVIEWER_NOTE_REJECTED_MESSAGE = 'Note was not saved because it did not meet the local safety policy.';
const NOTE_CREDENTIAL_ASSIGNMENT = /(?:api(?:[_ .-]?key)|credential|password|secret|token|authorization)\s*[:=]/i;
/**
 * Notes may contain short IDs, prose, and Markdown. A continuous encoded
 * alphabet becomes implausible prose at 192 ASCII bytes (three quarters of
 * the note ceiling), so reject only valid encoded payloads at or above it.
 * Detection compacts ASCII transport whitespace only; it never transforms a
 * saved note, and malformed or mixed-alphabet strings remain ordinary prose.
 */
const NOTE_OPAQUE_PAYLOAD_MIN_BYTES = 192;
const ASCII_TRANSPORT_WHITESPACE = /[ \t\r\n\f]/g;
const ASCII_TRANSPORT_WHITESPACE_PRESENT = /[ \t\r\n\f]/;
const STANDARD_BASE64_ALPHABET = /^[A-Za-z0-9+/]+$/;
const BASE64URL_ALPHABET = /^[A-Za-z0-9_-]+$/;

let nextSessionId = 1;
const knownSessions = new WeakSet<object>();

function ownData(value: unknown, key: string): unknown {
  if (value === null || typeof value !== 'object') return undefined;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && 'value' in descriptor ? descriptor.value : undefined;
  } catch { return undefined; }
}

function originKind(value: unknown): ProjectIntentReviewerOriginKind | null {
  const kind = ownData(value, 'kind');
  return kind === 'generated-locally' || kind === 'imported-plan' ? kind : null;
}

function isDisposition(value: unknown): value is ProjectIntentReviewerDisposition {
  return value === 'unreviewed' || value === 'agree' || value === 'disagree' || value === 'defer';
}

function freezeSubject(subject: ProjectIntentReviewerSubject): ProjectIntentReviewerSubject {
  return Object.freeze(subject);
}

function subjectList(plan: ProjectIntentPlanV1): readonly ProjectIntentReviewerSubject[] {
  const subjects: ProjectIntentReviewerSubject[] = [];
  const batch = plan.replayableBatch;
  if (batch) {
    for (let index = 0; index < batch.recipe.steps.length; index += 1) {
      subjects.push(freezeSubject({ id: String(index), key: `replayable-batch-step:${index}`, lane: 'replayable-batch-step', stepIndex: index }));
    }
  }
  const oneTimeActions = plan.oneOffActions.filter((action) => action.classification.replay !== 'never');
  const planningOnlyActions = plan.oneOffActions.filter((action) => action.classification.replay === 'never');
  for (const action of oneTimeActions) subjects.push(freezeSubject({ id: action.id, key: `one-time-action:${action.id}`, lane: 'one-time-action' }));
  for (const action of planningOnlyActions) subjects.push(freezeSubject({ id: action.id, key: `planning-only-action:${action.id}`, lane: 'planning-only-action' }));
  for (const gap of plan.capabilityGaps) subjects.push(freezeSubject({ id: gap.id, key: `capability-gap:${gap.id}`, lane: 'capability-gap' }));
  return Object.freeze(subjects);
}

/** Reparses the untrusted plan and returns the exact review order, or an empty list on invalid input. */
export function projectIntentReviewerSubjects(value: unknown): readonly ProjectIntentReviewerSubject[] {
  try {
    const parsed = parseProjectIntentPlanV1(value);
    return parsed.plan ? subjectList(parsed.plan) : Object.freeze([] as ProjectIntentReviewerSubject[]);
  } catch { return Object.freeze([] as ProjectIntentReviewerSubject[]); }
}

function makeDecisions(subjects: readonly ProjectIntentReviewerSubject[]): Readonly<Record<string, Readonly<ProjectIntentReviewerDecision>>> {
  const decisions: Record<string, Readonly<ProjectIntentReviewerDecision>> = Object.create(null) as Record<string, Readonly<ProjectIntentReviewerDecision>>;
  for (const subject of subjects) decisions[subject.key] = Object.freeze({ disposition: 'unreviewed', note: '' });
  return Object.freeze(decisions);
}

/** Starts a new, component-memory-only review session. A new session never carries decisions forward. */
export function createProjectIntentReviewerDecisionSession(
  value: unknown,
  origin: unknown,
): ProjectIntentReviewerDecisionSession | null {
  const safeOrigin = originKind(origin);
  if (!safeOrigin) return null;
  try {
    const parsed = parseProjectIntentPlanV1(value);
    if (!parsed.plan) return null;
    const session: ProjectIntentReviewerDecisionSession = Object.freeze({
      decisions: makeDecisions(subjectList(parsed.plan)),
      origin: safeOrigin,
      planFingerprint: parsed.plan.planFingerprint,
      planJson: serializeProjectIntentPlanV1(parsed.plan),
      sessionId: nextSessionId++,
      subjects: subjectList(parsed.plan),
    });
    knownSessions.add(session);
    return session;
  } catch { return null; }
}

function isCurrentSession(session: unknown, binding: unknown): session is ProjectIntentReviewerDecisionSession {
  if (session === null || typeof session !== 'object' || !knownSessions.has(session)) return false;
  const sessionId = ownData(binding, 'sessionId');
  const planFingerprint = ownData(binding, 'planFingerprint');
  const origin = originKind(ownData(binding, 'origin'));
  return sessionId === ownData(session, 'sessionId')
    && planFingerprint === ownData(session, 'planFingerprint')
    && origin === ownData(session, 'origin');
}

function knownSession(value: unknown): ProjectIntentReviewerDecisionSession | null {
  return value !== null && typeof value === 'object' && knownSessions.has(value) ? value as ProjectIntentReviewerDecisionSession : null;
}

function replaceDecision(
  session: ProjectIntentReviewerDecisionSession,
  subjectKey: string,
  next: ProjectIntentReviewerDecision,
): ProjectIntentReviewerDecisionSession {
  const decisions: Record<string, Readonly<ProjectIntentReviewerDecision>> = Object.create(null) as Record<string, Readonly<ProjectIntentReviewerDecision>>;
  for (const subject of session.subjects) decisions[subject.key] = subject.key === subjectKey ? Object.freeze(next) : session.decisions[subject.key]!;
  const updated = Object.freeze({ ...session, decisions: Object.freeze(decisions) });
  knownSessions.add(updated);
  return updated;
}

function currentDecision(session: ProjectIntentReviewerDecisionSession, subjectKey: unknown): ProjectIntentReviewerDecision | null {
  if (typeof subjectKey !== 'string' || !Object.prototype.hasOwnProperty.call(session.decisions, subjectKey)) return null;
  const decision = session.decisions[subjectKey];
  return decision && isDisposition(decision.disposition) && typeof decision.note === 'string' ? decision : null;
}

function isLongContinuousEncodedPayload(value: string, byteLength: number): boolean {
  const compact = value.replace(ASCII_TRANSPORT_WHITESPACE, '');
  if (byteLength < NOTE_OPAQUE_PAYLOAD_MIN_BYTES || compact.length < NOTE_OPAQUE_PAYLOAD_MIN_BYTES) return false;
  if (ASCII_TRANSPORT_WHITESPACE_PRESENT.test(value)) {
    return isCrediblyWrappedBase64(value, STANDARD_BASE64_ALPHABET) || isCrediblyWrappedBase64(value, BASE64URL_ALPHABET);
  }
  return isValidBase64(compact, STANDARD_BASE64_ALPHABET) || isValidBase64(compact, BASE64URL_ALPHABET);
}

/** Accept standard/Base64URL alphabets, legal terminal padding, and unpadded 0/2/3 terminal quanta. */
function isValidBase64(value: string, alphabet: RegExp): boolean {
  const firstPadding = value.indexOf('=');
  if (firstPadding === -1) return value.length % 4 !== 1 && alphabet.test(value);
  const encoded = value.slice(0, firstPadding);
  const padding = value.slice(firstPadding);
  if (!alphabet.test(encoded) || (padding !== '=' && padding !== '==') || value.length % 4 !== 0) return false;
  return (padding === '=' && encoded.length % 4 === 3) || (padding === '==' && encoded.length % 4 === 2);
}

/** Whitespace is payload-like only when it forms base64 transport lines, not ordinary words. */
function isCrediblyWrappedBase64(value: string, alphabet: RegExp): boolean {
  const chunks = value.split(ASCII_TRANSPORT_WHITESPACE).filter((chunk) => chunk.length > 0);
  // A single encoded chunk may be surrounded by copied transport whitespace.
  if (chunks.length === 1) return isValidBase64(chunks[0]!, alphabet);
  if (chunks.length < 2) return false;
  if (isVariedLowercaseWordProse(chunks)) return false;
  const finalChunk = chunks[chunks.length - 1]!;
  return chunks.slice(0, -1).every((chunk) => chunk.length % 4 === 0 && alphabet.test(chunk))
    && isValidBase64(finalChunk, alphabet);
}

/**
 * Review prose can naturally consist of four-letter words, which superficially
 * resembles wrapped base64. Preserve varied lower-case word runs as prose.
 * Deliberate residual: a crafted encoded payload made only of varied lower-case
 * short groups follows this prose path; encoded symbols, digits, uppercase, and
 * normal 64/76-character transport lines remain blocked by the grammar above.
 */
function isVariedLowercaseWordProse(chunks: readonly string[]): boolean {
  if (chunks.length < 6 || !chunks.every((chunk) => /^[a-z]{2,12}$/.test(chunk))) return false;
  return new Set(chunks).size * 2 >= chunks.length;
}

/** Invalid/stale bindings and unknown subjects fail closed by returning the original immutable session. */
export function setProjectIntentReviewerDisposition(
  session: unknown,
  binding: unknown,
  subjectKey: unknown,
  disposition: unknown,
): ProjectIntentReviewerDecisionSession | null {
  if (!isCurrentSession(session, binding)) return knownSession(session);
  const current = currentDecision(session, subjectKey);
  if (!current || !isDisposition(disposition)) return session;
  return replaceDecision(session, subjectKey as string, { ...current, disposition });
}

/** Notes are local-only, never sanitized, and rejected with a fixed non-echo message when unsafe. */
export function setProjectIntentReviewerNote(
  session: unknown,
  binding: unknown,
  subjectKey: unknown,
  note: unknown,
): ProjectIntentReviewerNoteResult | null {
  if (!isCurrentSession(session, binding)) return null;
  const current = currentDecision(session, subjectKey);
  if (!current || typeof note !== 'string') return { kind: 'rejected', message: PROJECT_INTENT_REVIEWER_NOTE_REJECTED_MESSAGE, session };
  const byteLength = new TextEncoder().encode(note).byteLength;
  if (byteLength > PROJECT_INTENT_REVIEWER_NOTE_MAX_BYTES
    || NOTE_CREDENTIAL_ASSIGNMENT.test(note)
    || isLongContinuousEncodedPayload(note, byteLength)
    || !inspectPortableStringSafety(note, PROJECT_INTENT_REVIEWER_NOTE_MAX_BYTES).safe) {
    return { kind: 'rejected', message: PROJECT_INTENT_REVIEWER_NOTE_REJECTED_MESSAGE, session };
  }
  return { kind: 'saved', session: replaceDecision(session, subjectKey as string, { ...current, note }) };
}

export function projectIntentReviewerDecisionSummary(session: unknown): ProjectIntentReviewerDecisionSummary | null {
  const known = knownSession(session);
  if (!known) return null;
  const counts: Record<ProjectIntentReviewerDisposition, number> = { unreviewed: 0, agree: 0, disagree: 0, defer: 0 };
  for (const subject of known.subjects) {
    const decision = currentDecision(known, subject.key);
    if (!decision) return null;
    counts[decision.disposition] += 1;
  }
  return Object.freeze({ assessedCount: counts.agree + counts.disagree + counts.defer, dispositionCounts: Object.freeze(counts), totalCount: known.subjects.length });
}

/**
 * Finds the next unassessed canonical subject without changing the local
 * advisory session. Unknown or structurally stale values fail closed.
 */
export function projectIntentNextUnreviewedSubjectKey(
  session: unknown,
  afterKey?: string | null,
): string | null {
  const known = knownSession(session);
  if (!known || known.subjects.length === 0) return null;
  const startIndex = typeof afterKey === 'string'
    ? known.subjects.findIndex((subject) => subject.key === afterKey)
    : -1;
  for (let offset = 1; offset <= known.subjects.length; offset += 1) {
    const subject = known.subjects[(startIndex + offset) % known.subjects.length]!;
    const decision = currentDecision(known, subject.key);
    if (!decision) return null;
    if (decision.disposition === 'unreviewed') return subject.key;
  }
  return null;
}

// Compact aliases keep consumers focused on the model rather than UI terminology.
export const createProjectIntentReviewerSession = createProjectIntentReviewerDecisionSession;
export const updateProjectIntentReviewerDisposition = setProjectIntentReviewerDisposition;
export const updateProjectIntentReviewerNote = setProjectIntentReviewerNote;
