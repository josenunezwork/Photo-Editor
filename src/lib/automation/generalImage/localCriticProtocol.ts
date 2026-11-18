import { readExactDataRecord } from '@/lib/automation/core/exactData';
import {
  GENERAL_IMAGE_LOCAL_CRITIC_DEFECTS,
  GENERAL_IMAGE_LOCAL_CRITIC_MEASUREMENTS,
  GENERAL_IMAGE_LOCAL_CRITIC_REPAIRS,
  GENERAL_IMAGE_LOCAL_CRITIC_SUMMARY_CHARACTERS,
  GENERAL_IMAGE_LOCAL_CRITIC_FEATURE,
  type GeneralImageLocalCriticCapability,
  type GeneralImageLocalCriticDefect,
  type GeneralImageLocalCriticReport,
  type GeneralImageLocalCriticRepair,
} from './localCriticTypes';

const closedList = <T extends string>(value: unknown, allowed: readonly T[]): readonly T[] | null => {
  if (!Array.isArray(value) || value.length > allowed.length || new Set(value).size !== value.length) return null;
  return value.every(entry => allowed.includes(entry as T)) ? Object.freeze([...value] as T[]) : null;
};

export function parseGeneralImageLocalCriticReport(value: unknown): GeneralImageLocalCriticReport | null {
  const v = readExactDataRecord(value, { required: ['verdict', 'defects', 'repairs', 'measurements', 'summary'] });
  if (!v || (v.verdict !== 'clean' && v.verdict !== 'uncertain' && v.verdict !== 'broken')) return null;
  const defects = closedList<GeneralImageLocalCriticDefect>(v.defects, GENERAL_IMAGE_LOCAL_CRITIC_DEFECTS);
  const repairs = closedList<GeneralImageLocalCriticRepair>(v.repairs, GENERAL_IMAGE_LOCAL_CRITIC_REPAIRS);
  if (!defects || !repairs || typeof v.summary !== 'string' || v.summary.length > GENERAL_IMAGE_LOCAL_CRITIC_SUMMARY_CHARACTERS) return null;
  if (v.verdict === 'broken' && defects.length === 0) return null;
  const m = v.measurements;
  if (typeof m !== 'object' || m === null || Array.isArray(m) || Object.getPrototypeOf(m) !== Object.prototype) return null;
  const entries = Object.entries(m as Record<string, unknown>);
  if (entries.length > GENERAL_IMAGE_LOCAL_CRITIC_MEASUREMENTS || !entries.every(([key, number]) => /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(key) && typeof number === 'number' && Number.isFinite(number))) return null;
  return Object.freeze({ verdict: v.verdict, defects, repairs, measurements: Object.freeze(Object.fromEntries(entries) as Record<string, number>), summary: v.summary });
}

export function parseGeneralImageLocalCriticCapability(value: unknown): GeneralImageLocalCriticCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready'] });
  return v?.version === GENERAL_IMAGE_LOCAL_CRITIC_FEATURE && typeof v.ready === 'boolean' ? Object.freeze({ version: GENERAL_IMAGE_LOCAL_CRITIC_FEATURE, ready: v.ready }) : null;
}
