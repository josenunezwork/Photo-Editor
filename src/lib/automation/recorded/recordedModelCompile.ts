/**
 * The one model turn of a recording's compile (draft ADR rec-automate, decisions
 * 5, 7 and 14; consent: docs/adr/0275-draft-adr-a-recorded-automation-may-ask-the-person-s-own.md).
 *
 * Only steps that need a decision are asked about, and the model may only pick
 * one of each step's numbered candidates (plus an optional noun for a find
 * query and an optional plain description), and map an unmapped steering
 * phrase to one of its numbered templates with values inside the template's
 * ranges. It cannot author parameters, steps, order, code or command names: an
 * answer with any other key, an out-of-range choice, an unknown step, or a noun
 * outside `RECORDED_NOUN_PATTERN` is refused, gets one repair turn, and then the
 * compile gives up and every undecided step keeps its `literal` binding.
 *
 * Route: the person's own command-line tool or local model through the desktop
 * shell's `ai.run`, under the desktop CLI grant (`desktop-cli-provider-grant-v1`,
 * ADR 0267): minted only from the person's click, bound to one run, document
 * and source, at most 2 turns (one answer, one repair), each turn spent before
 * dispatch and never given back. A stored answer whose cache key matches costs
 * 0 turns. The one annotated picture is attached only when the caller passes
 * `includeImage: true`, which the UI sets only from the person's tick.
 */

import {
  consumeDesktopCliProviderGrantV1,
  DESKTOP_CLI_PROVIDER_GRANT_V1,
  DESKTOP_CLI_PROVIDER_MAX_PROMPT_LENGTH_V1,
  DESKTOP_CLI_PROVIDER_TIMEOUT_MS_V1,
  desktopCliProviderGrantRemainingV1,
  desktopCliProviderSourcesV1,
  desktopCliReplyObjectV1,
  mintDesktopCliProviderGrantV1,
  type DesktopCliProviderGrantDescriptorV1,
  type DesktopCliSourceV1,
} from '@/lib/automation/provider/desktopCliProviderTurn';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { isPlainRecord } from '@/lib/automation/guards';
import type { PlatformAiSection } from '@/lib/platform/host/platformHost';
import { RECORDED_ANNOTATED_IMAGE_LIMITS } from './recordedAnnotatedImage';
import { parseStoredRecordedAutomationV1 } from './recordedAutomationValidation';
import {
  RECORDED_AUTOMATION_LIMITS,
  RECORDED_NOUN_PATTERN,
  type CompileAnswerV1,
  type RecordedAutomationV1,
  type RecordedBindingV1,
  type RecordedConstraintV1,
  type RecordedStepV1,
} from './recordedAutomationTypes';
import {
  recordedCompileCacheKeyV1,
  recordedCompilePromptV1,
  recordedCompilePackedStepDigestsV1,
  recordedCompileStepDigestV1,
  RECORDED_COMPILE_PREFIX_V1,
  RECORDED_COMPILE_PREFIX_VERSION_V1,
  recordedConstraintsFromTemplateV1,
  RECORDED_STEER_TEMPLATE_FIELDS_V1,
  type RecordedCompilePacketV1,
} from './recordedContextPacket';
import { RECORDED_STEER_TEMPLATES, type RecordedSteerTemplateV1 } from './recordedSteer';

/** The desktop source list and type, re-exported so the Ask cards reach the CLI turn only through this module. */
export { desktopCliProviderSourcesV1, type DesktopCliSourceV1 };

/** Web Ask-a-model source ids (`recordedBrowserProviderTurn.ts`): this prefix plus the provider. No desktop CLI id has it. */
export const RECORDED_WEB_SOURCE_PREFIX_V1 = 'web-' as const;

/** The `ai.run` / `ai.cancel` pair a turn uses: the desktop shell's, or the web adapter of the same shape. */
export type RecordedAskAiV1 = Pick<PlatformAiSection, 'run' | 'cancel'>;

/** One answer turn and one repair turn. */
export const RECORDED_COMPILE_MAX_TURNS_V1 = 2;

/** What the arming card mints with `mintDesktopCliProviderGrantV1` from the person's click. */
export function recordedCompileGrantDescriptorV1(input: Readonly<{ runId: string; documentId: string; source: DesktopCliSourceV1 }>): DesktopCliProviderGrantDescriptorV1 {
  return Object.freeze({
    version: DESKTOP_CLI_PROVIDER_GRANT_V1, runId: input.runId, documentId: input.documentId,
    sourceId: input.source.id, billing: input.source.billing, maxTurns: RECORDED_COMPILE_MAX_TURNS_V1,
  });
}

/**
 * Compile grants and what each one's click showed: the picture's byte digest, or null for text only. Only a grant
 * minted here pays for a compile, so a grant armed for anything else (an Ask turn) never does.
 */
const compileGrants = new WeakMap<object, Readonly<{ imageBytesDigest: string | null }>>();

/**
 * Mints the compile grant from the person's click on the arming card (null outside a live click). `imageBytesDigest`
 * is the picture the card showed, or null when the person left "include one marked-up picture" unticked.
 */
export function mintRecordedCompileGrantV1(input: Readonly<{ runId: string; documentId: string; source: DesktopCliSourceV1; imageBytesDigest: string | null }>): object | null {
  const grant = mintDesktopCliProviderGrantV1({ descriptor: recordedCompileGrantDescriptorV1(input) });
  if (grant) compileGrants.set(grant, Object.freeze({ imageBytesDigest: input.imageBytesDigest }));
  return grant;
}

const JPEG_SOI = (bytes: Uint8Array): boolean => bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;

/** The recipient line on the card: a local model never leaves the Mac; a CLI uses the person's own sign-in. */
export function recordedCompileRecipientCopyV1(source: DesktopCliSourceV1): string {
  // A web source's label already names the recipient and the person's own key.
  if (source.id.startsWith(RECORDED_WEB_SOURCE_PREFIX_V1)) return source.label;
  return source.billing === 'free'
    ? `${source.label}: stays on this Mac`
    : `${source.label}: sent with your own sign-in`;
}

export interface RecordedModelCompileInputV1 {
  readonly automation: RecordedAutomationV1;
  readonly packet: RecordedCompilePacketV1;
  readonly grant: object | null;
  readonly source: DesktopCliSourceV1;
  /** `getPlatformHost().ai` on the desktop, `recordedWebAiV1()` on the web (the person's own stored key); null when neither. */
  readonly ai: RecordedAskAiV1 | null;
  /** The run and document the grant was minted for. */
  readonly runId: string;
  readonly documentId: string;
  /** True only from the person's "include one marked-up picture" tick. */
  readonly includeImage: boolean;
  readonly image?: Readonly<{ jpeg: Uint8Array; pixelDigest: string }> | null;
  readonly model?: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export type RecordedModelCompileRefusalV1 =
  | 'nothing-to-decide' | 'too-few-candidates' | 'stale-packet' | 'image-mismatch' | 'too-large'
  | 'provider-unavailable' | 'consent-required';

export type RecordedModelCompileResultV1 =
  | Readonly<{ status: 'cached' | 'answered'; turns: number; cacheKey: string; answer: CompileAnswerV1; constraints: readonly RecordedConstraintV1[] }>
  | Readonly<{ status: 'refused'; turns: 0; reason: RecordedModelCompileRefusalV1 }>
  /** Undecided steps keep their `literal` binding. */
  | Readonly<{ status: 'gave-up'; turns: number; reason: 'invalid-response' | 'provider-request-failed' | 'timeout' | 'cancelled' | 'grant-exhausted' }>;

// --- The strict answer parser -----------------------------------------------------------------------


function hasOnlyKeys(value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean {
  const keys = Object.keys(value);
  return required.every((key) => keys.includes(key)) && keys.every((key) => required.includes(key) || optional.includes(key));
}

const isIndex = (value: unknown, count: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < count;

// eslint-disable-next-line no-control-regex -- control characters are what is refused.
const CONTROL = /[\u0000-\u001f\u007f]/u;
/** A model-written description: letters, digits, spaces and plain punctuation only (no markup, no format characters). */
const PLAIN_SAY = /^[\p{L}\p{N} .,:;'()%+\-/]+$/u;

interface ParsedAnswerV1 { readonly answer: CompileAnswerV1; readonly constraints: readonly RecordedConstraintV1[] }

/**
 * Null unless the reply is exactly `{answers:[{stepId, choice, noun?, say?}], constraints?}` over the packet's own
 * undecided steps. Constraint entries that do not fit their phrase's templates are dropped (that phrase stays
 * unmapped); they never fail the answers.
 */
export function parseRecordedCompileAnswerV1(value: unknown, packet: RecordedCompilePacketV1, automation: RecordedAutomationV1): ParsedAnswerV1 | null {
  if (!isPlainRecord(value) || !hasOnlyKeys(value, ['answers'], ['constraints']) || !Array.isArray(value.answers)) return null;
  const undecided = new Map(packet.steps.filter((ref) => ref.status === 'needs-decision').map((ref) => [ref.packetId, ref]));
  if (value.answers.length > undecided.size) return null;
  const stepById = new Map(automation.steps.map((step) => [step.id, step]));
  const seen = new Set<string>();
  const answers: { stepId: string; choice: number; noun?: string; say?: string }[] = [];
  for (const entry of value.answers as unknown[]) {
    if (!isPlainRecord(entry) || !hasOnlyKeys(entry, ['stepId', 'choice'], ['noun', 'say'])) return null;
    const ref = typeof entry.stepId === 'string' ? undecided.get(entry.stepId) : undefined;
    if (!ref || seen.has(ref.packetId) || !isIndex(entry.choice, ref.candidates)) return null;
    seen.add(ref.packetId);
    const candidate = stepById.get(ref.stepId)?.candidates?.[entry.choice];
    if (!candidate) return null;
    if (entry.noun !== undefined) {
      const isFind = candidate.kind === 'role' && 'kind' in candidate.where && candidate.where.kind === 'find';
      if (!isFind || typeof entry.noun !== 'string' || !RECORDED_NOUN_PATTERN.test(entry.noun)
        || entry.noun.trim().split(/\s+/u).length > RECORDED_AUTOMATION_LIMITS.maxNounWords) return null;
    }
    if (entry.say !== undefined && (typeof entry.say !== 'string' || entry.say.trim().length === 0
      || entry.say.length > RECORDED_AUTOMATION_LIMITS.maxAnswerSayChars || CONTROL.test(entry.say) || !PLAIN_SAY.test(entry.say))) return null;
    answers.push({
      stepId: ref.stepId, choice: entry.choice,
      ...(entry.noun !== undefined ? { noun: entry.noun as string } : {}),
      ...(entry.say !== undefined ? { say: (entry.say as string).trim() } : {}),
    });
  }
  if (value.constraints !== undefined && !Array.isArray(value.constraints)) return null;
  const picked: { phraseIndex: number; template: number; values: Record<string, number> }[] = [];
  const constraints: RecordedConstraintV1[] = [];
  for (const entry of (value.constraints ?? []) as unknown[]) {
    const mapped = constraintFromEntry(entry, packet, automation);
    if (!mapped || picked.some((item) => item.phraseIndex === mapped.entry.phraseIndex)) continue;
    if (constraints.length + mapped.constraints.length > RECORDED_AUTOMATION_LIMITS.maxConstraints) continue;
    picked.push(mapped.entry);
    constraints.push(...mapped.constraints);
  }
  return { answer: { answers, ...(picked.length > 0 ? { constraints: picked } : {}) }, constraints };
}

function constraintFromEntry(entry: unknown, packet: RecordedCompilePacketV1, automation: RecordedAutomationV1):
  { entry: { phraseIndex: number; template: number; values: Record<string, number> }; constraints: readonly RecordedConstraintV1[] } | null {
  if (!isPlainRecord(entry) || !hasOnlyKeys(entry, ['phraseIndex', 'template', 'values']) || !isPlainRecord(entry.values)) return null;
  if (!isIndex(entry.phraseIndex, packet.unmapped.length)) return null;
  const phrase = packet.unmapped[entry.phraseIndex]!;
  if (!isIndex(entry.template, phrase.templates.length)) return null;
  const template = phrase.templates[entry.template]!;
  const fields = RECORDED_STEER_TEMPLATE_FIELDS_V1[template];
  const values: Record<string, number> = {};
  if (!hasOnlyKeys(entry.values, Object.keys(fields))) return null;
  for (const [name, field] of Object.entries(fields)) {
    const raw = entry.values[name];
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < field.min || raw > field.max || (field.integer && !Number.isSafeInteger(raw))) return null;
    values[name] = raw;
  }
  const built = recordedConstraintsFromTemplateV1(template, values, automation.steps);
  if (!built || built.length === 0) return null;
  // The closed union's own validator decides; a constraint it refuses stays unmapped.
  const { compiled: _compiled, ...bare } = automation;
  const check = parseStoredRecordedAutomationV1({ ...bare, constraints: built });
  if (!check.ok) return null;
  return { entry: { phraseIndex: entry.phraseIndex, template: entry.template, values }, constraints: check.automation.constraints };
}

// --- The turn ---------------------------------------------------------------------------------------

function mintRunId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const REPAIR = 'Your previous reply was not valid. Reply again with exactly one JSON object in the shape above: only the needs-decision step ids, a choice inside each cand list, no other keys.';

/**
 * Asks the person's chosen model to decide the recording's undecided steps, once. Refuses before any call unless
 * every undecided step has at least two candidates, the packet matches the automation, and the image (if any) is
 * the one the packet's legend describes. Never sends more than one image part.
 */
export async function compileUndecidedStepsWithModelV1(input: RecordedModelCompileInputV1): Promise<RecordedModelCompileResultV1> {
  const { automation, packet } = input;
  // The packet is sent as packed: the prefix is the constant and the key still describes the text and picture.
  if (packet.prefix !== RECORDED_COMPILE_PREFIX_V1 || packet.prefixVersion !== RECORDED_COMPILE_PREFIX_VERSION_V1
    || packet.cacheKey !== await recordedCompileCacheKeyV1(packet.body, packet.steer, packet.imageDigest, packet.imageBytesDigest)) {
    return { status: 'refused', turns: 0, reason: 'stale-packet' };
  }
  // The packet must still describe these exact steps (ids, status, binding, candidates in order) before anything is
  // reused or sent: a choice index is only meaningful against the candidates it was packed with.
  if (!await packetMatchesStepsV1(packet, automation.steps)) return { status: 'refused', turns: 0, reason: 'stale-packet' };
  const stored = automation.compiled;
  if (stored?.cacheKey === packet.cacheKey && stored.answer) {
    // A stored answer is data, not trusted: it passes the same strict parser as a fresh reply, or is not used.
    const replay = parseRecordedCompileAnswerV1(storedAnswerAsReplyV1(stored.answer, packet), packet, automation);
    if (replay) return { status: 'cached', turns: 0, cacheKey: packet.cacheKey, answer: replay.answer, constraints: replay.constraints };
  }
  const undecided = packet.steps.filter((ref) => ref.status === 'needs-decision');
  if (undecided.some((ref) => ref.candidates < 2)) return { status: 'refused', turns: 0, reason: 'too-few-candidates' };
  if (undecided.length === 0 && packet.unmapped.length === 0) return { status: 'refused', turns: 0, reason: 'nothing-to-decide' };

  const images: Uint8Array[] = [];
  if (input.includeImage === true) {
    const image = input.image;
    if (!image || packet.imageDigest === null || packet.imageBytesDigest === null || image.pixelDigest !== packet.imageDigest
      || image.jpeg.length === 0 || image.jpeg.length > RECORDED_ANNOTATED_IMAGE_LIMITS.maxBytes || !JPEG_SOI(image.jpeg)
      || await sha256Bytes(image.jpeg) !== packet.imageBytesDigest) return { status: 'refused', turns: 0, reason: 'image-mismatch' };
    images.push(image.jpeg);
  } else if (packet.imageDigest !== null) {
    // The body's legend would describe a picture that is not sent.
    return { status: 'refused', turns: 0, reason: 'image-mismatch' };
  }
  if (images.length > 1) return { status: 'refused', turns: 0, reason: 'image-mismatch' };

  const prompt = recordedCompilePromptV1(packet);
  const repairPrompt = prompt + '\n\n' + REPAIR;
  if (repairPrompt.length > DESKTOP_CLI_PROVIDER_MAX_PROMPT_LENGTH_V1) return { status: 'refused', turns: 0, reason: 'too-large' };
  const { ai } = input;
  if (ai === null) return { status: 'refused', turns: 0, reason: 'provider-unavailable' };
  // Only a compile grant, unspent, whose click showed exactly this picture (or none) pays for this compile.
  const binding = input.grant ? compileGrants.get(input.grant) : undefined;
  if (!binding || binding.imageBytesDigest !== (images.length > 0 ? packet.imageBytesDigest : null)
    || desktopCliProviderGrantRemainingV1(input.grant) !== RECORDED_COMPILE_MAX_TURNS_V1) return { status: 'refused', turns: 0, reason: 'consent-required' };

  const timeoutMs = Number.isFinite(input.timeoutMs)
    ? Math.max(1000, Math.min(DESKTOP_CLI_PROVIDER_TIMEOUT_MS_V1, Math.round(input.timeoutMs!)))
    : DESKTOP_CLI_PROVIDER_TIMEOUT_MS_V1;
  let turns = 0;
  for (let attempt = 0; attempt < RECORDED_COMPILE_MAX_TURNS_V1; attempt += 1) {
    if (input.signal?.aborted) return { status: 'gave-up', turns, reason: 'cancelled' };
    // The turn is spent here, before anything is sent, and never given back.
    const consumed = consumeDesktopCliProviderGrantV1(input.grant, { runId: input.runId, documentId: input.documentId, source: input.source });
    if (!consumed.ok) {
      return turns === 0
        ? { status: 'refused', turns: 0, reason: 'consent-required' }
        : { status: 'gave-up', turns, reason: 'grant-exhausted' };
    }
    turns += 1;
    const runId = mintRunId();
    const onAbort = () => { void ai.cancel({ runId }).catch(() => undefined); };
    input.signal?.addEventListener('abort', onAbort, { once: true });
    let text: string;
    try {
      const reply = await ai.run({
        runId, id: input.source.id, prompt: attempt === 0 ? prompt : repairPrompt, timeoutMs,
        ...(input.model !== undefined ? { model: input.model } : {}),
        ...(images.length > 0 ? { images: [images[0]!] } : {}),
      }).catch(() => ({ ok: false as const, code: 'failed' as const }));
      if (input.signal?.aborted) return { status: 'gave-up', turns, reason: 'cancelled' };
      if (!reply.ok) {
        return { status: 'gave-up', turns, reason: reply.code === 'timeout' ? 'timeout' : reply.code === 'cancelled' ? 'cancelled' : 'provider-request-failed' };
      }
      text = reply.value.text;
    } finally {
      input.signal?.removeEventListener('abort', onAbort);
    }
    const parsed = parseRecordedCompileAnswerV1(desktopCliReplyObjectV1(text), packet, automation);
    if (parsed) return { status: 'answered', turns, cacheKey: packet.cacheKey, answer: parsed.answer, constraints: parsed.constraints };
  }
  return { status: 'gave-up', turns, reason: 'invalid-response' };
}

/** True when the packet's local step list still matches `steps` one for one (id, status, candidate count, digest). */
async function packetMatchesStepsV1(packet: RecordedCompilePacketV1, steps: readonly RecordedStepV1[]): Promise<boolean> {
  if (!Array.isArray(packet.steps) || packet.steps.length !== steps.length) return false;
  const shapeMatches = packet.steps.every((ref, index) => {
    const step = steps[index]!;
    return ref.stepId === step.id && ref.status === step.status
      && ref.candidates === (step.status === 'needs-decision' ? (step.candidates ?? []).length : 0);
  });
  if (!shapeMatches) return false;
  const packed = recordedCompilePackedStepDigestsV1(packet);
  if (packed === null || packed.length !== steps.length) return false;
  const digests = await Promise.all(steps.map(recordedCompileStepDigestV1));
  return packed.every((digest, index) => digest === digests[index]);
}

/** A stored answer in the reply's own shape (packet step ids), so the strict reply parser can judge it. */
function storedAnswerAsReplyV1(answer: CompileAnswerV1, packet: RecordedCompilePacketV1): unknown {
  if (!isPlainRecord(answer) || !Array.isArray(answer.answers)) return null;
  const packetIdOf = new Map(packet.steps.map((ref) => [ref.stepId, ref.packetId]));
  const answers = answer.answers.map((entry) => (isPlainRecord(entry)
    ? { ...entry, stepId: typeof entry.stepId === 'string' ? packetIdOf.get(entry.stepId) ?? null : null }
    : entry));
  return { answers, ...(answer.constraints !== undefined ? { constraints: answer.constraints } : {}) };
}

// --- Applying an answer -----------------------------------------------------------------------------

function chosenBinding(candidate: RecordedBindingV1, noun: string | undefined): RecordedBindingV1 {
  // Deep-clone so step.binding never aliases step.candidates[i] (canonicalStableJson rejects aliases).
  const binding = structuredClone(candidate);
  if (noun === undefined || binding.kind !== 'role' || !('kind' in binding.where) || binding.where.kind !== 'find') return binding;
  return { kind: 'role', where: { ...binding.where, noun } };
}

/**
 * The steps with each answered step bound to its chosen candidate and marked decided. Steps without an answer are
 * returned unchanged (their binding stays `literal` until the person picks one).
 */
export function applyRecordedCompileAnswerV1(steps: readonly RecordedStepV1[], answer: CompileAnswerV1): RecordedStepV1[] {
  const byStep = new Map(answer.answers.map((entry) => [entry.stepId, entry]));
  return steps.map((step) => {
    const entry = byStep.get(step.id);
    const candidate = entry && step.status === 'needs-decision' ? step.candidates?.[entry.choice] : undefined;
    if (!entry || !candidate) return step;
    return { ...step, binding: chosenBinding(candidate, entry.noun), status: 'decided', ...(entry.say !== undefined ? { say: entry.say } : {}) } as RecordedStepV1;
  });
}

// --- Asking a model to understand steering phrases ---------------------------------------------------

/** What each steering rule means, for the model. Rule names are the closed `RECORDED_STEER_TEMPLATES` list. */
const STEER_RULE_MEANING: Readonly<Record<RecordedSteerTemplateV1, string>> = Object.freeze({
  'skip-people': 'skip photos that show a person',
  'one-product-only': 'skip photos with more than one product',
  'keep-logo': 'keep logos untouched',
  frame: 'fit the product into a width x height canvas with a margin (fraction of the side)',
  'never-enlarge': 'never make a photo larger than it is',
  'match-brightness': 'match brightness across the photos',
  'text-under-product': 'put the added text under the product',
  'white-background': 'make the background white',
});

/**
 * The phrases a steering ask carries: at most `RECORDED_AUTOMATION_LIMITS.maxConstraints`, in order. The one place
 * the cut is made; the card's "Show the exact text" and the ask itself both build their text from this.
 */
export function recordedSteerAskPhrasesV1(phrases: readonly string[]): readonly string[] {
  return phrases.slice(0, RECORDED_AUTOMATION_LIMITS.maxConstraints);
}

/**
 * The whole request for a steering ask: the not-understood phrases and the rule list, nothing else (no steps, no
 * picture, no file names). This exact string is what the card shows and what is sent.
 */
export function recordedSteerAskPromptV1(phrases: readonly string[]): string {
  const rules = RECORDED_STEER_TEMPLATES.map((name) => {
    const fields = Object.entries(RECORDED_STEER_TEMPLATE_FIELDS_V1[name])
      .map(([field, range]) => `${field}: ${range.integer ? 'int ' : ''}${range.min}..${range.max}`);
    return `- ${name}: ${STEER_RULE_MEANING[name]}; values {${fields.join(', ')}}`;
  });
  return [
    'A person described how a photo edit should be repeated. These phrases were not understood on the device.',
    'Map each phrase to at most one rule from the list, only when the phrase clearly asks for it. Skip a phrase that fits no rule.',
    'Reply with exactly one JSON object: {"mappings":[{"phraseIndex":0,"template":"<rule name>","values":{}}]}. No other keys.',
    '',
    'Rules:',
    ...rules,
    '',
    'Phrases:',
    ...phrases.map((phrase, index) => `${index}: ${JSON.stringify(phrase)}`),
  ].join('\n');
}

/** One model-proposed mapping: shown as a chip; it changes nothing until the person keeps it. */
export interface RecordedSteerModelChipV1 {
  readonly phraseIndex: number;
  readonly phrase: string;
  readonly template: RecordedSteerTemplateV1;
  readonly values: Readonly<Record<string, number>>;
  readonly constraints: readonly RecordedConstraintV1[];
}

/** Null unless the reply is `{mappings:[...]}`; entries that do not fit a rule are dropped (that phrase stays not understood). */
export function parseRecordedSteerMappingV1(value: unknown, phrases: readonly string[], automation: RecordedAutomationV1): RecordedSteerModelChipV1[] | null {
  if (!isPlainRecord(value) || !hasOnlyKeys(value, ['mappings']) || !Array.isArray(value.mappings)) return null;
  const chips: RecordedSteerModelChipV1[] = [];
  for (const entry of value.mappings as unknown[]) {
    if (!isPlainRecord(entry) || !hasOnlyKeys(entry, ['phraseIndex', 'template', 'values']) || !isPlainRecord(entry.values)) continue;
    if (!isIndex(entry.phraseIndex, phrases.length) || chips.some((chip) => chip.phraseIndex === entry.phraseIndex)) continue;
    const template = RECORDED_STEER_TEMPLATES.find((name) => name === entry.template);
    if (!template) continue;
    const mapped = constraintFromEntry(
      { phraseIndex: 0, template: 0, values: entry.values },
      { unmapped: [{ text: phrases[entry.phraseIndex]!, templates: [template] }] } as unknown as RecordedCompilePacketV1,
      automation,
    );
    if (!mapped) continue;
    chips.push(Object.freeze({ phraseIndex: entry.phraseIndex, phrase: phrases[entry.phraseIndex]!, template, values: mapped.entry.values, constraints: mapped.constraints }));
  }
  return chips;
}

/** Steering-ask grants. Only a grant minted here pays for a steering ask, and it never pays for a compile. */
const steerGrants = new WeakSet<object>();

/** Mints the steering-ask grant from the person's click on Send (null outside a live click). Text only, 2 turns. */
export function mintRecordedSteerGrantV1(input: Readonly<{ runId: string; documentId: string; source: DesktopCliSourceV1 }>): object | null {
  const grant = mintDesktopCliProviderGrantV1({ descriptor: recordedCompileGrantDescriptorV1(input) });
  if (grant) steerGrants.add(grant);
  return grant;
}

export type RecordedSteerAskResultV1 =
  | Readonly<{ status: 'answered'; turns: number; chips: readonly RecordedSteerModelChipV1[] }>
  | Readonly<{ status: 'refused'; turns: 0; reason: 'nothing-to-ask' | 'too-large' | 'provider-unavailable' | 'consent-required' }>
  | Readonly<{ status: 'gave-up'; turns: number; reason: 'invalid-response' | 'provider-request-failed' | 'timeout' | 'cancelled' | 'grant-exhausted' }>;

/** Asks once (plus one repair) what the not-understood phrases mean. Never sends a picture or any step. */
export async function askModelToUnderstandSteerV1(input: Readonly<{
  automation: RecordedAutomationV1;
  phrases: readonly string[];
  grant: object | null;
  source: DesktopCliSourceV1;
  ai: RecordedAskAiV1 | null;
  runId: string;
  documentId: string;
  model?: string;
  signal?: AbortSignal;
}>): Promise<RecordedSteerAskResultV1> {
  const phrases = recordedSteerAskPhrasesV1(input.phrases);
  if (phrases.length === 0) return { status: 'refused', turns: 0, reason: 'nothing-to-ask' };
  const prompt = recordedSteerAskPromptV1(phrases);
  const repairPrompt = prompt + '\n\nYour previous reply was not valid. Reply again with exactly one JSON object in the shape above.';
  if (repairPrompt.length > DESKTOP_CLI_PROVIDER_MAX_PROMPT_LENGTH_V1) return { status: 'refused', turns: 0, reason: 'too-large' };
  const { ai } = input;
  if (ai === null) return { status: 'refused', turns: 0, reason: 'provider-unavailable' };
  if (!input.grant || !steerGrants.has(input.grant) || desktopCliProviderGrantRemainingV1(input.grant) !== RECORDED_COMPILE_MAX_TURNS_V1) {
    return { status: 'refused', turns: 0, reason: 'consent-required' };
  }
  let turns = 0;
  for (let attempt = 0; attempt < RECORDED_COMPILE_MAX_TURNS_V1; attempt += 1) {
    if (input.signal?.aborted) return { status: 'gave-up', turns, reason: 'cancelled' };
    // Spent before anything is sent, never given back.
    const consumed = consumeDesktopCliProviderGrantV1(input.grant, { runId: input.runId, documentId: input.documentId, source: input.source });
    if (!consumed.ok) return { status: 'gave-up', turns, reason: 'grant-exhausted' };
    turns += 1;
    const runId = mintRunId();
    const onAbort = () => { void ai.cancel({ runId }).catch(() => undefined); };
    input.signal?.addEventListener('abort', onAbort, { once: true });
    let text: string;
    try {
      const reply = await ai.run({
        runId, id: input.source.id, prompt: attempt === 0 ? prompt : repairPrompt, timeoutMs: DESKTOP_CLI_PROVIDER_TIMEOUT_MS_V1,
        ...(input.model !== undefined ? { model: input.model } : {}),
      }).catch(() => ({ ok: false as const, code: 'failed' as const }));
      if (input.signal?.aborted) return { status: 'gave-up', turns, reason: 'cancelled' };
      if (!reply.ok) return { status: 'gave-up', turns, reason: reply.code === 'timeout' ? 'timeout' : reply.code === 'cancelled' ? 'cancelled' : 'provider-request-failed' };
      text = reply.value.text;
    } finally {
      input.signal?.removeEventListener('abort', onAbort);
    }
    const chips = parseRecordedSteerMappingV1(desktopCliReplyObjectV1(text), phrases, input.automation);
    if (chips) return { status: 'answered', turns, chips };
  }
  return { status: 'gave-up', turns, reason: 'invalid-response' };
}
