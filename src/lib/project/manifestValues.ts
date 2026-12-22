import { validateProjectDimension } from '@/lib/dimensions';
import { isRecord } from '@/lib/guards';

/** Readers for single values of a project manifest: each returns the value, its fallback, or throws naming the field. */

export function expectRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`Expected ${label} to be an object.`);
  }

  return value;
}

export function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Expected ${label} to be a string.`);
  }

  return value;
}

export function stringValue(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

export function nullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export function booleanValue(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function numberValue(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function positiveNumber(value: unknown, label: string, fallback?: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value;
  }

  if (fallback !== undefined) {
    return fallback;
  }

  throw new Error(`Expected ${label} to be a positive number.`);
}

export function positiveInteger(value: unknown, label: string): number {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return value;
  }

  throw new Error(`Expected ${label} to be a positive integer.`);
}

export function projectDimension(value: unknown, label: string): number {
  return validateProjectDimension(positiveInteger(value, label), label);
}
