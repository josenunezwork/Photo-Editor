import { generalImageBase64Alphabet } from '@/lib/automation/generalImage/base64Shape';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageModelReceipt } from '@/lib/automation/generalImage/modelRouting';
import { GENERAL_IMAGE_COLLECTION_SAMPLE_DECISION_LIMITS as LIMIT, GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA as SHEET_SCHEMA, GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_LIMITS as SHEET, type GeneralImageCollectionSampleDecision, type GeneralImageCollectionSampleHint, type GeneralImageCollectionSampleModelResult, type GeneralImageCollectionSampleSheet, type GeneralImageCollectionSampleSheetCell } from './collectionSampleSelectionTypes';

/**
 * Parsers and digests for a collection sample trial's contact sheet and model decision. Both digest domains are
 * persisted inside saved collection records (`sheetDigest`, `decisionDigest`), so their spellings are frozen even though
 * they predate the collection names; `collectionSampleSelectionProtocol.test.ts` pins them.
 */
export const GENERAL_IMAGE_COLLECTION_SAMPLE_DECISION_DOMAIN = 'general-image-cohort-selection-decision-v1' as const;

const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const count = (v: unknown, maximum: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= maximum;
const text = (v: unknown, maximum: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= maximum;
const budget = { maxDepth: 12, maxNodes: 2000, maxStringCodeUnits: 20000, maxUtf8Bytes: 60000 };

export function parseGeneralImageCollectionSampleSheet(value: unknown): GeneralImageCollectionSampleSheet | null {
  const v = readExactDataRecord(value, { required: ['version', 'width', 'height', 'pngSha256', 'cells'] });
  const raw = v ? readDenseDataArray(v.cells, LIMIT.members) : null;
  if (!v || v.version !== SHEET_SCHEMA || !hash(v.pngSha256) || !raw?.length || v.width !== SHEET.columns * SHEET.cellWidth || v.height !== Math.ceil(raw.length / SHEET.columns) * SHEET.cellHeight) return null;
  const cells = raw.map((value, index) => {
    const c = readExactDataRecord(value, { required: ['index', 'sourcePixelDigest', 'sourceWidth', 'sourceHeight', 'x', 'y', 'width', 'height'] });
    if (!c || c.index !== index || !hash(c.sourcePixelDigest) || !count(c.sourceWidth, 2_000_000) || c.sourceWidth < 1 || !count(c.sourceHeight, 2_000_000) || c.sourceHeight < 1 || c.sourceWidth * c.sourceHeight > 2_000_000
      || c.x !== index % SHEET.columns * SHEET.cellWidth || c.y !== Math.floor(index / SHEET.columns) * SHEET.cellHeight || c.width !== SHEET.cellWidth || c.height !== SHEET.cellHeight) return null;
    return Object.freeze({ index, sourcePixelDigest: c.sourcePixelDigest, sourceWidth: c.sourceWidth, sourceHeight: c.sourceHeight, x: c.x as number, y: c.y as number, width: SHEET.cellWidth, height: SHEET.cellHeight });
  });
  if (cells.some(cell => !cell) || new Set(cells.map(cell => cell?.sourcePixelDigest)).size !== cells.length || cells.reduce((sum, cell) => sum + (cell ? cell.sourceWidth * cell.sourceHeight : 0), 0) > 12_000_000) return null;
  return Object.freeze({ version: SHEET_SCHEMA, width: v.width, height: v.height, pngSha256: v.pngSha256, cells: Object.freeze(cells as GeneralImageCollectionSampleSheetCell[]) });
}
export function digestGeneralImageCollectionSampleSheet(sheet: GeneralImageCollectionSampleSheet): Promise<string> {
  const parsed = parseGeneralImageCollectionSampleSheet(sheet);
  if (!parsed) throw new Error('Invalid collection sample contact sheet.');
  return sha256Text(canonicalStableJson(parsed, budget), { domain: SHEET_SCHEMA });
}
export function decodeGeneralImageCollectionSamplePng(value: unknown): Uint8Array | null {
  if (typeof value !== 'string' || value.length < 44 || value.length > Math.ceil(SHEET.maxPngBytes / 3) * 4 || !generalImageBase64Alphabet(value) || value.length % 4 !== 0) return null;
  try {
    const decoded = atob(value);
    if (decoded.length > SHEET.maxPngBytes || decoded.length < 33) return null;
    const bytes = Uint8Array.from(decoded, character => character.charCodeAt(0));
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    return signature.every((byte, index) => bytes[index] === byte) && bytes[12] === 73 && bytes[13] === 72 && bytes[14] === 68 && bytes[15] === 82 ? bytes : null;
  } catch { return null; }
}
export function parseGeneralImageCollectionSampleDecision(value: unknown, memberCount: number): GeneralImageCollectionSampleDecision | null {
  if (!count(memberCount, LIMIT.members) || memberCount < 1) return null;
  const v = readExactDataRecord(value, { required: ['kind', 'chosenIndex', 'reason'], optional: ['groups', 'hints'] });
  if (!v || !text(v.reason, LIMIT.reason) || (v.kind === 'chosen' ? !count(v.chosenIndex, memberCount - 1) : (v.kind !== 'unsupported' && v.kind !== 'uncertain') || v.chosenIndex !== null)) return null;
  const rawGroups = v.groups === undefined ? [] : readDenseDataArray(v.groups, LIMIT.groups);
  const rawHints = v.hints === undefined ? [] : readDenseDataArray(v.hints, memberCount);
  if (!rawGroups || !rawHints) return null;
  const groups = rawGroups.map(value => {
    const g = readExactDataRecord(value, { required: ['label', 'indexes'] });
    const indexes = g ? readDenseDataArray(g.indexes, memberCount) : null;
    return g && text(g.label, LIMIT.groupLabel) && indexes?.length && indexes.every(index => count(index, memberCount - 1)) ? Object.freeze({ label: g.label, indexes: Object.freeze(indexes as number[]) }) : null;
  });
  const indexes = groups.flatMap(group => group?.indexes ?? []);
  const hints = rawHints.map(value => {
    const h = readExactDataRecord(value, { required: ['index', 'suitability', 'reason'] });
    return h && count(h.index, memberCount - 1) && (h.suitability === 'suitable' || h.suitability === 'uncertain' || h.suitability === 'unsuitable') && text(h.reason, LIMIT.hintReason)
      ? Object.freeze({ index: h.index, suitability: h.suitability, reason: h.reason }) : null;
  });
  if (groups.some(group => !group) || (groups.length > 0 && (indexes.length !== memberCount || new Set(indexes).size !== memberCount)) || hints.some(hint => !hint) || new Set(hints.map(hint => hint?.index)).size !== hints.length) return null;
  return Object.freeze({ kind: v.kind, chosenIndex: v.chosenIndex, reason: v.reason, ...(v.groups === undefined ? {} : { groups: Object.freeze(groups as NonNullable<typeof groups[number]>[]) }), ...(v.hints === undefined ? {} : { hints: Object.freeze(hints as GeneralImageCollectionSampleHint[]) }) }) as GeneralImageCollectionSampleDecision;
}
export function parseGeneralImageCollectionSampleModelResult(value: unknown, memberCount: number): GeneralImageCollectionSampleModelResult | null {
  const v = readExactDataRecord(value, { required: ['decision', 'receipt'] });
  const receipt = v ? parseGeneralImageModelReceipt(v.receipt) : null;
  const decision = v?.decision === null ? null : parseGeneralImageCollectionSampleDecision(v?.decision, memberCount);
  return v && receipt?.usage && receipt.route === 'routine' && receipt.intentEpoch === 0 && (v.decision === null || decision) ? Object.freeze({ decision, receipt }) : null;
}
export function digestGeneralImageCollectionSampleDecision(decision: GeneralImageCollectionSampleDecision): Promise<string> {
  return sha256Text(canonicalStableJson(decision, budget), { domain: GENERAL_IMAGE_COLLECTION_SAMPLE_DECISION_DOMAIN });
}
