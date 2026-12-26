/**
 * File ▸ New Photo Mosaic… dialog.
 *
 * Lets a person build a portrait, landscape, or graphic out of 30+ photos from a folder or project,
 * inspect tiles sharply at high zoom, click any tile to view or swap its photo, open the mosaic in
 * the editor, or save it tile-by-tile for print up to 20,000 px PNG or 300 DPI A2/A1 PDF.
 */

import {
  useCallback, useEffect, useMemo, useRef, useState,
  type ChangeEvent, type DragEvent, type RefObject,
} from 'react';
import { ChevronDown, FolderOpen, ImagePlus, Library } from 'lucide-react';

import type { LibraryProject } from '@/lib/library/types';
import { columnsForLongEdge } from '@/lib/image/photoMosaic/photoMosaicGeometry';
import { applyTilePhotoSwap } from '@/lib/image/photoMosaic/photoMosaicMatch';
import {
  DEFAULT_MOSAIC_SETTINGS,
  MIN_MOSAIC_PHOTOS,
  MOSAIC_MIN_REPEAT_DISTANCE,
  type MosaicGapColor,
  type MosaicPhotoDescriptor,
  type MosaicPlan,
  type MosaicSettings,
  type MosaicTileShape,
} from '@/lib/image/photoMosaic/photoMosaicTypes';
import { PhotoMosaicWorkerClient } from '@/lib/image/photoMosaic/photoMosaicWorkerClient';
import type { AnalyzedPhotoResult } from '@/lib/image/photoMosaic/photoMosaicWorkerProtocol';
import { countNoun } from '@/lib/shell/copyFormat';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { NewPhotoMosaic } from '@/ui/icons/glyphs/file';
import { Dialog, Slider } from '@/ui/primitives';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';
import { PHOTO_MOSAIC_COPY as COPY } from './photoMosaicCopy';
import {
  exportMosaicPrintPdf,
  exportMosaicPrintPng,
  openMosaicInEditor,
} from './photoMosaicExport';
import {
  decodeTargetImageFromBlob,
  listMosaicProjects,
  loadMosaicSourcesFromProject,
  loadTargetImageFromTab,
  MOSAIC_PHOTO_ACCEPT,
  mosaicSourcesFromFiles,
  pickFolderMosaicFiles,
  readOpenMosaicTabs,
  requestProjectHandlesReadAccess,
  toWorkerPhotoItems,
  type MosaicSourcePhotoEntry,
  type MosaicTargetImage,
} from './photoMosaicSources';
import { PhotoMosaicStage, type StageThumbnail } from './PhotoMosaicStage';
import { PhotoMosaicTilePanel } from './PhotoMosaicTilePanel';

const DIALOG_WIDTH_CLASS = 'w-[min(1160px,calc(100vw-24px))]';
const PRINT_PNG_SIZES = [6_000, 12_000, 20_000] as const;
const COLUMNS_DEBOUNCE_MS = 120;

interface BusyState {
  readonly kind: 'analyze' | 'export' | 'open';
  readonly label: string;
  readonly fraction: number | null;
}

function buildThumbnailCanvas(photo: AnalyzedPhotoResult): StageThumbnail {
  const canvas = document.createElement('canvas');
  canvas.width = photo.thumbWidth;
  canvas.height = photo.thumbHeight;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (ctx) {
    const rgba = new Uint8ClampedArray(photo.thumbRgba);
    ctx.putImageData(new ImageData(rgba, photo.thumbWidth, photo.thumbHeight), 0, 0);
  }
  let cachedDataUrl: string | null | undefined;
  return {
    photoId: photo.photoId,
    width: photo.thumbWidth,
    height: photo.thumbHeight,
    canvas,
    getDataUrl: () => {
      if (cachedDataUrl !== undefined) return cachedDataUrl;
      try {
        cachedDataUrl = canvas.toDataURL('image/jpeg', 0.82);
      } catch {
        cachedDataUrl = null;
      }
      return cachedDataUrl;
    },
  };
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function PhotoMosaicBody({
  chooseFolderRef,
  chooseTargetRef,
  onBusyChange,
  onDone,
  onSubLayerChange,
  onSubtitle,
  openTabs,
  registerFooter,
}: {
  readonly chooseFolderRef: RefObject<HTMLButtonElement>;
  readonly chooseTargetRef: RefObject<HTMLButtonElement>;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onDone: () => void;
  readonly onSubLayerChange: (open: boolean) => void;
  readonly onSubtitle: (text: string) => void;
  readonly openTabs: ReturnType<typeof readOpenMosaicTabs>;
  readonly registerFooter: (node: React.ReactNode) => void;
}) {
  const actions = useCanvasActions();
  const workerRef = useRef<PhotoMosaicWorkerClient | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const targetPickedManuallyRef = useRef(false);
  const targetInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const sidebarRef = useRef<HTMLDivElement | null>(null);

  const [projects, setProjects] = useState<readonly LibraryProject[]>([]);
  const [projectsMenuOpen, setProjectsMenuOpen] = useState(false);

  const [target, setTarget] = useState<MosaicTargetImage | null>(null);
  const [activeTargetTabId, setActiveTargetTabId] = useState<string | null>(openTabs[0]?.tabId ?? null);
  const [loadingTarget, setLoadingTarget] = useState<boolean>(openTabs.length > 0);
  const [sourceEntries, setSourceEntries] = useState<readonly MosaicSourcePhotoEntry[]>([]);
  const [analyzedPhotos, setAnalyzedPhotos] = useState<readonly AnalyzedPhotoResult[]>([]);
  const [thumbnailsById, setThumbnailsById] = useState<ReadonlyMap<string, StageThumbnail>>(() => new Map());
  /** Named folder or project label only; loose file picks display clean photo counts without chaining "+ N files". */
  const [namedSourceLabel, setNamedSourceLabel] = useState<string | null>(null);
  const [ungrantedHandles, setUngrantedHandles] = useState<readonly FileSystemFileHandle[]>([]);
  const [missingOriginals, setMissingOriginals] = useState(0);

  const [settings, setSettings] = useState<MosaicSettings>(DEFAULT_MOSAIC_SETTINGS);
  const [debouncedColumns, setDebouncedColumns] = useState<number>(DEFAULT_MOSAIC_SETTINGS.columns);
  const [plan, setPlan] = useState<MosaicPlan | null>(null);
  const baseAssignmentsRef = useRef<readonly number[]>([]);
  /** Preserves user-chosen tile swaps (`tileIndex -> photoId`) across photo-pool additions. */
  const manualSwapsRef = useRef<Map<number, string>>(new Map());
  const lastGridKeyRef = useRef<string>('');
  const sourceEntriesRef = useRef<readonly MosaicSourcePhotoEntry[]>([]);
  sourceEntriesRef.current = sourceEntries;

  const [selectedTileIndex, setSelectedTileIndex] = useState<number | null>(null);
  const [printLongEdge, setPrintLongEdge] = useState<number>(12_000);

  const [busy, setBusy] = useState<BusyState | null>(null);
  const [matching, setMatching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const getWorker = useCallback((): PhotoMosaicWorkerClient => {
    if (!workerRef.current) workerRef.current = new PhotoMosaicWorkerClient();
    return workerRef.current;
  }, []);

  // Propagate busy and sub-layer states so Escape closes the projects popover or selected tile before the dialog.
  useEffect(() => {
    onBusyChange(busy !== null);
  }, [busy, onBusyChange]);

  useEffect(() => {
    onSubLayerChange(selectedTileIndex !== null || projectsMenuOpen);
  }, [onSubLayerChange, projectsMenuOpen, selectedTileIndex]);

  // Bring the selected tile panel into full view cleanly at the top of the sidebar without slicing top controls.
  useEffect(() => {
    if (selectedTileIndex !== null && sidebarRef.current) {
      sidebarRef.current.scrollTop = 0;
    }
  }, [selectedTileIndex]);

  useEffect(() => {
    if (!busy && selectedTileIndex === null && !projectsMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (busy) {
        activeAbortRef.current?.abort();
      } else if (projectsMenuOpen) {
        setProjectsMenuOpen(false);
      } else if (selectedTileIndex !== null) {
        setSelectedTileIndex(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [busy, projectsMenuOpen, selectedTileIndex]);

  // Revoke previous target Object URL when replaced or unmounted.
  useEffect(() => {
    const url = target?.previewIsObjectUrl ? target.previewUrl : null;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [target]);

  // Clean up all workers and active operations when the dialog visit unmounts.
  useEffect(() => () => {
    activeAbortRef.current?.abort();
    workerRef.current?.dispose();
    workerRef.current = null;
  }, []);

  // Debounce `Tiles across` slider changes so fast drags do not abort/respawn workers on every tick.
  useEffect(() => {
    if (settings.columns === debouncedColumns) return;
    const timer = window.setTimeout(() => {
      setDebouncedColumns(settings.columns);
    }, COLUMNS_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [debouncedColumns, settings.columns]);

  // Load local project list and auto-load the active open photo as the target picture (unless user picked one first).
  useEffect(() => {
    let cancelled = false;
    void listMosaicProjects().then((list) => {
      if (!cancelled) setProjects(list);
    });
    const firstTab = openTabs[0];
    if (firstTab) {
      setLoadingTarget(true);
      void loadTargetImageFromTab(firstTab.tabId, firstTab.name, actions, getWorker()).then((decoded) => {
        if (!cancelled && !targetPickedManuallyRef.current && decoded) {
          setTarget(decoded);
          setActiveTargetTabId(firstTab.tabId);
        } else if (decoded?.previewIsObjectUrl) {
          URL.revokeObjectURL(decoded.previewUrl);
        }
      }).catch(() => undefined).finally(() => {
        if (!cancelled) setLoadingTarget(false);
      });
    } else {
      setLoadingTarget(false);
    }
    return () => { cancelled = true; };
  }, [actions, getWorker, openTabs]);

  // Shape-specific descriptor projection (instant when switching Square / 3:2 / Hexagon).
  const activeDescriptors = useMemo<readonly MosaicPhotoDescriptor[]>(() => {
    return analyzedPhotos.map((p) => {
      const shapeData = p.byShape[settings.shape];
      return {
        photoId: p.photoId,
        name: p.name,
        width: p.width,
        height: p.height,
        cropX: shapeData.cropX,
        cropY: shapeData.cropY,
        oklab3x3: shapeData.oklab3x3,
      };
    });
  }, [analyzedPhotos, settings.shape]);

  const sourcesById = useMemo(() => {
    const map = new Map<string, MosaicSourcePhotoEntry>();
    for (const entry of sourceEntries) map.set(entry.photoId, entry);
    return map;
  }, [sourceEntries]);

  // Keep dialog subtitle crisp and informative.
  useEffect(() => {
    if (plan && plan.assignments.length > 0 && target && plan.targetWidth === target.width && plan.targetHeight === target.height) {
      onSubtitle(COPY.statusSummary(plan.assignments.length, plan.usedUniqueCount, plan.totalPhotos));
    } else if (analyzedPhotos.length > 0 && analyzedPhotos.length < MIN_MOSAIC_PHOTOS) {
      onSubtitle(COPY.photosNeeded(analyzedPhotos.length));
    } else {
      onSubtitle(COPY.subtitleDefault);
    }
  }, [analyzedPhotos.length, onSubtitle, plan, target]);

  // Ingest and analyze a set of photo entries off the main thread in parallel workers.
  const ingestPhotoEntries = useCallback(async (
    nextEntries: readonly MosaicSourcePhotoEntry[],
    folderOrProjectName: string | null,
    append: boolean,
    extraDuplicates = 0,
  ) => {
    let entriesToAnalyze = nextEntries;
    let duplicateCount = extraDuplicates;

    if (append) {
      const existingIds = new Set(sourceEntriesRef.current.map((e) => e.photoId));
      const fresh: MosaicSourcePhotoEntry[] = [];
      for (let i = 0; i < nextEntries.length; i += 1) {
        const entry = nextEntries[i]!;
        if (existingIds.has(entry.photoId)) {
          duplicateCount += 1;
        } else {
          existingIds.add(entry.photoId);
          fresh.push(entry);
        }
      }
      entriesToAnalyze = fresh;
    }

    if (entriesToAnalyze.length === 0) {
      setNotice(duplicateCount > 0 ? COPY.duplicatesSkipped(duplicateCount) : 'No supported photos were found there.');
      return;
    }

    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    setNotice(null);
    if (!append) setSelectedTileIndex(null);
    setBusy({ kind: 'analyze', label: COPY.analyzingPhotos(0, entriesToAnalyze.length), fraction: 0 });

    try {
      const items = toWorkerPhotoItems(entriesToAnalyze);
      const result = await getWorker().analyzePhotos(items, {
        signal: controller.signal,
        onProgress: (done, total) => {
          setBusy({ kind: 'analyze', label: COPY.analyzingPhotos(done, total), fraction: done / Math.max(1, total) });
        },
      });
      if (controller.signal.aborted) return;

      const analyzedIds = new Set(result.photos.map((p) => p.photoId));
      const validEntries = entriesToAnalyze.filter((e) => analyzedIds.has(e.photoId));

      if (append) {
        setThumbnailsById((prev) => {
          const next = new Map(prev);
          for (const p of result.photos) next.set(p.photoId, buildThumbnailCanvas(p));
          return next;
        });
        setSourceEntries((prev) => [...prev, ...validEntries]);
        setAnalyzedPhotos((prev) => [...prev, ...result.photos]);
        if (folderOrProjectName) {
          setNamedSourceLabel((prev) => (prev ?? folderOrProjectName));
        }
      } else {
        const thumbMap = new Map<string, StageThumbnail>();
        for (const p of result.photos) thumbMap.set(p.photoId, buildThumbnailCanvas(p));
        setThumbnailsById(thumbMap);
        setSourceEntries(validEntries);
        setAnalyzedPhotos(result.photos);
        setNamedSourceLabel(folderOrProjectName);
        baseAssignmentsRef.current = [];
        manualSwapsRef.current.clear();
      }

      const notes: string[] = [];
      if (duplicateCount > 0) notes.push(COPY.duplicatesSkipped(duplicateCount));
      if (result.skipped > 0) notes.push(COPY.unreadableSkipped(result.skipped));
      if (notes.length > 0) setNotice(notes.join(' '));
    } catch (error) {
      if (!isAbortError(error)) {
        setNotice(error instanceof Error ? error.message : 'Could not read those photos.');
      }
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
        setBusy(null);
      }
    }
  }, [getWorker]);

  // Re-run constrained 3×3 OKLab matching in the worker whenever target, photo pool, shape, or columns change.
  // Preserves manual tile swaps when only the photo pool grows on the same grid.
  useEffect(() => {
    if (!target || activeDescriptors.length < MIN_MOSAIC_PHOTOS) {
      setPlan(null);
      baseAssignmentsRef.current = [];
      return;
    }

    const effectiveColumns = columnsForLongEdge(target.width, target.height, debouncedColumns, settings.shape);
    const gridKey = `${target.width.toString()}:${target.height.toString()}:${target.name}:${settings.shape}:${effectiveColumns.toString()}`;
    if (lastGridKeyRef.current && lastGridKeyRef.current !== gridKey && manualSwapsRef.current.size > 0) {
      const cleared = manualSwapsRef.current.size;
      manualSwapsRef.current.clear();
      setNotice(COPY.swapsClearedForGrid(cleared));
    }
    lastGridKeyRef.current = gridKey;

    const indexByPhotoId = new Map<string, number>();
    for (let i = 0; i < activeDescriptors.length; i += 1) {
      indexByPhotoId.set(activeDescriptors[i]!.photoId, i);
    }
    const manualOverrides = new Map<number, number>();
    for (const [tileIdx, photoId] of manualSwapsRef.current) {
      const idx = indexByPhotoId.get(photoId);
      if (idx !== undefined) manualOverrides.set(tileIdx, idx);
    }

    const controller = new AbortController();
    setMatching(true);

    void getWorker().matchPlan({
      targetWidth: target.width,
      targetHeight: target.height,
      targetAnalysisWidth: target.analysisWidth,
      targetAnalysisHeight: target.analysisHeight,
      targetAnalysisRgba: target.analysisRgba,
      shape: settings.shape,
      columns: effectiveColumns,
      gapRatio: 0,
      photos: activeDescriptors,
      manualOverrides,
      signal: controller.signal,
    }).then((nextPlan) => {
      if (controller.signal.aborted) return;
      baseAssignmentsRef.current = nextPlan.assignments.map((a) => a.photoIndex);
      setPlan(nextPlan);
      setSelectedTileIndex((prev) => (prev !== null && prev < nextPlan.cells.length ? prev : null));
    }).catch((error) => {
      if (!isAbortError(error)) {
        setNotice(error instanceof Error ? error.message : 'Could not match tiles.');
      }
    }).finally(() => {
      if (!controller.signal.aborted) setMatching(false);
    });

    return () => { controller.abort(); };
  }, [activeDescriptors, debouncedColumns, getWorker, settings.shape, target]);

  const handleChooseTargetFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    targetPickedManuallyRef.current = true;
    setLoadingTarget(true);
    try {
      const decoded = await decodeTargetImageFromBlob(file, file.name, getWorker());
      setPlan(null);
      setTarget(decoded);
      setActiveTargetTabId(null);
      setSelectedTileIndex(null);
      setNotice(null);
    } catch {
      setNotice('Could not open that picture.');
    } finally {
      setLoadingTarget(false);
    }
  };

  const handleChooseFolder = async () => {
    setProjectsMenuOpen(false);
    try {
      const picked = await pickFolderMosaicFiles();
      if (picked === null) {
        if (typeof (window as { showDirectoryPicker?: unknown }).showDirectoryPicker !== 'function') {
          folderInputRef.current?.click();
        }
        return;
      }
      setUngrantedHandles([]);
      setMissingOriginals(0);
      const { entries, duplicateCount } = await mosaicSourcesFromFiles(picked.files);
      await ingestPhotoEntries(entries, picked.folderName, false, duplicateCount);
    } catch (error) {
      if (!isAbortError(error)) setNotice(error instanceof Error ? error.message : 'Could not open that folder.');
    }
  };

  const handleFolderInput = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;
    setUngrantedHandles([]);
    setMissingOriginals(0);
    const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
    const label = firstRel?.split('/')[0] || 'Folder';
    const { entries, duplicateCount } = await mosaicSourcesFromFiles(files);
    await ingestPhotoEntries(entries, label, false, duplicateCount);
  };

  const handleFilesInput = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;
    const append = sourceEntriesRef.current.length > 0;
    const { entries, duplicateCount } = await mosaicSourcesFromFiles(files);
    await ingestPhotoEntries(entries, null, append, duplicateCount);
  };

  const handleClearPhotos = () => {
    activeAbortRef.current?.abort();
    setSourceEntries([]);
    setAnalyzedPhotos([]);
    setThumbnailsById(new Map());
    setNamedSourceLabel(null);
    setUngrantedHandles([]);
    setMissingOriginals(0);
    setPlan(null);
    setSelectedTileIndex(null);
    setNotice(null);
    baseAssignmentsRef.current = [];
    manualSwapsRef.current.clear();
  };

  const handleChooseProject = async (project: LibraryProject) => {
    setProjectsMenuOpen(false);
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    setBusy({ kind: 'analyze', label: `Loading ${project.name}…`, fraction: 0.05 });
    try {
      const loaded = await loadMosaicSourcesFromProject(project, controller.signal);
      if (controller.signal.aborted) return;
      setUngrantedHandles(loaded.ungrantedHandles);
      setMissingOriginals(loaded.missingOriginalCount);
      await ingestPhotoEntries(loaded.entries, project.name, false);
    } catch (error) {
      if (!isAbortError(error)) setNotice(error instanceof Error ? error.message : 'Could not read project photos.');
      setBusy(null);
    }
  };

  const handleGrantProjectAccess = async () => {
    if (ungrantedHandles.length === 0) return;
    const { remainingUngranted } = await requestProjectHandlesReadAccess(ungrantedHandles);
    setUngrantedHandles(remainingUngranted);
    if (remainingUngranted.length === 0) {
      setNotice('Full-resolution project photo access granted.');
    }
  };

  const handleDropFiles = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    if (files.length === 1 && !target) {
      targetPickedManuallyRef.current = true;
      setLoadingTarget(true);
      try {
        setPlan(null);
        setTarget(await decodeTargetImageFromBlob(files[0]!, files[0]!.name, getWorker()));
        setActiveTargetTabId(null);
      } catch {
        setNotice('Could not open that picture.');
      } finally {
        setLoadingTarget(false);
      }
      return;
    }
    const append = sourceEntriesRef.current.length > 0;
    const { entries, duplicateCount } = await mosaicSourcesFromFiles(files);
    await ingestPhotoEntries(entries, null, append, duplicateCount);
  };

  const handleSwapPhoto = useCallback((tileIndex: number, photoIndex: number) => {
    const photo = activeDescriptors[photoIndex];
    if (photo) manualSwapsRef.current.set(tileIndex, photo.photoId);
    setPlan((prev) => (prev ? applyTilePhotoSwap(prev, activeDescriptors, tileIndex, photoIndex, true) : prev));
  }, [activeDescriptors]);

  const handleRestoreTile = useCallback((tileIndex: number) => {
    manualSwapsRef.current.delete(tileIndex);
    const originalPhoto = baseAssignmentsRef.current[tileIndex];
    if (originalPhoto === undefined) return;
    setPlan((prev) => (prev ? applyTilePhotoSwap(prev, activeDescriptors, tileIndex, originalPhoto, false) : prev));
  }, [activeDescriptors]);

  const matchingPlan = plan
    && target
    && plan.assignments.length > 0
    && plan.targetWidth === target.width
    && plan.targetHeight === target.height
    ? plan
    : null;

  const runOutputWork = useCallback(async (
    kind: 'open' | 'png' | 'pdf-a2' | 'pdf-a1',
  ) => {
    if (!matchingPlan || !target || busy) return;
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    setNotice(null);
    setBusy({
      kind: kind === 'open' ? 'open' : 'export',
      label: kind === 'open' ? COPY.opening : 'Preparing print file…',
      fraction: 0.02,
    });

    const ctx = {
      plan: matchingPlan,
      photos: activeDescriptors,
      sourcesById,
      settings,
      targetName: target.name,
      worker: getWorker(),
      signal: controller.signal,
      onProgress: (fraction: number, step: string) => {
        setBusy({ kind: kind === 'open' ? 'open' : 'export', label: step, fraction });
      },
    };

    try {
      if (kind === 'open') {
        if (!actions) throw new Error(COPY.rendererUnavailable);
        const res = await openMosaicInEditor(ctx, actions);
        if (res.opened && !controller.signal.aborted) {
          if (res.previewFallbackTiles > 0) {
            actions.showToast?.(COPY.previewFallbackNote(res.previewFallbackTiles), 'info');
          }
          onDone();
        }
      } else if (kind === 'png') {
        const res = await exportMosaicPrintPng(ctx, printLongEdge);
        if (res && !controller.signal.aborted) {
          const extra = res.previewFallbackTiles > 0 ? ` ${COPY.previewFallbackNote(res.previewFallbackTiles)}` : '';
          setNotice(`${COPY.savedNotice(res.fileName)} (${res.width.toLocaleString()} × ${res.height.toLocaleString()} px).${extra}`);
          actions?.showToast?.(COPY.savedNotice(res.fileName), 'success');
        }
      } else {
        const paper = kind === 'pdf-a2' ? 'a2' : 'a1';
        const res = await exportMosaicPrintPdf(ctx, paper);
        if (res && !controller.signal.aborted) {
          const extra = res.previewFallbackTiles > 0 ? ` ${COPY.previewFallbackNote(res.previewFallbackTiles)}` : '';
          setNotice(`${COPY.savedNotice(res.fileName)} (${paper.toUpperCase()} · 300 dpi).${extra}`);
          actions?.showToast?.(COPY.savedNotice(res.fileName), 'success');
        }
      }
    } catch (error) {
      if (!isAbortError(error)) {
        setNotice(error instanceof Error ? error.message : 'Export did not finish.');
      }
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
        setBusy(null);
      }
    }
  }, [actions, activeDescriptors, busy, getWorker, matchingPlan, onDone, printLongEdge, settings, sourcesById, target]);

  const stopActiveWork = useCallback(() => {
    activeAbortRef.current?.abort();
  }, []);

  const canOutput = Boolean(matchingPlan && !busy && !matching);

  // Register split footer with calm print exports on the left and Cancel + Open in Editor on the right.
  useEffect(() => {
    registerFooter(
      <div className="flex w-full flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-0.5 text-[12px] text-secondary">{COPY.saveForPrint}</span>
          <div className="inline-flex items-center overflow-hidden rounded-inner bg-button-fill">
            <div className="relative inline-flex items-center">
              <select
                aria-label={COPY.printSizeLabel}
                className="focus-ring h-8 appearance-none bg-transparent pl-2.5 pr-6 text-[12px] text-secondary"
                data-mosaic-print-size=""
                disabled={!canOutput}
                onChange={(e) => setPrintLongEdge(Number(e.target.value))}
                value={printLongEdge}
              >
                {PRINT_PNG_SIZES.map((edge) => (
                  <option key={edge} value={edge}>
                    {edge.toLocaleString()} px
                  </option>
                ))}
              </select>
              <ChevronDown aria-hidden className="pointer-events-none absolute right-1.5 text-secondary" size={12} />
            </div>
            <button
              className="focus-ring inline-flex h-8 items-center border-l border-hairline px-2.5 text-[12px] font-medium text-primary transition-colors duration-[var(--mo-hover)] ease-pro enabled:hover:bg-button-fill-hover disabled:opacity-45"
              data-mosaic-export-png=""
              disabled={!canOutput}
              onClick={() => void runOutputWork('png')}
              type="button"
            >
              {COPY.savePngLabel}
            </button>
          </div>
          <button
            className="focus-ring inline-flex h-8 items-center rounded-inner bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-[var(--mo-hover)] ease-pro enabled:hover:bg-button-fill-hover disabled:opacity-45"
            data-mosaic-export-a2=""
            disabled={!canOutput}
            onClick={() => void runOutputWork('pdf-a2')}
            type="button"
          >
            {COPY.saveA2Label}
          </button>
          <button
            className="focus-ring inline-flex h-8 items-center rounded-inner bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-[var(--mo-hover)] ease-pro enabled:hover:bg-button-fill-hover disabled:opacity-45"
            data-mosaic-export-a1=""
            disabled={!canOutput}
            onClick={() => void runOutputWork('pdf-a1')}
            type="button"
          >
            {COPY.saveA1Label}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            className={DIALOG_CANCEL_BUTTON_CLASS}
            onClick={() => {
              if (busy) {
                stopActiveWork();
              } else {
                onDone();
              }
            }}
            type="button"
          >
            {busy ? COPY.stop : COPY.cancel}
          </button>
          <button
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            data-mosaic-open-editor=""
            disabled={!canOutput}
            onClick={() => void runOutputWork('open')}
            type="button"
          >
            <SteadyLabel busy={busy?.kind === 'open'} rest={COPY.openInEditor} working={COPY.opening} />
          </button>
        </div>
      </div>,
    );
  }, [busy, canOutput, onDone, printLongEdge, registerFooter, runOutputWork, stopActiveWork]);

  const emptyMessage = loadingTarget
    ? COPY.openingPicture
    : !target
      ? COPY.emptyStagePicture
      : analyzedPhotos.length < MIN_MOSAIC_PHOTOS
        ? COPY.needMorePhotos(analyzedPhotos.length)
        : null;

  const isExtremeTargetAspect = Boolean(
    target && (target.width / Math.max(1, target.height) > 2.2 || target.height / Math.max(1, target.width) > 2.2),
  );
  const gridReadout = matchingPlan
    ? `${matchingPlan.columns.toString()} × ${matchingPlan.rows.toString()}`
    : settings.columns.toString();

  const shapes: readonly { readonly value: MosaicTileShape; readonly label: string }[] = [
    { value: 'square', label: COPY.shapeSquare },
    { value: '3:2', label: COPY.shape32 },
    { value: 'hexagon', label: COPY.shapeHex },
  ];
  const gapColors: readonly { readonly value: MosaicGapColor; readonly label: string; readonly swatch: string }[] = [
    { value: 'dark', label: COPY.gapDark, swatch: '#121214' },
    { value: 'neutral', label: COPY.gapNeutral, swatch: '#808084' },
    { value: 'light', label: COPY.gapLight, swatch: '#f6f6f8' },
  ];

  return (
    <div
      className={'grid h-[clamp(440px,calc(100vh-220px),600px)] gap-4 md:grid-cols-[minmax(0,1fr)_312px] '
        + (dragOver ? 'rounded-floating outline outline-2 outline-offset-2 outline-[var(--door)]' : '')}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false);
        }
      }}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDrop={(e) => void handleDropFiles(e)}
    >
      {/* Hidden file inputs for target picture, directory fallback, and multi-file selection */}
      <input
        accept={MOSAIC_PHOTO_ACCEPT}
        className="hidden"
        data-mosaic-target-input=""
        onChange={(e) => void handleChooseTargetFile(e)}
        ref={targetInputRef}
        type="file"
      />
      <input
        accept={MOSAIC_PHOTO_ACCEPT}
        className="hidden"
        data-mosaic-folder-input=""
        multiple
        onChange={(e) => void handleFolderInput(e)}
        ref={(el) => {
          folderInputRef.current = el;
          if (el) el.setAttribute('webkitdirectory', '');
        }}
        type="file"
      />
      <input
        accept={MOSAIC_PHOTO_ACCEPT}
        className="hidden"
        data-mosaic-files-input=""
        multiple
        onChange={(e) => void handleFilesInput(e)}
        ref={filesInputRef}
        type="file"
      />

      {/* Left: Spacious interactive zoom/pan preview */}
      <PhotoMosaicStage
        busyFraction={busy ? busy.fraction : null}
        busyLabel={busy ? busy.label : (matching ? COPY.matchingTiles : null)}
        emptyMessage={emptyMessage}
        onSelectTile={setSelectedTileIndex}
        onStopBusy={busy ? stopActiveWork : undefined}
        photos={activeDescriptors}
        plan={matchingPlan}
        selectedTileIndex={selectedTileIndex}
        settings={settings}
        sourcesById={sourcesById}
        targetHeight={target?.height ?? 900}
        targetPreviewUrl={target?.previewUrl ?? null}
        targetWidth={target?.width ?? 1200}
        thumbnailsById={thumbnailsById}
      />

      {/* Right: Calm, uncluttered studio inspector */}
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1" ref={sidebarRef}>
        {/* Selected tile inspector sits cleanly at the top while a tile is clicked */}
        {matchingPlan && selectedTileIndex !== null ? (
          <PhotoMosaicTilePanel
            onClose={() => setSelectedTileIndex(null)}
            onRestoreTile={handleRestoreTile}
            onSwapPhoto={handleSwapPhoto}
            photos={activeDescriptors}
            plan={matchingPlan}
            sourcesById={sourcesById}
            thumbnailsById={thumbnailsById}
            tileIndex={selectedTileIndex}
          />
        ) : null}

        {/* 1. Main picture */}
        <section className="space-y-2">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.mainPicture}</div>
          <div className="flex items-center gap-2.5 rounded-floating bg-control-fill p-2.5">
            <div className="h-11 w-11 shrink-0 overflow-hidden rounded-inner bg-canvas shadow-[0_0_0_1px_var(--hairline)]">
              {target?.previewUrl ? (
                <img
                  alt=""
                  className={isExtremeTargetAspect ? 'block h-full w-full object-contain p-0.5' : 'block h-full w-full object-cover'}
                  src={target.previewUrl}
                />
              ) : (
                <div className="grid h-full w-full place-items-center text-muted">
                  <ImagePlus aria-hidden size={16} />
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12px] font-medium text-primary" data-mosaic-target-name="">
                {loadingTarget && !target ? COPY.openingPicture : (target ? target.name : COPY.noPicture)}
              </div>
              {target ? (
                <div className="numeric text-[11px] text-secondary">
                  {target.width} × {target.height} px
                </div>
              ) : null}
            </div>
            <button
              className="focus-ring shrink-0 rounded-inner bg-button-fill px-2.5 py-1.5 text-[12px] text-primary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-button-fill-hover"
              data-mosaic-choose-target=""
              onClick={() => targetInputRef.current?.click()}
              ref={chooseTargetRef}
              type="button"
            >
              {target ? COPY.changePicture : COPY.choosePicture}
            </button>
          </div>
          {openTabs.length > 1 ? (
            <div className="flex flex-wrap gap-1">
              {openTabs.slice(0, 5).map((tab) => {
                const isCurrent = activeTargetTabId === tab.tabId;
                return (
                  <button
                    aria-pressed={isCurrent}
                    className={'focus-ring max-w-[144px] truncate rounded-inner px-2 py-0.5 text-[11px] transition-colors duration-[var(--mo-hover)] ease-pro '
                      + (isCurrent
                        ? 'bg-accent-surface text-primary shadow-[inset_0_0_0_1px_var(--accent)]'
                        : 'bg-button-fill text-secondary hover:bg-button-fill-hover hover:text-primary')}
                    key={tab.tabId}
                    onClick={() => {
                      targetPickedManuallyRef.current = true;
                      setLoadingTarget(true);
                      void loadTargetImageFromTab(tab.tabId, tab.name, actions, getWorker()).then((decoded) => {
                        if (decoded) {
                          setPlan(null);
                          setTarget(decoded);
                          setActiveTargetTabId(tab.tabId);
                          setSelectedTileIndex(null);
                        }
                      }).finally(() => setLoadingTarget(false));
                    }}
                    type="button"
                  >
                    {tab.name}
                  </button>
                );
              })}
            </div>
          ) : null}
        </section>

        {/* 2. Tile photos (Folder, Add Photos, or Project) */}
        <section className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.tilePhotos}</span>
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="numeric truncate text-[11px] text-secondary" data-mosaic-photo-count="">
                {analyzedPhotos.length > 0
                  ? (namedSourceLabel
                    ? `${analyzedPhotos.length.toLocaleString()} · ${namedSourceLabel}`
                    : countNoun(analyzedPhotos.length, 'photo'))
                  : `${MIN_MOSAIC_PHOTOS.toString()}+ needed`}
              </span>
              {analyzedPhotos.length > 0 ? (
                <button
                  className="focus-ring shrink-0 rounded text-[11px] text-secondary underline-offset-2 hover:text-primary hover:underline"
                  data-mosaic-clear-photos=""
                  disabled={busy !== null}
                  onClick={handleClearPhotos}
                  type="button"
                >
                  {COPY.clearPhotos}
                </button>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <button
              className="focus-ring inline-flex h-8 items-center justify-center gap-1 rounded-inner bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-button-fill-hover"
              data-mosaic-choose-folder=""
              onClick={() => void handleChooseFolder()}
              ref={chooseFolderRef}
              type="button"
            >
              <FolderOpen aria-hidden size={13} />
              Folder…
            </button>
            <button
              className="focus-ring inline-flex h-8 items-center justify-center gap-1 rounded-inner bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-button-fill-hover"
              data-mosaic-choose-files=""
              onClick={() => filesInputRef.current?.click()}
              type="button"
            >
              <ImagePlus aria-hidden size={13} />
              {analyzedPhotos.length > 0 ? 'Add…' : 'Photos…'}
            </button>
            <button
              aria-expanded={projectsMenuOpen}
              className="focus-ring inline-flex h-8 items-center justify-center gap-1 rounded-inner bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-[var(--mo-hover)] ease-pro enabled:hover:bg-button-fill-hover disabled:opacity-45"
              data-mosaic-use-project=""
              disabled={projects.length === 0}
              onClick={() => setProjectsMenuOpen((v) => !v)}
              title={projects.length === 0 ? COPY.noProjects : COPY.useProject}
              type="button"
            >
              <Library aria-hidden size={13} />
              Project
            </button>
          </div>

          {projectsMenuOpen && projects.length > 0 ? (
            <div className="max-h-36 space-y-1 overflow-y-auto rounded-floating bg-control-fill p-1.5">
              {projects.map((project) => (
                <button
                  className="focus-ring flex w-full items-center justify-between gap-2 rounded-inner px-2 py-1.5 text-left text-[12px] text-primary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-button-fill"
                  data-mosaic-project-option={project.id}
                  key={project.id}
                  onClick={() => void handleChooseProject(project)}
                  type="button"
                >
                  <span className="truncate">{project.name}</span>
                  <span className="numeric shrink-0 text-[11px] text-secondary">
                    {project.documents.length}
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {ungrantedHandles.length > 0 ? (
            <div className="flex items-center justify-between gap-2 rounded-inner bg-control-fill px-2.5 py-2 text-[11px] text-primary" data-mosaic-access-warning="">
              <span className="leading-4">{COPY.projectAccessWarning(ungrantedHandles.length)}</span>
              <button
                className="focus-ring shrink-0 rounded-inner bg-button-fill px-2 py-1 text-[11px] font-medium text-primary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-button-fill-hover"
                data-mosaic-grant-access=""
                onClick={() => void handleGrantProjectAccess()}
                type="button"
              >
                {COPY.grantPhotoAccess}
              </button>
            </div>
          ) : null}

          {missingOriginals > 0 ? (
            <p className="text-[11px] leading-4 text-secondary">
              {COPY.projectMissingOriginals(missingOriginals)}
            </p>
          ) : null}
        </section>

        {/* 3. Tile shape, density, gap, and tint blend */}
        <section className="space-y-3">
          <div className="space-y-1.5">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.tileShape}</div>
            <div aria-label={COPY.tileShape} className="grid grid-cols-3 gap-1.5" role="group">
              {shapes.map((item) => {
                const chosen = settings.shape === item.value;
                return (
                  <button
                    aria-pressed={chosen}
                    className={'focus-ring flex h-9 items-center justify-center rounded-inner text-[12px] font-medium ' + choiceCard(chosen)}
                    data-mosaic-shape={item.value}
                    key={item.value}
                    onClick={() => setSettings((prev) => ({ ...prev, shape: item.value }))}
                    type="button"
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between text-[12px]">
              <span className="text-secondary">{COPY.tilesLabel}</span>
              <span className="numeric text-primary" data-mosaic-grid-readout="">{gridReadout}</span>
            </div>
            <Slider
              defaultValue={DEFAULT_MOSAIC_SETTINGS.columns}
              label={COPY.tilesLabel}
              max={100}
              min={18}
              onChange={(val) => setSettings((prev) => ({ ...prev, columns: Math.round(val) }))}
              value={settings.columns}
              valueText={`${countNoun(settings.columns, 'tile')} on long side`}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-secondary">{COPY.gap}</span>
              <div className="flex items-center gap-2">
                <span className="numeric text-[11px] text-secondary">
                  {settings.gapRatio < 0.005 ? COPY.gapNone : `${Math.round(settings.gapRatio * 100).toString()}%`}
                </span>
                {settings.gapRatio >= 0.005 ? (
                  <div className="flex items-center gap-1.5" role="group" aria-label="Gap tone">
                    {gapColors.map((gc) => (
                      <button
                        aria-label={gc.label}
                        aria-pressed={settings.gapColor === gc.value}
                        className={'focus-ring h-4 w-4 rounded-full shadow-[inset_0_0_0_1px_var(--border-control)] '
                          + (settings.gapColor === gc.value ? 'ring-2 ring-offset-1 ring-offset-[var(--bg-panel)] ring-[var(--accent)]' : '')}
                        data-mosaic-gap-color={gc.value}
                        key={gc.value}
                        onClick={() => setSettings((prev) => ({ ...prev, gapColor: gc.value }))}
                        style={{ background: gc.swatch }}
                        title={gc.label}
                        type="button"
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
            <Slider
              defaultValue={Math.round(DEFAULT_MOSAIC_SETTINGS.gapRatio * 100)}
              label={COPY.gap}
              max={10}
              min={0}
              onChange={(val) => setSettings((prev) => ({ ...prev, gapRatio: Math.round(val) / 100 }))}
              value={Math.round(settings.gapRatio * 100)}
              valueText={settings.gapRatio < 0.005 ? COPY.gapNone : `${Math.round(settings.gapRatio * 100).toString()}%`}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between text-[12px]">
              <span className="text-secondary">{COPY.tint}</span>
              <span className="numeric text-primary" data-mosaic-tint-value="">
                {Math.round(settings.tintStrength * 100)}%
              </span>
            </div>
            <Slider
              defaultValue={Math.round(DEFAULT_MOSAIC_SETTINGS.tintStrength * 100)}
              label={COPY.tint}
              max={100}
              min={0}
              onChange={(val) => setSettings((prev) => ({ ...prev, tintStrength: Math.round(val) / 100 }))}
              value={Math.round(settings.tintStrength * 100)}
              valueText={`${Math.round(settings.tintStrength * 100).toString()}%`}
            />
            <div className="flex justify-between text-[11px] text-muted">
              <span>{COPY.tintTruePhotos}</span>
              <span>{COPY.tintTruePicture}</span>
            </div>
          </div>
        </section>

        {matchingPlan && matchingPlan.minSamePhotoDistance < MOSAIC_MIN_REPEAT_DISTANCE ? (
          <p className="text-[11px] leading-4 text-secondary" data-mosaic-spacing-note="">
            {COPY.tightSpacingNote(matchingPlan.minSamePhotoDistance)}
          </p>
        ) : null}

        {notice ? (
          <div className="rounded-inner bg-control-fill px-2.5 py-2 text-[11px] text-primary" data-mosaic-notice="" role="status">
            {notice}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Lazy-loaded File ▸ New Photo Mosaic… dialog. */
export function PhotoMosaicDialog({
  onOpenChange,
  open,
}: {
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}) {
  const visit = useDialogVisit(open);
  const chooseFolderRef = useRef<HTMLButtonElement>(null);
  const chooseTargetRef = useRef<HTMLButtonElement>(null);
  const [subtitle, setSubtitle] = useState<string>(COPY.subtitleDefault);
  const [footer, setFooter] = useState<React.ReactNode>(null);
  const [busy, setBusy] = useState(false);
  const [hasSubLayer, setHasSubLayer] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per open visit, matching PhotoLayoutDialog.
  const openTabs = useMemo(() => (open ? readOpenMosaicTabs() : []), [visit]);

  return (
    <Dialog
      dismissable={!busy}
      escapeDismissable={!busy && !hasSubLayer}
      footer={footer}
      icon={NewPhotoMosaic}
      initialFocusRef={(openTabs.length > 0 ? chooseFolderRef : chooseTargetRef) as RefObject<HTMLElement>}
      onOpenChange={onOpenChange}
      open={open}
      showCloseButton={!busy}
      subtitle={subtitle}
      surfaceWidthClass={DIALOG_WIDTH_CLASS}
      title={COPY.title}
      tone="tool"
    >
      <PhotoMosaicBody
        chooseFolderRef={chooseFolderRef}
        chooseTargetRef={chooseTargetRef}
        key={visit}
        onBusyChange={setBusy}
        onDone={() => onOpenChange(false)}
        onSubLayerChange={setHasSubLayer}
        onSubtitle={setSubtitle}
        openTabs={openTabs}
        registerFooter={setFooter}
      />
    </Dialog>
  );
}
