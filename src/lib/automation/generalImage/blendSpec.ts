import { readExactDataRecord } from '@/lib/automation/core/exactData';

const operators = [
  'matteDecontaminate',
  'poissonSeam',
  'illuminationWrap',
  'shadowSpec',
  'detailTransfer',
  'grainMatch',
] as const;

/** Opt-in blend operators. The executor supplies their measured parameters and write scope. */
export type BlendSpec = Readonly<Partial<Record<typeof operators[number], true>>>;

export function parseBlendSpec(value: unknown): BlendSpec | null {
  const record = readExactDataRecord(value, { required: [], optional: operators });
  if (!record || Object.values(record).some(enabled => enabled !== true)) return null;
  return record as BlendSpec;
}
