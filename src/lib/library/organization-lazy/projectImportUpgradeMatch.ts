import { linkedSourceName } from '@/lib/library/linkedSource';
import {
  projectPhotoHead,
  readPhotoReplacement,
  versionEpochInReplacement,
  type ProjectPhotoHead,
} from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef } from '@/lib/library/types';

export type ImportUpgradePairWarning =
  | 'smaller'
  | 'different-shape'
  | 'smaller-and-different-shape';

export interface ImportUpgradeMatchPair {
  readonly stem: string;
  readonly existingId: string;
  readonly incomingId: string;
  readonly title: string;
  readonly incomingFileName: string;
  readonly existingWidth: number;
  readonly existingHeight: number;
  readonly incomingWidth: number;
  readonly incomingHeight: number;
  readonly existingHead: ProjectPhotoHead;
  readonly incomingHead: ProjectPhotoHead;
  readonly sizeChange: 'larger' | 'same' | 'smaller';
  readonly matchedAsCopy: boolean;
  readonly looksDifferent: boolean;
  readonly comparisonUnavailable: boolean;
  readonly hasEdits: boolean;
  readonly warning: ImportUpgradePairWarning | null;
  readonly defaultSelected: boolean;
}

export interface ImportUpgradeSizeSummary {
  readonly kind: 'larger' | 'mixed-larger' | 'same' | 'smaller' | 'mixed';
  readonly minBeforeEdge: number;
  readonly maxBeforeEdge: number;
  readonly minAfterEdge: number;
  readonly maxAfterEdge: number;
  readonly largerCount: number;
  readonly smallerCount: number;
  readonly differentShapeCount: number;
}

const KNOWN_PHOTO_EXTENSION = /\.(?:jpe?g|jpe|png|webp|gif|tiff?|bmp|avif|heic|heif|hif|psd|psb|ora|gates|gimpshop)$/iu;
const TRAILING_PAREN_COPY = /\s*\(\d{1,4}\)$/u;
const TRAILING_WORD_COPY = /(?:\s*[-_]\s*|\s+)copy(?:\s*[-_]?\s*\d{1,4})?$/iu;

/**
 * Mirrors `productToneGroup` in `src/lib/marketplace/toneMatch.ts` and adds
 * generic angle, export, and camera-roll stems that never identify one SKU.
 */
const GENERIC_WORD_STEM = /^(?:images?|photos?|pictures?|pics?|shots?|captures?|scans?|screenshots?|screen\s*shots?|untitled|front|side|back|rear|top|bottom|left|right|detail|closeup|close-up|main|hero|angle|view|thumbnails?|thumbs?|previews?|downloads?|default|placeholders?|samples?|temp|tmp|exports?|final|edited|edit|new)(?:[\s._-]*\d.*)?$/u;
const CAMERA_IMG_STEM = /^(?:img|mvimg)(?:[\s._-]*[a-z]?\d[\d\s._-]*)?$/u;
const CAMERA_DSC_STEM = /^(?:dsc[a-z]?|pxl)(?:$|[\s._-].*|\d.*)/u;
const SHORT_PURE_DIGITS = /^\d{1,3}$/u;

/** Relative aspect change above integer-rounding noise at small thumbnail edges (~2%). */
const SHAPE_LOG_RATIO_TOLERANCE = 0.02;

function extractExactUpgradeStem(rawName: string): string | null {
  const slash = Math.max(rawName.lastIndexOf('/'), rawName.lastIndexOf('\\'));
  let stem = rawName.slice(slash + 1).normalize('NFKC').trim();
  if (!stem) return null;
  stem = stem.replace(KNOWN_PHOTO_EXTENSION, '').trim();
  stem = stem.toLowerCase().replace(/\s+/gu, ' ').trim();
  return stem.length >= 2 ? stem : null;
}

/**
 * Normalizes a file name or photo title to a comparable product stem, returning
 * `null` for generic camera/placeholder names or short numbers that would
 * falsely pair unrelated photos.
 */
export function normalizePhotoUpgradeStem(rawName: string): string | null {
  let stem = extractExactUpgradeStem(rawName);
  if (!stem) return null;
  for (let pass = 0; pass < 4; pass += 1) {
    const stripped = stem
      .replace(TRAILING_PAREN_COPY, '')
      .replace(TRAILING_WORD_COPY, '')
      .trim();
    if (stripped === stem) break;
    stem = stripped;
  }
  stem = stem.replace(/\s+/gu, ' ').trim();
  if (stem.length < 2 || !/[\p{L}\p{N}]/u.test(stem)) return null;
  if (SHORT_PURE_DIGITS.test(stem)) return null;
  if (GENERIC_WORD_STEM.test(stem) || CAMERA_IMG_STEM.test(stem) || CAMERA_DSC_STEM.test(stem)) {
    return null;
  }
  return stem;
}

/**
 * True when the photo's current head carries kept edits (extra layers, a saved
 * revision beyond initial ingest, or an earlier version saved in the current
 * replacement epoch). A photo that was only replaced by an earlier import
 * upgrade has no kept edits on its current head.
 */
export function photoHasKeptEdits(ref: LibraryDocumentRef): boolean {
  if (ref.layerCount > 1) return true;
  if ((ref.revisionAtAdd ?? 1) > 1) return true;
  const replacement = readPhotoReplacement(ref);
  if (!replacement) {
    return (ref.versions?.length ?? 0) > 0 || ref.originalHandle !== undefined || ref.originalFolder !== undefined;
  }
  const activeEpoch = replacement.lineage?.activeEpoch ?? 1;
  return (ref.versions ?? []).some(
    version => versionEpochInReplacement(replacement, version.id) === activeEpoch,
  );
}

export function classifyImportUpgradeDimensions(
  existingWidth: number,
  existingHeight: number,
  incomingWidth: number,
  incomingHeight: number,
): {
  readonly sizeChange: 'larger' | 'same' | 'smaller';
  readonly warning: ImportUpgradePairWarning | null;
  readonly defaultSelected: boolean;
} {
  const existingArea = existingWidth * existingHeight;
  const incomingArea = incomingWidth * incomingHeight;
  const isSmaller = incomingArea < existingArea
    || (incomingWidth <= existingWidth && incomingHeight <= existingHeight
      && (incomingWidth < existingWidth || incomingHeight < existingHeight));
  const existingRatio = existingWidth / Math.max(1, existingHeight);
  const incomingRatio = incomingWidth / Math.max(1, incomingHeight);
  const isDifferentShape = Math.abs(Math.log(incomingRatio / Math.max(1e-6, existingRatio))) > SHAPE_LOG_RATIO_TOLERANCE;
  const sizeChange: 'larger' | 'same' | 'smaller' = isSmaller
    ? 'smaller'
    : incomingArea > existingArea || incomingWidth > existingWidth || incomingHeight > existingHeight
      ? 'larger'
      : 'same';
  const warning: ImportUpgradePairWarning | null = isSmaller && isDifferentShape
    ? 'smaller-and-different-shape'
    : isSmaller
      ? 'smaller'
      : isDifferentShape
        ? 'different-shape'
        : null;
  return { sizeChange, warning, defaultSelected: warning === null };
}

export function summarizeImportUpgradeMatches(pairs: readonly ImportUpgradeMatchPair[]): ImportUpgradeSizeSummary | null {
  if (pairs.length === 0) return null;
  const larger = pairs.filter(pair => pair.sizeChange === 'larger');
  const smaller = pairs.filter(pair => pair.sizeChange === 'smaller');
  const differentShapeCount = pairs.filter(pair => pair.warning === 'different-shape' || pair.warning === 'smaller-and-different-shape').length;
  const sample = larger.length > 0 ? larger : pairs;
  let minBeforeEdge = Infinity;
  let maxBeforeEdge = 0;
  let minAfterEdge = Infinity;
  let maxAfterEdge = 0;
  for (const pair of sample) {
    const beforeEdge = Math.max(pair.existingWidth, pair.existingHeight);
    const afterEdge = Math.max(pair.incomingWidth, pair.incomingHeight);
    if (beforeEdge < minBeforeEdge) minBeforeEdge = beforeEdge;
    if (beforeEdge > maxBeforeEdge) maxBeforeEdge = beforeEdge;
    if (afterEdge < minAfterEdge) minAfterEdge = afterEdge;
    if (afterEdge > maxAfterEdge) maxAfterEdge = afterEdge;
  }
  const kind: ImportUpgradeSizeSummary['kind'] = larger.length === pairs.length
    ? 'larger'
    : larger.length > 0
      ? 'mixed-larger'
      : smaller.length === pairs.length
        ? 'smaller'
        : smaller.length > 0
          ? 'mixed'
          : 'same';
  return {
    kind,
    minBeforeEdge,
    maxBeforeEdge,
    minAfterEdge,
    maxAfterEdge,
    largerCount: larger.length,
    smallerCount: smaller.length,
    differentShapeCount,
  };
}

function defaultPause(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const finish = () => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(finish, 0);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface FindImportUpgradeMatchesInput {
  readonly documents: readonly LibraryDocumentRef[];
  readonly priorDocumentIds: ReadonlySet<string>;
  readonly written?: readonly { readonly id: string; readonly fileName?: string }[];
  readonly attemptedSourceNames?: readonly string[];
  readonly evaluateVisualMismatches?: (
    pairs: readonly ImportUpgradeMatchPair[],
  ) => Promise<ReadonlyMap<string, boolean>>;
  readonly signal?: AbortSignal;
  readonly pause?: () => Promise<void>;
}

/**
 * Pairs newly imported photos with pre-existing project photos by normalized
 * stem. Any stem appearing more than once on either side is left unpaired so an
 * ambiguous match never proposes overwriting the wrong photo.
 */
export async function findImportUpgradeMatches(
  input: FindImportUpgradeMatchesInput,
): Promise<ImportUpgradeMatchPair[]> {
  const { documents, priorDocumentIds, written, attemptedSourceNames, signal } = input;
  signal?.throwIfAborted();
  const pause = input.pause ?? (() => defaultPause(signal));
  if (priorDocumentIds.size === 0 || documents.length < 2) return [];

  const idCounts = new Map<string, number>();
  for (const doc of documents) {
    idCounts.set(doc.id, (idCounts.get(doc.id) ?? 0) + 1);
  }

  const writtenFileNames = new Map<string, string>();
  const writtenIds = written ? new Set<string>() : null;
  if (written) {
    for (const entry of written) {
      writtenIds?.add(entry.id);
      if (entry.fileName) writtenFileNames.set(entry.id, entry.fileName);
    }
  }

  const attemptedStemCounts = new Map<string, number>();
  if (attemptedSourceNames) {
    let sliceStart = performance.now();
    for (const sourceName of attemptedSourceNames) {
      if (performance.now() - sliceStart > 5) {
        await pause();
        sliceStart = performance.now();
      }
      const stem = normalizePhotoUpgradeStem(sourceName);
      if (stem) attemptedStemCounts.set(stem, (attemptedStemCounts.get(stem) ?? 0) + 1);
    }
  }

  const existingByStem = new Map<string, { readonly ref: LibraryDocumentRef; readonly exactStem: string }[]>();
  const incomingByStem = new Map<string, { readonly ref: LibraryDocumentRef; readonly fileName: string; readonly exactStem: string }[]>();
  let sliceStart = performance.now();

  for (const ref of documents) {
    if (performance.now() - sliceStart > 5) {
      await pause();
      sliceStart = performance.now();
    }
    // Folder-linked photos are refused by replaceProjectImportUpgrades until their Keep/Undo twin lands.
    if (ref.source.kind === 'placeholder' || ref.source.kind === 'folder' || idCounts.get(ref.id) !== 1) continue;
    if (priorDocumentIds.has(ref.id)) {
      const rawName = ref.title || (linkedSourceName(ref) ?? '');
      const exactStem = extractExactUpgradeStem(rawName);
      const stem = normalizePhotoUpgradeStem(rawName);
      if (!stem || !exactStem) continue;
      const entry = { ref, exactStem };
      const bucket = existingByStem.get(stem);
      if (bucket) bucket.push(entry);
      else existingByStem.set(stem, [entry]);
      continue;
    }
    if (writtenIds && !writtenIds.has(ref.id)) continue;
    const fileName = writtenFileNames.get(ref.id) ?? linkedSourceName(ref) ?? ref.title;
    const exactStem = extractExactUpgradeStem(fileName);
    const stem = normalizePhotoUpgradeStem(fileName);
    if (!stem || !exactStem) continue;
    const entry = { ref, fileName, exactStem };
    const bucket = incomingByStem.get(stem);
    if (bucket) bucket.push(entry);
    else incomingByStem.set(stem, [entry]);
  }

  const candidates: { readonly pair: ImportUpgradeMatchPair; readonly canAutoSelect: boolean }[] = [];
  for (const [stem, incomingBucket] of incomingByStem) {
    if (incomingBucket.length !== 1) continue;
    if ((attemptedStemCounts.get(stem) ?? 1) > 1) continue;
    const existingBucket = existingByStem.get(stem);
    if (!existingBucket || existingBucket.length !== 1) continue;
    const existing = existingBucket[0]!;
    const incoming = incomingBucket[0]!;
    if (existing.ref.id === incoming.ref.id) continue;
    const existingHead = projectPhotoHead(existing.ref);
    const incomingHead = projectPhotoHead(incoming.ref);
    if (!existingHead || !incomingHead) continue;
    const classification = classifyImportUpgradeDimensions(
      existing.ref.width,
      existing.ref.height,
      incoming.ref.width,
      incoming.ref.height,
    );
    // Same name and same pixel size (with different bytes, since identical bytes
    // are skipped at ingest) is kept as a normal import rather than offered as a replace.
    if (classification.sizeChange === 'same') continue;
    const matchedAsCopy = existing.exactStem !== incoming.exactStem;
    const canAutoSelect = classification.defaultSelected && !matchedAsCopy;
    candidates.push({
      canAutoSelect,
      pair: {
        stem,
        existingId: existing.ref.id,
        incomingId: incoming.ref.id,
        title: existing.ref.title,
        incomingFileName: incoming.fileName,
        existingWidth: existing.ref.width,
        existingHeight: existing.ref.height,
        incomingWidth: incoming.ref.width,
        incomingHeight: incoming.ref.height,
        existingHead,
        incomingHead,
        sizeChange: classification.sizeChange,
        matchedAsCopy,
        looksDifferent: false,
        // Fail closed: a pair stays unticked until picture comparison explicitly passes.
        comparisonUnavailable: true,
        hasEdits: photoHasKeptEdits(existing.ref),
        warning: classification.warning,
        defaultSelected: false,
      },
    });
  }

  if (candidates.length === 0) return [];
  if (!input.evaluateVisualMismatches) {
    return candidates.map(entry => entry.pair);
  }

  signal?.throwIfAborted();
  let mismatches: ReadonlyMap<string, boolean> | null = null;
  try {
    mismatches = await input.evaluateVisualMismatches(candidates.map(entry => entry.pair));
  } catch (error) {
    if (signal?.aborted) throw error;
    mismatches = null;
  }
  signal?.throwIfAborted();

  return candidates.map(({ pair, canAutoSelect }) => {
    const verdict = mismatches?.get(pair.existingId);
    if (verdict === false) {
      return {
        ...pair,
        looksDifferent: false,
        comparisonUnavailable: false,
        defaultSelected: canAutoSelect,
      };
    }
    if (verdict === true) {
      return {
        ...pair,
        looksDifferent: true,
        comparisonUnavailable: false,
        defaultSelected: false,
      };
    }
    return {
      ...pair,
      looksDifferent: false,
      comparisonUnavailable: true,
      defaultSelected: false,
    };
  });
}
