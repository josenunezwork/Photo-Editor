/**
 * What a council role is actually shown, in the order it is shown (DT2).
 *
 * Prompt assembly lives in its own module because the ORDER is load-bearing and
 * therefore has to be a thing a test can look at. The Sighted Agent research
 * gives the rule for a critique turn in one line:
 *
 *   > measurements first, then the image, then ask the model to reconcile them.
 *
 * A model shown a picture first writes its opinion of the picture and then reads
 * the numbers as commentary on an opinion it already holds. Shown the numbers
 * first, it has to place the picture against them. Same content, different
 * turn — and the only way to keep the ordering honest as this code changes is to
 * return an ordered list of identified sections rather than one concatenated
 * string, so `findings before preview` is an assertion instead of a comment.
 *
 * Two further rules hold here:
 *
 * 1. **Every vocabulary is derived, never transcribed.** The token ids, step
 *    ids, font ids, system colour ids, looks, risks and revision codes are
 *    interpolated from the exported constants. A hand-typed list is a second
 *    copy of a grammar, and a second copy of a grammar drifts the first time the
 *    grammar grows — leaving the model asked for a vocabulary the parser no
 *    longer admits, which reads as the model failing.
 * 2. **Every number carries its unit legend.** `describeDesignFindingsV1` and
 *    `describeReferenceFactsV1` already do this per line; the legend section
 *    repeats it for exactly the units in play, so a value quoted out of context
 *    is still self-describing.
 *
 * Authority: none. This module builds text. It never parses provider output,
 * never renders, and never reads a pixel — a preview reaches it as a descriptor
 * and a disposition, never as bytes (ADR 0023).
 */
import {
  DESIGN_FONT_CATALOG_IDS_V2,
  DESIGN_LAYOUT_QUANTUM_V2,
  DESIGN_LAYOUT_UNITS_V2,
  DESIGN_LOOKS_V2,
  DESIGN_PALETTE_TOKEN_IDS_V2,
  DESIGN_RISK_IDS_V2,
  DESIGN_SPEC_BUDGETS_V2,
  DESIGN_SYSTEM_COLOR_IDS_V2,
  DESIGN_TEXT_SOURCES_V2,
  DESIGN_TYPE_SIZE_REFERENCE_V2,
  DESIGN_TYPE_STEP_IDS_V2,
  type DesignCandidateSpecV2,
} from '@/lib/automation/studio/grammar/designSpecV2';
import { DESIGN_METRIC_UNIT_LEGEND_V1, type DesignFindingV1 } from '@/lib/automation/studio/evaluators/evaluatorPort';
import { describeDesignFindingsV1 } from '@/lib/automation/studio/evaluators/designEvaluation';
import { describeReferenceFactsV1 } from '@/lib/automation/studio/references/referenceFacts';
import type { StudioRoleV1 } from '@/lib/automation/studio/contracts';
import {
  DESIGN_COUNCIL_BUDGETS_V2,
  DESIGN_COUNCIL_V2,
  describeCouncilKitSlicesV2,
  type DesignCouncilKitViewV2,
  type DesignCouncilRoleBriefV2,
} from './designCouncilRoles';
import {
  DESIGN_COUNCIL_BINDING_FIELDS_V2,
  DESIGN_COUNCIL_SPEC_BODY_FIELDS_V2,
} from './designCouncilReply';
import {
  DESIGN_COUNCIL_DISPOSITIONS_V2,
  DESIGN_COUNCIL_REVISION_CODES_V2,
  type DesignCouncilPreviewDescriptorV2,
  type DesignCouncilPreviewDispositionV2,
} from './designCouncilRevision';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';

export type DesignCouncilSectionIdV2 =
  | 'mandate' | 'brief' | 'kit' | 'references' | 'reply-schema'
  | 'findings' | 'legend' | 'rationale' | 'preview' | 'reconcile' | 'revision-schema';

export interface DesignCouncilSectionV2 {
  readonly id: DesignCouncilSectionIdV2;
  readonly lines: readonly string[];
}

function section(id: DesignCouncilSectionIdV2, lines: readonly string[]): DesignCouncilSectionV2 {
  return Object.freeze({ id, lines: Object.freeze([...lines]) });
}

/** The single string a transport sends. Section ids become headings, so the order stays visible. */
export function renderDesignCouncilSectionsV2(sections: readonly DesignCouncilSectionV2[]): string {
  return sections.map((entry) => `[${entry.id}]\n${entry.lines.join('\n')}`).join('\n\n');
}

function listOrNone(values: readonly string[] | null): string {
  return values === null ? 'withheld from this role' : (values.length === 0 ? 'none' : values.join(' | '));
}

function textOrNone(value: string | null): string {
  return value === null ? 'withheld from this role' : value;
}

/**
 * The role's slice of the brief, plus the two slot counts every role gets.
 *
 * A withheld clause says so rather than being omitted: a role that cannot tell
 * "the brief has no constraints" from "you were not shown the constraints" would
 * author against a brief it invented.
 */
function briefSection(brief: DesignCouncilRoleBriefV2): DesignCouncilSectionV2 {
  return section('brief', [
    `objective: ${textOrNone(brief.objective)}`,
    `audience: ${textOrNone(brief.audience)}`,
    `deliverable: ${textOrNone(brief.deliverable)}`,
    `hierarchy: ${listOrNone(brief.hierarchy)}`,
    `required copy: ${listOrNone(brief.requiredCopy)}`,
    `constraints: ${listOrNone(brief.constraints)}`,
    `acceptance criteria: ${listOrNone(brief.acceptanceCriteria)}`,
    `hierarchy slots: ${brief.hierarchySlotCount} (address them as brief-hierarchy-1..${Math.max(1, brief.hierarchySlotCount)})`,
    `required-copy slots: ${brief.requiredCopySlotCount}`
      + ` (address them as brief-required-copy-1..${Math.max(1, brief.requiredCopySlotCount)})`,
    'A slot count is not the copy. Place a slot by naming its textSource; never retype the words.',
  ]);
}

function replySchemaSection(): DesignCouncilSectionV2 {
  return section('reply-schema', [
    'Reply with exactly one JSON object and nothing else:',
    `{"version":"${DESIGN_COUNCIL_V2}","kind":"design-council-reply","role":"<your role>",`
      + '"title":"<short name for this direction>","spec":{...}}',
    `title: 1..${DESIGN_COUNCIL_BUDGETS_V2.maxTitleChars} characters, no control characters.`,
    `spec: an object with exactly these keys: ${DESIGN_COUNCIL_SPEC_BODY_FIELDS_V2.join(', ')}.`,
    `spec must NOT contain any of: ${DESIGN_COUNCIL_BINDING_FIELDS_V2.join(', ')}.`
      + ' Those are computed locally; a reply that names one is refused, not corrected.',
    'Exactly one direction per reply. A second specification, in any field, is refused.',
    `geometry: integers in a ${DESIGN_LAYOUT_UNITS_V2}-unit permille square, quantized to ${DESIGN_LAYOUT_QUANTUM_V2}.`,
    `type sizePm is permille of the ${DESIGN_TYPE_SIZE_REFERENCE_V2}.`,
    `palette token ids: ${DESIGN_PALETTE_TOKEN_IDS_V2.join(', ')}.`,
    `type step ids: ${DESIGN_TYPE_STEP_IDS_V2.join(', ')}.`,
    `font catalog ids: ${DESIGN_FONT_CATALOG_IDS_V2.join(', ')}.`,
    `system colour ids: ${DESIGN_SYSTEM_COLOR_IDS_V2.join(', ')}.`,
    `text sources: ${DESIGN_TEXT_SOURCES_V2.join(', ')}.`,
    `treatment looks: ${DESIGN_LOOKS_V2.join(', ')}.`,
    `risk ids: ${DESIGN_RISK_IDS_V2.join(', ')}.`,
    'Colour is named, never written. A palette token draws from {"source":"system","id":<system colour id>},'
      + ' {"source":"brand","index":<kit slot index>} or {"source":"reference","digest":<reference digest>,"rank":<n>}.'
      + ' A literal hex string anywhere in the specification is refused.',
    `At most ${DESIGN_SPEC_BUDGETS_V2.maxElements} elements; array order is z-order;`
      + ' a treatment may appear at most once and only last.',
    'rationale.hierarchy names text element ids that exist in this specification.',
  ]);
}

/**
 * The whole request for one authoring role.
 *
 * References are FACTS — locally measured text — and ride freely. No image byte
 * is in this request and none can be: the builder is only given facts.
 */
export function buildDesignCouncilDirectionRequestV2(input: Readonly<{
  role: StudioRoleV1;
  brief: DesignCouncilRoleBriefV2;
  kit: DesignCouncilKitViewV2 | null;
}>): readonly DesignCouncilSectionV2[] {
  // The facts come from the role projection and from nowhere else. An override
  // parameter here would be a second, unscoped way into the same prompt, and the
  // role scoping would hold everywhere except where someone used it.
  const facts = input.brief.referenceFacts;
  const kitLines = input.kit === null
    ? ['no brand kit is bound to this session; use system colour ids and the font catalog']
    : describeCouncilKitSlicesV2(input.kit, input.brief.kitSections);
  return Object.freeze([
    section('mandate', [
      `You are the ${input.role} on a design council of independent authors.`,
      input.brief.mandate,
      'Propose one direction. You are not choosing the winner and you are not seeing anyone else\'s'
        + ' proposal: a person picks, later, from what the council returns.',
    ]),
    briefSection(input.brief),
    section('kit', kitLines),
    section('references', facts.length === 0
      ? ['no reference facts are in scope for this role']
      : facts.map((entry) => describeReferenceFactsV1(entry))),
    replySchemaSection(),
  ]);
}

/** The unit legend for exactly the units the supplied findings use. */
export function describeDesignCouncilLegendV2(findings: readonly DesignFindingV1[]): readonly string[] {
  const units = [...new Set(findings.map((finding) => finding.unit))].sort();
  return Object.freeze(units.map((unit) => `${unit}: ${DESIGN_METRIC_UNIT_LEGEND_V1[unit]}`));
}

function previewLines(
  preview: DesignCouncilPreviewDescriptorV2 | null,
  disposition: DesignCouncilPreviewDispositionV2,
): readonly string[] {
  if (preview === null) return ['no preview was rendered for this candidate'];
  const shape = `preview ${preview.digest} ${dimensionText(preview.width, preview.height)}, ${preview.byteLength} bytes`;
  // Neither arm may tell the reviewer it saw the image, because no arm sends it.
  // Consent being granted is a fact about permission, not about transmission,
  // and conflating the two is how a harness ends up describing pixels nobody
  // was shown.
  const notShown = ' Judge from the measurements and the specification, and do not describe pixels you were not shown.';
  return disposition === 'granted'
    ? [shape, 'an itemised consent grant names this exact preview and your role, but this build transmits'
      + ' no images, so you have NOT seen it.' + notShown]
    : [shape, 'WITHHELD: no itemised consent grant names this preview for your role, so you have not seen it.'
      + notShown];
}

/**
 * A critique request, in the one order that makes the critique worth running.
 *
 * `findings` is first and `preview` is second to last, and the sections between
 * them are the candidate's own account of itself. The final section asks for the
 * reconciliation explicitly, because "look at both" is not an instruction a
 * model can fail visibly — "say which measurement you are acting on" is.
 */
export function buildDesignCouncilCritiqueRequestV2(input: Readonly<{
  role: StudioRoleV1;
  spec: DesignCandidateSpecV2;
  findings: readonly DesignFindingV1[];
  candidateDigest: string;
  round: 1 | 2;
  preview: DesignCouncilPreviewDescriptorV2 | null;
  previewDisposition: DesignCouncilPreviewDispositionV2;
}>): readonly DesignCouncilSectionV2[] {
  const elementIds = input.spec.elements.map((element) => element.id);
  const metrics = [...new Set(input.findings.map((finding) => finding.metric))].sort();
  return Object.freeze([
    section('findings', input.findings.length === 0
      ? ['no evaluator produced a finding for this candidate; nothing here is measured']
      : [
        'Measured locally by the harness. You cannot change these numbers and nothing you write becomes one.',
        ...describeDesignFindingsV1(input.findings),
      ]),
    section('legend', input.findings.length === 0
      ? ['no units are in play because nothing was measured']
      : describeDesignCouncilLegendV2(input.findings)),
    section('rationale', [
      `direction: ${input.spec.rationale.direction}`,
      `hierarchy: ${input.spec.rationale.hierarchy.join(' > ') || 'none stated'}`,
      `declared risks: ${input.spec.rationale.risks.join(', ') || 'none declared'}`,
      `elements, in z-order: ${elementIds.join(', ')}`,
    ]),
    section('preview', previewLines(input.preview, input.previewDisposition)),
    section('reconcile', [
      `You are the ${input.role} reviewing candidate ${input.candidateDigest} in round ${input.round}.`,
      'Reconcile the measurements with the composition. Where a number says a thing is wrong, act on the'
        + ' element the number names. Where the composition looks wrong and no number says so, you may still'
        + ' raise it — with evidenceMetric null, so the difference is visible.',
    ]),
    section('revision-schema', [
      'Reply with exactly one JSON object and nothing else:',
      `{"version":"${DESIGN_COUNCIL_V2}","kind":"design-council-revision-request","round":${input.round},`
        + `"role":"${input.role}","candidateDigest":"${input.candidateDigest}",`
        + '"disposition":"<disposition>","items":[{"elementId":"<id>","code":"<code>","evidenceMetric":"<metric or null>"}]}',
      `disposition: ${DESIGN_COUNCIL_DISPOSITIONS_V2.join(' | ')}.`,
      `code: ${DESIGN_COUNCIL_REVISION_CODES_V2.join(' | ')}.`,
      `elementId: one of ${elementIds.join(', ')}. Any other id is refused.`,
      metrics.length === 0
        ? 'evidenceMetric: must be null — nothing was measured on this candidate.'
        : `evidenceMetric: null, or one of ${metrics.join(', ')} measured on that same element or on the whole`
          + ' composition. A metric that was not measured there is refused.',
      `At most ${countNoun(DESIGN_COUNCIL_BUDGETS_V2.maxRevisionItems, 'item')}. No prose: this reply is addressed to element ids.`,
    ]),
  ]);
}
