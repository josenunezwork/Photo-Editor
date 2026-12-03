import { readExactDataRecord } from '@/lib/automation/core/exactData';

const FIELDS = new Set([
  'proposal', 'kind', 'intent', 'queries', 'summary', 'targetLayerId', 'decisions', 'operation',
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

/** Legacy validator prose is projected into a closed diagnostic; unrecognised text stays private. */
export function proposalDiagnosticFromDetail(detail: string | null): GeneralImageProposalDiagnostic {
  const match = detail && /^layer-program-[a-z-]+ proposal does not parse \(([^ ]+) (.+)\)$/.exec(detail);
  const diagnostic = match && parseGeneralImageProposalDiagnostic({
    path: `proposal.${match[1]}`,
    reason: /incompatible/.test(match[2]!) ? 'incompatible-fields'
      : /unknown|missing|object|array|keys/.test(match[2]!) ? 'invalid-structure' : 'invalid-value',
  });
  return diagnostic || Object.freeze({ path: 'proposal', reason: detail?.includes('does not parse') ? 'invalid-structure' : 'not-allowed' });
}

export function formatGeneralImageProposalDiagnostic(diagnostic: GeneralImageProposalDiagnostic): string {
  return `${diagnostic.path}: ${diagnostic.reason}`;
}
