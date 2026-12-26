import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Check, Eye, FolderOpen, Images, LoaderCircle, TriangleAlert, X } from 'lucide-react';

import { formatExportBytes } from '@/lib/export/exportByteText';
import { isAvifExportSupported } from '@/lib/export/exportEncoders';
import { downloadBlob } from '@/lib/export/exportFormats';
import {
  combinedPdfFileName,
  CONVERT_FILE_ACCEPT,
  CONVERT_KB_BYTES,
  DEFAULT_CONVERT_SETTINGS,
  formatByteSavingsPercent,
  formatByteTransition,
  isConvertiblePhotoFile,
  isNamingOnlySettingsPatch,
  planConvertedFileNames,
  validateConvertSettings,
  type ConvertSettings,
} from '@/lib/export/convertPhotos/convertPhotosModel';
import {
  buildCombinedPdf,
  buildConvertedZip,
  runConvertBatch,
  saveConvertedToFolder,
  type ConvertItemOutcome,
  type ConvertItemSuccess,
} from '@/lib/export/convertPhotos/convertPhotosPool';
import {
  getHandleFromDataTransferItem,
  scanOpenableFilesInDirectory,
  supportsDirectoryPicker,
} from '@/lib/platform/fsAccess';
import {
  BUTTON_GHOST,
  BUTTON_ICON_SMALL,
  BUTTON_PRIMARY_LARGE,
  BUTTON_SECONDARY,
  BUTTON_SECONDARY_LARGE,
} from '@/ui/primitives/buttonStyles';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';
import { PhotoArches } from '@/ui/primitives/PhotoArches';
import { Tooltip } from '@/ui/primitives/Tooltip';

import type { ConvertPhotosSurfaceProps } from '@/ui/dialogs/ConvertPhotosOwner';
import { CONVERT_PHOTOS_COPY as COPY } from './convertPhotosCopy';
import { ConvertPhotosCompare } from './ConvertPhotosCompare';
import { ConvertPhotosSettingsRail, type ConvertNumericDrafts } from './ConvertPhotosSettingsRail';

interface ConvertFileEntry {
  readonly key: string;
  readonly file: File;
  readonly status: 'idle' | 'converting' | 'done' | 'error';
  readonly outputBlob?: Blob;
  readonly previewBlob?: Blob;
  readonly pdfPageKind?: 'jpeg' | 'rgba';
  readonly dpi?: number | null;
  readonly thumbUrl?: string;
  readonly sourceWidth?: number;
  readonly sourceHeight?: number;
  readonly outputWidth?: number;
  readonly outputHeight?: number;
  readonly hasTransparency?: boolean;
  readonly flattenedTransparency?: boolean;
  readonly fittedQuality?: number | null;
  readonly resizedForCap?: boolean;
  readonly overCap?: boolean;
  readonly hadExif?: boolean;
  readonly exifPreserved?: boolean;
  readonly error?: string;
  readonly selected: boolean;
}

interface SaveReceipt {
  readonly kind: 'done' | 'error';
  readonly message: string;
}

interface CombinedPdfCache {
  readonly blob: Blob;
  readonly selectionKey: string;
}

interface WebkitEntryLike {
  readonly isFile?: boolean;
  readonly isDirectory?: boolean;
  file?: (success: (file: File) => void, error?: () => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: WebkitEntryLike[]) => void, error?: () => void) => void;
  };
}

async function readWebkitEntryFiles(entry: WebkitEntryLike, depth = 0, limit = 500): Promise<File[]> {
  if (depth > 6 || limit <= 0) return [];
  if (entry.isFile && entry.file) {
    return new Promise((resolve) => {
      entry.file!((file) => resolve([file]), () => resolve([]));
    });
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const collected: File[] = [];
    const readBatch = (): Promise<WebkitEntryLike[]> => new Promise((resolve) => {
      reader.readEntries((items) => resolve(items), () => resolve([]));
    });
    for (let round = 0; round < 100 && collected.length < limit; round += 1) {
      const batch = await readBatch();
      if (batch.length === 0) break;
      for (const child of batch) {
        if (collected.length >= limit) break;
        const files = await readWebkitEntryFiles(child, depth + 1, limit - collected.length);
        collected.push(...files);
      }
    }
    return collected;
  }
  return [];
}

let entryIdCounter = 0;
function makeEntry(file: File): ConvertFileEntry {
  entryIdCounter += 1;
  return {
    key: `conv-${entryIdCounter}`,
    file,
    status: 'idle',
    selected: true,
  };
}

function revokeSoon(urls: readonly string[]): void {
  if (urls.length === 0) return;
  window.setTimeout(() => {
    for (const url of urls) URL.revokeObjectURL(url);
  }, 100);
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export function ConvertPhotosDialog({ initialFiles, onClose, registerClose }: ConvertPhotosSurfaceProps) {
  const [entries, setEntries] = useState<ConvertFileEntry[]>(() =>
    (initialFiles ?? []).filter(isConvertiblePhotoFile).map(makeEntry),
  );
  const [settings, setSettings] = useState<ConvertSettings>(DEFAULT_CONVERT_SETTINGS);
  const [numericDrafts, setNumericDrafts] = useState<ConvertNumericDrafts>({
    longestSidePx: String(DEFAULT_CONVERT_SETTINGS.longestSidePx),
    percent: String(DEFAULT_CONVERT_SETTINGS.percent),
    maxKb: String(DEFAULT_CONVERT_SETTINGS.maxKb),
    startNumber: String(DEFAULT_CONVERT_SETTINGS.startNumber),
  });
  const [avifSupported, setAvifSupported] = useState<boolean>(true);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [staleResults, setStaleResults] = useState(false);
  const [notice, setNotice] = useState<string>('');
  const [receipt, setReceipt] = useState<SaveReceipt | null>(null);
  const [dragging, setDragging] = useState(false);
  const [compareKey, setCompareKey] = useState<string | null>(null);
  const [runMaxKb, setRunMaxKb] = useState<number | undefined>(undefined);
  const [combinedPdfCache, setCombinedPdfCache] = useState<CombinedPdfCache | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const batchRef = useRef<{ stop: () => void } | null>(null);
  const saveAbortRef = useRef<AbortController | null>(null);
  const saveLiveRef = useRef(false);
  const mountedRef = useRef(true);
  const thumbUrlsRef = useRef<Set<string>>(new Set());
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  useEffect(() => {
    mountedRef.current = true;
    const thumbUrls = thumbUrlsRef.current;
    void isAvifExportSupported().then((ok) => {
      if (mountedRef.current) setAvifSupported(ok);
    });
    return () => {
      mountedRef.current = false;
      saveLiveRef.current = false;
      saveAbortRef.current?.abort();
      saveAbortRef.current = null;
      batchRef.current?.stop();
      batchRef.current = null;
      const staleThumbs = [...thumbUrls];
      thumbUrls.clear();
      revokeSoon(staleThumbs);
    };
  }, []);

  const stopWork = useCallback(() => {
    saveLiveRef.current = false;
    saveAbortRef.current?.abort();
    saveAbortRef.current = null;
    batchRef.current?.stop();
    batchRef.current = null;
    setRunning(false);
    setSaving(null);
    setEntries((prev) =>
      prev.some((entry) => entry.status === 'converting')
        ? prev.map((entry) => (entry.status === 'converting' ? { ...entry, status: 'idle' } : entry))
        : prev,
    );
  }, []);

  useLayoutEffect(() => {
    registerClose(() => {
      stopWork();
      onClose();
    });
    return () => registerClose(null);
  }, [onClose, registerClose, stopWork]);

  const updateSettings = useCallback((patch: Partial<ConvertSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    setReceipt(null);
    if (!isNamingOnlySettingsPatch(patch) && entriesRef.current.some((entry) => entry.status === 'done')) {
      setStaleResults(true);
      setCombinedPdfCache(null);
    }
  }, []);

  const updateNumericDraft = useCallback(
    (field: keyof ConvertNumericDrafts, raw: string) => {
      setNumericDrafts((prev) => ({ ...prev, [field]: raw }));
      const trimmed = raw.trim();
      if (field === 'startNumber') {
        if (trimmed === '') return;
        const parsed = Number(trimmed);
        if (Number.isFinite(parsed)) {
          updateSettings({ startNumber: Math.max(0, Math.min(99_999, Math.round(parsed))) });
        }
        return;
      }
      const parsed = trimmed === '' ? Number.NaN : Number(trimmed);
      updateSettings({ [field]: parsed } as Partial<ConvertSettings>);
    },
    [updateSettings],
  );

  const commitStartNumberBlur = useCallback(() => {
    const trimmed = numericDrafts.startNumber.trim();
    if (trimmed === '' || !Number.isFinite(Number(trimmed))) {
      updateSettings({ startNumber: DEFAULT_CONVERT_SETTINGS.startNumber });
      setNumericDrafts((prev) => ({ ...prev, startNumber: String(DEFAULT_CONVERT_SETTINGS.startNumber) }));
      return;
    }
    const clamped = Math.max(0, Math.min(99_999, Math.round(Number(trimmed))));
    updateSettings({ startNumber: clamped });
    setNumericDrafts((prev) => ({ ...prev, startNumber: String(clamped) }));
  }, [numericDrafts.startNumber, updateSettings]);

  const addFiles = useCallback((incoming: readonly File[], skippedExtra = 0) => {
    const usable = incoming.filter(isConvertiblePhotoFile);
    const skipped = incoming.length - usable.length + skippedExtra;
    if (skipped > 0) setNotice(COPY.skippedUnsupported(skipped));
    else setNotice('');
    if (usable.length === 0) return;
    setReceipt(null);
    setCombinedPdfCache(null);
    // In combined PDF max-KB mode, adding photos changes every page's size budget.
    if (
      settings.format === 'pdf'
      && settings.pdfMode === 'one-file'
      && settings.qualityMode === 'max-kb'
      && entriesRef.current.some((entry) => entry.status === 'done')
    ) {
      setStaleResults(true);
    }
    setEntries((prev) => [...prev, ...usable.map(makeEntry)]);
  }, [settings.format, settings.pdfMode, settings.qualityMode]);

  const pickFolder = useCallback(async () => {
    if (!supportsDirectoryPicker()) return;
    try {
      const dir = await window.showDirectoryPicker!({ mode: 'read' });
      const scan = await scanOpenableFilesInDirectory(
        dir,
        (name) => isConvertiblePhotoFile({ name, type: '' }),
        { maxDepth: 6, maxFiles: 500 },
      );
      addFiles(scan.entries.map((entry) => entry.file), scan.unreadableFiles.length);
    } catch (error) {
      if (isAbortError(error)) return;
      setNotice('Could not read the chosen folder.');
    }
  }, [addFiles]);

  const handleDrop = useCallback(async (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    if (running || saving !== null) return;

    const items = Array.from(event.dataTransfer.items ?? []).filter((item) => item.kind === 'file');
    const handlePromises = items.map((item) => getHandleFromDataTransferItem(item));
    const webkitEntries = items.map((item) =>
      (item as DataTransferItem & { webkitGetAsEntry?: () => WebkitEntryLike | null }).webkitGetAsEntry?.() ?? null,
    );
    const directFiles = Array.from(event.dataTransfer.files ?? []);
    const handles = handlePromises.length > 0 ? await Promise.all(handlePromises) : [];
    const collected: File[] = [];
    let skipped = 0;

    const hasDir = handles.some((h) => h?.kind === 'directory');
    if (hasDir) {
      for (const handle of handles) {
        if (!handle) continue;
        if (handle.kind === 'directory') {
          try {
            const scan = await scanOpenableFilesInDirectory(
              handle,
              (name) => isConvertiblePhotoFile({ name, type: '' }),
              { maxDepth: 6, maxFiles: 500 },
            );
            collected.push(...scan.entries.map((entry) => entry.file));
            skipped += scan.unreadableFiles.length;
          } catch {
            skipped += 1;
          }
        } else {
          try {
            collected.push(await handle.getFile());
          } catch {
            skipped += 1;
          }
        }
      }
      addFiles(collected, skipped);
      return;
    }

    if (webkitEntries.some((entry) => entry?.isDirectory)) {
      for (const entry of webkitEntries) {
        if (!entry) continue;
        const files = await readWebkitEntryFiles(entry, 0, 500 - collected.length);
        collected.push(...files);
      }
      addFiles(collected);
      return;
    }

    addFiles(directFiles);
  }, [addFiles, running, saving]);

  const clearEntries = useCallback(() => {
    stopWork();
    setCompareKey(null);
    setReceipt(null);
    setNotice('');
    setStaleResults(false);
    setCombinedPdfCache(null);
    const stale = [...thumbUrlsRef.current];
    thumbUrlsRef.current.clear();
    setEntries([]);
    revokeSoon(stale);
  }, [stopWork]);

  const removeEntry = useCallback((key: string) => {
    setCombinedPdfCache(null);
    setEntries((prev) => {
      const target = prev.find((e) => e.key === key);
      if (target?.thumbUrl) {
        thumbUrlsRef.current.delete(target.thumbUrl);
        revokeSoon([target.thumbUrl]);
      }
      return prev.filter((e) => e.key !== key);
    });
    setCompareKey((current) => (current === key ? null : current));
  }, []);

  const plannedNames = useMemo(() => planConvertedFileNames(entries.map((e) => e.file), settings), [entries, settings]);
  const settingsError = useMemo(() => validateConvertSettings(settings), [settings]);
  const isOnePdf = settings.format === 'pdf' && settings.pdfMode === 'one-file';
  const isLossless = settings.format === 'png';
  const locked = running || saving !== null;

  const doneEntries = useMemo(() => entries.filter((e) => e.status === 'done' && e.outputBlob), [entries]);
  const idleEntries = useMemo(() => entries.filter((e) => e.status === 'idle'), [entries]);
  const selectedDone = useMemo(() => doneEntries.filter((e) => e.selected), [doneEntries]);
  const failedCount = useMemo(() => entries.filter((e) => e.status === 'error').length, [entries]);
  const finishedCount = doneEntries.length + failedCount;
  const hasDone = doneEntries.length > 0;
  const hasWaiting = hasDone && !staleResults && idleEntries.length > 0;

  const selectedSavePairs = useMemo(() => {
    const pairs: Array<{ readonly entry: ConvertFileEntry; readonly name: string }> = [];
    entries.forEach((entry, idx) => {
      if (entry.status === 'done' && entry.selected && entry.outputBlob) {
        pairs.push({ entry, name: plannedNames[idx]! });
      }
    });
    return pairs;
  }, [entries, plannedNames]);

  const selectedSelectionKey = useMemo(
    () => selectedSavePairs.map(({ entry }) => entry.key).join(','),
    [selectedSavePairs],
  );
  const matchingCombinedPdf = isOnePdf && combinedPdfCache && combinedPdfCache.selectionKey === selectedSelectionKey
    ? combinedPdfCache.blob
    : null;

  const assembleCombinedPdfForCurrentSelection = useCallback(async (
    pagesSource: readonly ConvertFileEntry[],
  ): Promise<Blob | null> => {
    if (pagesSource.length === 0) return null;
    const controller = new AbortController();
    saveAbortRef.current?.abort();
    saveAbortRef.current = controller;
    saveLiveRef.current = true;
    setSaving(COPY.buildingPdf);
    try {
      const pdfBlob = await buildCombinedPdf(
        pagesSource.map((entry) => ({
          blob: entry.previewBlob ?? entry.outputBlob!,
          width: entry.outputWidth ?? entry.sourceWidth ?? 1,
          height: entry.outputHeight ?? entry.sourceHeight ?? 1,
          kind: entry.pdfPageKind ?? 'jpeg',
          dpi: entry.dpi ?? null,
        })),
        {
          signal: controller.signal,
          onProgress: (done, total) => {
            if (mountedRef.current && saveLiveRef.current) {
              setSaving(COPY.buildingPdfProgress(done, total));
            }
          },
        },
      );
      if (!mountedRef.current || !saveLiveRef.current || controller.signal.aborted) return null;
      const selectionKey = pagesSource.map((entry) => entry.key).join(',');
      setCombinedPdfCache({ blob: pdfBlob, selectionKey });
      return pdfBlob;
    } catch (error) {
      if (isAbortError(error)) return null;
      throw error;
    } finally {
      if (saveAbortRef.current === controller) saveAbortRef.current = null;
      saveLiveRef.current = false;
      if (mountedRef.current) setSaving(null);
    }
  }, []);

  const startConvert = useCallback((onlyIdle = false) => {
    if (locked || entries.length === 0 || settingsError) return;
    if (settings.format === 'avif' && !avifSupported) return;

    const targets = onlyIdle ? entries.filter((entry) => entry.status === 'idle') : entries;
    if (targets.length === 0) return;

    batchRef.current?.stop();
    saveAbortRef.current?.abort();
    saveAbortRef.current = null;
    setReceipt(null);
    setNotice('');
    setStaleResults(false);
    setCombinedPdfCache(null);
    setCompareKey(null);
    setRunning(true);
    const activeMaxKb = settings.qualityMode === 'max-kb' ? settings.maxKb : undefined;
    setRunMaxKb(activeMaxKb);

    const snapshotKeys = targets.map((entry) => entry.key);
    const snapshotFiles = targets.map((entry) => entry.file);
    const targetKeySet = new Set(snapshotKeys);
    const runIsOnePdf = settings.format === 'pdf' && settings.pdfMode === 'one-file';

    if (!onlyIdle) {
      setEntries((prev) =>
        prev.map((entry) => ({
          ...entry,
          status: 'idle',
          outputBlob: undefined,
          previewBlob: undefined,
          pdfPageKind: undefined,
          dpi: undefined,
          outputWidth: undefined,
          outputHeight: undefined,
          flattenedTransparency: undefined,
          fittedQuality: undefined,
          resizedForCap: undefined,
          overCap: undefined,
          hadExif: undefined,
          exifPreserved: undefined,
          error: undefined,
          selected: true,
        })),
      );
    }

    const completedByKey = new Map<string, ConvertItemSuccess>();
    const handleOutcome = (outcome: ConvertItemOutcome) => {
      if (!mountedRef.current) return;
      const targetKey = snapshotKeys[outcome.index];
      if (!targetKey) return;
      if (outcome.ok) completedByKey.set(targetKey, outcome);
      let thumbUrl: string | undefined;
      if (outcome.ok && outcome.thumbBlob) {
        thumbUrl = URL.createObjectURL(outcome.thumbBlob);
        thumbUrlsRef.current.add(thumbUrl);
      }
      setEntries((prev) =>
        prev.map((entry) => {
          if (entry.key !== targetKey) return entry;
          if (thumbUrl && entry.thumbUrl) {
            thumbUrlsRef.current.delete(entry.thumbUrl);
            revokeSoon([entry.thumbUrl]);
          }
          if (!outcome.ok) {
            return { ...entry, status: 'error', error: outcome.error, selected: false };
          }
          return {
            ...entry,
            status: 'done',
            outputBlob: outcome.blob,
            previewBlob: outcome.previewBlob,
            pdfPageKind: outcome.pdfPageKind,
            dpi: outcome.dpi,
            thumbUrl: thumbUrl ?? entry.thumbUrl,
            sourceWidth: outcome.sourceWidth,
            sourceHeight: outcome.sourceHeight,
            outputWidth: outcome.outputWidth,
            outputHeight: outcome.outputHeight,
            hasTransparency: outcome.hasTransparency,
            flattenedTransparency: outcome.flattenedTransparency,
            fittedQuality: outcome.fittedQuality,
            resizedForCap: outcome.resizedForCap,
            overCap: outcome.overCap,
            hadExif: outcome.hadExif,
            exifPreserved: outcome.exifPreserved,
            error: undefined,
            selected: true,
          };
        }),
      );
    };

    let stoppedLocally = false;
    const run = runConvertBatch({
      files: snapshotFiles,
      settings,
      pdfPageCount: runIsOnePdf ? entries.length : undefined,
      onStart: (index) => {
        if (!mountedRef.current) return;
        const targetKey = snapshotKeys[index];
        if (!targetKey) return;
        setEntries((prev) =>
          prev.map((entry) => (entry.key === targetKey && entry.status === 'idle' ? { ...entry, status: 'converting' } : entry)),
        );
      },
      onOutcome: handleOutcome,
    });
    const wrapped = {
      stop: () => {
        stoppedLocally = true;
        run.stop();
      },
    };
    batchRef.current = wrapped;

    void run.done.then(async () => {
      if (!mountedRef.current) return;
      if (batchRef.current === wrapped) batchRef.current = null;
      setRunning(false);
      // Clear any in-flight rows back to idle if the run stopped early.
      setEntries((prev) =>
        prev.some((entry) => targetKeySet.has(entry.key) && entry.status === 'converting')
          ? prev.map((entry) => (targetKeySet.has(entry.key) && entry.status === 'converting' ? { ...entry, status: 'idle' } : entry))
          : prev,
      );

      if (!stoppedLocally && runIsOnePdf) {
        const readyPages: ConvertFileEntry[] = [];
        for (const entry of entriesRef.current) {
          const fresh = completedByKey.get(entry.key);
          if (fresh) {
            readyPages.push({
              ...entry,
              status: 'done',
              outputBlob: fresh.blob,
              previewBlob: fresh.previewBlob,
              pdfPageKind: fresh.pdfPageKind,
              dpi: fresh.dpi,
              sourceWidth: fresh.sourceWidth,
              sourceHeight: fresh.sourceHeight,
              outputWidth: fresh.outputWidth,
              outputHeight: fresh.outputHeight,
              selected: true,
            });
          } else if (onlyIdle && entry.status === 'done' && entry.selected && entry.outputBlob) {
            readyPages.push(entry);
          }
        }
        if (readyPages.length > 0) {
          try {
            await assembleCombinedPdfForCurrentSelection(readyPages);
          } catch {
            // Save PDF will retry and report if assembly fails.
          }
        }
      }
    });
  }, [assembleCombinedPdfForCurrentSelection, avifSupported, entries, locked, settings, settingsError]);

  const totalInputBytes = useMemo(() => entries.reduce((sum, e) => sum + e.file.size, 0), [entries]);
  const convertedInputBytes = useMemo(() => doneEntries.reduce((sum, e) => sum + e.file.size, 0), [doneEntries]);
  const selectedInputBytes = useMemo(() => selectedDone.reduce((sum, e) => sum + e.file.size, 0), [selectedDone]);
  const convertedOutputBytes = useMemo(
    () => (matchingCombinedPdf ? matchingCombinedPdf.size : doneEntries.reduce((sum, e) => sum + (e.outputBlob?.size ?? 0), 0)),
    [doneEntries, matchingCombinedPdf],
  );
  const totalSummaryBeforeBytes = matchingCombinedPdf ? selectedInputBytes : convertedInputBytes;
  const flattenedCount = useMemo(
    () => doneEntries.filter((e) => e.flattenedTransparency).length,
    [doneEntries],
  );
  const unpreservedMetadataCount = useMemo(
    () => doneEntries.filter((e) => e.hadExif && !e.exifPreserved).length,
    [doneEntries],
  );
  const maybeTransparentInput = useMemo(
    () => entries.some((e) => /\.(?:png|webp|gif|avif|tiff?)$/iu.test(e.file.name) || e.hasTransparency),
    [entries],
  );
  const willFlattenTransparency = settings.format === 'jpeg'
    || (settings.format === 'pdf' && (settings.qualityMode === 'max-kb' || settings.quality < 95));
  const combinedPdfOverCap = Boolean(
    matchingCombinedPdf
    && runMaxKb !== undefined
    && matchingCombinedPdf.size > Math.round(runMaxKb * CONVERT_KB_BYTES),
  );

  const saveAsZip = useCallback(async () => {
    if (locked || selectedSavePairs.length === 0) return;
    const controller = new AbortController();
    saveAbortRef.current?.abort();
    saveAbortRef.current = controller;
    saveLiveRef.current = true;
    setReceipt(null);
    setSaving(COPY.buildingZip);
    try {
      const zipBlob = await buildConvertedZip(
        selectedSavePairs.map(({ entry, name }) => ({ name, blob: entry.outputBlob! })),
        {
          signal: controller.signal,
          onProgress: (done, total) => {
            if (mountedRef.current && saveLiveRef.current) {
              setSaving(COPY.savingProgress(done, total));
            }
          },
        },
      );
      if (!mountedRef.current || !saveLiveRef.current || controller.signal.aborted) return;
      const zipName = `converted-photos-${selectedSavePairs.length}.zip`;
      downloadBlob(zipBlob, zipName);
      setReceipt({ kind: 'done', message: COPY.savedZipReceipt(selectedSavePairs.length, zipName, zipBlob.size) });
    } catch (error) {
      if (!isAbortError(error) && mountedRef.current) {
        setReceipt({ kind: 'error', message: COPY.saveError });
      }
    } finally {
      if (saveAbortRef.current === controller) saveAbortRef.current = null;
      saveLiveRef.current = false;
      if (mountedRef.current) setSaving(null);
    }
  }, [locked, selectedSavePairs]);

  const saveCombinedPdf = useCallback(async (toFolder: boolean) => {
    if (locked || selectedSavePairs.length === 0) return;
    let directory: FileSystemDirectoryHandle | null = null;
    if (toFolder) {
      if (!supportsDirectoryPicker()) return;
      try {
        directory = await window.showDirectoryPicker!({ mode: 'readwrite' });
      } catch (error) {
        if (isAbortError(error)) return;
        setReceipt({ kind: 'error', message: COPY.saveError });
        return;
      }
    }
    setReceipt(null);
    try {
      const pdfBlob = matchingCombinedPdf
        ?? await assembleCombinedPdfForCurrentSelection(selectedSavePairs.map(({ entry }) => entry));
      if (!pdfBlob || !mountedRef.current) return;
      const pdfName = combinedPdfFileName(settings.combinedPdfName);
      if (directory) {
        saveLiveRef.current = true;
        setSaving(COPY.savingProgress(0, 1));
        try {
          const result = await saveConvertedToFolder(
            directory,
            [{ name: pdfName, blob: pdfBlob }],
            () => mountedRef.current && saveLiveRef.current,
          );
          if (mountedRef.current && !result.stopped) {
            setReceipt({ kind: 'done', message: COPY.savedFolderReceipt(result.saved, directory.name) });
          }
        } finally {
          saveLiveRef.current = false;
          if (mountedRef.current) setSaving(null);
        }
      } else {
        downloadBlob(pdfBlob, pdfName);
        setReceipt({ kind: 'done', message: COPY.savedPdfReceipt(selectedSavePairs.length, pdfName, pdfBlob.size) });
      }
    } catch (error) {
      if (!isAbortError(error) && mountedRef.current) {
        setReceipt({ kind: 'error', message: COPY.saveError });
      }
    }
  }, [assembleCombinedPdfForCurrentSelection, locked, matchingCombinedPdf, selectedSavePairs, settings.combinedPdfName]);

  const saveToFolder = useCallback(async () => {
    if (locked || selectedSavePairs.length === 0 || !supportsDirectoryPicker()) return;
    if (isOnePdf) {
      await saveCombinedPdf(true);
      return;
    }
    let directory: FileSystemDirectoryHandle;
    try {
      // Request folder picker before any await so browser user activation stays valid.
      directory = await window.showDirectoryPicker!({ mode: 'readwrite' });
    } catch (error) {
      if (isAbortError(error)) return;
      setReceipt({ kind: 'error', message: COPY.saveError });
      return;
    }
    saveLiveRef.current = true;
    setReceipt(null);
    setSaving(COPY.savingProgress(0, selectedSavePairs.length));
    try {
      const result = await saveConvertedToFolder(
        directory,
        selectedSavePairs.map(({ entry, name }) => ({ name, blob: entry.outputBlob! })),
        () => mountedRef.current && saveLiveRef.current,
        ({ saved, total }) => {
          if (mountedRef.current && saveLiveRef.current) setSaving(COPY.savingProgress(saved, total));
        },
      );
      if (mountedRef.current && !result.stopped) {
        setReceipt({ kind: 'done', message: COPY.savedFolderReceipt(result.saved, directory.name) });
      }
    } catch {
      if (mountedRef.current) setReceipt({ kind: 'error', message: COPY.saveError });
    } finally {
      saveLiveRef.current = false;
      if (mountedRef.current) setSaving(null);
    }
  }, [isOnePdf, locked, saveCombinedPdf, selectedSavePairs]);

  const comparableEntries = useMemo(
    () => entries.map((entry, idx) => ({ entry, name: plannedNames[idx]! })).filter(({ entry }) => entry.status === 'done' && entry.outputBlob),
    [entries, plannedNames],
  );
  const comparePosition = compareKey ? comparableEntries.findIndex(({ entry }) => entry.key === compareKey) : -1;
  const activeCompare = comparePosition >= 0 ? comparableEntries[comparePosition]! : null;

  const stepCompare = useCallback((delta: -1 | 1) => {
    if (comparableEntries.length <= 1 || comparePosition < 0) return;
    const nextIdx = (comparePosition + delta + comparableEntries.length) % comparableEntries.length;
    setCompareKey(comparableEntries[nextIdx]!.entry.key);
  }, [comparableEntries, comparePosition]);

  const expanded = entries.length > 0;
  const directorySupported = supportsDirectoryPicker();
  const totalSavings = hasDone ? formatByteSavingsPercent(totalSummaryBeforeBytes, convertedOutputBytes) : null;
  const firstPreviewName = entries.length > 0 ? plannedNames[0]! : null;

  return (
    <div
      data-convert-photos-expanded={expanded || undefined}
      onDragOver={(event) => {
        if (locked || !event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => { void handleDrop(event); }}
      className="-mx-4 -mb-4 flex min-h-0 flex-1 flex-col overflow-hidden text-[12px] text-primary"
    >
      <input
        ref={fileInputRef}
        hidden
        multiple
        type="file"
        accept={CONVERT_FILE_ACCEPT}
        aria-label={COPY.choosePhotos}
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? []);
          event.target.value = '';
          addFiles(picked);
        }}
      />

      {!expanded ? (
        <div className="p-4">
          <div
            data-convert-drop-zone=""
            className={`rounded-floating border border-dashed p-6 text-center transition-colors duration-150 ease-pro ${dragging ? 'border-accent bg-accent-surface' : 'border-hairline bg-control-fill'}`}
          >
            <DialogEmptyState
              spot="photoDrop"
              title={COPY.dropHint}
              message={COPY.dropDetail}
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    className={BUTTON_PRIMARY_LARGE}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {COPY.choosePhotos}
                  </button>
                  {directorySupported ? (
                    <button
                      type="button"
                      className={BUTTON_SECONDARY_LARGE}
                      onClick={() => { void pickFolder(); }}
                    >
                      <FolderOpen aria-hidden="true" className="h-4 w-4" />
                      {COPY.chooseFolder}
                    </button>
                  ) : null}
                </div>
              }
            />
          </div>
          {notice ? <p role="status" className="mt-3 text-[12px] text-secondary">{notice}</p> : null}
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto px-4 pb-3 pt-1 md:grid-cols-[312px_minmax(0,1fr)] md:overflow-hidden">
          <ConvertPhotosSettingsRail
            locked={locked}
            dragging={dragging}
            entryCount={entries.length}
            totalInputBytes={totalInputBytes}
            settings={settings}
            numericDrafts={numericDrafts}
            avifSupported={avifSupported}
            isOnePdf={isOnePdf}
            isLossless={isLossless}
            willFlattenTransparency={willFlattenTransparency}
            maybeTransparentInput={maybeTransparentInput}
            flattenedCount={flattenedCount}
            unpreservedMetadataCount={unpreservedMetadataCount}
            firstInputName={entries[0]?.file.name ?? null}
            firstPreviewName={firstPreviewName}
            onAddMore={() => fileInputRef.current?.click()}
            onClearAll={clearEntries}
            onUpdateSettings={updateSettings}
            onUpdateNumericDraft={updateNumericDraft}
            onCommitStartNumberBlur={commitStartNumberBlur}
          />

          {/* Right column: file list or large side-by-side comparison */}
          <section
            aria-label="Files and results"
            className="flex min-h-0 min-w-0 flex-col gap-3 md:overflow-hidden"
          >
            {activeCompare ? (
              <ConvertPhotosCompare
                item={{
                  file: activeCompare.entry.file,
                  outputName: activeCompare.name,
                  outputBlob: activeCompare.entry.outputBlob!,
                  previewBlob: activeCompare.entry.previewBlob,
                  isPdfPage: isOnePdf,
                  sourceWidth: activeCompare.entry.sourceWidth ?? 1,
                  sourceHeight: activeCompare.entry.sourceHeight ?? 1,
                  outputWidth: activeCompare.entry.outputWidth ?? activeCompare.entry.sourceWidth ?? 1,
                  outputHeight: activeCompare.entry.outputHeight ?? activeCompare.entry.sourceHeight ?? 1,
                  hasTransparency: activeCompare.entry.hasTransparency ?? false,
                  flattenedTransparency: activeCompare.entry.flattenedTransparency ?? false,
                  fittedQuality: activeCompare.entry.fittedQuality ?? null,
                  resizedForCap: activeCompare.entry.resizedForCap ?? false,
                  overCap: activeCompare.entry.overCap ?? false,
                  hadExif: activeCompare.entry.hadExif,
                  exifPreserved: activeCompare.entry.exifPreserved,
                }}
                position={comparePosition}
                total={comparableEntries.length}
                maxKb={isOnePdf ? undefined : runMaxKb}
                onBack={() => setCompareKey(null)}
                onStep={stepCompare}
              />
            ) : (
              <>
                <div className="flex min-h-8 flex-wrap items-center gap-2">
                  <div className="mr-auto flex min-w-0 flex-wrap items-baseline gap-2.5">
                    {hasDone ? (
                      <>
                        <span data-convert-total="" className="text-[14px] font-semibold tabular-nums text-primary">
                          {formatByteTransition(totalSummaryBeforeBytes, convertedOutputBytes)}
                        </span>
                        {totalSavings ? (
                          <span className="rounded-full bg-control-fill px-2 py-0.5 text-[11px] font-medium tabular-nums text-secondary">
                            {totalSavings}
                          </span>
                        ) : null}
                        <span className="text-[12px] tabular-nums text-secondary">
                          {COPY.convertedSummary(doneEntries.length, failedCount)}
                        </span>
                      </>
                    ) : (
                      <p className="text-[12px] text-secondary">
                        {running
                          ? COPY.convertingProgress(finishedCount, entries.length)
                          : COPY.readyPrompt(entries.length)}
                      </p>
                    )}
                  </div>
                  {hasDone && !running && doneEntries.length > 1 ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        className={BUTTON_GHOST}
                        disabled={locked || selectedDone.length === 0}
                        onClick={() => setEntries((prev) => prev.map((e) => (e.status === 'done' ? { ...e, selected: false } : e)))}
                      >
                        {COPY.clearSelection}
                      </button>
                      <button
                        type="button"
                        className={BUTTON_SECONDARY}
                        disabled={locked || selectedDone.length === doneEntries.length}
                        onClick={() => setEntries((prev) => prev.map((e) => (e.status === 'done' ? { ...e, selected: true } : e)))}
                      >
                        {COPY.selectAll(doneEntries.length)}
                      </button>
                    </div>
                  ) : null}
                </div>

                {receipt ? (
                  <div
                    role="status"
                    data-convert-receipt={receipt.kind}
                    className={`flex items-center gap-2 rounded-floating px-3 py-2 text-[12px] ${receipt.kind === 'error' ? 'bg-warn-surface text-primary' : 'bg-success-surface text-primary'}`}
                  >
                    {receipt.kind === 'error'
                      ? <TriangleAlert aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-warn" />
                      : <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-success" />}
                    <span>{receipt.message}</span>
                  </div>
                ) : null}

                {staleResults && !running ? (
                  <p role="status" data-convert-stale-note="" className="rounded-floating bg-control-fill px-3 py-1.5 text-[11px] text-secondary">
                    {COPY.settingsChangedNote}
                  </p>
                ) : null}

                {hasWaiting && !running ? (
                  <p role="status" data-convert-waiting-note="" className="rounded-floating bg-control-fill px-3 py-1.5 text-[11px] text-secondary">
                    {COPY.unconvertedNote(idleEntries.length, doneEntries.length)}
                  </p>
                ) : null}

                {combinedPdfOverCap && runMaxKb !== undefined && !running ? (
                  <p role="status" className="rounded-floating bg-control-fill px-3 py-1.5 text-[11px] text-secondary">
                    {COPY.combinedPdfOverCap(runMaxKb)}
                  </p>
                ) : null}

                {notice ? (
                  <p role="status" className="text-[12px] text-secondary">{notice}</p>
                ) : null}

                <ul
                  data-convert-list=""
                  aria-label="Photos to convert"
                  className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1"
                >
                  {entries.map((entry, index) => {
                    const outName = isOnePdf ? entry.file.name : plannedNames[index]!;
                    const sizeBefore = formatExportBytes(entry.file.size);
                    const sizeAfter = entry.outputBlob ? formatExportBytes(entry.outputBlob.size) : null;
                    const rowSavings = !isOnePdf && entry.outputBlob ? formatByteSavingsPercent(entry.file.size, entry.outputBlob.size) : null;
                    const dimsChanged = entry.sourceWidth && entry.outputWidth
                      && (entry.sourceWidth !== entry.outputWidth || entry.sourceHeight !== entry.outputHeight);
                    const notes: string[] = [];
                    if (entry.flattenedTransparency) notes.push(COPY.rowTransparencyNote);
                    if (entry.hadExif && !entry.exifPreserved) notes.push(COPY.rowMetadataNotKept);
                    if (!isOnePdf && entry.resizedForCap && runMaxKb !== undefined) notes.push(COPY.rowResizedForCap(runMaxKb));
                    if (!isOnePdf && entry.overCap && runMaxKb !== undefined) notes.push(COPY.rowOverCap(runMaxKb));

                    return (
                      <li
                        key={entry.key}
                        data-convert-row={entry.status}
                        className="flex min-h-14 items-center gap-3 rounded-floating bg-control-fill px-3 py-2"
                      >
                        {entry.status === 'done' ? (
                          <Checkbox
                            aria-label={COPY.rowSelect(entry.file.name)}
                            label={<span className="sr-only">{COPY.rowSelect(entry.file.name)}</span>}
                            checked={entry.selected}
                            disabled={locked}
                            onChange={(event) => {
                              const checked = event.target.checked;
                              setEntries((prev) => prev.map((e) => (e.key === entry.key ? { ...e, selected: checked } : e)));
                            }}
                          />
                        ) : (
                          <span aria-hidden="true" className="flex h-4 w-4 shrink-0 items-center justify-center">
                            {entry.status === 'converting' ? (
                              <LoaderCircle className="h-3.5 w-3.5 animate-spin text-secondary" />
                            ) : entry.status === 'error' ? (
                              <TriangleAlert className="h-3.5 w-3.5 text-warn" />
                            ) : null}
                          </span>
                        )}

                        <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded bg-panel">
                          {entry.thumbUrl ? (
                            <img src={entry.thumbUrl} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <Images aria-hidden="true" className="h-4 w-4 text-muted" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {entry.status === 'done' ? (
                              <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-success" />
                            ) : null}
                            <p className="truncate text-[12px] font-medium text-primary" title={entry.file.name}>
                              {entry.file.name}
                            </p>
                            {!isOnePdf && outName !== entry.file.name ? (
                              <span className="truncate text-[11px] text-muted" title={outName}>
                                → {outName}
                              </span>
                            ) : null}
                          </div>

                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums text-secondary">
                            {entry.status === 'done' && sizeAfter ? (
                              <>
                                <span>{sizeBefore} → {sizeAfter}</span>
                                {rowSavings ? <span className="text-muted">({rowSavings})</span> : null}
                                {entry.sourceWidth && entry.sourceHeight && entry.outputWidth && entry.outputHeight ? (
                                  <span className="text-muted">
                                    {dimsChanged
                                      ? `${COPY.dimensions(entry.sourceWidth, entry.sourceHeight)} → ${COPY.dimensions(entry.outputWidth, entry.outputHeight)}`
                                      : COPY.dimensions(entry.outputWidth, entry.outputHeight)}
                                  </span>
                                ) : null}
                              </>
                            ) : entry.status === 'error' ? (
                              <span className="text-ai-error-raised">{entry.error}</span>
                            ) : entry.status === 'converting' ? (
                              <span>{sizeBefore} · {COPY.rowConverting}</span>
                            ) : (
                              <span>{sizeBefore} · {COPY.rowWaiting}</span>
                            )}
                          </div>

                          {notes.length > 0 ? (
                            <p className="mt-0.5 text-[11px] text-muted">{notes.join(' · ')}</p>
                          ) : null}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {entry.status === 'done' && entry.outputBlob ? (
                            <button
                              type="button"
                              data-convert-compare-btn=""
                              className={BUTTON_SECONDARY}
                              disabled={locked}
                              onClick={() => setCompareKey(entry.key)}
                            >
                              <Eye aria-hidden="true" className="h-3.5 w-3.5" />
                              {COPY.rowCompare}
                            </button>
                          ) : null}
                          {!locked ? (
                            <Tooltip content={COPY.rowRemove(entry.file.name)} side="left">
                              <button
                                type="button"
                                className={BUTTON_ICON_SMALL}
                                aria-label={COPY.rowRemove(entry.file.name)}
                                onClick={() => removeEntry(entry.key)}
                              >
                                <X aria-hidden="true" className="h-3.5 w-3.5" />
                              </button>
                            </Tooltip>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </section>
        </div>
      )}

      <footer
        role="group"
        aria-label="Convert and save"
        className="flex shrink-0 flex-wrap items-center gap-3 border-t border-hairline bg-dialog-footer px-4 py-3 text-[12px]"
      >
        {locked ? (
          <button type="button" data-convert-stop="" className={BUTTON_SECONDARY_LARGE} onClick={stopWork}>
            {COPY.stopAction}
          </button>
        ) : null}

        <div className="min-w-0 flex-1 basis-52 space-y-1">
          <div role="status" aria-live="polite">
            {running ? (
              <p className="tabular-nums text-primary">{COPY.convertingProgress(finishedCount, entries.length)}</p>
            ) : saving ? (
              <p className="tabular-nums text-primary">{saving}</p>
            ) : settingsError ? (
              <p className="text-ai-error-raised">{settingsError}</p>
            ) : hasDone ? (
              <p className="tabular-nums text-secondary">
                {formatByteTransition(totalSummaryBeforeBytes, convertedOutputBytes)}
                {totalSavings ? ` (${totalSavings})` : ''}
              </p>
            ) : null}
          </div>
          {running ? (
            <div
              role="progressbar"
              aria-label="Converting photos"
              aria-valuemin={0}
              aria-valuemax={entries.length}
              aria-valuenow={finishedCount}
              className="w-full max-w-80"
            >
              <PhotoArches done={finishedCount} failed={failedCount} total={entries.length} />
            </div>
          ) : null}
        </div>

        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {!locked && expanded ? (
            <>
              <button
                type="button"
                data-convert-run=""
                className={hasDone && !staleResults && !hasWaiting ? BUTTON_SECONDARY_LARGE : BUTTON_PRIMARY_LARGE}
                disabled={Boolean(settingsError) || (settings.format === 'avif' && !avifSupported)}
                onClick={() => startConvert(hasWaiting)}
              >
                {hasWaiting
                  ? COPY.convertRemainingAction(idleEntries.length)
                  : hasDone
                    ? COPY.convertAgainAction
                    : COPY.convertAction}
              </button>

              {selectedSavePairs.length > 0 && !staleResults ? (
                isOnePdf ? (
                  <>
                    <button
                      type="button"
                      data-convert-save-pdf=""
                      className={hasWaiting ? BUTTON_SECONDARY_LARGE : BUTTON_PRIMARY_LARGE}
                      onClick={() => { void saveCombinedPdf(false); }}
                    >
                      {hasWaiting ? COPY.savePdfPartialAction(selectedSavePairs.length) : COPY.savePdfAction}
                    </button>
                    {directorySupported ? (
                      <button
                        type="button"
                        data-convert-save-folder=""
                        className={BUTTON_SECONDARY_LARGE}
                        onClick={() => { void saveToFolder(); }}
                      >
                        {hasWaiting ? COPY.saveFolderPartialAction(selectedSavePairs.length) : COPY.saveFolderAction}
                      </button>
                    ) : null}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      data-convert-save-zip=""
                      className={hasWaiting || directorySupported ? BUTTON_SECONDARY_LARGE : BUTTON_PRIMARY_LARGE}
                      onClick={() => { void saveAsZip(); }}
                    >
                      {hasWaiting ? COPY.saveZipPartialAction(selectedSavePairs.length) : COPY.saveZipAction}
                    </button>
                    {directorySupported ? (
                      <button
                        type="button"
                        data-convert-save-folder=""
                        className={hasWaiting ? BUTTON_SECONDARY_LARGE : BUTTON_PRIMARY_LARGE}
                        onClick={() => { void saveToFolder(); }}
                      >
                        {hasWaiting ? COPY.saveFolderPartialAction(selectedSavePairs.length) : COPY.saveFolderAction}
                      </button>
                    ) : null}
                  </>
                )
              ) : null}
            </>
          ) : null}
        </div>
      </footer>
    </div>
  );
}
