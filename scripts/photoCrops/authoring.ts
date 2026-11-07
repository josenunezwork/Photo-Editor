import type { Box, Size } from './geometry';

/** Validate without rewriting authority text; CRLF is admitted alongside LF. */
export function descriptionIssue(value: unknown, required: boolean): 'descriptionLength' | 'descriptionControls' | 'descriptionRequired' | null {
  if (typeof value !== 'string' || value.length > 500) return 'descriptionLength';
  if (/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\p{Cf}]/u.test(value.replace(/\r\n/gu, '\n'))) return 'descriptionControls';
  if (required && !/[\p{L}\p{N}\p{P}\p{S}]/u.test(value)) return 'descriptionRequired';
  return null;
}

export const EDGES = ['left', 'top', 'right', 'bottom'] as const;
export type Edge = typeof EDGES[number];
export type CoordinateResult = { box: Box } | { field: Edge; issue: 'coordinateInteger' | 'coordinateBounds' | 'coordinateOrder' };
export function rectangleInput(values: Record<Edge, string>, size: Size): CoordinateResult {
  const box = { left: 0, top: 0, right: 0, bottom: 0 };
  for (const field of EDGES) {
    if (!/^\d+$/u.test(values[field])) return { field, issue: 'coordinateInteger' };
    const value = Number(values[field]), max = field === 'left' || field === 'right' ? size.width : size.height;
    if (!Number.isSafeInteger(value) || value < 0 || value > max) return { field, issue: 'coordinateBounds' };
    box[field] = value;
  }
  if (box.right <= box.left) return { field: 'right', issue: 'coordinateOrder' };
  if (box.bottom <= box.top) return { field: 'bottom', issue: 'coordinateOrder' };
  return { box };
}
