/**
 * The closed grammar one council role replies in, and the harness-owned
 * composition that turns it into a `DesignCandidateSpecV2` (DT2).
 *
 * ## Why a reply is not simply a specification
 *
 * A `DesignCandidateSpecV2` carries seven fields that are *identity*, not
 * design: `version`, `kind`, `briefDigest`, `brandKitDigest`,
 * `referenceBoardDigest`, `source` and `directionDigest`. Every one of them is
 * a sha-256 over a local artifact, or a constant naming the grammar. A model
 * cannot know them and must not author them.
 *
 * So a reply carries a **body** — the specification minus those seven — and the
 * harness composes `{...bindings, ...body}` and parses the result with the
 * *pinned* `parseDesignCandidateSpecV2`. Nothing is corrected: a body that names
 * a binding field is REFUSED rather than stripped, so "the model tried to author
 * its own briefDigest" surfaces as a refusal instead of a silent overwrite. The
 * harness supplies only what the harness alone can know, and refuses any attempt
 * to supply it twice.
 *
 * ## Why the direction stub carries no title
 *
 * `directionDigest` is a binding, so it has to exist before the body is composed
 * and therefore before the reply is parsed. It is the digest of a **direction
 * stub**: `role`, `mandate`, `briefDigest` — all three known before the call is
 * made. An earlier draft of this lane put the model's `title` in the stub, and
 * that is wrong twice over.
 *
 * The first reason is mechanical. `requireStructuredOutputV1` classifies a reply
 * synchronously, and a parser that has to await a digest cannot throw inside
 * that classification — its rejection would arrive after the single corrective
 * re-ask had already been declined, so the most likely failure of all (an
 * invalid specification) would never earn the retry the whole retry contract
 * exists for. Everything that can refuse therefore refuses synchronously, and
 * `specDigest` — a hash of an already-valid specification, which cannot fail —
 * is computed afterwards by `sealDesignCouncilDirectionV2`.
 *
 * The second is about meaning. With the title in the stub, the corrective re-ask
 * would bind the retried specification to a *different* direction identity
 * whenever the model reworded its own title, so "the same direction, fixed"
 * and "a different direction" would be indistinguishable. The identity of a
 * council direction is which role was asked what about which brief; the title is
 * how that role named it, and it rides on the record rather than in its digest.
 *
 * Authority: none. This module parses, digests and refuses. It never calls a
 * provider, never renders, never grades and never writes storage (ADR 0041).
 */
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { digestCanonicalJson, type Sha256Hex } from '@/lib/automation/core/digest';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import {
  canonicalDesignCandidateSpecV2,
  digestDesignCandidateSpecV2,
  parseDesignCandidateSpecV2,
  CREATIVE_STUDIO_V2,
  type DesignCandidateSpecV2,
  type StudioDigestV2,
} from '@/lib/automation/studio/grammar/designSpecV2';
import type { StudioRoleV1 } from '@/lib/automation/studio/contracts';
import { DESIGN_COUNCIL_BUDGETS_V2, DESIGN_COUNCIL_MANDATES_V2, DESIGN_COUNCIL_V2 } from './designCouncilRoles';

/**
 * The specification fields the harness owns. Named once, here, so the reply
 * grammar and the composition cannot disagree about which side authors what.
 */
export const DESIGN_COUNCIL_BINDING_FIELDS_V2 = Object.freeze([
  'version', 'kind', 'briefDigest', 'brandKitDigest', 'referenceBoardDigest', 'source', 'directionDigest',
] as const);

/** The specification fields a role authors: exactly the complement of the bindings. */
export const DESIGN_COUNCIL_SPEC_BODY_FIELDS_V2 = Object.freeze([
  'canvas', 'grid', 'palette', 'typeScale', 'background', 'elements', 'rationale',
] as const);

export type DesignCouncilBindingFieldV2 = (typeof DESIGN_COUNCIL_BINDING_FIELDS_V2)[number];

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;

/**
 * Why a reply was refused. Closed, and deliberately finer-grained than
 * `structured-output-invalid`: "the model authored a briefDigest" and "the model
 * named a raw hex colour" are different failures, and a receipt that flattened
 * them would tell an operator nothing they could act on.
 *
 * Nothing here carries provider text. A code is the whole report.
 */
export const DESIGN_COUNCIL_REPLY_REFUSALS_V2 = [
  'reply-grammar-refused',
  'role-mismatch',
  'title-refused',
  'binding-field-authored',
  'body-grammar-refused',
  'spec-grammar-refused',
] as const;
export type DesignCouncilReplyRefusalV2 = (typeof DESIGN_COUNCIL_REPLY_REFUSALS_V2)[number];

export class DesignCouncilReplyRefusedError extends Error {
  readonly code: DesignCouncilReplyRefusalV2;

  constructor(code: DesignCouncilReplyRefusalV2) {
    super('Design council reply refused: ' + code);
    this.name = 'DesignCouncilReplyRefusedError';
    this.code = code;
  }
}

/** The four digests only the harness can compute, plus the source binding. */
export interface DesignCouncilBindingsV2 {
  readonly briefDigest: StudioDigestV2;
  readonly brandKitDigest: StudioDigestV2 | null;
  readonly referenceBoardDigest: StudioDigestV2;
  readonly source: Readonly<{ sourceDigest: StudioDigestV2; sourceRevision: number }>;
}

/**
 * What a `directionDigest` is over.
 *
 * `mandate` is included even though it is harness-authored and constant per
 * role: it means a direction produced under a *changed* mandate gets a different
 * identity, so two councils run against two revisions of the same role cannot be
 * silently compared as if they had been asked the same question.
 */
export interface DesignCouncilDirectionStubV2 {
  readonly version: typeof DESIGN_COUNCIL_V2;
  readonly kind: 'design-council-direction-stub';
  readonly role: StudioRoleV1;
  readonly mandate: string;
  readonly briefDigest: StudioDigestV2;
}

export function createDesignCouncilDirectionStubV2(input: Readonly<{
  role: StudioRoleV1;
  briefDigest: StudioDigestV2;
}>): DesignCouncilDirectionStubV2 {
  return Object.freeze({
    version: DESIGN_COUNCIL_V2,
    kind: 'design-council-direction-stub' as const,
    role: input.role,
    mandate: DESIGN_COUNCIL_MANDATES_V2[input.role].mandate,
    briefDigest: input.briefDigest,
  });
}

export function digestDesignCouncilDirectionStubV2(stub: DesignCouncilDirectionStubV2): Promise<Sha256Hex> {
  return digestCanonicalJson(stub, AUTOMATION_CORE_BUDGETS.parser, { domain: DESIGN_COUNCIL_V2 });
}

/** The identity of "what this role was asked, about this brief", known before the call. */
export function designCouncilDirectionDigestV2(
  role: StudioRoleV1,
  briefDigest: StudioDigestV2,
): Promise<Sha256Hex> {
  return digestDesignCouncilDirectionStubV2(createDesignCouncilDirectionStubV2({ briefDigest, role }));
}

/** One role's authored direction: the stub it is identified by, plus its specification. */
export interface DesignCouncilDirectionV2 {
  readonly version: typeof DESIGN_COUNCIL_V2;
  readonly kind: 'design-council-direction';
  readonly role: StudioRoleV1;
  /**
   * `provider-authored` is the only value this record admits. The preset tier is
   * a different arm of `DesignCouncilBoardV2` carrying V1 directions, precisely
   * so a preset can never reach a caller through a field that says a model wrote
   * it.
   */
  readonly authoredBy: 'provider-authored';
  readonly title: string;
  readonly mandate: string;
  readonly directionDigest: StudioDigestV2;
  readonly spec: DesignCandidateSpecV2;
  readonly specDigest: StudioDigestV2;
  /** 1 when the first reply parsed, 2 when the single corrective re-ask was spent. */
  readonly attempts: 1 | 2;
}

function isBindingField(key: string): key is DesignCouncilBindingFieldV2 {
  return (DESIGN_COUNCIL_BINDING_FIELDS_V2 as readonly string[]).includes(key);
}

type BodyRead =
  | Readonly<{ ok: true; body: Record<string, unknown> }>
  | Readonly<{ ok: false; code: DesignCouncilReplyRefusalV2 }>;

/**
 * Reads the body a role authored.
 *
 * The binding-field check runs *before* the exact-record read. `readExactDataRecord`
 * would refuse the same object anyway — it admits an exact key set — but it would
 * refuse it as "wrong shape", and the operator-visible difference between "the
 * model got the schema wrong" and "the model tried to author an identity field"
 * is worth one extra loop.
 */
function readSpecBody(value: unknown): BodyRead {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { code: 'body-grammar-refused', ok: false };
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (isBindingField(key)) return { code: 'binding-field-authored', ok: false };
  }
  const body = readExactDataRecord(value, { required: [...DESIGN_COUNCIL_SPEC_BODY_FIELDS_V2] });
  return body ? { body: { ...body }, ok: true } : { code: 'body-grammar-refused', ok: false };
}

/**
 * `{...bindings, ...body}`, as a plain own-data-property object the pinned
 * parser can read. Exported because the board's verifier recomposes rather than
 * trusting the stored specification.
 */
export function composeDesignCouncilSpecV2(
  bindings: DesignCouncilBindingsV2,
  directionDigest: StudioDigestV2,
  body: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return {
    version: CREATIVE_STUDIO_V2,
    kind: 'design-candidate-spec-v2',
    briefDigest: bindings.briefDigest,
    brandKitDigest: bindings.brandKitDigest,
    referenceBoardDigest: bindings.referenceBoardDigest,
    source: { sourceDigest: bindings.source.sourceDigest, sourceRevision: bindings.source.sourceRevision },
    directionDigest,
    ...body,
  };
}

export interface DesignCouncilReplyV2 {
  readonly role: StudioRoleV1;
  readonly title: string;
  readonly directionDigest: StudioDigestV2;
  readonly spec: DesignCandidateSpecV2;
}

export interface DesignCouncilReplyParserV2 {
  /**
   * Synchronous by contract. `requireStructuredOutputV1` classifies a reply
   * inside a `try`, so only a synchronous throw earns the single corrective
   * re-ask; anything awaited here would refuse after the retry budget was gone.
   */
  readonly parse: (value: unknown) => DesignCouncilReplyV2;
  /** The most recent refusal, or `null` when nothing has been refused yet. */
  readonly lastRefusal: () => DesignCouncilReplyRefusalV2 | null;
}

/**
 * A parser bound to one role, one set of bindings and one direction digest.
 *
 * It records its last refusal because `requireStructuredOutputV1` — correctly —
 * classifies any parser throw as `grammar-refused` and keeps no part of the
 * rejected reply. The council still wants to tell the operator *which* rule was
 * broken, and the code is the only thing carried out: no text, no ids, no prose.
 */
export function createDesignCouncilReplyParserV2(expect: Readonly<{
  role: StudioRoleV1;
  bindings: DesignCouncilBindingsV2;
  directionDigest: StudioDigestV2;
}>): DesignCouncilReplyParserV2 {
  let last: DesignCouncilReplyRefusalV2 | null = null;
  const refuse = (code: DesignCouncilReplyRefusalV2): DesignCouncilReplyRefusedError => {
    last = code;
    return new DesignCouncilReplyRefusedError(code);
  };

  const parse = (value: unknown): DesignCouncilReplyV2 => {
    const reply = readExactDataRecord(value, { required: ['version', 'kind', 'role', 'title', 'spec'] });
    if (!reply || reply.version !== DESIGN_COUNCIL_V2 || reply.kind !== 'design-council-reply') {
      throw refuse('reply-grammar-refused');
    }
    if (reply.role !== expect.role) throw refuse('role-mismatch');
    const title = reply.title;
    if (typeof title !== 'string' || title.length === 0
      || title.length > DESIGN_COUNCIL_BUDGETS_V2.maxTitleChars
      || CONTROL_CHARACTERS.test(title)) throw refuse('title-refused');

    const body = readSpecBody(reply.spec);
    if (!body.ok) throw refuse(body.code);

    const spec = parseDesignCandidateSpecV2(
      composeDesignCouncilSpecV2(expect.bindings, expect.directionDigest, body.body),
    );
    if (!spec) throw refuse('spec-grammar-refused');

    return Object.freeze({ directionDigest: expect.directionDigest, role: expect.role, spec, title });
  };

  return Object.freeze({ lastRefusal: () => last, parse });
}

/**
 * Turns an admitted reply into a direction record.
 *
 * Everything that can refuse has already refused; the only work left is the
 * specification digest, which is a hash of a value the pinned parser has already
 * admitted and therefore cannot fail. `attempts` comes from the caller because
 * only the dispatch side knows whether the corrective re-ask was spent.
 */
export async function sealDesignCouncilDirectionV2(
  reply: DesignCouncilReplyV2,
  attempts: 1 | 2,
): Promise<DesignCouncilDirectionV2> {
  return Object.freeze({
    version: DESIGN_COUNCIL_V2,
    kind: 'design-council-direction' as const,
    role: reply.role,
    authoredBy: 'provider-authored' as const,
    title: reply.title,
    mandate: DESIGN_COUNCIL_MANDATES_V2[reply.role].mandate,
    directionDigest: reply.directionDigest,
    spec: reply.spec,
    specDigest: await digestDesignCandidateSpecV2(reply.spec),
    attempts,
  });
}

/**
 * Re-derives a direction from its own stored parts and reports whether it holds
 * together.
 *
 * This is the authored arm of the board's verification. It cannot regenerate the
 * direction — a provider reply is not reproducible — so it checks the four
 * things that *are* checkable: the mandate is the harness's own string for that
 * role, the direction digest is the digest of the stub those parts imply, the
 * stored specification still parses under the pinned parser and canonicalizes to
 * the same bytes it would if re-parsed, and its bindings are the harness's
 * rather than the model's.
 */
export async function verifyDesignCouncilDirectionV2(
  direction: DesignCouncilDirectionV2,
  bindings: DesignCouncilBindingsV2,
): Promise<boolean> {
  try {
    const record = readExactDataRecord(direction, {
      required: ['version', 'kind', 'role', 'authoredBy', 'title', 'mandate',
        'directionDigest', 'spec', 'specDigest', 'attempts'],
    });
    if (!record || record.version !== DESIGN_COUNCIL_V2 || record.kind !== 'design-council-direction') return false;
    if (record.authoredBy !== 'provider-authored') return false;
    if (record.attempts !== 1 && record.attempts !== 2) return false;
    if (typeof direction.title !== 'string' || direction.title.length === 0
      || direction.title.length > DESIGN_COUNCIL_BUDGETS_V2.maxTitleChars
      || CONTROL_CHARACTERS.test(direction.title)) return false;
    const mandate = DESIGN_COUNCIL_MANDATES_V2[direction.role] as { readonly mandate: string } | undefined;
    if (!mandate || mandate.mandate !== direction.mandate) return false;

    if (await designCouncilDirectionDigestV2(direction.role, bindings.briefDigest) !== direction.directionDigest) {
      return false;
    }

    const reparsed = parseDesignCandidateSpecV2(direction.spec);
    if (!reparsed) return false;
    // A field the parser does not admit would survive in the stored value and
    // vanish from the re-parse, so comparing the two canonical forms is what
    // catches a specification edited after it was admitted.
    if (canonicalDesignCandidateSpecV2(direction.spec)
      !== canonicalStableJson(direction.spec, AUTOMATION_CORE_BUDGETS.parser)) return false;
    if (await digestDesignCandidateSpecV2(reparsed) !== direction.specDigest) return false;

    return reparsed.briefDigest === bindings.briefDigest
      && reparsed.brandKitDigest === bindings.brandKitDigest
      && reparsed.referenceBoardDigest === bindings.referenceBoardDigest
      && reparsed.source.sourceDigest === bindings.source.sourceDigest
      && reparsed.source.sourceRevision === bindings.source.sourceRevision
      && reparsed.directionDigest === direction.directionDigest;
  } catch {
    return false;
  }
}
