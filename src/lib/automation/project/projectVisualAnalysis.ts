/**
 * Local-only visual atlas derivatives for large Project Intent requests.
 *
 * Canvas 2D is deliberately used here only to create low-resolution model
 * analysis derivatives. It is never part of the editor's WebGL compositor.
 * The model receives opaque cell tokens, not Library document identities.
 */
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { snapshotPlainData } from '@/lib/automation/core/planningGoalSafety';

export const PROJECT_VISUAL_ANALYSIS_BUNDLE_KIND =
  'project-visual-analysis-bundle';
export const PROJECT_VISUAL_ANALYSIS_BUNDLE_VERSION = 1 as const;
export const PROJECT_VISUAL_ANALYSIS_MAX_SHEETS = 2;
export const PROJECT_VISUAL_ANALYSIS_MAX_CANDIDATES = 72;
export const PROJECT_VISUAL_ANALYSIS_SHEET_COLUMNS = 6;
export const PROJECT_VISUAL_ANALYSIS_SHEET_ROWS = 6;
export const PROJECT_VISUAL_ANALYSIS_SHEET_CAPACITY = 36;
export const PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_REVEALS = 6;
export const PROJECT_VISUAL_ANALYSIS_MAX_DIMENSION = 1024;
export const PROJECT_VISUAL_ANALYSIS_DETAIL_DIMENSION = 192;
export const PROJECT_VISUAL_ANALYSIS_MAX_DECODED_DIMENSION = 512;
export const PROJECT_VISUAL_ANALYSIS_MAX_DECODED_PIXELS = 8_000_000;
export const PROJECT_VISUAL_ANALYSIS_RENDER_TIMEOUT_MS = 10_000;
/** Low-quality analysis derivatives reduce provider inference transport; source pixels stay local. */
export const PROJECT_VISUAL_ANALYSIS_DEFAULT_QUALITY = 0.72;
/** Conservative transport caps leave room inside a 2.5 MiB provider request. */
export const PROJECT_VISUAL_ANALYSIS_MAX_SHEET_ENCODED_BYTES = 256_000;
export const PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_ENCODED_BYTES = 48 * 1024;
export const PROJECT_VISUAL_ANALYSIS_MAX_ENCODED_BYTES = 1_000_000;

export interface ProjectVisualAnalysisTarget {
  readonly id: string;
  readonly thumbnail: string | null | undefined;
}

export interface ProjectVisualAnalysisSample {
  /** Local-only identity binding. Never put this value in the provider bundle. */
  readonly documentRefId: string;
  readonly thumbnail: string;
  readonly token: string;
}

export interface ProjectVisualAnalysisSelection {
  readonly representativeDocumentRefId: string;
  readonly samples: readonly ProjectVisualAnalysisSample[];
}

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

export interface ProjectVisualAnalysisProviderMetadata {
  readonly detailTokens: readonly string[];
  readonly kind: 'project-visual-analysis-v1';
  readonly sheetTokens: readonly (readonly string[])[];
  readonly transferableCoordinates: false;
}

export interface ProjectVisualAnalysisParseResult {
  readonly bundle: ProjectVisualAnalysisBundle | null;
  readonly errors: readonly string[];
}

export interface ProjectVisualAnalysisRenderOptions {
  readonly detailTokens?: readonly string[];
  readonly documentRef?: Pick<Document, 'createElement'>;
  readonly mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly quality?: number;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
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

function localTarget(
  value: unknown,
): { id: string; thumbnail: string | null } | null {
  const record = strictRecord(value);
  // LibraryDocumentRef carries additional local fields (source, title,
  // revisions). Deliberately inspect only own data properties needed for this
  // derivative and never copy the rest into the analysis model.
  if (!record || !OWN.call(record, 'id') || !OWN.call(record, 'thumbnail'))
    return null;
  const id = own(record, 'id');
  const thumbnail = own(record, 'thumbnail');
  if (typeof id !== 'string' || id.length === 0 || id.length > 256) return null;
  // A selected reference without a local preview is not a visual candidate,
  // but it is not malformed selection provenance either.
  return {
    id,
    thumbnail: isBoundedLocalLibraryThumbnail(thumbnail) ? thumbnail : null,
  };
}

/**
 * Pins the reviewed representative at S1-A1, then samples the remaining
 * thumbnail-bearing selection using project-order quantiles. It does not alter
 * scope, fetch files, decode pixels, or infer authority from image material.
 */
export function createProjectVisualAnalysisSelection(input: {
  readonly representativeDocumentRefId: string;
  readonly selectedTargets: readonly ProjectVisualAnalysisTarget[];
}): ProjectVisualAnalysisSelection | null {
  if (
    !input ||
    typeof input.representativeDocumentRefId !== 'string' ||
    !Array.isArray(input.selectedTargets)
  )
    return null;
  const candidates: { id: string; thumbnail: string }[] = [];
  const ids = new Set<string>();
  for (const target of input.selectedTargets) {
    const candidate = localTarget(target);
    if (!candidate || ids.has(candidate.id)) return null;
    ids.add(candidate.id);
    if (candidate.thumbnail)
      candidates.push({ id: candidate.id, thumbnail: candidate.thumbnail });
  }
  const representative = candidates.find(
    (candidate) => candidate.id === input.representativeDocumentRefId,
  );
  if (!representative) return null;
  const remaining = candidates.filter(
    (candidate) => candidate.id !== representative.id,
  );
  const maximumRemaining = PROJECT_VISUAL_ANALYSIS_MAX_CANDIDATES - 1;
  const selectedRemaining: { id: string; thumbnail: string }[] = [];
  if (remaining.length <= maximumRemaining)
    selectedRemaining.push(...remaining);
  else
    for (let index = 0; index < maximumRemaining; index += 1) {
      const sourceIndex = Math.floor(
        (index * (remaining.length - 1)) / (maximumRemaining - 1),
      );
      selectedRemaining.push(remaining[sourceIndex]!);
    }
  const samples = [representative, ...selectedRemaining].map(
    (candidate, index) =>
      frozen({
        documentRefId: candidate.id,
        thumbnail: candidate.thumbnail,
        token: projectVisualAnalysisTokenForIndex(index)!,
      }),
  );
  return frozen({
    representativeDocumentRefId: representative.id,
    samples: freezeArray(samples),
  });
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

/** Metadata contains only opaque image-coordinate references and no execution or scope authority. */
export function projectVisualAnalysisProviderMetadata(
  bundle: ProjectVisualAnalysisBundle,
): ProjectVisualAnalysisProviderMetadata {
  const parsed = createProjectVisualAnalysisBundle(bundle);
  return frozen({
    detailTokens: freezeArray(parsed.details.map((detail) => detail.token)),
    kind: 'project-visual-analysis-v1',
    sheetTokens: freezeArray(
      parsed.sheets.map((sheet) => freezeArray(sheet.tokens)),
    ),
    transferableCoordinates: false,
  });
}

function imageFromDataUrl(
  documentRef: Pick<Document, 'createElement'>,
  dataUrl: string,
  signal: AbortSignal | undefined,
  deadline: number,
): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = documentRef.createElement('img') as HTMLImageElement;
    let settled = false;
    // The rule sees one write and stops there. That write is on the non-aborted path only, and
    // `clean()` below reads `timer` on the early abort/expired path that returns before the write
    // ever runs -- so hoisting the declaration down to the write would put that read in the TDZ.
    // eslint-disable-next-line prefer-const -- one write, but only on one path; see the note above.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clean = () => {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      image.onload = null;
      image.onerror = null;
    };
    const settle = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clean();
      callback();
    };
    const onAbort = () =>
      settle(() =>
        reject(new Error('Local project thumbnail decode was aborted.')),
      );
    const remaining = deadline - Date.now();
    if (signal?.aborted || remaining <= 0) {
      onAbort();
      return;
    }
    image.onload = () => settle(() => resolve(image));
    image.onerror = () =>
      settle(() =>
        reject(new Error('Could not decode a local project thumbnail.')),
      );
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(
      () =>
        settle(() =>
          reject(new Error('Local project thumbnail decode timed out.')),
        ),
      remaining,
    );
    image.src = dataUrl;
  });
}

function drawContained(
  context: CanvasRenderingContext2D,
  image: CanvasImageSource,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const source = image as { height?: number; width?: number };
  const sourceWidth =
    Number.isFinite(source.width) && source.width! > 0 ? source.width! : width;
  const sourceHeight =
    Number.isFinite(source.height) && source.height! > 0
      ? source.height!
      : height;
  const scale = Math.min(width / sourceWidth, height / sourceHeight);
  const drawWidth = Math.max(1, Math.round(sourceWidth * scale));
  const drawHeight = Math.max(1, Math.round(sourceHeight * scale));
  context.drawImage(
    image,
    x + Math.floor((width - drawWidth) / 2),
    y + Math.floor((height - drawHeight) / 2),
    drawWidth,
    drawHeight,
  );
}

function encodeCanvas(
  canvas: HTMLCanvasElement,
  mimeType: NonNullable<ProjectVisualAnalysisRenderOptions['mimeType']>,
  quality: number | undefined,
  maximum: number,
): string | null {
  try {
    const dataUrl = canvas.toDataURL(mimeType, quality);
    return validImageDataUrl(dataUrl, maximum) ? dataUrl : null;
  } catch {
    return null;
  }
}

function renderExpired(
  options: ProjectVisualAnalysisRenderOptions,
  deadline: number,
): boolean {
  return options.signal?.aborted === true || Date.now() > deadline;
}

/**
 * Creates deterministic, labeled contact sheets and explicitly requested detail
 * derivatives. Any invalid source, decode failure, canvas failure, or byte
 * overrun returns null before a provider request can be assembled.
 */
export async function renderProjectVisualAnalysisBundle(
  selection: ProjectVisualAnalysisSelection,
  options: ProjectVisualAnalysisRenderOptions = {},
): Promise<ProjectVisualAnalysisBundle | null> {
  const documentRef =
    options.documentRef ??
    (typeof document === 'undefined' ? undefined : document);
  const timeoutMs =
    options.timeoutMs ?? PROJECT_VISUAL_ANALYSIS_RENDER_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) return null;
  const deadline = Date.now() + timeoutMs;
  if (
    !documentRef ||
    !selection ||
    !Array.isArray(selection.samples) ||
    selection.samples.length < 1 ||
    selection.samples.length > PROJECT_VISUAL_ANALYSIS_MAX_CANDIDATES
  )
    return null;
  const expectedTokens = selection.samples.map((sample) => sample.token);
  if (
    expectedTokens.some(
      (token, index) => token !== projectVisualAnalysisTokenForIndex(index),
    )
  )
    return null;
  const requestedDetails = options.detailTokens
    ? [...options.detailTokens]
    : [];
  if (
    requestedDetails.length > PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_REVEALS ||
    new Set(requestedDetails).size !== requestedDetails.length ||
    requestedDetails.some((token) => !expectedTokens.includes(token))
  )
    return null;
  if (
    options.quality !== undefined &&
    (!Number.isFinite(options.quality) ||
      options.quality < 0 ||
      options.quality > 1)
  )
    return null;
  const mimeType = options.mimeType ?? 'image/jpeg';
  const quality = options.quality ?? PROJECT_VISUAL_ANALYSIS_DEFAULT_QUALITY;
  const images: HTMLImageElement[] = [];
  let decodedPixels = 0;
  try {
    for (const sample of selection.samples) {
      if (
        renderExpired(options, deadline) ||
        !isBoundedLocalLibraryThumbnail(sample.thumbnail)
      )
        return null;
      const image = await imageFromDataUrl(
        documentRef,
        sample.thumbnail,
        options.signal,
        deadline,
      );
      if (
        renderExpired(options, deadline) ||
        !Number.isSafeInteger(image.naturalWidth) ||
        !Number.isSafeInteger(image.naturalHeight) ||
        image.naturalWidth < 1 ||
        image.naturalHeight < 1 ||
        image.naturalWidth > PROJECT_VISUAL_ANALYSIS_MAX_DECODED_DIMENSION ||
        image.naturalHeight > PROJECT_VISUAL_ANALYSIS_MAX_DECODED_DIMENSION
      )
        return null;
      decodedPixels += image.naturalWidth * image.naturalHeight;
      if (decodedPixels > PROJECT_VISUAL_ANALYSIS_MAX_DECODED_PIXELS)
        return null;
      images.push(image);
    }
    const sheets: ProjectVisualAnalysisSheet[] = [];
    for (
      let start = 0;
      start < selection.samples.length;
      start += PROJECT_VISUAL_ANALYSIS_SHEET_CAPACITY
    ) {
      if (renderExpired(options, deadline)) return null;
      const canvas = documentRef.createElement('canvas') as HTMLCanvasElement;
      canvas.width = PROJECT_VISUAL_ANALYSIS_MAX_DIMENSION;
      canvas.height = PROJECT_VISUAL_ANALYSIS_MAX_DIMENSION;
      const context = canvas.getContext('2d');
      if (!context) return null;
      const samples = selection.samples.slice(
        start,
        start + PROJECT_VISUAL_ANALYSIS_SHEET_CAPACITY,
      );
      const cellWidth =
        PROJECT_VISUAL_ANALYSIS_MAX_DIMENSION /
        PROJECT_VISUAL_ANALYSIS_SHEET_COLUMNS;
      const cellHeight =
        PROJECT_VISUAL_ANALYSIS_MAX_DIMENSION /
        PROJECT_VISUAL_ANALYSIS_SHEET_ROWS;
      context.fillStyle = '#121316';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.font = '600 24px system-ui, sans-serif';
      context.textBaseline = 'top';
      for (let offset = 0; offset < samples.length; offset += 1) {
        if (renderExpired(options, deadline)) return null;
        const sample = samples[offset]!;
        const column = offset % PROJECT_VISUAL_ANALYSIS_SHEET_COLUMNS;
        const row = Math.floor(offset / PROJECT_VISUAL_ANALYSIS_SHEET_COLUMNS);
        const x = Math.round(column * cellWidth);
        const y = Math.round(row * cellHeight);
        drawContained(
          context,
          images[start + offset]!,
          x + 2,
          y + 2,
          Math.floor(cellWidth - 4),
          Math.floor(cellHeight - 4),
        );
        context.fillStyle = 'rgba(5, 8, 14, .8)';
        context.fillRect(x + 5, y + 5, 80, 32);
        context.fillStyle = '#ffffff';
        context.fillText(sample.token, x + 10, y + 8);
      }
      if (renderExpired(options, deadline)) return null;
      const imageDataUrl = encodeCanvas(
        canvas,
        mimeType,
        quality,
        PROJECT_VISUAL_ANALYSIS_MAX_SHEET_ENCODED_BYTES,
      );
      if (!imageDataUrl) return null;
      sheets.push({
        imageDataUrl,
        tokens: samples.map((sample) => sample.token),
      });
    }
    const details: ProjectVisualAnalysisDetail[] = [];
    for (const token of requestedDetails) {
      if (renderExpired(options, deadline)) return null;
      const sampleIndex = expectedTokens.indexOf(token);
      const canvas = documentRef.createElement('canvas') as HTMLCanvasElement;
      canvas.width = PROJECT_VISUAL_ANALYSIS_DETAIL_DIMENSION;
      canvas.height = PROJECT_VISUAL_ANALYSIS_DETAIL_DIMENSION;
      const context = canvas.getContext('2d');
      if (!context) return null;
      context.fillStyle = '#121316';
      context.fillRect(0, 0, canvas.width, canvas.height);
      drawContained(
        context,
        images[sampleIndex]!,
        0,
        0,
        canvas.width,
        canvas.height,
      );
      // Detail requests are stateless at the provider boundary. Paint the
      // opaque request token into the exact derivative bytes so it can be
      // related back to its contact-sheet cell without local IDs or titles.
      context.fillStyle = 'rgba(5, 8, 14, .8)';
      context.fillRect(5, 5, 82, 28);
      context.fillStyle = '#ffffff';
      context.font = '600 18px system-ui, sans-serif';
      context.textBaseline = 'top';
      context.fillText(token, 10, 8);
      const imageDataUrl = encodeCanvas(
        canvas,
        mimeType,
        quality,
        PROJECT_VISUAL_ANALYSIS_MAX_DETAIL_ENCODED_BYTES,
      );
      if (!imageDataUrl) return null;
      details.push({ imageDataUrl, token });
    }
    return createProjectVisualAnalysisBundle(
      {
        details,
        kind: PROJECT_VISUAL_ANALYSIS_BUNDLE_KIND,
        sheets,
        version: PROJECT_VISUAL_ANALYSIS_BUNDLE_VERSION,
      },
      { expectedTokens },
    );
  } catch {
    return null;
  }
}
