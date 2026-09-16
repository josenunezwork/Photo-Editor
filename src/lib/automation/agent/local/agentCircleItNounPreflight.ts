/*
 * CR7 Cut 3 — the noun preflight.
 *
 * A word is not a region. This module reads the closed noun set out of a goal
 * and returns an INERT proposal or a refusal; it selects nothing, mutates
 * nothing, and reaches no canvas, no model and no provider. Everything it can
 * produce still needs an explicit human acceptance downstream
 * (`.codex/cr7-circle-it.md` § 3.6, § 9 "Prompt-inferred geometry"); every bare
 * § below is a section of that spec.
 *
 * It deliberately lives outside the planner state machine: the planner decides
 * what a goal can DO, and this decides only which local candidate a person may
 * be offered a look at.
 */

/** The closed set. `face` is present so it can be refused, never matched. */
export type CircleItNounV1 = 'subject' | 'background' | 'sky' | 'face';

/** The shipped local candidates a noun can map onto. There is no face class. */
export type CircleItNounCandidateV1 = 'subject' | 'background' | 'sky-estimate';

const NOUN_PATTERNS: readonly (readonly [CircleItNounV1, RegExp])[] = Object.freeze([
  ['subject', /\b(subject|person|people|foreground)\b/iu],
  ['background', /\b(background|backdrop)\b/iu],
  ['sky', /\b(sky|skies)\b/iu],
  ['face', /\b(face|faces|facial)\b/iu],
]);

const NOUN_CANDIDATES: Readonly<Record<'subject' | 'background' | 'sky', CircleItNounCandidateV1>> =
  Object.freeze({ subject: 'subject', background: 'background', sky: 'sky-estimate' });

/**
 * The one fact this module requires about the document: that the device has
 * actually READ it, at a bounded grid, into two disjoint scopes.
 *
 * It is described structurally rather than imported, so this pure planner-side
 * module gains no edge onto the canvas module that produces it.
 */
export interface CircleItSettledInspectionV1 {
  readonly grid: Readonly<{ width: number; height: number }>;
  readonly selected: Readonly<{ sampleCount: number }>;
  readonly complement: Readonly<{ sampleCount: number }>;
}

export interface CircleItNounPreflightOptionsV1 {
  /** The LIVE run source. Anything but the keyless local planner is inert. */
  readonly runSource?: string;
  /** Whether the person already has an exact region of their own. */
  readonly hasLiveSelection?: boolean;
  /** The settled reading of the current document, or its absence. */
  readonly inspection?: CircleItSettledInspectionV1 | null;
}

export type CircleItNounPreflightV1 =
  | Readonly<{ kind: 'inert'; noun: CircleItNounV1 | null; reason: 'no-noun' | 'ambiguous-noun' | 'wrong-source' | 'unsettled-document' }>
  | Readonly<{ kind: 'face-refusal'; noun: 'face' }>
  | Readonly<{ kind: 'human-region'; noun: 'face' }>
  | Readonly<{ kind: 'candidate'; noun: 'subject' | 'background' | 'sky'; candidate: CircleItNounCandidateV1; region: 'ring' | 'current-selection'; experimental: boolean }>;

function inert(noun: CircleItNounV1 | null, reason: 'no-noun' | 'ambiguous-noun' | 'wrong-source' | 'unsettled-document'): CircleItNounPreflightV1 {
  return Object.freeze({ kind: 'inert' as const, noun, reason });
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Is this a real reading of a real document?
 *
 * A settled pair has a bounded, positive grid; two non-negative scope counts;
 * at least one sampled cell between them; and no more sampled cells than the
 * grid holds. Anything else — an absent readback, a lost context, a document
 * that has not painted, a fabricated object — is not a reading, and a noun
 * proposed over it would be a promise about pixels nobody looked at.
 */
export function circleItInspectionIsSettledV1(
  inspection: CircleItSettledInspectionV1 | null | undefined,
): inspection is CircleItSettledInspectionV1 {
  if (!inspection || typeof inspection !== 'object') return false;
  const { grid, selected, complement } = inspection;
  if (!grid || !selected || !complement) return false;
  if (!isCount(grid.width) || !isCount(grid.height) || grid.width < 1 || grid.height < 1) return false;
  if (!isCount(selected.sampleCount) || !isCount(complement.sampleCount)) return false;
  const sampled = selected.sampleCount + complement.sampleCount;
  return sampled > 0 && sampled <= grid.width * grid.height;
}

/**
 * Reads the closed noun set out of a settled goal.
 *
 * Two different nouns are ambiguous and admit nothing: cr7 § 3.1 precondition 6
 * refuses a second spatial noun, and guessing which one a person meant is
 * exactly the prompt-inferred geometry § 9 puts out of scope.
 */
export function readCircleItNounV1(goal: string): CircleItNounV1 | null | 'ambiguous' {
  if (typeof goal !== 'string' || goal.trim().length === 0) return null;
  const found = NOUN_PATTERNS.filter(([, pattern]) => pattern.test(goal)).map(([noun]) => noun);
  if (found.length === 0) return null;
  if (found.length > 1) return 'ambiguous';
  return found[0]!;
}

/**
 * The admission decision.
 *
 * Order matters and is deliberate: source, then noun, then the settled reading,
 * then face. A goal on a provider seat never reaches the reading; a goal with
 * no noun never reaches it either.
 */
export function agentCircleItNounPreflightV1(
  goal: string,
  options: CircleItNounPreflightOptionsV1 = {},
): CircleItNounPreflightV1 {
  if (options.runSource !== 'local-planner') return inert(null, 'wrong-source');
  const noun = readCircleItNounV1(goal);
  if (noun === null) return inert(null, 'no-noun');
  if (noun === 'ambiguous') return inert(null, 'ambiguous-noun');
  // CR7C_MUTATION_GUARD_SETTLED_INSPECTION
  if (!circleItInspectionIsSettledV1(options.inspection)) return inert(noun, 'unsettled-document');
  if (noun === 'face') {
    // The model has no face class (cr7 § 1.7). A live human-drawn region is the
    // only geometry a face request may compile against, and the copy that goes
    // with it says "current selection" — it never claims a face was found.
    return options.hasLiveSelection === true
      ? Object.freeze({ kind: 'human-region' as const, noun: 'face' as const })
      : Object.freeze({ kind: 'face-refusal' as const, noun: 'face' as const });
  }
  return Object.freeze({
    kind: 'candidate' as const,
    noun,
    candidate: NOUN_CANDIDATES[noun],
    // Canvas drawing is not keyboard-operable, so an existing selection is
    // always preferred over asking for a ring (cr7 § 5).
    region: options.hasLiveSelection === true ? ('current-selection' as const) : ('ring' as const),
    experimental: noun === 'sky',
  });
}
