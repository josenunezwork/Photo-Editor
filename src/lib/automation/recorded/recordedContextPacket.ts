/**
 * The compile packet (draft ADR rec-automate, decisions 6 and 14): what the one
 * consented compile turn may send about a recording, built on device and pure.
 *
 * Shape: a static prefix (`RECORDED_COMPILE_PREFIX_V1`, byte-identical on every
 * call so a provider's prompt cache applies), a per-recording body, and the
 * steering section. All three are canonical JSON-ish text with sorted keys and
 * numbers rounded to 3 decimals, so identical inputs give identical bytes and
 * the same `cacheKey`.
 *
 * What the body may carry: canvas size, the ≤ 12-layer summary under opaque
 * handles (`L1..Ln`, from `recordedStepContext.ts`, which never reads a layer
 * name), the roles present as box fractions, backdrop/person/brand-corner facts,
 * and per step its plain description, producer, a numeric literal summary and
 * either its binding (decided) or its numbered candidates (needs a decision).
 * Step ids are renumbered `s1..sn` so no local id leaves; strings inside literals
 * survive only under enum keys (`STRING_KEYS`) and object keys only when they are
 * plain identifiers, which keeps layer names and fonts out; quoted words in a
 * step's description (the typed text of a text step) are replaced too. The body never truncates: over the cap is `too-large`.
 */

import { sha256Text } from '@/lib/automation/core/digest';
import { ROLE_PROGRAM_LIMITS } from '@/lib/automation/generalImage/roleProgramTypes';
import { RECORDED_AUTOMATION_LIMITS, type RecordedConstraintV1, type RecordedStepV1 } from './recordedAutomationTypes';
import type { RecordedStepContextsV1 } from './recordedGeneralize';
import {
  matchTextUnderProductV1,
  matchWhiteBackgroundV1,
  parseRecordedSteerV1,
  RECORDED_STEER_TEMPLATES,
  type RecordedSteerTemplateV1,
} from './recordedSteer';
import type { RecordedCanvasBoxV1, RecordedStepContextV1 } from './recordedStepContext';

/** Any edit to the prefix text is a new version (its digest is pinned by the test). */
export const RECORDED_COMPILE_PREFIX_VERSION_V1 = 'recorded-compile-prefix-v1' as const;

export const RECORDED_COMPILE_PACKET_LIMITS = Object.freeze({
  maxPrefixChars: 4_400,
  maxBodyChars: 6_000,
  /** Steering text (≤ 500) plus its typed constraints and numbered template choices. */
  maxSteerSectionChars: 2_500,
  /** The desktop shell's prompt cap (ADR 0267). */
  maxPromptChars: 24_576,
});

export const RECORDED_COMPILE_PREFIX_V1 = [
  'You help turn a recorded photo edit into an automation that repeats it on other photos.',
  'A person recorded steps on one photo. Some steps can find their place on another photo in more than one way; for each such step you pick ONE of its numbered candidates. You cannot add, remove, reorder or change steps, values or commands.',
  '',
  'RECORDING fields (a missing field means its default): canvas {w,h} px. layers: [{h:handle L1=bottom,t:type,vis (default true),op:opacity (default 1),blend (default normal),box (default whole canvas)}]. roles: [{r:role,n:instances (default 1),box,area,conf (default 1)}]. scene {backdrop:separable|uncertain|none,person,marks:brand-mark corners}. steps: [{id,status:needs-decision|cannot-repeat (default decided),say:plain description,bind:the decided binding (default literal); needs-decision steps also carry kind:role-layer|reframe|document,lit:numeric summary of the recorded values,sel:{box,area,iou,inv,inst} the selection when recorded,cand:[candidate bindings, choice 0..n-1]}]. image (only when a marked-up picture is attached): {legend}.',
  'box = [x0,y0,x1,y1] as fractions of the canvas (0..1). iou = overlap of the selection with each role; inv = with everything except the role; inst = best overlap with one single part of the role.',
  'Roles: subject (the main product), backdrop, cast-shadow, contact-shadow, interior-holes, hardware, corner-marks, margin-text, floor, wall, glass-pane, person, learned-brand-marks, brand-mark-slot, full-frame.',
  '',
  'Binding kinds (how a step finds its place on the next photo):',
  '- role {where}: the region of a role, or {kind:find,noun,count} = an object named by a short noun, found on each photo.',
  '- relative-box {of,x0,y0,x1,y1}: a box as fractions of the canvas or of a role box (may go slightly outside, -0.5..1.5).',
  '- anchor {of,anchor,offsetX,offsetY,size}: placed at a corner/edge/centre of the canvas or a role box.',
  '- frame {frame}: the canvas reframed around the subject. literal: the same values and place as recorded.',
  '',
  'GUIDANCE (optional): the person\'s own words. mapped = typed rules already understood. unmapped = phrases not understood, each with numbered template choices and their value ranges. You may map an unmapped phrase to one of ITS choices, with values inside the ranges, or leave it out.',
  '',
  'Pick by meaning: if the selection overlaps a role well (iou >= 0.6) prefer that role; text near a product usually follows the product; a mark in a canvas corner usually stays at that corner. If no candidate is clearly right, pick the one that is safest to repeat.',
  '',
  'Reply with exactly one JSON object and nothing else (no prose, no code fence):',
  '{"answers":[{"stepId":"s2","choice":0}],"constraints":[{"phraseIndex":0,"template":0,"values":{}}]}',
  'answers: one entry per needs-decision step, choice = index into its cand list. Optional per answer: "noun" (only when the chosen candidate is a find query; lower-case letters, spaces and hyphens, 1-3 words) and "say" (a better plain description, at most 80 characters). constraints is optional: phraseIndex = index in unmapped, template = index in that phrase\'s choices, values = only that template\'s fields. No other keys anywhere.',
  '',
  'Example 1. steps: s1 needs-decision say "Brighten the selection", sel.iou {subject:0.91}, cand [{kind:role,where:{role:subject}},{kind:relative-box,of:canvas,...}] answer: {"answers":[{"stepId":"s1","choice":0,"say":"Brighten the product"}]}',
  'Example 2. s3 needs-decision say "Darken the selection", sel.inst {subject:0.88}, roles subject n=2, cand [{kind:role,where:{role:subject,selection:all}},{kind:role,where:{kind:find,noun:"bottle",count:one}}] answer: {"answers":[{"stepId":"s3","choice":1,"noun":"left bottle"}]}',
  'Example 3. s2 needs-decision say "Add text", cand [{kind:anchor,of:canvas,anchor:bottom-right,...},{kind:anchor,of:{role:subject},anchor:bottom,...}]; unmapped [{text:"make every photo 1500 px square",choices:[{n:0,template:frame,values:{width:"int 16..16384",height:"int 16..16384",margin:"0..0.45"}}]}] answer: {"answers":[{"stepId":"s2","choice":1}],"constraints":[{"phraseIndex":0,"template":0,"values":{"width":1500,"height":1500,"margin":0.08}}]}',
].join('\n');

// --- Canonical text ---------------------------------------------------------------------------------

const round3 = (value: number): number => Math.round(value * 1000) / 1000 + 0;

/** Sorted keys, numbers to 3 decimals, `undefined` and `null` members dropped. Throws on a non-finite number. */
export function recordedCanonicalTextV1(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('non-finite number');
    return JSON.stringify(round3(value));
  }
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(recordedCanonicalTextV1).join(',') + ']';
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort()
      .filter((key) => record[key] !== undefined && record[key] !== null)
      .map((key) => JSON.stringify(key) + ':' + recordedCanonicalTextV1(record[key]))
      .join(',') + '}';
  }
  throw new Error('not plain data');
}

// --- Literal summaries ------------------------------------------------------------------------------

/**
 * Strings are kept only under these keys and only when they look like an enum value. Everything a person
 * typed (text content, layer or font names, intents) sits under other keys and is dropped here.
 */
const STRING_KEYS: ReadonlySet<string> = new Set(['kind', 'type', 'blend', 'blendMode', 'mode', 'align', 'anchor', 'role', 'channel', 'shape', 'op', 'selection', 'count']);
const ENUM_STRING = /^[a-z][a-z0-9-]{0,31}$/;
const IDENTIFIER_KEY = /^[A-Za-z][A-Za-z0-9]{0,31}$/;
/** Quoted words in a description (`Add text "…"`) are what the person typed; they never leave. Typed text may hold quote marks itself, so everything from the first quote mark on is dropped. */
const QUOTED = /["\u201c\u201d\u201e\u2033][\s\S]*$/u;
const withoutQuotedText = (say: string): string => say.replace(QUOTED, '"…"');
/** `where` is dropped too: the step's binding or candidates say where. */
const DROPPED_KEYS: ReadonlySet<string> = new Set(['id', 'intent', 'name', 'content', 'label', 'title', 'where']);

function summarize(value: unknown, key: string, depth: number): unknown {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return STRING_KEYS.has(key) && ENUM_STRING.test(value) ? value : undefined;
  if (depth >= 4 || value === null || typeof value !== 'object') return undefined;
  if (Array.isArray(value)) {
    const items = value.slice(0, 8).map((item) => summarize(item, key, depth + 1)).filter((item) => item !== undefined);
    return items.length > 0 ? items : undefined;
  }
  const out: Record<string, unknown> = {};
  for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) {
    // A key is text too: only code-style identifiers survive, never a name typed as a key.
    if (DROPPED_KEYS.has(childKey) || !IDENTIFIER_KEY.test(childKey)) continue;
    const kept = summarize(child, childKey, depth + 1);
    if (kept !== undefined && !(typeof kept === 'object' && kept !== null && !Array.isArray(kept) && Object.keys(kept).length === 0)) out[childKey] = kept;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The recorded values as numbers and enum words only. */
export function summarizeRecordedLiteralV1(step: RecordedStepV1): unknown {
  return summarize(step.literal, '', 0);
}

/**
 * Bindings are sent whole: they are closed, validated data (rec-model's validator), and their only free word is
 * a find noun that already matches `RECORDED_NOUN_PATTERN`.
 */
const bindingText = (binding: RecordedStepV1['binding']): unknown => binding;

// --- Context summaries ------------------------------------------------------------------------------

const boxArray = (box: RecordedCanvasBoxV1): number[] => [box.x0, box.y0, box.x1, box.y1];
const isWhole = (box: RecordedCanvasBoxV1): boolean => box.x0 === 0 && box.y0 === 0 && box.x1 === 1 && box.y1 === 1;

function significant(record: Readonly<Record<string, number | undefined>>): Record<string, number> | undefined {
  const kept = Object.entries(record).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] >= 0.05);
  return kept.length > 0 ? Object.fromEntries(kept) : undefined;
}

function selectionText(context: RecordedStepContextV1 | undefined): unknown {
  const selection = context?.selection;
  if (!selection) return undefined;
  const iou = significant(selection.iou);
  const inst = significant(selection.instanceIou);
  return {
    box: boxArray(selection.bbox), area: selection.area,
    iou, inv: significant(selection.inverseIou),
    // One part per role makes the instance overlap repeat the role overlap.
    inst: inst && recordedCanonicalTextV1(inst) !== recordedCanonicalTextV1(iou ?? {}) ? inst : undefined,
  };
}

function contextOf(step: RecordedStepV1, contexts: RecordedStepContextsV1): RecordedStepContextV1 | undefined {
  return contexts.get(step.from.historyIndex);
}

// --- Steering ---------------------------------------------------------------------------------------

interface TemplateField { readonly min: number; readonly max: number; readonly integer: boolean }

/** The value ranges a model may fill per template; templates without fields take `values: {}`. */
export const RECORDED_STEER_TEMPLATE_FIELDS_V1: Readonly<Record<RecordedSteerTemplateV1, Readonly<Record<string, TemplateField>>>> = Object.freeze({
  'skip-people': {},
  'one-product-only': {},
  'keep-logo': {},
  frame: {
    width: { min: 16, max: ROLE_PROGRAM_LIMITS.maxDimension, integer: true },
    height: { min: 16, max: ROLE_PROGRAM_LIMITS.maxDimension, integer: true },
    margin: { min: ROLE_PROGRAM_LIMITS.minMargin, max: ROLE_PROGRAM_LIMITS.maxMargin, integer: false },
  },
  'never-enlarge': {},
  'match-brightness': {},
  'text-under-product': {},
  'white-background': {},
});

const fieldText = (field: TemplateField): string => `${field.integer ? 'int ' : ''}${field.min}..${field.max}`;

/**
 * Typed constraints for one template with values already range-checked by the caller, or null.
 * Step-bound templates reuse rec-generalize's own matchers on their canonical phrase, so a model-picked
 * template lands exactly as the on-device parser would have mapped it.
 */
export function recordedConstraintsFromTemplateV1(
  template: RecordedSteerTemplateV1,
  values: Readonly<Record<string, number>>,
  steps: readonly RecordedStepV1[],
): readonly RecordedConstraintV1[] | null {
  switch (template) {
    case 'skip-people': return [{ kind: 'hold-if', role: 'person', present: true }];
    case 'one-product-only': return [{ kind: 'hold-if', role: 'subject', count: 'more-than-one' }];
    case 'keep-logo': return [{ kind: 'policy', logos: 'keep' }];
    case 'frame': {
      const { width, height, margin } = values;
      return width !== undefined && height !== undefined && margin !== undefined
        ? [{ kind: 'frame', width, height, margin: round3(margin) }]
        : null;
    }
    case 'never-enlarge': return [{ kind: 'policy', maxEnlargement: 1, whenTooSmall: 'keep-size' }];
    case 'match-brightness': return [{ kind: 'tone', toneSync: 'set-median' }];
    case 'text-under-product': return matchTextUnderProductV1('put the text under the product', steps);
    case 'white-background': return matchWhiteBackgroundV1('white background', steps);
  }
}

export interface RecordedCompileUnmappedPhraseV1 {
  readonly text: string;
  readonly templates: readonly RecordedSteerTemplateV1[];
}

// --- The packet -------------------------------------------------------------------------------------

export interface RecordedCompileStepRefV1 {
  /** The id the packet uses (`s1..sn`, position in the recording). */
  readonly packetId: string;
  readonly stepId: string;
  readonly status: RecordedStepV1['status'];
  /** Candidates offered (0 unless the step needs a decision). */
  readonly candidates: number;
}

export interface RecordedCompilePacketV1 {
  readonly prefixVersion: typeof RECORDED_COMPILE_PREFIX_VERSION_V1;
  readonly prefix: string;
  readonly body: string;
  /** The steering section, '' when the person has no (or cleared their) guidance. */
  readonly steer: string;
  /** Pixel digest of the one annotated image the body's legend describes, or null (text only). */
  readonly imageDigest: string | null;
  /** sha256 of the JPEG bytes the card showed; the turn sends only bytes with this digest. */
  readonly imageBytesDigest: string | null;
  readonly cacheKey: string;
  /** Local only, never sent: packet id → step id, and the unmapped phrases by index. */
  readonly steps: readonly RecordedCompileStepRefV1[];
  readonly unmapped: readonly RecordedCompileUnmappedPhraseV1[];
}

export type RecordedCompilePackResultV1 =
  | Readonly<{ ok: true; packet: RecordedCompilePacketV1 }>
  | Readonly<{ ok: false; reason: 'too-large' | 'invalid'; chars?: number }>;

export interface RecordedCompilePackOptionsV1 {
  /** The person's guidance text; null or '' sends none. */
  readonly steer?: string | null;
  /** Only when the person ticked "include one marked-up picture": its pixel digest and legend text. */
  readonly image?: Readonly<{ digest: string; bytesDigest: string; legend: string }> | null;
}

function buildBody(steps: readonly RecordedStepV1[], contexts: RecordedStepContextsV1, legend: string | null): unknown {
  const present = steps.map((step) => contextOf(step, contexts)).filter((context): context is RecordedStepContextV1 => context !== undefined);
  const first = present[0];
  const last = present[present.length - 1];
  return {
    canvas: first ? { w: first.size.width, h: first.size.height } : undefined,
    // Defaults are left out (visible, opacity 1, normal blend, whole canvas) to keep the body small.
    layers: last?.layers.map((layer) => ({
      h: layer.handle, t: layer.type,
      vis: layer.visible ? undefined : false,
      op: layer.opacity === 1 ? undefined : layer.opacity,
      blend: layer.blend === 'normal' ? undefined : layer.blend,
      box: isWhole(layer.bbox) ? undefined : boxArray(layer.bbox),
    })),
    more: last && last.moreLayers > 0 ? last.moreLayers : undefined,
    roles: first?.roles.map((role) => ({ r: role.role, n: role.instances === 1 ? undefined : role.instances, box: boxArray(role.bbox), area: role.area, conf: role.confidence === 1 ? undefined : role.confidence })),
    scene: first ? { backdrop: first.backdrop, person: first.person, marks: first.brandMarkCorners.length > 0 ? first.brandMarkCorners : undefined } : undefined,
    steps: steps.map((step, index) => {
      const undecided = step.status === 'needs-decision';
      return {
        id: `s${index + 1}`,
        // Decided steps are context only (id, say, bind); a step that needs a decision carries the evidence.
        kind: undecided ? step.kind : undefined,
        status: step.status === 'decided' ? undefined : step.status,
        // A cannot-repeat step's description is the fixed "can't be repeated" copy; its status says that already.
        say: step.status === 'cannot-repeat' ? undefined : withoutQuotedText(step.say),
        lit: undecided ? summarizeRecordedLiteralV1(step) : undefined,
        // The selection is evidence for a decision; decided steps do not need it.
        sel: undecided ? selectionText(contextOf(step, contexts)) : undefined,
        // No `bind` means literal (the prefix says so).
        bind: undecided || step.status === 'cannot-repeat' || step.binding.kind === 'literal' ? undefined : bindingText(step.binding),
        cand: undecided ? (step.candidates ?? []).map((candidate) => bindingText(candidate)) : undefined,
      };
    }),
    image: legend !== null ? { legend } : undefined,
  };
}

function buildSteer(text: string, steps: readonly RecordedStepV1[]): { section: string; unmapped: RecordedCompileUnmappedPhraseV1[] } {
  if (text.length === 0) return { section: '', unmapped: [] };
  const parsed = parseRecordedSteerV1(text, steps);
  const packetId = new Map(steps.map((step, index) => [step.id, `s${index + 1}`]));
  const mapped = parsed.constraints
    .filter((constraint) => constraint.kind !== 'unmapped')
    .map((constraint) => ('stepId' in constraint && constraint.stepId !== undefined
      ? { ...constraint, stepId: packetId.get(constraint.stepId) ?? 'unknown' }
      : constraint));
  const unmapped = parsed.unmapped.map((entry) => ({ text: entry.text, templates: entry.templates.filter((name) => RECORDED_STEER_TEMPLATES.includes(name)) }));
  const section = recordedCanonicalTextV1({
    text,
    mapped,
    unmapped: unmapped.map((entry, index) => ({
      i: index,
      text: entry.text,
      choices: entry.templates.map((template, n) => ({
        n, template,
        values: Object.fromEntries(Object.entries(RECORDED_STEER_TEMPLATE_FIELDS_V1[template]).map(([name, field]) => [name, fieldText(field)])),
      })),
    })),
  });
  return { section, unmapped };
}

/** Sorted keys, numbers exact (no rounding), `undefined` members dropped: for local digests only, never sent. */
function exactStableText(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(exactStableText).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort()
      .filter((key) => record[key] !== undefined)
      .map((key) => JSON.stringify(key) + ':' + exactStableText(record[key]))
      .join(',') + '}';
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * sha256 of what a model's answer for one step depends on: its id, status, binding and the candidates in order. The
 * packer stores it per step and the compile recomputes it, so a step edited, re-decided or with its candidates
 * reordered after packing makes the packet stale (a choice index would otherwise land on the wrong candidate).
 */
export function recordedCompileStepDigestV1(step: RecordedStepV1): Promise<string> {
  return sha256Text(exactStableText({ id: step.id, status: step.status, binding: step.binding, candidates: step.candidates ?? [] }));
}

/**
 * Each packed step's `recordedCompileStepDigestV1`, by packet, in step order. Kept beside the packet rather than in
 * it, so the packet's own data is unchanged; a packet this packer did not make has none and is treated as stale.
 */
const packedStepDigests = new WeakMap<RecordedCompilePacketV1, readonly string[]>();

/** The step digests recorded when `packet` was packed, or null for a packet this packer did not make. */
export function recordedCompilePackedStepDigestsV1(packet: RecordedCompilePacketV1): readonly string[] | null {
  return packedStepDigests.get(packet) ?? null;
}

/** sha256(prefixVersion, body, steer, imageDigest, imageBytesDigest), one part per line. */
export function recordedCompileCacheKeyV1(body: string, steer: string, imageDigest: string | null, imageBytesDigest: string | null = null): Promise<string> {
  return sha256Text([RECORDED_COMPILE_PREFIX_VERSION_V1, body, steer, imageDigest ?? '', imageBytesDigest ?? ''].join('\n'));
}

/** Packs a recording for the compile turn. Pure and on device; refuses, never truncates. */
export async function packRecordedCompileRequestV1(
  steps: readonly RecordedStepV1[],
  contexts: RecordedStepContextsV1,
  options: RecordedCompilePackOptionsV1 = {},
): Promise<RecordedCompilePackResultV1> {
  if (steps.length === 0 || steps.length > RECORDED_AUTOMATION_LIMITS.maxSteps) return { ok: false, reason: 'invalid' };
  let body: string;
  try {
    body = recordedCanonicalTextV1(buildBody(steps, contexts, options.image?.legend ?? null));
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (body.length > RECORDED_COMPILE_PACKET_LIMITS.maxBodyChars) return { ok: false, reason: 'too-large', chars: body.length };
  const steerText = (options.steer ?? '').trim();
  if (steerText.length > RECORDED_AUTOMATION_LIMITS.maxSteerChars) return { ok: false, reason: 'too-large', chars: steerText.length };
  const { section: steer, unmapped } = buildSteer(steerText, steps);
  if (steer.length > RECORDED_COMPILE_PACKET_LIMITS.maxSteerSectionChars) return { ok: false, reason: 'too-large', chars: steer.length };
  const imageDigest = options.image?.digest ?? null;
  const imageBytesDigest = options.image?.bytesDigest ?? null;
  const digests = Object.freeze(await Promise.all(steps.map(recordedCompileStepDigestV1)));
  const packet: RecordedCompilePacketV1 = Object.freeze({
    prefixVersion: RECORDED_COMPILE_PREFIX_VERSION_V1,
    prefix: RECORDED_COMPILE_PREFIX_V1,
    body,
    steer,
    imageDigest,
    imageBytesDigest,
    cacheKey: await recordedCompileCacheKeyV1(body, steer, imageDigest, imageBytesDigest),
    steps: Object.freeze(steps.map((step, index) => Object.freeze({
      packetId: `s${index + 1}`, stepId: step.id, status: step.status,
      candidates: step.status === 'needs-decision' ? (step.candidates ?? []).length : 0,
    }))),
    unmapped: Object.freeze(unmapped),
  });
  packedStepDigests.set(packet, digests);
  return { ok: true, packet };
}

/** The text the compile turn sends: prefix, body, then the steering section only when there is one. */
export function recordedCompilePromptV1(packet: RecordedCompilePacketV1): string {
  return [
    packet.prefix,
    '',
    'RECORDING:',
    packet.body,
    ...(packet.steer.length > 0 ? ['', 'GUIDANCE:', packet.steer] : []),
  ].join('\n');
}
