/**
 * Local-only visual atlas derivatives for large Project Intent requests.
 *
 * Canvas 2D is deliberately used here only to create low-resolution model
 * analysis derivatives. It is never part of the editor's WebGL compositor.
 * The model receives opaque cell tokens, not Library document identities.
 */
import { snapshotPlainData } from '@/lib/automation/core/planningGoalSafety';

export const PROJECT_VISUAL_ANALYSIS_BUNDLE_KIND =
  'project-visual-analysis-bundle';
export const PROJECT_VISUAL_ANALYSIS_BUNDLE_VERSION = 1 as const;
export const PROJECT_VISUAL_ANALYSIS_MAX_SHEETS = 2;
export const PROJECT_VISUAL_ANALYSIS_MAX_CANDIDATES = 72;
export const PROJECT_VISUAL_ANALYSIS_SHEET_COLUMNS = 6;
export const PROJECT_VISUAL_ANALYSIS_SHEET_CAPACITY = 36;
export const PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_REVEALS = 6;
/** Conservative transport caps leave room inside a 2.5 MiB provider request. */
export const PROJECT_VISUAL_ANALYSIS_MAX_SHEET_ENCODED_BYTES = 256_000;
export const PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_ENCODED_BYTES = 48 * 1024;
export const PROJECT_VISUAL_ANALYSIS_MAX_ENCODED_BYTES = 1_000_000;

export interface ProjectVisualAnalysisSheet {
  readonly imageDataUrl: string;
  readonly tokens: readonly string[];
}

export interface ProjectVisualAnalysisDetail {
  readonly imageDataUrl: string;
  readonly token: string;
}

/** Portable, provider-facing image material. It intentionally has no local identity fields. */
export interface ProjectVisualAnalysisBundle {
  readonly details: readonly ProjectVisualAnalysisDetail[];
  readonly kind: typeof PROJECT_VISUAL_ANALYSIS_BUNDLE_KIND;
  readonly sheets: readonly ProjectVisualAnalysisSheet[];
  readonly version: typeof PROJECT_VISUAL_ANALYSIS_BUNDLE_VERSION;
}

export interface ProjectVisualAnalysisParseResult {
  readonly bundle: ProjectVisualAnalysisBundle | null;
  readonly errors: readonly string[];
}

const OWN = Object.prototype.hasOwnProperty;
const IMAGE_DATA_URL =
  /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/]+={0,2}$/iu;
const textEncoder = new TextEncoder();

function encodedBytes(value: string): number {
  return textEncoder.encode(value).byteLength;
}

function strictRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return null;
  const prototype = Object.getPrototypeOf(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    Object.getOwnPropertySymbols(value).length !== 0
  )
    return null;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (
    !Object.values(descriptors).every(
      (descriptor) => descriptor.enumerable && 'value' in descriptor,
    )
  )
    return null;
  return value as Record<string, unknown>;
}

function exactKeys(
  record: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(record);
  return (
    actual.length === keys.length && keys.every((key) => OWN.call(record, key))
  );
}

function own(record: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor && 'value' in descriptor ? descriptor.value : undefined;
}

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(value);
}

function freezeArray<T>(entries: readonly T[]): readonly T[] {
  return Object.freeze([...entries]);
}

function columnLabel(column: number): string {
  return String.fromCharCode('A'.charCodeAt(0) + column);
}

/** Maps sample order to the only coordinate namespace a provider can reference. */
export function projectVisualAnalysisTokenForIndex(
  index: number,
): string | null {
  if (
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index >= PROJECT_VISUAL_ANALYSIS_MAX_CANDIDATES
  )
    return null;
  const sheet = Math.floor(index / PROJECT_VISUAL_ANALYSIS_SHEET_CAPACITY) + 1;
  const withinSheet = index % PROJECT_VISUAL_ANALYSIS_SHEET_CAPACITY;
  return `S${sheet}-${columnLabel(withinSheet % PROJECT_VISUAL_ANALYSIS_SHEET_COLUMNS)}${Math.floor(withinSheet / PROJECT_VISUAL_ANALYSIS_SHEET_COLUMNS) + 1}`;
}

function validImageDataUrl(value: unknown, maximum: number): value is string {
  return (
    typeof value === 'string' &&
    IMAGE_DATA_URL.test(value) &&
    encodedBytes(value) <= maximum
  );
}

function expectedTokensForSheets(
  sheets: readonly ProjectVisualAnalysisSheet[],
): string[] {
  return sheets.flatMap((sheet) => [...sheet.tokens]);
}

function parseBundle(
  value: unknown,
  expectedTokens?: readonly string[],
): ProjectVisualAnalysisParseResult {
  if (value === null || value === undefined)
    return { bundle: null, errors: [] };
  const snapshot = snapshotPlainData(value);
  const input = snapshot.ok ? strictRecord(snapshot.value) : null;
  const errors: string[] = [];
  if (!input || !exactKeys(input, ['details', 'kind', 'sheets', 'version']))
    return {
      bundle: null,
      errors: [
        'Project visual analysis bundle must be a plain exact data object.',
      ],
    };
  if (
    own(input, 'kind') !== PROJECT_VISUAL_ANALYSIS_BUNDLE_KIND ||
    own(input, 'version') !== PROJECT_VISUAL_ANALYSIS_BUNDLE_VERSION
  )
    errors.push('Project visual analysis bundle version is not supported.');
  const rawSheets = own(input, 'sheets');
  const rawDetails = own(input, 'details');
  if (
    !Array.isArray(rawSheets) ||
    rawSheets.length < 1 ||
    rawSheets.length > PROJECT_VISUAL_ANALYSIS_MAX_SHEETS
  )
    errors.push(
      'Project visual analysis bundle must contain one or two sheets.',
    );
  if (
    !Array.isArray(rawDetails) ||
    rawDetails.length > PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_REVEALS
  )
    errors.push(
      'Project visual analysis bundle contains too many detail reveals.',
    );
  const sheets: ProjectVisualAnalysisSheet[] = [];
  if (Array.isArray(rawSheets))
    rawSheets.forEach((value, sheetIndex) => {
      const sheet = strictRecord(value);
      const imageDataUrl = sheet && own(sheet, 'imageDataUrl');
      const tokens = sheet && own(sheet, 'tokens');
      if (
        !sheet ||
        !exactKeys(sheet, ['imageDataUrl', 'tokens']) ||
        !validImageDataUrl(
          imageDataUrl,
          PROJECT_VISUAL_ANALYSIS_MAX_SHEET_ENCODED_BYTES,
        ) ||
        !Array.isArray(tokens) ||
        tokens.length < 1 ||
        tokens.length > PROJECT_VISUAL_ANALYSIS_SHEET_CAPACITY ||
        tokens.some((token) => typeof token !== 'string')
      ) {
        errors.push(`sheets[${sheetIndex}] is invalid.`);
        return;
      }
      sheets.push(
        frozen({ imageDataUrl, tokens: freezeArray(tokens as string[]) }),
      );
    });
  const tokens = expectedTokensForSheets(sheets);
  const sheetNamespaceValid = sheets.every((sheet, sheetIndex) =>
    sheet.tokens.every(
      (token, tokenIndex) =>
        token ===
        projectVisualAnalysisTokenForIndex(
          sheetIndex * PROJECT_VISUAL_ANALYSIS_SHEET_CAPACITY + tokenIndex,
        ),
    ),
  );
  if (
    sheets.length === PROJECT_VISUAL_ANALYSIS_MAX_SHEETS &&
    sheets[0]?.tokens.length !== PROJECT_VISUAL_ANALYSIS_SHEET_CAPACITY
  )
    errors.push(
      'A second project visual analysis sheet requires a complete first sheet.',
    );
  if (!sheetNamespaceValid)
    errors.push(
      'Project visual analysis sheet tokens must belong to their painted sheet namespace.',
    );
  const expected = expectedTokens
    ? [...expectedTokens]
    : tokens.map((_, index) => projectVisualAnalysisTokenForIndex(index)!);
  if (
    tokens.length > PROJECT_VISUAL_ANALYSIS_MAX_CANDIDATES ||
    tokens.length !== expected.length ||
    tokens.some((token, index) => token !== expected[index])
  )
    errors.push(
      'Project visual analysis sheet tokens must be the exact contiguous opaque sample sequence.',
    );
  const details: ProjectVisualAnalysisDetail[] = [];
  if (Array.isArray(rawDetails))
    rawDetails.forEach((value, detailIndex) => {
      const detail = strictRecord(value);
      const imageDataUrl = detail && own(detail, 'imageDataUrl');
      const token = detail && own(detail, 'token');
      if (
        !detail ||
        !exactKeys(detail, ['imageDataUrl', 'token']) ||
        !validImageDataUrl(
          imageDataUrl,
          PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_ENCODED_BYTES,
        ) ||
        typeof token !== 'string' ||
        !tokens.includes(token)
      ) {
        errors.push(`details[${detailIndex}] is invalid.`);
        return;
      }
      details.push(frozen({ imageDataUrl, token }));
    });
  if (
    new Set(tokens).size !== tokens.length ||
    new Set(details.map((detail) => detail.token)).size !== details.length
  )
    errors.push('Project visual analysis tokens must not repeat.');
  const total = [
    ...sheets.map((sheet) => encodedBytes(sheet.imageDataUrl)),
    ...details.map((detail) => encodedBytes(detail.imageDataUrl)),
  ].reduce((sum, bytes) => sum + bytes, 0);
  if (total > PROJECT_VISUAL_ANALYSIS_MAX_ENCODED_BYTES)
    errors.push(
      'Project visual analysis encoded image material exceeds the request budget.',
    );
  return errors.length
    ? { bundle: null, errors: freezeArray(errors) }
    : {
        bundle: frozen({
          details: freezeArray(details),
          kind: PROJECT_VISUAL_ANALYSIS_BUNDLE_KIND,
          sheets: freezeArray(sheets),
          version: PROJECT_VISUAL_ANALYSIS_BUNDLE_VERSION,
        }),
        errors: [],
      };
}

/** Parses an optional detached bundle; expectedTokens binds it to local selection without exposing IDs. */
export function parseProjectVisualAnalysisBundle(
  value: unknown,
  options: { readonly expectedTokens?: readonly string[] } = {},
): ProjectVisualAnalysisParseResult {
  return parseBundle(value, options.expectedTokens);
}

export function createProjectVisualAnalysisBundle(
  input: ProjectVisualAnalysisBundle,
  options: { readonly expectedTokens?: readonly string[] } = {},
): ProjectVisualAnalysisBundle {
  const parsed = parseBundle(input, options.expectedTokens);
  if (!parsed.bundle) throw new Error(parsed.errors.join(' '));
  return parsed.bundle;
}
