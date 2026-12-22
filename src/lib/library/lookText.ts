/** The shape check for a saved look's text, shared by brand kits and project backups. */
import { hasNoDuplicateJsonKeys } from '@/lib/automation/core/canonicalJson';
import {
  GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET,
  GENERAL_IMAGE_METHOD_PORTABLE_FILE_MAX_BYTES as MAX_LOOK_TEXT_BYTES,
} from '@/lib/automation/generalImage/methodJsonBudgets';
import { isRecord } from '@/lib/guards';

export { MAX_LOOK_TEXT_BYTES };

/**
 * True when the text has the shape of a portable v6 look within the look-file budget. Shape only:
 * `parseStoredGeneralImageMethodDefinition` stays out of this module, because it pulls the engine's method graph.
 */
export function validLookText(text: unknown): text is string {
  if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > MAX_LOOK_TEXT_BYTES) return false;
  if (!hasNoDuplicateJsonKeys(text, GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET.maxDepth)) return false;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return false;
  }
  return isRecord(raw) && raw.schema === 'general-image-method-v6';
}
