import {
  isValidProductMetadata,
  MAX_PRODUCT_HANDLE_CHARS,
  MAX_PRODUCT_IMAGE_POSITION,
  MAX_PRODUCT_SKU_CHARS,
  MAX_PRODUCT_TITLE_CHARS,
  mutateProject,
  type ProjectMutationResult,
} from '@/lib/library/libraryDb';
import type {
  LibraryDocumentProductMetadata,
  LibraryDocumentRef,
} from '@/lib/library/types';

export const MAX_PRODUCT_CSV_BYTES = 32 * 1024 * 1024;
export const MAX_PRODUCT_CSV_ROWS = 20_000;
const CHUNK_READ_BYTES = 256 * 1024;
const MAX_RETAINED_CELL_CHARS = 4_096;
const MAX_QUOTED_FIELD_RUN = 65_536;
const MATCH_SLICE_SIZE = 200;

const IMAGE_EXTENSION_PATTERN = /\.(?:jpe?g|png|webp|gif|bmp|tiff?|avif|psd|psb|ora|gimpshop)$/iu;

const SKU_HEADERS = new Set([
  'variant sku',
  'sku',
  'product sku',
  'item sku',
  'item code',
  'product code',
  'part number',
  'model',
]);
const HANDLE_HEADERS = new Set([
  'handle',
  'product handle',
  'url handle',
  'slug',
]);
const TITLE_HEADERS = new Set([
  'title',
  'product title',
  'name',
  'product name',
  'item name',
]);
const VARIANT_IMAGE_HEADERS = new Set([
  'variant image',
  'variant image url',
]);
const IMAGE_HEADERS = new Set([
  'image src',
  'image',
  'image url',
  'image file',
  'image filename',
  'filename',
  'file name',
  'photo',
  'images',
]);
const POSITION_HEADERS = new Set([
  'image position',
  'position',
  'image order',
  'sort order',
]);

export interface ParsedProductImageRef {
  readonly fileName: string;
  readonly fileNameLower: string;
  readonly stemLower: string;
  readonly position?: number;
}

export interface ProductListCandidate {
  readonly key: string;
  readonly sku?: string;
  readonly skuLower?: string;
  readonly handle?: string;
  readonly handleLower?: string;
  readonly title?: string;
  readonly images: readonly ParsedProductImageRef[];
}

export type ProductListParseErrorReason =
  | 'empty-file'
  | 'file-too-large'
  | 'not-product-list'
  | 'aborted';

export type ProductListParseResult =
  | {
      readonly ok: true;
      readonly candidates: readonly ProductListCandidate[];
      readonly rowCount: number;
      readonly rowsCapped: boolean;
    }
  | {
      readonly ok: false;
      readonly reason: ProductListParseErrorReason;
    };

export interface MatchedPhotoItem {
  readonly photo: LibraryDocumentRef;
  readonly candidate: ProductListCandidate;
  readonly imagePosition?: number;
  readonly matchedBy: 'image' | 'stem' | 'sku-in-name';
}

export interface AmbiguousPhotoItem {
  readonly photo: LibraryDocumentRef;
  readonly candidates: readonly {
    readonly candidate: ProductListCandidate;
    readonly imagePosition?: number;
  }[];
}

export interface ProductListMatchReport {
  readonly matched: readonly MatchedPhotoItem[];
  readonly ambiguous: readonly AmbiguousPhotoItem[];
  readonly unmatched: readonly LibraryDocumentRef[];
  readonly absentProducts: readonly ProductListCandidate[];
  readonly totalProducts: number;
  readonly rowsCapped: boolean;
}

export interface ProductListAssignment {
  readonly photoId: string;
  readonly product: LibraryDocumentProductMetadata;
}

export interface ProductListSaveReceipt {
  readonly projectId: string;
  readonly createdAt: number;
  readonly changes: readonly {
    readonly photoId: string;
    readonly before: LibraryDocumentProductMetadata | undefined;
    readonly after: LibraryDocumentProductMetadata | undefined;
  }[];
}

interface RawExtractedRow {
  readonly sku: string;
  readonly handle: string;
  readonly title: string;
  readonly variantImages: readonly string[];
  readonly galleryImages: readonly string[];
  readonly position?: number;
}

function normalizeHeader(cell: string): string {
  return cell
    .replace(/^\uFEFF/u, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function cleanText(raw: string | undefined, maxChars: number): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]+/gu, ' ').trim().slice(0, maxChars).trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

export function stripImageExtension(name: string): string {
  return name.trim().replace(IMAGE_EXTENSION_PATTERN, '');
}

/**
 * Extracts only the local filename from a CSV image cell. Remote URLs are never
 * fetched; scheme, host, query strings, and fragments are stripped in memory.
 */
export function extractProductImageRef(
  rawValue: string,
  position?: number,
): ParsedProductImageRef | null {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;
  const withoutQuery = trimmed.split(/[?#]/u)[0] ?? '';
  const withoutHost = withoutQuery.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/\\]*/iu, '');
  const segments = withoutHost.split(/[/\\]+/u).filter((part) => part.length > 0);
  const last = segments.at(-1);
  if (!last) return null;
  let decoded = last;
  try {
    decoded = decodeURIComponent(last);
  } catch {
    decoded = last;
  }
  const cleanName = cleanText(decoded, 256);
  if (!cleanName || cleanName === '.' || cleanName === '..') return null;
  const validPos =
    position !== undefined && Number.isInteger(position) && position >= 1 && position <= MAX_PRODUCT_IMAGE_POSITION
      ? position
      : undefined;
  return {
    fileName: cleanName,
    fileNameLower: cleanName.toLowerCase(),
    stemLower: stripImageExtension(cleanName).toLowerCase(),
    ...(validPos !== undefined ? { position: validPos } : {}),
  };
}

function detectDelimiter(sample: string): ',' | ';' | '\t' {
  let quoted = false;
  let commas = 0;
  let semis = 0;
  let tabs = 0;
  for (let i = 0; i < sample.length; i += 1) {
    const ch = sample[i]!;
    if (ch === '"') {
      if (quoted && sample[i + 1] === '"') {
        i += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (!quoted) {
      if (ch === '\r' || ch === '\n') break;
      if (ch === ',') commas += 1;
      else if (ch === ';') semis += 1;
      else if (ch === '\t') tabs += 1;
    }
  }
  if (tabs > commas && tabs >= semis && tabs > 0) return '\t';
  if (semis > commas && semis > 0) return ';';
  return ',';
}

function yieldToMain(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function readBlobBytes(chunk: Blob): Promise<Uint8Array> {
  if (typeof chunk.arrayBuffer === 'function') {
    return new Uint8Array(await chunk.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file slice.'));
    reader.readAsArrayBuffer(chunk);
  });
}

function parsePositivePosition(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!/^\d{1,4}$/u.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return value >= 1 && value <= MAX_PRODUCT_IMAGE_POSITION ? value : undefined;
}

interface ColumnSelection {
  readonly skuIndex: number;
  readonly handleIndex: number;
  readonly titleIndex: number;
  readonly variantImageIndices: readonly number[];
  readonly galleryImageIndices: readonly number[];
  readonly positionIndex: number;
  readonly maxIndex: number;
}

function selectProductColumns(headerRow: readonly string[]): ColumnSelection | null {
  let skuIndex = -1;
  let handleIndex = -1;
  let titleIndex = -1;
  let positionIndex = -1;
  const variantImageIndices: number[] = [];
  const galleryImageIndices: number[] = [];

  for (let index = 0; index < headerRow.length; index += 1) {
    const normalized = normalizeHeader(headerRow[index] ?? '');
    if (!normalized) continue;
    if (skuIndex < 0 && SKU_HEADERS.has(normalized)) skuIndex = index;
    else if (handleIndex < 0 && HANDLE_HEADERS.has(normalized)) handleIndex = index;
    else if (titleIndex < 0 && TITLE_HEADERS.has(normalized)) titleIndex = index;
    else if (VARIANT_IMAGE_HEADERS.has(normalized)) variantImageIndices.push(index);
    else if (IMAGE_HEADERS.has(normalized)) galleryImageIndices.push(index);
    else if (positionIndex < 0 && POSITION_HEADERS.has(normalized)) positionIndex = index;
  }

  const hasIdentity = skuIndex >= 0 || handleIndex >= 0;
  if (!hasIdentity) return null;

  const maxIndex = Math.max(
    skuIndex,
    handleIndex,
    titleIndex,
    positionIndex,
    ...variantImageIndices,
    ...galleryImageIndices,
  );
  return {
    skuIndex,
    handleIndex,
    titleIndex,
    variantImageIndices,
    galleryImageIndices,
    positionIndex,
    maxIndex,
  };
}

function mergeUniqueImages(
  existing: readonly ParsedProductImageRef[],
  incoming: readonly ParsedProductImageRef[],
): ParsedProductImageRef[] {
  const byFile = new Map<string, ParsedProductImageRef>();
  for (const item of existing) byFile.set(item.fileNameLower, item);
  for (const item of incoming) {
    const prior = byFile.get(item.fileNameLower);
    if (!prior) {
      byFile.set(item.fileNameLower, item);
    } else if (prior.position === undefined && item.position !== undefined) {
      byFile.set(item.fileNameLower, item);
    }
  }
  return [...byFile.values()];
}

function assembleProductCandidates(rows: readonly RawExtractedRow[]): ProductListCandidate[] {
  const handleGroups = new Map<string, RawExtractedRow[]>();
  const orderedEntries: ({ kind: 'handle'; key: string } | { kind: 'standalone'; row: RawExtractedRow })[] = [];

  for (const row of rows) {
    const handleClean = cleanText(row.handle, MAX_PRODUCT_HANDLE_CHARS);
    if (handleClean) {
      const key = handleClean.toLowerCase();
      const group = handleGroups.get(key);
      if (group) {
        group.push(row);
      } else {
        handleGroups.set(key, [row]);
        orderedEntries.push({ kind: 'handle', key });
      }
    } else {
      orderedEntries.push({ kind: 'standalone', row });
    }
  }

  const byCandidateKey = new Map<string, ProductListCandidate>();

  const upsertCandidate = (
    sku: string | undefined,
    handle: string | undefined,
    title: string | undefined,
    images: readonly ParsedProductImageRef[],
  ) => {
    if (!sku && !handle) return;
    const skuLower = sku?.toLowerCase();
    const handleLower = handle?.toLowerCase();
    const key = `${skuLower ?? ''}::${handleLower ?? ''}`;
    const prior = byCandidateKey.get(key);
    if (!prior) {
      byCandidateKey.set(key, {
        key,
        ...(sku ? { sku, skuLower } : {}),
        ...(handle ? { handle, handleLower } : {}),
        ...(title ? { title } : {}),
        images,
      });
    } else {
      byCandidateKey.set(key, {
        ...prior,
        ...(prior.title ? {} : title ? { title } : {}),
        images: mergeUniqueImages(prior.images, images),
      });
    }
  };

  for (const entry of orderedEntries) {
    if (entry.kind === 'standalone') {
      const row = entry.row;
      const sku = cleanText(row.sku, MAX_PRODUCT_SKU_CHARS);
      const title = cleanText(row.title, MAX_PRODUCT_TITLE_CHARS);
      if (!sku) continue;
      const images: ParsedProductImageRef[] = [];
      for (const rawImg of [...row.variantImages, ...row.galleryImages]) {
        const parsed = extractProductImageRef(rawImg, row.position);
        if (parsed) images.push(parsed);
      }
      upsertCandidate(sku, undefined, title, mergeUniqueImages([], images));
      continue;
    }

    const group = handleGroups.get(entry.key)!;
    const canonicalHandle = cleanText(group[0]?.handle, MAX_PRODUCT_HANDLE_CHARS);
    let groupTitle: string | undefined;
    const galleryByFile = new Map<string, ParsedProductImageRef>();
    const distinctSkus: string[] = [];
    const seenSkus = new Set<string>();

    for (const row of group) {
      if (!groupTitle) groupTitle = cleanText(row.title, MAX_PRODUCT_TITLE_CHARS);
      for (const rawGallery of row.galleryImages) {
        const parsed = extractProductImageRef(rawGallery, row.position);
        if (parsed && !galleryByFile.has(parsed.fileNameLower)) {
          galleryByFile.set(parsed.fileNameLower, parsed);
        }
      }
      const sku = cleanText(row.sku, MAX_PRODUCT_SKU_CHARS);
      if (sku && !seenSkus.has(sku.toLowerCase())) {
        seenSkus.add(sku.toLowerCase());
        distinctSkus.push(sku);
      }
    }

    if (distinctSkus.length <= 1) {
      const singleSku = distinctSkus[0];
      const allImages: ParsedProductImageRef[] = [...galleryByFile.values()];
      for (const row of group) {
        for (const rawVar of row.variantImages) {
          const parsed = extractProductImageRef(rawVar, row.position);
          if (parsed) allImages.push(galleryByFile.get(parsed.fileNameLower) ?? parsed);
        }
      }
      upsertCandidate(singleSku, canonicalHandle, groupTitle, mergeUniqueImages([], allImages));
      continue;
    }

    // Multi-variant product under one Shopify Handle: bind Variant Image when present, else row Image Src.
    const claimedGalleryFiles = new Set<string>();
    const variantRowsWithSku = group.filter((row) => Boolean(cleanText(row.sku, MAX_PRODUCT_SKU_CHARS)));
    for (const row of variantRowsWithSku) {
      const sku = cleanText(row.sku, MAX_PRODUCT_SKU_CHARS)!;
      const rowTitle = cleanText(row.title, MAX_PRODUCT_TITLE_CHARS) ?? groupTitle;
      const rowImages: ParsedProductImageRef[] = [];
      for (const rawVar of row.variantImages) {
        const parsed = extractProductImageRef(rawVar, row.position);
        if (parsed) {
          const withPos = galleryByFile.get(parsed.fileNameLower) ?? parsed;
          rowImages.push(withPos);
          claimedGalleryFiles.add(parsed.fileNameLower);
        }
      }
      if (rowImages.length === 0) {
        for (const rawGal of row.galleryImages) {
          const parsed = extractProductImageRef(rawGal, row.position);
          if (parsed) {
            rowImages.push(galleryByFile.get(parsed.fileNameLower) ?? parsed);
            claimedGalleryFiles.add(parsed.fileNameLower);
          }
        }
      }
      upsertCandidate(sku, canonicalHandle, rowTitle, mergeUniqueImages([], rowImages));
    }

    // Unclaimed continuation gallery rows on a multi-variant Handle remain possible matches for each variant.
    const unclaimedImages: ParsedProductImageRef[] = [];
    for (const row of group) {
      if (cleanText(row.sku, MAX_PRODUCT_SKU_CHARS)) continue;
      for (const rawGal of row.galleryImages) {
        const parsed = extractProductImageRef(rawGal, row.position);
        if (parsed && !claimedGalleryFiles.has(parsed.fileNameLower)) {
          unclaimedImages.push(galleryByFile.get(parsed.fileNameLower) ?? parsed);
        }
      }
    }
    if (unclaimedImages.length > 0) {
      for (const sku of distinctSkus) {
        upsertCandidate(sku, canonicalHandle, groupTitle, unclaimedImages);
      }
    }
  }

  return [...byCandidateKey.values()];
}

/**
 * Streams a CSV/TSV product list in bounded chunks without blocking the main
 * thread or retaining unused columns (such as HTML descriptions or prices).
 */
export async function parseProductListCsv(
  input: Blob | string,
  options: {
    readonly signal?: AbortSignal;
    readonly onProgress?: (doneBytes: number, totalBytes: number) => void;
  } = {},
): Promise<ProductListParseResult> {
  const { signal, onProgress } = options;
  if (signal?.aborted) return { ok: false, reason: 'aborted' };

  const blob = typeof input === 'string' ? new Blob([input], { type: 'text/csv' }) : input;
  if (blob.size === 0) return { ok: false, reason: 'empty-file' };
  if (blob.size > MAX_PRODUCT_CSV_BYTES) return { ok: false, reason: 'file-too-large' };

  const decoder = new TextDecoder('utf-8', { fatal: false });
  let delimiter: ',' | ';' | '\t' | null = null;
  let columns: ColumnSelection | null = null;
  let headerParsed = false;

  let quoted = false;
  let pendingQuote = false;
  let closedQuote = false;
  let pendingCr = false;
  let quotedRun = 0;
  let field = '';
  let row: string[] = [];

  const extractedRows: RawExtractedRow[] = [];
  let rowsCapped = false;

  const finishField = () => {
    if (!headerParsed || (columns !== null && row.length <= columns.maxIndex)) {
      row.push(field);
    }
    field = '';
    closedQuote = false;
    quotedRun = 0;
  };

  const finishRow = (): 'continue' | 'invalid-header' | 'capped' => {
    finishField();
    const current = row;
    row = [];
    if (current.every((cell) => cell.trim().length === 0)) return 'continue';

    if (!headerParsed) {
      headerParsed = true;
      columns = selectProductColumns(current);
      return columns ? 'continue' : 'invalid-header';
    }

    if (!columns) return 'invalid-header';
    if (extractedRows.length >= MAX_PRODUCT_CSV_ROWS) {
      rowsCapped = true;
      return 'capped';
    }

    const sku = columns.skuIndex >= 0 ? (current[columns.skuIndex] ?? '') : '';
    const handle = columns.handleIndex >= 0 ? (current[columns.handleIndex] ?? '') : '';
    const title = columns.titleIndex >= 0 ? (current[columns.titleIndex] ?? '') : '';
    const variantImages = columns.variantImageIndices
      .map((idx) => current[idx] ?? '')
      .filter((val) => val.trim().length > 0);
    const galleryImages = columns.galleryImageIndices
      .map((idx) => current[idx] ?? '')
      .filter((val) => val.trim().length > 0);
    const position = parsePositivePosition(
      columns.positionIndex >= 0 ? current[columns.positionIndex] : undefined,
    );

    if (sku.trim() || handle.trim()) {
      extractedRows.push({
        sku,
        handle,
        title,
        variantImages,
        galleryImages,
        ...(position !== undefined ? { position } : {}),
      });
    }
    return 'continue';
  };

  const appendFieldChar = (ch: string) => {
    if (field.length < MAX_RETAINED_CELL_CHARS) {
      field += ch;
    }
  };

  const processChunkText = (chunkText: string): 'ok' | 'invalid-header' | 'capped' => {
    const activeDelimiter = delimiter ?? ',';
    for (let i = 0; i < chunkText.length; i += 1) {
      const ch = chunkText[i]!;

      if (pendingQuote) {
        pendingQuote = false;
        if (ch === '"') {
          appendFieldChar('"');
          quotedRun += 1;
          continue;
        }
        quoted = false;
        closedQuote = true;
      }

      if (pendingCr) {
        pendingCr = false;
        if (ch === '\n') continue;
      }

      if (quoted) {
        if (ch === '"') {
          pendingQuote = true;
        } else {
          appendFieldChar(ch);
          quotedRun += 1;
          if (quotedRun >= MAX_QUOTED_FIELD_RUN) {
            // Malformed unclosed quote: bound recovery so one broken cell cannot swallow the file.
            quoted = false;
            closedQuote = true;
          }
        }
        continue;
      }

      if (ch === '"') {
        if (field.length === 0 && !closedQuote) {
          quoted = true;
          quotedRun = 0;
        } else {
          appendFieldChar('"');
        }
      } else if (ch === activeDelimiter) {
        finishField();
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r') pendingCr = true;
        const status = finishRow();
        if (status !== 'continue') return status;
      } else {
        appendFieldChar(ch);
      }
    }
    return 'ok';
  };

  for (let offset = 0; offset < blob.size; offset += CHUNK_READ_BYTES) {
    if (signal?.aborted) return { ok: false, reason: 'aborted' };
    const end = Math.min(blob.size, offset + CHUNK_READ_BYTES);
    const bytes = await readBlobBytes(blob.slice(offset, end));
    if (signal?.aborted) return { ok: false, reason: 'aborted' };

    if (offset === 0) {
      // Binary files (ZIP, JPEG, PDF, Excel .xlsx) carry NUL bytes near the start.
      for (let b = 0; b < Math.min(bytes.length, 4096); b += 1) {
        if (bytes[b] === 0) return { ok: false, reason: 'not-product-list' };
      }
    }

    let text = decoder.decode(bytes, { stream: end < blob.size });
    if (offset === 0 && text.startsWith('\uFEFF')) {
      text = text.slice(1);
    }
    if (delimiter === null) {
      delimiter = detectDelimiter(text);
    }

    const status = processChunkText(text);
    onProgress?.(end, blob.size);
    if (status === 'invalid-header') return { ok: false, reason: 'not-product-list' };
    if (status === 'capped') break;

    if (end < blob.size) {
      await yieldToMain(signal);
    }
  }

  if (signal?.aborted) return { ok: false, reason: 'aborted' };

  if (!rowsCapped) {
    const tail = decoder.decode();
    if (tail.length > 0) {
      const tailStatus = processChunkText(tail);
      if (tailStatus === 'invalid-header') return { ok: false, reason: 'not-product-list' };
    }
    if (pendingQuote) {
      pendingQuote = false;
      quoted = false;
      closedQuote = true;
    }
    if (field.length > 0 || row.length > 0 || closedQuote) {
      const finalStatus = finishRow();
      if (finalStatus === 'invalid-header') return { ok: false, reason: 'not-product-list' };
    }
  }

  if (!headerParsed || !columns) {
    return { ok: false, reason: 'not-product-list' };
  }

  const candidates = assembleProductCandidates(extractedRows);
  if (candidates.length === 0) {
    return { ok: false, reason: 'not-product-list' };
  }

  return {
    ok: true,
    candidates,
    rowCount: extractedRows.length,
    rowsCapped,
  };
}

function isTokenWordChar(ch: string | undefined): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)) {
    return true;
  }
  return code > 127 && /[\p{L}\p{N}]/u.test(ch);
}

/**
 * Classifies how `tokenLower` appears in `haystackLower` on non-alphanumeric
 * boundaries without building a RegExp. When every bounded occurrence is
 * immediately followed by `-` and another alphanumeric token (such as `ABC` in
 * `abc-3`), the hit is marked `hyphen-extended` so the person chooses rather
 * than silently assigning `ABC` to a variant whose own SKU is absent from the CSV.
 */
function matchBoundedSkuToken(
  haystackLower: string,
  tokenLower: string,
): 'none' | 'clean' | 'hyphen-extended' {
  let fromIndex = 0;
  let sawHyphenExtended = false;
  while (fromIndex <= haystackLower.length - tokenLower.length) {
    const found = haystackLower.indexOf(tokenLower, fromIndex);
    if (found < 0) break;
    const beforeChar = found > 0 ? haystackLower[found - 1] : undefined;
    const afterIdx = found + tokenLower.length;
    const afterChar = afterIdx < haystackLower.length ? haystackLower[afterIdx] : undefined;
    if (!isTokenWordChar(beforeChar) && !isTokenWordChar(afterChar)) {
      const followedByHyphenToken =
        afterChar === '-' && isTokenWordChar(haystackLower[afterIdx + 1]);
      if (!followedByHyphenToken) {
        return 'clean';
      }
      sawHyphenExtended = true;
    }
    fromIndex = found + 1;
  }
  return sawHyphenExtended ? 'hyphen-extended' : 'none';
}

function stripLeadingIndexPrefix(stemLower: string): { readonly prefix: string; readonly rest: string } | null {
  const match = /^(\d{1,3})-(.{3,})$/u.exec(stemLower);
  return match ? { prefix: match[1]!, rest: match[2]! } : null;
}

function photoNameTokens(photo: LibraryDocumentRef): {
  readonly exactFileNameLower: string | null;
  readonly stemLower: string;
  readonly handleStemLower: string | null;
  readonly unprefixedStem: { readonly prefix: string; readonly rest: string } | null;
  readonly unprefixedHandleStem: { readonly prefix: string; readonly rest: string } | null;
} {
  const handleName =
    photo.source.kind === 'handle' && typeof photo.source.handle?.name === 'string'
      ? photo.source.handle.name.trim()
      : typeof photo.originalHandle?.name === 'string'
        ? photo.originalHandle.name.trim()
        // A kept folder photo's original lives in `originalFolder`; its name is the path's last segment.
        : photo.originalFolder ? photo.originalFolder.path.split('/').pop()!.trim() || null
        // A photo still linked live to its folder has its file name only in `source.path`.
        : photo.source.kind === 'folder' ? photo.source.path.split('/').pop()!.trim() || null
        : null;
  const trimmedTitle = photo.title.trim();
  const titleHasExt = IMAGE_EXTENSION_PATTERN.test(trimmedTitle);
  const exactFileNameLower = handleName
    ? handleName.toLowerCase()
    : titleHasExt
      ? trimmedTitle.toLowerCase()
      : null;
  const stemLower = stripImageExtension(trimmedTitle).toLowerCase();
  const handleStemLower = handleName ? stripImageExtension(handleName).toLowerCase() : null;
  const unprefixedStem = stripLeadingIndexPrefix(stemLower);
  const unprefixedHandleStem =
    handleStemLower && handleStemLower !== stemLower
      ? stripLeadingIndexPrefix(handleStemLower)
      : null;
  return { exactFileNameLower, stemLower, handleStemLower, unprefixedStem, unprefixedHandleStem };
}

/**
 * Matches project photos to parsed product rows on device in strict priority order:
 * 1. Exact image filename in the CSV's image column;
 * 2. Photo filename stem equal to a SKU or handle;
 * 3. Index-prefixed stem (`12-3700.jpg` -> `3700`) or a SKU contained in the filename,
 *    reported as `sku-in-name` so the person scans and ticks them before saving.
 */
export async function matchPhotosToProductList(
  photos: readonly LibraryDocumentRef[],
  candidates: readonly ProductListCandidate[],
  options: { readonly signal?: AbortSignal; readonly rowsCapped?: boolean } = {},
): Promise<ProductListMatchReport | null> {
  const { signal, rowsCapped = false } = options;

  const byImageFile = new Map<string, { candidate: ProductListCandidate; position?: number }[]>();
  const byImageStem = new Map<string, { candidate: ProductListCandidate; position?: number }[]>();
  const byExactIdentity = new Map<string, ProductListCandidate[]>();
  const skuCandidates: ProductListCandidate[] = [];

  const pushMap = <V,>(map: Map<string, V[]>, key: string, value: V) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };

  for (const candidate of candidates) {
    for (const img of candidate.images) {
      pushMap(byImageFile, img.fileNameLower, { candidate, position: img.position });
      pushMap(byImageStem, img.stemLower, { candidate, position: img.position });
    }
    if (candidate.skuLower) {
      pushMap(byExactIdentity, candidate.skuLower, candidate);
      if (candidate.skuLower.length >= 3) skuCandidates.push(candidate);
    }
    if (candidate.handleLower && candidate.handleLower !== candidate.skuLower) {
      pushMap(byExactIdentity, candidate.handleLower, candidate);
    }
  }

  skuCandidates.sort((a, b) => (b.skuLower?.length ?? 0) - (a.skuLower?.length ?? 0));

  const matched: MatchedPhotoItem[] = [];
  const ambiguous: AmbiguousPhotoItem[] = [];
  const unmatched: LibraryDocumentRef[] = [];
  const referencedCandidateKeys = new Set<string>();

  const dedupeHits = (
    hits: readonly { candidate: ProductListCandidate; imagePosition?: number }[],
  ): { candidate: ProductListCandidate; imagePosition?: number }[] => {
    const seen = new Map<string, { candidate: ProductListCandidate; imagePosition?: number }>();
    for (const hit of hits) {
      const prior = seen.get(hit.candidate.key);
      if (!prior || (prior.imagePosition === undefined && hit.imagePosition !== undefined)) {
        seen.set(hit.candidate.key, hit);
      }
    }
    return [...seen.values()];
  };

  for (let index = 0; index < photos.length; index += 1) {
    if (signal?.aborted) return null;
    if (index > 0 && index % MATCH_SLICE_SIZE === 0) {
      await yieldToMain(signal);
      if (signal?.aborted) return null;
    }

    const photo = photos[index]!;
    const tokens = photoNameTokens(photo);

    // 1. Exact image filename in CSV's image column.
    const tier1Raw = tokens.exactFileNameLower
      ? byImageFile.get(tokens.exactFileNameLower) ?? []
      : byImageStem.get(tokens.stemLower) ?? byImageFile.get(tokens.stemLower) ?? [];
    const tier1 = dedupeHits(
      tier1Raw.map((entry) => ({ candidate: entry.candidate, imagePosition: entry.position })),
    );
    if (tier1.length === 1) {
      const hit = tier1[0]!;
      referencedCandidateKeys.add(hit.candidate.key);
      matched.push({
        photo,
        candidate: hit.candidate,
        ...(hit.imagePosition !== undefined ? { imagePosition: hit.imagePosition } : {}),
        matchedBy: 'image',
      });
      continue;
    }
    if (tier1.length > 1) {
      for (const hit of tier1) referencedCandidateKeys.add(hit.candidate.key);
      ambiguous.push({ photo, candidates: tier1 });
      continue;
    }

    // 2. Photo filename stem equal to a SKU or handle.
    let tier2Raw = byExactIdentity.get(tokens.stemLower) ?? [];
    if (tier2Raw.length === 0 && tokens.handleStemLower && tokens.handleStemLower !== tokens.stemLower) {
      tier2Raw = byExactIdentity.get(tokens.handleStemLower) ?? [];
    }
    const tier2 = dedupeHits(tier2Raw.map((candidate) => ({ candidate })));
    if (tier2.length === 1) {
      const hit = tier2[0]!;
      referencedCandidateKeys.add(hit.candidate.key);
      matched.push({ photo, candidate: hit.candidate, matchedBy: 'stem' });
      continue;
    }
    if (tier2.length > 1) {
      for (const hit of tier2) referencedCandidateKeys.add(hit.candidate.key);
      ambiguous.push({ photo, candidates: tier2 });
      continue;
    }

    // 2b. Stem equal to a SKU or handle only after stripping a leading index prefix
    //     (such as 12-3700.jpg -> 3700). Placed in the unticked contained-SKU group.
    const activeUnprefixed =
      tokens.unprefixedStem && (byExactIdentity.get(tokens.unprefixedStem.rest)?.length ?? 0) > 0
        ? tokens.unprefixedStem
        : tokens.unprefixedHandleStem
            && (byExactIdentity.get(tokens.unprefixedHandleStem.rest)?.length ?? 0) > 0
          ? tokens.unprefixedHandleStem
          : null;
    if (activeUnprefixed) {
      const unprefixedCandidates = [
        ...(byExactIdentity.get(activeUnprefixed.rest) ?? []),
        ...(byExactIdentity.get(activeUnprefixed.prefix) ?? []),
      ];
      const unprefixedHits = dedupeHits(unprefixedCandidates.map((candidate) => ({ candidate })));
      if (unprefixedHits.length === 1) {
        const hit = unprefixedHits[0]!;
        referencedCandidateKeys.add(hit.candidate.key);
        matched.push({ photo, candidate: hit.candidate, matchedBy: 'sku-in-name' });
        continue;
      }
      if (unprefixedHits.length > 1) {
        for (const hit of unprefixedHits) referencedCandidateKeys.add(hit.candidate.key);
        ambiguous.push({ photo, candidates: unprefixedHits });
        continue;
      }
    }

    // 3. A SKU contained in the filename on token boundaries.
    const haystacks =
      tokens.handleStemLower && tokens.handleStemLower !== tokens.stemLower
        ? [tokens.stemLower, tokens.handleStemLower]
        : [tokens.stemLower];

    const boundedByKey = new Map<string, { candidate: ProductListCandidate; hyphenExtended: boolean }>();
    for (const candidate of skuCandidates) {
      const skuLower = candidate.skuLower!;
      let best: 'none' | 'clean' | 'hyphen-extended' = 'none';
      for (const haystack of haystacks) {
        const kind = matchBoundedSkuToken(haystack, skuLower);
        if (kind === 'clean') {
          best = 'clean';
          break;
        }
        if (kind === 'hyphen-extended') {
          best = 'hyphen-extended';
        }
      }
      if (best === 'none') continue;
      const hyphenExtended = best === 'hyphen-extended';
      const prior = boundedByKey.get(candidate.key);
      if (!prior || (prior.hyphenExtended && !hyphenExtended)) {
        boundedByKey.set(candidate.key, { candidate, hyphenExtended });
      }
    }
    const tier3 = [...boundedByKey.values()];

    if (tier3.length === 1 && !tier3[0]!.hyphenExtended) {
      const hit = tier3[0]!;
      referencedCandidateKeys.add(hit.candidate.key);
      matched.push({ photo, candidate: hit.candidate, matchedBy: 'sku-in-name' });
    } else if (tier3.length >= 1) {
      for (const hit of tier3) referencedCandidateKeys.add(hit.candidate.key);
      ambiguous.push({
        photo,
        candidates: tier3.map(({ candidate }) => ({ candidate })),
      });
    } else {
      unmatched.push(photo);
    }
  }

  const absentProducts = candidates.filter((candidate) => !referencedCandidateKeys.has(candidate.key));

  return {
    matched,
    ambiguous,
    unmatched,
    absentProducts,
    totalProducts: candidates.length,
    rowsCapped,
  };
}

export function candidateToProductMetadata(
  candidate: ProductListCandidate,
  imagePosition?: number,
): LibraryDocumentProductMetadata | null {
  const sku = cleanText(candidate.sku, MAX_PRODUCT_SKU_CHARS);
  const handle = cleanText(candidate.handle, MAX_PRODUCT_HANDLE_CHARS);
  const title = cleanText(candidate.title, MAX_PRODUCT_TITLE_CHARS);
  if (!sku && !handle && !title) return null;
  const validPosition =
    imagePosition !== undefined
    && Number.isInteger(imagePosition)
    && imagePosition >= 1
    && imagePosition <= MAX_PRODUCT_IMAGE_POSITION
      ? imagePosition
      : undefined;
  return {
    ...(sku ? { sku } : {}),
    ...(handle ? { handle } : {}),
    ...(title ? { title } : {}),
    ...(validPosition !== undefined ? { imagePosition: validPosition } : {}),
  };
}

function sameProductMetadata(
  left: LibraryDocumentProductMetadata | undefined,
  right: LibraryDocumentProductMetadata | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return left.sku === right.sku
    && left.handle === right.handle
    && left.title === right.title
    && left.imagePosition === right.imagePosition;
}

/**
 * Persists confirmed product matches atomically across the project and returns
 * a receipt capable of undoing the exact changes in one step.
 */
export async function saveProjectProductListMatches(
  projectId: string,
  createdAt: number,
  assignments: readonly ProductListAssignment[],
): Promise<{ result: ProjectMutationResult; receipt: ProductListSaveReceipt | null }> {
  if (assignments.length === 0) {
    return { result: { status: 'missing' }, receipt: null };
  }
  const byPhotoId = new Map<string, LibraryDocumentProductMetadata>();
  for (const entry of assignments) {
    if (!isValidProductMetadata(entry.product)) {
      throw new Error('Cannot store malformed product details.');
    }
    byPhotoId.set(entry.photoId, {
      ...(entry.product.sku !== undefined ? { sku: entry.product.sku } : {}),
      ...(entry.product.handle !== undefined ? { handle: entry.product.handle } : {}),
      ...(entry.product.title !== undefined ? { title: entry.product.title } : {}),
      ...(entry.product.imagePosition !== undefined ? { imagePosition: entry.product.imagePosition } : {}),
    });
  }
  let capturedChanges: ProductListSaveReceipt['changes'] = [];

  const result = await mutateProject(projectId, (project) => {
    if (project.createdAt !== createdAt) return null;
    const changes: {
      photoId: string;
      before: LibraryDocumentProductMetadata | undefined;
      after: LibraryDocumentProductMetadata | undefined;
    }[] = [];

    const nextDocuments = project.documents.map((doc) => {
      const nextProduct = byPhotoId.get(doc.id);
      if (!nextProduct || sameProductMetadata(doc.product, nextProduct)) {
        return doc;
      }
      changes.push({ photoId: doc.id, before: doc.product, after: nextProduct });
      return { ...doc, product: nextProduct };
    });

    if (changes.length === 0) return null;
    capturedChanges = changes;
    return {
      ...project,
      updatedAt: Math.max(Date.now(), project.updatedAt + 1),
      documents: nextDocuments,
    };
  });

  return {
    result,
    receipt:
      result.status === 'changed' && capturedChanges.length > 0
        ? { projectId, createdAt, changes: capturedChanges }
        : null,
  };
}

export async function clearProjectProductDetails(
  projectId: string,
  photoIds: readonly string[],
): Promise<{ result: ProjectMutationResult; receipt: ProductListSaveReceipt | null }> {
  if (photoIds.length === 0) {
    return { result: { status: 'missing' }, receipt: null };
  }
  const wanted = new Set(photoIds);
  let capturedCreatedAt = 0;
  let capturedChanges: ProductListSaveReceipt['changes'] = [];

  const result = await mutateProject(projectId, (project) => {
    const changes: {
      photoId: string;
      before: LibraryDocumentProductMetadata | undefined;
      after: LibraryDocumentProductMetadata | undefined;
    }[] = [];

    const nextDocuments = project.documents.map((doc) => {
      if (!wanted.has(doc.id) || doc.product === undefined) {
        return doc;
      }
      changes.push({ photoId: doc.id, before: doc.product, after: undefined });
      const { product: _cleared, ...updated } = doc;
      return updated;
    });

    if (changes.length === 0) return null;
    capturedCreatedAt = project.createdAt;
    capturedChanges = changes;
    return {
      ...project,
      updatedAt: Math.max(Date.now(), project.updatedAt + 1),
      documents: nextDocuments,
    };
  });

  return {
    result,
    receipt:
      result.status === 'changed' && capturedChanges.length > 0
        ? { projectId, createdAt: capturedCreatedAt, changes: capturedChanges }
        : null,
  };
}

export async function undoProjectProductListMatches(
  receipt: ProductListSaveReceipt,
): Promise<ProjectMutationResult> {
  for (const entry of receipt.changes) {
    if (entry.before !== undefined && !isValidProductMetadata(entry.before)) {
      throw new Error('Cannot restore malformed product details.');
    }
  }
  const byPhotoId = new Map(receipt.changes.map((entry) => [entry.photoId, entry]));
  return mutateProject(receipt.projectId, (project) => {
    if (project.createdAt !== receipt.createdAt) return null;
    let changed = false;
    const nextDocuments = project.documents.map((doc) => {
      const entry = byPhotoId.get(doc.id);
      if (!entry || !sameProductMetadata(doc.product, entry.after)) return doc;
      changed = true;
      const updated: LibraryDocumentRef = { ...doc };
      if (entry.before === undefined) {
        delete updated.product;
      } else {
        updated.product = entry.before;
      }
      return updated;
    });
    if (!changed) return null;
    return {
      ...project,
      updatedAt: Math.max(Date.now(), project.updatedAt + 1),
      documents: nextDocuments,
    };
  });
}
