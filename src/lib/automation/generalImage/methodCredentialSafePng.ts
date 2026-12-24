import { hasPortableCredentialOrToken } from '@/lib/automation/core/planningGoalSafety';
import { inspectPlainPngBase64 } from '@/lib/image/plainPng';
import { GENERAL_IMAGE_METHOD_MARK_LIMITS as MARK_LIMIT } from './methodRecipeTypes';

export const BEARER_VALUE_PATTERN = /\bBearer[\t\n\r \u00A0\u2028\u2029]+\S+/i;

function bytesToLatin1(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x4000) {
    out += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  }
  return out;
}

/** Runs the same plain-PNG and credential-safety checks used for stored replacement logos. */
export function inspectCredentialSafePlainPngBase64(pngBase64: string): ReturnType<typeof inspectPlainPngBase64> {
  if (hasPortableCredentialOrToken(pngBase64) || BEARER_VALUE_PATTERN.test(pngBase64)) return null;
  const plainPng = inspectPlainPngBase64(pngBase64, {
    maxBytes: MARK_LIMIT.maxPngBytes,
    maxDimension: MARK_LIMIT.maxDimension,
  });
  if (!plainPng) return null;
  const latin1 = bytesToLatin1(plainPng.bytes);
  if (hasPortableCredentialOrToken(latin1) || BEARER_VALUE_PATTERN.test(latin1)) return null;
  return plainPng;
}
