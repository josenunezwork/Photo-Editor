import { readExactDataRecord } from '@/lib/automation/core/exactData';

const FIELDS = new Set([
  'proposal', 'kind', 'intent', 'layerId', 'queries', 'summary', 'targetLayerId', 'decisions', 'operation',
  'pre', 'post', 'upsertPre', 'upsertPost', 'replacementLayers', 'reframe', 'id', 'where', 'protect',
  'node', 'type', 'params', 'opacity', 'source', 'over', 'detail', 'blend', 'width', 'height',
  'square', 'margin', 'marginPixels', 'padding', 'subject', 'expand', 'left', 'top', 'right', 'bottom',
  'box', 'native', 'rotationDegrees', 'scale', 'exposure', 'contrast', 'brightness', 'saturation',
  'temperature', 'tint', 'amount', 'radius', 'strength',
]);
const REASONS = ['invalid-value', 'invalid-structure', 'not-allowed', 'incompatible-fields'] as const;
export interface GeneralImageProposalDiagnostic {
  readonly path: string;
  readonly reason: typeof REASONS[number];
}

/** Paths contain contract field names and bounded array indices, never model-supplied keys or values. */
export function parseGeneralImageProposalDiagnostic(value: unknown): GeneralImageProposalDiagnostic | null {
  const v = readExactDataRecord(value, { required: ['path', 'reason'] });
  if (!v || typeof v.path !== 'string' || v.path.length > 192 || typeof v.reason !== 'string'
    || !(REASONS as readonly string[]).includes(v.reason)) return null;
  const parts = v.path.split('.');
  if (parts.length > 12 || parts[0] !== 'proposal') return null;
  for (const part of parts) {
    const match = /^([a-zA-Z]+)(?:\[(\d{1,2})\])?$/.exec(part);
    if (!match || !FIELDS.has(match[1]!) || match[2] !== undefined && Number(match[2]) > 63) return null;
  }
  return Object.freeze({ path: v.path, reason: v.reason as GeneralImageProposalDiagnostic['reason'] });
}

type Reason = GeneralImageProposalDiagnostic['reason'];

/**
 * The layer-program admission's own refusal sentences (layerProgramContract.ts), anchored, each to the contract path it
 * names. Only the fixed wording is matched; the path and reason come from this table, never from the text.
 */
const LAYER_REJECTIONS: readonly (readonly [RegExp, string, Reason])[] = [
  [/^intent layerId must name /, 'proposal.intent.layerId', 'invalid-value'],
  [/^intent is empty/, 'proposal.intent', 'invalid-structure'],
  [/^program has no pre, reframe or post layer$/, 'proposal', 'invalid-structure'],
  [/^layer-program-(?:plan|diff) is not offered in this mode$/, 'proposal.kind', 'not-allowed'],
  [/^match-reference-look in pre cannot be combined with a reframe$/, 'proposal.reframe', 'incompatible-fields'],
  [/^this request asks for a perspective correction/, 'proposal.reframe.kind', 'invalid-value'],
  [/^perspective reframe is unavailable/, 'proposal.reframe.kind', 'not-allowed'],
  [/^perspective reframe (?:must match|runs alone)/, 'proposal.reframe', 'incompatible-fields'],
  [/^(?:frame|straighten|upscale) sets (?:width|height) \d+ but (?:width|height) 0/, 'proposal.reframe', 'incompatible-fields'],
  [/^frame expansion exceeds /, 'proposal.reframe.expand', 'invalid-value'],
  [/^frame reframe requires a known subject/, 'proposal.reframe.subject', 'invalid-structure'],
  [/^ground-composite cannot be combined with a reframe/, 'proposal.reframe', 'incompatible-fields'],
  [/^(?:studio-shadow requires|repair-compression needs) the source grid before reframe|^match-reference-look cannot be placed in post|^generative post layer is not allowed/, 'proposal.post', 'incompatible-fields'],
  [/^adjust op [a-z0-9-]+ is not allowed for this request$/, 'proposal.node.type', 'not-allowed'],
  [/^source [a-z0-9:-]+ (?:refused or unavailable for this layer|is not offered (?:as a patch source|for this repair target))$/, 'proposal.source', 'not-allowed'],
  [/^query kind [a-z0-9-]+ is not offered on this turn$/, 'proposal.queries', 'not-allowed'],
  [/^layer\.over must reference /, 'proposal.over', 'invalid-value'],
  [/^(?:duplicate replacement layer id|merged program uses one layer id in both pre and post)$/, 'proposal.id', 'invalid-value'],
  [/^(?:removal or inpaint source cannot target|harmonize-appearance needs where on the object)/, 'proposal.where', 'incompatible-fields'],
  [/^matte minus subtracts a term from itself/, 'proposal.where', 'invalid-value'],
  [/^unknown (?:pick|part) /, 'proposal', 'invalid-value'],
];

/** Legacy validator prose is projected into a closed diagnostic; unrecognised text stays private. */
export function proposalDiagnosticFromDetail(detail: string | null): GeneralImageProposalDiagnostic {
  const match = detail && /^layer-program-[a-z-]+ proposal does not parse \(([^ ]+) (.+)\)$/.exec(detail);
  const diagnostic = match && parseGeneralImageProposalDiagnostic({
    path: `proposal.${match[1]}`,
    reason: /incompatible/.test(match[2]!) ? 'incompatible-fields'
      : /unknown|missing|object|array|keys/.test(match[2]!) ? 'invalid-structure' : 'invalid-value',
  });
  if (diagnostic) return diagnostic;
  const rejection = detail ? LAYER_REJECTIONS.find(([pattern]) => pattern.test(detail)) : undefined;
  const named = rejection && parseGeneralImageProposalDiagnostic({ path: rejection[1], reason: rejection[2] });
  return named || Object.freeze({ path: 'proposal', reason: detail?.includes('does not parse') ? 'invalid-structure' : 'not-allowed' });
}

export function formatGeneralImageProposalDiagnostic(diagnostic: GeneralImageProposalDiagnostic): string {
  return `${diagnostic.path}: ${diagnostic.reason}`;
}
