import { readExactDataRecord } from '@/lib/automation/core/exactData';

export const BLEND_SPEC_OPERATORS = [
  'matteDecontaminate',
  'poissonSeam',
  'illuminationWrap',
  'detailTransfer',
  'grainMatch',
] as const;

/** Opt-in blend operators. The executor supplies their measured parameters and write scope. */
export type BlendSpec = Readonly<Partial<Record<typeof BLEND_SPEC_OPERATORS[number], true>>>;

export function parseBlendSpec(value: unknown): BlendSpec | null {
  const record = readExactDataRecord(value, { required: [], optional: BLEND_SPEC_OPERATORS });
  if (!record || Object.values(record).some(enabled => enabled !== true)) return null;
  return record as BlendSpec;
}

export function sameBlendSpec(a?: BlendSpec, b?: BlendSpec): boolean {
  return BLEND_SPEC_OPERATORS.every(operator => Boolean(a?.[operator]) === Boolean(b?.[operator]));
}
