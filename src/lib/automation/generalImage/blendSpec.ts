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
  if (!record) return null;
  // A strict schema sends every operator; null leaves that operator off.
  const enabled = Object.entries(record).filter(([, on]) => on !== null);
  if (enabled.some(([, on]) => on !== true)) return null;
  return Object.freeze(Object.fromEntries(enabled)) as BlendSpec;
}

export function sameBlendSpec(a?: BlendSpec, b?: BlendSpec): boolean {
  return BLEND_SPEC_OPERATORS.every(operator => Boolean(a?.[operator]) === Boolean(b?.[operator]));
}
