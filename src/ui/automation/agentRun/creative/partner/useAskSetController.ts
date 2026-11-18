import type { StoredAskSavedPhoto } from '@/lib/library/askPhotoConversations';
import type { AskSetInspectionRegion } from './askSetInspectionRegions';
import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import { acquireHubAskTransientLease } from '@/lib/shell/agentWorkspaceLayout';
import { readEffectiveAskProjectScopeId, useEffectiveAskProjectScopeId } from './host/askProjectContext';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import {
  deriveReferenceLookProfile,
  type ReferenceLookProfile,
} from '@/lib/automation/agent/creativePartner/referenceLookDerivation';
import {
  resolveSetFollowUp,
  type AskSetTileDescriptor,
  type SetFollowUpConversationState,
} from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import {
  appendSetPhotoFollowUpWords,
  compileSetPhotoOperations,
} from '@/lib/automation/agent/creativePartner/setPhotoOperations';
import { SET_FRAMING_COPY } from '@/lib/automation/agent/creativePartner/setFramingCopy';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { MAX_DOCUMENT_VERSIONS, mutateProjectTileReferences } from '@/lib/library/libraryDb';
import type { AskSetProjectRevertReceipt } from './askSetProjectRevert';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import { projectPhotoSelection, projectPhotoSelectionRevision, subscribeProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject, SnapshotFidelity } from '@/lib/library/types';
import type { ImageToneAdjustment, ProductToneSample } from '@/lib/marketplace/toneMatch';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { createId } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { AskSetWorkingCutoutSeed } from '@/ui/canvas/agent/partner/askSetFullSizeKeep';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { projectEditorSession } from '@/ui/projects/projectEditorSession';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { saveProjectEdit } from '@/ui/projects/saveProjectEdit';
import { askSetStorageFit } from './askSetStorage';
import type { AskSetReplyHandler } from './askSetReplies';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetCopy';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Types and Pure Helpers       — Tile/session views, working-pixel decode and tile notes.
//   2. Set Controller Hook          — Tile state, preview URLs and working-pixel reads for one set session.
//   3. Draft Preparation            — Worker-bound previews, mattes, set tone matching and reference looks.
//   4. Keep and Per-Photo Undo      — One History command or one saved version per photo; non-destructive Undo.
//   5. 100% Inspection              — Native-resolution Before/After without writing History.
//   6. Follow-ups by Tile Number    — Ordinal, focus and measured follow-ups, then scope/stop/close.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Types and Pure Helpers ────────────────────────────────────────────────

export type AskSetResolvedScope = 'project' | 'selection' | 'tabs';

export type AskSetTileStatus = 'preparing' | 'ready' | 'kept' | 'undone' | 'error';

interface AskSetUndoReceipt {
  readonly tabUndo?: {
    readonly tabId: string;
    /** The History command the Keep added; Undo refuses once another command sits above it. */
    readonly command: unknown;
  };
  readonly projectRestore?: AskSetProjectRevertReceipt;
}

export interface AskSetTileView {
  readonly id: string;
  readonly ordinal: number;
  readonly name: string;
  readonly projectId: string | null;
  readonly projectRefId: string | null;
  readonly tabId: string | null;
  readonly status: AskSetTileStatus;
  readonly beforeUrl: string | null;
  readonly afterUrl: string | null;
  readonly checked: boolean;
  readonly skipped: boolean;
  readonly isReferenceSource: boolean;
  readonly hasFace: boolean;
  readonly isBlurry: boolean;
  readonly matteConfidence: 'high' | 'low' | 'none';
  readonly warmthScore: number;
  readonly brightnessScore: number;
  readonly colorRangeFractions?: readonly number[];
  readonly note: string;
  readonly busyAction: 'keeping' | 'undoing' | null;
  readonly canUndo: boolean;
  readonly smallerVersionAvailable?: boolean;
}

export interface AskSetInspectionView {
  readonly beforeRegion?: AskSetInspectionRegion;
  readonly afterRegion?: AskSetInspectionRegion;
  readonly tileId: string;
  readonly ordinal: number;
  readonly name: string;
  readonly loading: boolean;
  readonly width: number;
  readonly height: number;
  readonly beforeWidth?: number;
  readonly beforeHeight?: number;
  readonly beforeUrl: string | null;
  readonly afterUrl: string | null;
  readonly error: string | null;
}

export interface AskSetSessionView {
  readonly open: boolean;
  readonly intent: AskSetCompiledIntent | null;
  readonly scope: AskSetResolvedScope;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly hasProject: boolean;
  readonly hasSelection: boolean;
  readonly hasMultipleTabs: boolean;
  readonly fidelity: SnapshotFidelity;
  readonly preparing: boolean;
  readonly preparedCount: number;
  readonly storageNotice?: string | null;
  readonly keepingAll: boolean;
  readonly keepProgress: { readonly done: number; readonly total: number } | null;
  readonly firstPreviewMs: number | null;
  readonly allPreviewsMs: number | null;
  readonly tiles: readonly AskSetTileView[];
  readonly inspection: AskSetInspectionView | null;
}

interface InternalTileData {
  readonly id: string;
  readonly ordinal: number;
  readonly name: string;
  readonly projectId: string | null;
  readonly projectRefId: string | null;
  readonly tabId: string | null;
  workingWidth: number;
  workingHeight: number;
  workingRgba: Uint8Array | null;
  statsSample: { readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null;
  statistics: PhotoStatistics | null;
  cutout: AskSetWorkingCutoutSeed | null;
  toneSample: ProductToneSample | null;
  toneAdjustment: ImageToneAdjustment | null;
  sharpnessScore: number;
  operations: readonly CreativeAssignmentOperationValueV1[];
  undoDraftStack: (readonly CreativeAssignmentOperationValueV1[])[];
  undoReceipt: AskSetUndoReceipt | null;
  defaultNote: string;
}

const WORKING_DECODE_MAX_EDGE = 768;
const PREVIEW_THUMB_MAX_EDGE = 320;

async function decodeFileWorkingPixels(
  file: File,
  maxEdge: number,
): Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array }> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    try {
      const longest = Math.max(bitmap.width, bitmap.height);
      const scale = longest > maxEdge ? maxEdge / longest : 1;
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, width, height);
          const img = ctx.getImageData(0, 0, width, height);
          return { width, height, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) };
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error(COPY.noteSaveFailed);
      ctx.drawImage(bitmap, 0, 0, width, height);
      const img = ctx.getImageData(0, 0, width, height);
      return { width, height, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) };
    } finally {
      bitmap.close();
    }
  }
  const { openImageFile } = await import('@/lib/image/open');
  const opened = await openImageFile(file, { maxTextureSize: maxEdge });
  try {
    if (opened.pixels) {
      return { width: opened.pixels.width, height: opened.pixels.height, data: opened.pixels.data };
    }
    throw new Error('Could not decode image preview.');
  } finally {
    if ('close' in opened.bitmap && typeof opened.bitmap.close === 'function') {
      opened.bitmap.close();
    }
  }
}

function downsampleBuffer(
  rgba: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  maxEdge: number,
): { readonly width: number; readonly height: number; readonly data: Uint8Array } {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxEdge) {
    return {
      width: srcW,
      height: srcH,
      data: rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength),
    };
  }
  const scale = maxEdge / longest;
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / height));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / width));
      const sp = (sy * srcW + sx) * 4;
      const dp = (y * width + x) * 4;
      data[dp] = rgba[sp]!;
      data[dp + 1] = rgba[sp + 1]!;
      data[dp + 2] = rgba[sp + 2]!;
      data[dp + 3] = rgba[sp + 3]!;
    }
  }
  return { width, height, data };
}

function describeDefaultTileNote(
  intent: AskSetCompiledIntent,
  matteConfidence: 'high' | 'low' | 'none',
): string {
  if (intent.backgroundFill) {
    if (matteConfidence === 'low') return COPY.noteMatteUncertain;
    if (intent.backgroundFill.preserveBackground) return SET_FRAMING_COPY.framed;
    if (intent.toneMatch !== 'none') return COPY.noteBackgroundAndTone(intent.backgroundFill.label);
    return COPY.noteBackgroundReplaced(intent.backgroundFill.label);
  }
  if (intent.referenceLook) return COPY.noteLookMatched;
  if (intent.toneMatch !== 'none' && !intent.directAdjustmentWords) return COPY.noteToneMatched;
  return COPY.noteAdjusted(intent.summaryLabel);
}

// ── 2. Set Controller Hook ───────────────────────────────────────────────────

export function useAskSetController(options: {
  readonly actions: CanvasActions | null;
  readonly onReply?: AskSetReplyHandler;
  readonly getReplyHandler?: () => AskSetReplyHandler | undefined;
}) {
  const actionsRef = useRef(options.actions);
  actionsRef.current = options.actions;
  const onReplyRef = useRef(options.onReply);
  onReplyRef.current = options.onReply;
  const replyHandlerRef = useRef(options.getReplyHandler);
  replyHandlerRef.current = options.getReplyHandler;
  const captureReply = useCallback(() => replyHandlerRef.current?.() ?? onReplyRef.current, []);

  const [open, setOpen] = useState(false);
  const [intent, setIntent] = useState<AskSetCompiledIntent | null>(null);
  const [scope, setScope] = useState<AskSetResolvedScope>('project');
  const chosenScopeRef = useRef<{ projectId: string | null; scope: AskSetResolvedScope } | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [fidelity, setFidelity] = useState<SnapshotFidelity>('editable');
  const [preparing, setPreparing] = useState(false);
  const [preparedCount, setPreparedCount] = useState(0);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);
  const [keepingAll, setKeepingAll] = useState(false);
  const [keepProgress, setKeepProgress] = useState<{ readonly done: number; readonly total: number } | null>(null);
  const [firstPreviewMs, setFirstPreviewMs] = useState<number | null>(null);
  const [allPreviewsMs, setAllPreviewsMs] = useState<number | null>(null);
  const [tiles, setTiles] = useState<readonly AskSetTileView[]>([]);
  const [inspection, setInspection] = useState<AskSetInspectionView | null>(null);

  const tilesRef = useRef<readonly AskSetTileView[]>([]);
  const commitTiles = useCallback(
    (nextOrUpdater: readonly AskSetTileView[] | ((prev: readonly AskSetTileView[]) => readonly AskSetTileView[])) => {
      const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(tilesRef.current) : nextOrUpdater;
      tilesRef.current = next;
      setTiles(next);
      return next;
    },
    [],
  );
  const internalMapRef = useRef<Map<string, InternalTileData>>(new Map());
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const prepAbortRef = useRef<AbortController | null>(null);
  const keepAbortRef = useRef<AbortController | null>(null);
  const pendingReferenceRef = useRef<AskSetCompiledIntent | null>(null);
  const sessionProjectIdRef = useRef<string | null>(null);
  const scopeRef = useRef<AskSetResolvedScope>('project');
  const transientLeaseDepthRef = useRef(0);
  const stableLinkedProjectIdRef = useRef<string | null>(null);
  const followUpStateRef = useRef<SetFollowUpConversationState>({
    lastFocusedOrdinals: [],
    pendingClarification: null,
  });

  const currentTargetProjectId = useCallback((): string | null => {
    const projectScopeId = readEffectiveAskProjectScopeId();
    if (projectScopeId) return projectScopeId;
    const editor = useEditorStore.getState();
    let linkedProjectId: string | null;
    if (transientLeaseDepthRef.current > 0 || editor.automationDocumentIsolationActive) {
      linkedProjectId = stableLinkedProjectIdRef.current;
    } else {
      linkedProjectId = editor.document ? getProjectDocumentLink(editor.document.id)?.projectId ?? null : null;
      stableLinkedProjectIdRef.current = linkedProjectId;
    }
    return linkedProjectId ?? useLibraryStore.getState().hubProjectId;
  }, []);

  const makePngUrl = useCallback((pngBytes: Uint8Array): string => {
    const copy = new Uint8Array(pngBytes.byteLength);
    copy.set(pngBytes);
    const url = URL.createObjectURL(new Blob([copy], { type: 'image/png' }));
    objectUrlsRef.current.add(url);
    return url;
  }, []);

  const revokeAllUrls = useCallback(() => {
    for (const url of objectUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    objectUrlsRef.current.clear();
  }, []);

  const retire = useCallback(() => {
    prepAbortRef.current?.abort();
    keepAbortRef.current?.abort();
    revokeAllUrls();
    internalMapRef.current.clear();
    commitTiles([]);
    pendingReferenceRef.current = null;
    followUpStateRef.current = { lastFocusedOrdinals: [], pendingClarification: null };
    sessionProjectIdRef.current = null;
    setOpen(false);
    setIntent(null);
    setProjectId(null);
    setPreparing(false);
    setPreparedCount(0);
    setKeepingAll(false);
    setKeepProgress(null);
    setStorageNotice(null);
    setFirstPreviewMs(null);
    setAllPreviewsMs(null);
    setInspection(null);
  }, [commitTiles, revokeAllUrls]);

  useEffect(() => () => {
    prepAbortRef.current?.abort();
    keepAbortRef.current?.abort();
    revokeAllUrls();
  }, [revokeAllUrls]);

  const readWorkingPixelsForTarget = useCallback(
    async (
      entry: { readonly projectId: string | null; readonly projectRefId: string | null; readonly tabId: string | null },
      projectSnapshot: LibraryProject | null,
    ): Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array }> => {
      const actions = actionsRef.current;
      const tabsState = useDocumentTabsStore.getState();
      const activeDoc = useEditorStore.getState().document;

      if (entry.tabId) {
        const tab = tabsState.tabs.find(item => item.id === entry.tabId);
        const doc = entry.tabId === tabsState.activeTabId ? activeDoc : tab?.session?.document ?? null;
        if (doc && actions?.sampleAskSetDocument) {
          return actions.sampleAskSetDocument(doc, WORKING_DECODE_MAX_EDGE);
        }
      }

      if (entry.projectId && entry.projectRefId && projectSnapshot) {
        const openSession = projectEditorSession(
          entry.projectId,
          entry.projectRefId,
          tabsState.tabs,
          tabsState.activeTabId,
          activeDoc,
        );
        if (openSession && actions?.sampleAskSetDocument) {
          return actions.sampleAskSetDocument(openSession.document, WORKING_DECODE_MAX_EDGE);
        }
        const ref = projectSnapshot.documents.find(item => item.id === entry.projectRefId);
        if (!ref || ref.source.kind === 'placeholder') throw new Error(COPY.noteSaveFailed);
        if (ref.source.kind === 'snapshot') {
          const { loadProjectDocumentComposite } = await loadProjectDocuments();
          const comp = await loadProjectDocumentComposite(ref.source.tileDocumentId);
          if (!comp) throw new Error(COPY.noteSaveFailed);
          return downsampleBuffer(comp.data, comp.width, comp.height, WORKING_DECODE_MAX_EDGE);
        }
        if (!(await ensureReadPermission(ref.source.handle))) {
          throw new Error(COPY.noteSaveFailed);
        }
        const file = await ref.source.handle.getFile();
        return decodeFileWorkingPixels(file, WORKING_DECODE_MAX_EDGE);
      }

      throw new Error('Photo source unavailable.');
    },
    [],
  );

  // ── 3. Draft Preparation ───────────────────────────────────────────────────

  const runPreparation = useCallback(
    async (compiled: AskSetCompiledIntent, requestedScopeOverride?: AskSetResolvedScope, requestReply?: AskSetReplyHandler) => {
      const actionReply = captureReply();
      const actionId = createId('ask-set');
      const reply: AskSetReplyHandler = requestReply ?? ((text, drafted) => actionReply?.(text, drafted, actionId));
      prepAbortRef.current?.abort();
      const abort = new AbortController();
      prepAbortRef.current = abort;
      let replyPending = false;
      abort.signal.addEventListener('abort', () => {
        if (replyPending) reply(COPY.replyPreparationStopped, false);
      }, { once: true });
      setInspection(null);

      pendingReferenceRef.current = null;
      setStorageNotice(null);
      const t0 = performance.now();
      const openDoc = useEditorStore.getState().document;
      const linkedProjectId = openDoc ? getProjectDocumentLink(openDoc.id)?.projectId ?? null : null;
      const library = useLibraryStore.getState();
      const projectScopeId = readEffectiveAskProjectScopeId();
      const referenceDocument = projectScopeId ? null : openDoc;
      const activeProjectId = projectScopeId ?? linkedProjectId ?? library.hubProjectId;
      const project = activeProjectId
        ? library.projects.find(item => item.id === activeProjectId) ?? null
        : null;
      const selectedIds = project ? new Set(projectPhotoSelection(project.id)) : new Set<string>();
      const tabsState = useDocumentTabsStore.getState();
      const docTabs = tabsState.tabs.flatMap(tab => {
        const doc = tab.id === tabsState.activeTabId ? openDoc : tab.session?.document;
        return doc ? [{ tabId: tab.id, name: tab.title, doc }] : [];
      });

      let chosenScope: AskSetResolvedScope = requestedScopeOverride ?? 'project';
      if (!requestedScopeOverride) {
        if (compiled.scope === 'tabs') chosenScope = 'tabs';
        else if (compiled.scope === 'selection' && project && selectedIds.size > 0) chosenScope = 'selection';
        else if (compiled.scope === 'project' && project) chosenScope = 'project';
        else if (chosenScopeRef.current?.projectId === (project?.id ?? null)) chosenScope = chosenScopeRef.current.scope;
        else if (project && selectedIds.size > 0) chosenScope = 'selection';
        else if (project && project.documents.some(d => d.source.kind !== 'placeholder')) chosenScope = 'project';
        else chosenScope = 'tabs';
      }

      const rawTargets: Array<{
        id: string;
        name: string;
        projectId: string | null;
        projectRefId: string | null;
        tabId: string | null;
        initialThumb: string | null;
      }> = [];

      if (chosenScope === 'tabs') {
        for (const tab of docTabs) {
          rawTargets.push({
            id: tab.tabId,
            name: tab.name,
            projectId: getProjectDocumentLink(tab.doc.id)?.projectId ?? null,
            projectRefId: getProjectDocumentLink(tab.doc.id)?.refId ?? null,
            tabId: tab.tabId,
            initialThumb: null,
          });
        }
      } else if (project) {
        const docs = project.documents.filter(
          ref => ref.source.kind !== 'placeholder' && (chosenScope === 'project' || selectedIds.has(ref.id)),
        );
        for (const ref of docs) {
          rawTargets.push({
            id: ref.id,
            name: ref.title,
            projectId: project.id,
            projectRefId: ref.id,
            tabId: null,
            initialThumb: ref.thumbnail,
          });
        }
      }

      revokeAllUrls();
      internalMapRef.current.clear();
      followUpStateRef.current = { lastFocusedOrdinals: [], pendingClarification: null };

      if (requestedScopeOverride || compiled.scope !== 'auto') {
        chosenScopeRef.current = { projectId: project?.id ?? null, scope: chosenScope };
      }
      scopeRef.current = chosenScope;
      sessionProjectIdRef.current = chosenScope === 'tabs' ? null : (project?.id ?? null);
      stableLinkedProjectIdRef.current = linkedProjectId;
      setScope(chosenScope);
      setProjectId(project?.id ?? null);
      setIntent(compiled);
      setOpen(true);
      setPreparing(rawTargets.length > 0 && !compiled.engineStepWords);
      setPreparedCount(0);
      setFirstPreviewMs(null);
      setAllPreviewsMs(null);

      const initialViews: AskSetTileView[] = rawTargets.map((entry, idx) => {
        const ordinal = idx + 1;
        internalMapRef.current.set(entry.id, {
          id: entry.id,
          ordinal,
          name: entry.name,
          projectId: entry.projectId,
          projectRefId: entry.projectRefId,
          tabId: entry.tabId,
          workingWidth: 0,
          workingHeight: 0,
          workingRgba: null,
          statsSample: null,
          statistics: null,
          cutout: null,
          toneSample: null,
          toneAdjustment: null,
          sharpnessScore: 100,
          operations: [],
          undoDraftStack: [],
          undoReceipt: null,
          defaultNote: COPY.notePreparing,
        });
        return {
          id: entry.id,
          ordinal,
          name: entry.name,
          projectId: entry.projectId,
          projectRefId: entry.projectRefId,
          tabId: entry.tabId,
          status: compiled.engineStepWords && !compiled.backgroundFill && compiled.toneMatch === 'none' && !compiled.referenceLook && !compiled.directAdjustmentWords
            ? 'ready'
            : 'preparing',
          beforeUrl: entry.initialThumb,
          afterUrl: null,
          checked: false,
          skipped: false,
          isReferenceSource: false,
          hasFace: false,
          isBlurry: false,
          matteConfidence: 'none',
          warmthScore: 0,
          brightnessScore: 0.2,
          note: compiled.engineStepWords && !compiled.backgroundFill && compiled.toneMatch === 'none' && !compiled.referenceLook && !compiled.directAdjustmentWords
            ? COPY.engineNotice(compiled.engineStepWords)
            : COPY.notePreparing,
          busyAction: null,
          canUndo: false,
        };
      });
      commitTiles(initialViews);

      if (
        rawTargets.length === 0
        || (
          compiled.engineStepWords
          && !compiled.backgroundFill
          && compiled.toneMatch === 'none'
          && !compiled.referenceLook
          && !compiled.directAdjustmentWords
        )
      ) {
        setPreparing(false);
        if (compiled.engineStepWords) {
          reply?.(COPY.engineNotice(compiled.engineStepWords), false);
        }
        return;
      }

      if (compiled.referenceLook?.target === 'current' && !referenceDocument) {
        const selected = rawTargets.flatMap((target, index) => target.projectRefId && selectedIds.has(target.projectRefId) ? [index + 1] : []);
        if (selected.length !== 1) {
          pendingReferenceRef.current = compiled;
          setPreparing(false);
          reply?.(COPY.replyClarifyOnce('this one', [], rawTargets.length), false);
          return;
        }
        compiled = { ...compiled, referenceLook: { ...compiled.referenceLook, target: { ordinal: selected[0]! } } };
        setIntent(compiled);
      }

      replyPending = true;
      reply?.(COPY.preparingProgress(0, rawTargets.length), true);

      const needsSegmentation = Boolean(compiled.backgroundFill) || compiled.subjectFilter !== 'all';
      const segmentationMod = needsSegmentation
        ? await import('@/ui/projects/marketplace-batch-lazy/subjectCutout')
        : null;
      if (abort.signal.aborted) return;
      if (segmentationMod) {
        try {
          await segmentationMod.warmSubjectCutoutRuntime(abort.signal);
        } catch {
          // Individual cutout calls report unavailable masks cleanly per photo.
        }
      }
      if (abort.signal.aborted) return;

      const toneMatchMod = compiled.toneMatch !== 'none'
        ? await import('@/lib/marketplace/toneMatch')
        : null;
      if (abort.signal.aborted) return;

      // Resolve reference look profile when requested ("same warm look as this one", "match these to the first photo").
      let referenceProfile: ReferenceLookProfile | null = null;
      let unchangedReferenceTileId: string | null = null;
      if (compiled.referenceLook) {
        const refSpec = compiled.referenceLook;
        if (refSpec.target === 'current' && referenceDocument && actionsRef.current?.sampleAskSetDocument) {
          try {
            const sampled = await actionsRef.current.sampleAskSetDocument(referenceDocument, 256);
            referenceProfile = deriveReferenceLookProfile({
              document: referenceDocument,
              rgba: sampled.data,
              width: sampled.width,
              height: sampled.height,
              extraWords: refSpec.extraWords,
            });
            if (!refSpec.extraWords) {
              const linkedRefId = getProjectDocumentLink(referenceDocument.id)?.refId;
              const matchEntry = rawTargets.find(t => t.tabId === tabsState.activeTabId || (linkedRefId && t.projectRefId === linkedRefId));
              if (matchEntry) unchangedReferenceTileId = matchEntry.id;
            }
          } catch {
            // Fall back to first target in set below.
          }
        }
        if (!referenceProfile) {
          const refOrdinal = refSpec.target === 'first' || refSpec.target === 'current'
            ? 1
            : Math.max(1, Math.min(rawTargets.length, refSpec.target.ordinal));
          const refEntry = rawTargets[refOrdinal - 1];
          if (refEntry) {
            try {
              const refPixels = await readWorkingPixelsForTarget(refEntry, project);
              const refStatsSample = downsampleBuffer(refPixels.data, refPixels.width, refPixels.height, 256);
              referenceProfile = deriveReferenceLookProfile({
                name: refEntry.name,
                rgba: refStatsSample.data,
                width: refStatsSample.width,
                height: refStatsSample.height,
                extraWords: refSpec.extraWords,
              });
              if (!refSpec.extraWords) {
                unchangedReferenceTileId = refEntry.id;
              }
            } catch {
              referenceProfile = deriveReferenceLookProfile({ extraWords: refSpec.extraWords });
            }
          }
        }
      }
      if (abort.signal.aborted) return;

      const collectedToneSamples: ProductToneSample[] = [];
      const provisionalAdjustments = new Map<string, ImageToneAdjustment>();
      let recordedFirstMs: number | null = null;

      const patchTile = (tileId: string, updater: (prev: AskSetTileView) => AskSetTileView) => {
        commitTiles(current => current.map(item => (item.id === tileId ? updater(item) : item)));
      };

      for (let idx = 0; idx < rawTargets.length; idx += 1) {
        if (abort.signal.aborted) return;
        const entry = rawTargets[idx]!;
        const internal = internalMapRef.current.get(entry.id);
        if (!internal) continue;

        try {
          const working = await readWorkingPixelsForTarget(entry, project);
          if (abort.signal.aborted) return;
          internal.workingWidth = working.width;
          internal.workingHeight = working.height;
          internal.workingRgba = working.data;

          let cutoutSeed: AskSetWorkingCutoutSeed | null = null;
          let cutoutMethod: SubjectCutoutMethod | null = null;
          let cutoutRefusalReason: 'more-than-one-product' | null = null;
          let hasFace = false;

          if (segmentationMod) {
            try {
              let detectedFace = false;
              const outcome = await segmentationMod.computeSubjectCutout(
                {
                  width: working.width,
                  height: working.height,
                  rgba: working.data,
                  documentId: entry.id,
                },
                abort.signal,
                undefined,
                {
                  retainRuntime: true,
                  onFaceGrid: face => {
                    detectedFace = face !== null;
                  },
                  onRefusalReason: reason => {
                    cutoutRefusalReason = reason;
                  },
                },
              );
              if (abort.signal.aborted) return;
              hasFace = detectedFace || Boolean(outcome?.faceGrid);
              if (outcome?.alpha) {
                cutoutMethod = outcome.method;
                const rawSeed = outcome.seedAlpha;
                const seedMatchesWorking = outcome.method === 'plain-background' || rawSeed?.length === working.width * working.height;
                const { subjectCutoutGrid } = await import('@/lib/automation/agent/creativePartner/regions/subjectCutoutGrid');
                const grid = seedMatchesWorking
                  ? { width: working.width, height: working.height }
                  : subjectCutoutGrid(working.width, working.height);
                let seedBuf: Uint8Array;
                if (seedMatchesWorking) {
                  seedBuf = rawSeed && rawSeed.length === working.width * working.height ? rawSeed.slice() : outcome.alpha.slice();
                } else if (rawSeed && rawSeed.length === grid.width * grid.height) {
                  seedBuf = rawSeed.slice();
                } else {
                  seedBuf = new Uint8Array(grid.width * grid.height);
                  for (let y = 0; y < grid.height; y += 1) {
                    for (let x = 0; x < grid.width; x += 1) {
                      const px = Math.min(working.width - 1, Math.floor(((x + 0.5) * working.width) / grid.width));
                      const py = Math.min(working.height - 1, Math.floor(((y + 0.5) * working.height) / grid.height));
                      seedBuf[y * grid.width + x] = outcome.alpha[py * working.width + px]!;
                    }
                  }
                }
                cutoutSeed = {
                  workingWidth: working.width,
                  workingHeight: working.height,
                  workingAlpha: outcome.alpha,
                  seed: seedBuf,
                  seedGrid: grid,
                  details: outcome.details ?? null,
                  hasFace,
                  matteConfidence: 'high',
                  sourceBorderContact: 0,
                };
              }
            } catch {
              if (abort.signal.aborted) return;
            }
          }

          const analyzed = await askPreparationWorkerClient.analyzeSetTile(
            {
              tileId: entry.id,
              width: working.width,
              height: working.height,
              rgba: working.data,
              cutoutAlpha: cutoutSeed?.workingAlpha ?? null,
              cutoutWidth: cutoutSeed?.workingWidth,
              cutoutHeight: cutoutSeed?.workingHeight,
              cutoutMethod,
              cutoutRefusalReason,
              hasFace,
              needsCutout: Boolean(compiled.backgroundFill),
              frameSubjectRequested: Boolean(compiled.backgroundFill?.frameSubject),
              previewMaxEdge: PREVIEW_THUMB_MAX_EDGE,
            },
            abort.signal,
          );
          if (abort.signal.aborted || !analyzed) continue;

          internal.statsSample = {
            width: analyzed.statsWidth,
            height: analyzed.statsHeight,
            rgba: analyzed.statsRgba,
          };
          internal.statistics = analyzed.statistics;
          internal.sharpnessScore = analyzed.sharpnessScore;
          internal.toneSample = analyzed.toneSample;
          if (cutoutSeed) {
            cutoutSeed = {
              ...cutoutSeed,
              matteConfidence: analyzed.matteConfidence,
              sourceBorderContact: analyzed.sourceBorderContact,
            };
          }
          internal.cutout = cutoutSeed;

          const beforeUrl = makePngUrl(analyzed.beforePng);

          const filteredBySubject =
            (compiled.subjectFilter === 'product' && hasFace)
            || (compiled.subjectFilter === 'portrait' && !hasFace);
          const isRefSource = entry.id === unchangedReferenceTileId;

          if (filteredBySubject || isRefSource) {
            const skipNote = isRefSource
              ? COPY.noteReferenceSource
              : compiled.subjectFilter === 'product'
                ? COPY.noteSkippedPortrait
                : COPY.noteSkippedNotPortrait;
            internal.defaultNote = skipNote;
            internal.operations = [];
            patchTile(entry.id, prev => ({
              ...prev,
              status: 'ready',
              beforeUrl,
              afterUrl: beforeUrl,
              checked: false,
              skipped: !isRefSource,
              isReferenceSource: isRefSource,
              hasFace,
              matteConfidence: analyzed.matteConfidence,
              warmthScore: analyzed.warmthScore,
              brightnessScore: analyzed.brightnessScore,
              colorRangeFractions: analyzed.statistics?.colorRangeFractions,
              note: skipNote,
            }));
            setPreparedCount(idx + 1);
            await new Promise<void>(resolve => setTimeout(resolve, 0));
            continue;
          }

          collectedToneSamples.push(analyzed.toneSample);
          let provisionalTone: ImageToneAdjustment | null = null;
          if (toneMatchMod) {
            const provisionalPlan = toneMatchMod.planSetToneMatch(collectedToneSamples, {
              matchWhiteBalance: compiled.toneMatch === 'full',
            });
            provisionalTone = provisionalPlan.adjustments.get(entry.id) ?? null;
            if (provisionalTone) provisionalAdjustments.set(entry.id, provisionalTone);
          }
          internal.toneAdjustment = provisionalTone;

          const operations = compileSetPhotoOperations({
            intent: compiled,
            size: { width: working.width, height: working.height },
            statistics: analyzed.statistics,
            sample: internal.statsSample,
            toneAdjustment: provisionalTone,
            toneHandledInBackgroundFill: Boolean(compiled.backgroundFill && cutoutSeed),
            referenceProfile,
          });
          internal.operations = operations;

          const rendered = await askPreparationWorkerClient.renderSetTilePreview(
            {
              width: working.width,
              height: working.height,
              rgba: working.data,
              cutoutAlpha: cutoutSeed?.workingAlpha ?? null,
              cutoutWidth: cutoutSeed?.workingWidth,
              cutoutHeight: cutoutSeed?.workingHeight,
              hasFace,
              matteConfidence: analyzed.matteConfidence,
              sourceBorderContact: analyzed.sourceBorderContact,
              backgroundFill: compiled.backgroundFill,
              toneAdjustment: compiled.backgroundFill && cutoutSeed ? provisionalTone : null,
              operations,
              previewMaxEdge: PREVIEW_THUMB_MAX_EDGE,
            },
            abort.signal,
          );
          if (abort.signal.aborted || !rendered) continue;

          if (recordedFirstMs === null) {
            recordedFirstMs = Math.round(performance.now() - t0);
            setFirstPreviewMs(recordedFirstMs);
          }

          const afterUrl = makePngUrl(rendered.afterPng);
          const framingConfidence = rendered.framingIssue ? 'low' : analyzed.matteConfidence;
          if (rendered.framingIssue && internal.cutout) internal.cutout = { ...internal.cutout, matteConfidence: 'low' };
          const defaultNote = analyzed.matteReason === 'more-than-one-product'
            ? COPY.noteMoreThanOneProduct
            : rendered.framingIssue ?? describeDefaultTileNote(compiled, framingConfidence);
          internal.defaultNote = defaultNote;

          patchTile(entry.id, prev => ({
            ...prev,
            status: 'ready',
            beforeUrl,
            afterUrl,
            checked: framingConfidence !== 'low',
            skipped: false,
            hasFace,
            matteConfidence: framingConfidence,
            warmthScore: rendered.warmthScore,
            brightnessScore: rendered.brightnessScore,
            colorRangeFractions: analyzed.statistics?.colorRangeFractions,
            note: defaultNote,
          }));
        } catch (error) {
          if (abort.signal.aborted) return;
          patchTile(entry.id, prev => ({
            ...prev,
            status: 'error',
            checked: false,
            note: error instanceof Error ? error.message : COPY.noteSaveFailed,
          }));
        }

        setPreparedCount(idx + 1);
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }

      if (abort.signal.aborted) return;

      // Finalize set-wide sharpness outlier threshold and exact whole-set tone median.
      const sharpScores = [...internalMapRef.current.values()]
        .map(item => item.sharpnessScore)
        .filter(Number.isFinite)
        .sort((a, b) => a - b);
      const medSharp = sharpScores.length > 0 ? sharpScores[Math.floor(sharpScores.length / 2)]! : 100;

      if (toneMatchMod && collectedToneSamples.length >= 2) {
        const finalPlan = toneMatchMod.planSetToneMatch(collectedToneSamples, {
          matchWhiteBalance: compiled.toneMatch === 'full',
        });
        for (const [id, finalAdj] of finalPlan.adjustments) {
          if (abort.signal.aborted) return;
          const internal = internalMapRef.current.get(id);
          if (!internal || !internal.workingRgba) continue;
          const prevAdj = provisionalAdjustments.get(id);
          const evDiff = Math.abs((prevAdj?.exposureEv ?? 0) - finalAdj.exposureEv);
          const wbDiff = prevAdj
            ? Math.max(
                Math.abs(prevAdj.wbGains[0] - finalAdj.wbGains[0]),
                Math.abs(prevAdj.wbGains[1] - finalAdj.wbGains[1]),
                Math.abs(prevAdj.wbGains[2] - finalAdj.wbGains[2]),
              )
            : 0;
          internal.toneAdjustment = finalAdj;
          if (evDiff < 0.025 && wbDiff < 0.015) continue;

          const operations = compileSetPhotoOperations({
            intent: compiled,
            size: { width: internal.workingWidth, height: internal.workingHeight },
            statistics: internal.statistics,
            sample: internal.statsSample,
            toneAdjustment: finalAdj,
            toneHandledInBackgroundFill: Boolean(compiled.backgroundFill && internal.cutout),
            referenceProfile,
          });
          internal.operations = operations;

          const rerendered = await askPreparationWorkerClient.renderSetTilePreview(
            {
              width: internal.workingWidth,
              height: internal.workingHeight,
              rgba: internal.workingRgba,
              cutoutAlpha: internal.cutout?.workingAlpha ?? null,
              cutoutWidth: internal.cutout?.workingWidth,
              cutoutHeight: internal.cutout?.workingHeight,
              hasFace: internal.cutout?.hasFace ?? false,
              matteConfidence: internal.cutout?.matteConfidence ?? 'none',
              sourceBorderContact: internal.cutout?.sourceBorderContact ?? 0,
              backgroundFill: compiled.backgroundFill,
              toneAdjustment: compiled.backgroundFill && internal.cutout ? finalAdj : null,
              operations,
              previewMaxEdge: PREVIEW_THUMB_MAX_EDGE,
            },
            abort.signal,
          );
          if (abort.signal.aborted || !rerendered) continue;
          const nextAfterUrl = makePngUrl(rerendered.afterPng);
          patchTile(id, prev => ({
            ...prev,
            afterUrl: nextAfterUrl,
            warmthScore: rerendered.warmthScore,
            brightnessScore: rerendered.brightnessScore,
          }));
        }
      }

      if (abort.signal.aborted) return;

      const settledTiles = commitTiles(current =>
        current.map(tile => {
          const internal = internalMapRef.current.get(tile.id);
          const blurry = Boolean(
            internal
              && (internal.sharpnessScore < 16 || (internal.sharpnessScore < medSharp * 0.18 && internal.sharpnessScore < 34)),
          );
          return blurry === tile.isBlurry ? tile : { ...tile, isBlurry: blurry };
        }),
      );
      let needsCheckCount = 0;
      let activeCount = 0;
      for (const tile of settledTiles) {
        if (!tile.skipped && !tile.isReferenceSource && tile.status === 'ready') {
          activeCount += 1;
          if (tile.matteConfidence === 'low') needsCheckCount += 1;
        }
      }

      const readyMs = Math.round(performance.now() - t0);
      if (recordedFirstMs === null) setFirstPreviewMs(readyMs);
      setAllPreviewsMs(readyMs);
      setPreparing(false);

      replyPending = false;
      reply?.(COPY.replyDraftedSet(compiled.summaryLabel, activeCount || rawTargets.length, needsCheckCount), true);
    },
    [captureReply, commitTiles, makePngUrl, readWorkingPixelsForTarget, revokeAllUrls],
  );

  const rerenderSingleTile = useCallback(
    async (tileId: string, activeIntent: AskSetCompiledIntent): Promise<void> => {
      const internal = internalMapRef.current.get(tileId);
      if (!internal || !internal.workingRgba) return;
      const rendered = await askPreparationWorkerClient.renderSetTilePreview({
        width: internal.workingWidth,
        height: internal.workingHeight,
        rgba: internal.workingRgba,
        cutoutAlpha: internal.cutout?.workingAlpha ?? null,
        cutoutWidth: internal.cutout?.workingWidth,
        cutoutHeight: internal.cutout?.workingHeight,
        hasFace: internal.cutout?.hasFace ?? false,
        matteConfidence: internal.cutout?.matteConfidence ?? 'none',
        sourceBorderContact: internal.cutout?.sourceBorderContact ?? 0,
        backgroundFill: activeIntent.backgroundFill,
        toneAdjustment: activeIntent.backgroundFill && internal.cutout ? internal.toneAdjustment : null,
        operations: internal.operations,
        previewMaxEdge: PREVIEW_THUMB_MAX_EDGE,
      });
      if (!rendered) return;
      const nextUrl = makePngUrl(rendered.afterPng);
      commitTiles(current =>
        current.map(item =>
          item.id === tileId
            ? {
                ...item,
                status: 'ready',
                afterUrl: nextUrl,
                warmthScore: rendered.warmthScore,
                brightnessScore: rendered.brightnessScore,
              }
            : item,
        ),
      );
    },
    [commitTiles, makePngUrl],
  );

  // ── 4. Keep and Per-Photo Undo ─────────────────────────────────────────────

  const keepSingleTileInternal = useCallback(
    async (tileId: string, activeIntent: AskSetCompiledIntent, currentFidelity: SnapshotFidelity, allowSmallerVersion = false): Promise<boolean> => {
      const actions = actionsRef.current;
      const internal = internalMapRef.current.get(tileId);
      const tileView = tilesRef.current.find(t => t.id === tileId);
      if (!actions || !actions.applyAskSetFullSize || !internal || !tileView || tileView.status !== 'ready') {
        return false;
      }
      if (internal.projectId && internal.projectRefId) {
        const boundProjectId = sessionProjectIdRef.current;
        if (!boundProjectId || internal.projectId !== boundProjectId || currentTargetProjectId() !== internal.projectId) {
          retire();
          return false;
        }
      }

      commitTiles(current =>
        current.map(item => (item.id === tileId ? { ...item, busyAction: 'keeping' } : item)),
      );

      const originTabId = useDocumentTabsStore.getState().activeTabId;
      const wasHubOpen = useEditorStore.getState().hubOpen;
      const releaseHubLease = wasHubOpen ? acquireHubAskTransientLease() : null;
      transientLeaseDepthRef.current += 1;
      const applyRequest = {
        label: activeIntent.summaryLabel,
        operations: internal.operations,
        backgroundFill: activeIntent.backgroundFill,
        toneAdjustment: activeIntent.backgroundFill && internal.cutout ? internal.toneAdjustment : null,
        cutout: internal.cutout,
      };

      try {
        if (!internal.projectId || !internal.projectRefId) {
          // Open-tab Keep: one History command on that tab.
          if (!internal.tabId) throw new Error('Tab unavailable.');
          await actions.switchDocumentTab(internal.tabId);
          const published = await actions.applyAskSetFullSize(applyRequest);
          if (!published) throw new Error(COPY.noteSaveFailed);
          internal.undoReceipt = {
            tabUndo: { tabId: internal.tabId, command: useEditorStore.getState().history.undoStack.at(-1) ?? null },
          };
          commitTiles(current =>
            current.map(item =>
              item.id === tileId
                ? {
                    ...item,
                    status: 'kept',
                    checked: false,
                    busyAction: null,
                    canUndo: true,
                    note: COPY.noteKeptTab,
                  }
                : item,
            ),
          );
          return true;
        }

        if (
          sessionProjectIdRef.current === null
          || internal.projectId !== sessionProjectIdRef.current
          || currentTargetProjectId() !== internal.projectId
        ) {
          retire();
          return false;
        }

        const project = useLibraryStore.getState().projects.find(p => p.id === internal.projectId);
        const beforeRef: LibraryDocumentRef | undefined = project?.documents.find(d => d.id === internal.projectRefId);
        if (!project || !beforeRef || beforeRef.source.kind === 'placeholder') {
          throw new Error(COPY.noteSaveFailed);
        }

        const tabsState = useDocumentTabsStore.getState();
        const existingOpen = projectEditorSession(
          project.id,
          beforeRef.id,
          tabsState.tabs,
          tabsState.activeTabId,
          useEditorStore.getState().document,
        );

        let savedRef: LibraryDocumentRef;
        let tabUndoReceipt: AskSetUndoReceipt['tabUndo'] | undefined;

        if (existingOpen) {
          await actions.switchDocumentTab(existingOpen.tabId);
          const published = await actions.applyAskSetFullSize(applyRequest);
          if (!published) throw new Error(COPY.noteSaveFailed);
          savedRef = await saveProjectEdit(project.id, beforeRef, published, actions, currentFidelity);
          tabUndoReceipt = { tabId: existingOpen.tabId, command: useEditorStore.getState().history.undoStack.at(-1) ?? null };
        } else if (beforeRef.source.kind === 'snapshot' && tileView.smallerVersionAvailable && allowSmallerVersion) {
          const { projectDocumentToFile } = await loadProjectDocuments();
          const file = await projectDocumentToFile(beforeRef);
          if (!file) throw new Error(COPY.noteSaveFailed);
          savedRef = await actions.withTransientImageDocument(file, async () => {
            const published = await actions.applyAskSetFullSize!(applyRequest);
            if (!published) throw new Error(COPY.noteSaveFailed);
            return saveProjectEdit(project.id, beforeRef, published, actions, currentFidelity);
          }, { allowTextureLimitResize: true });
        } else if (beforeRef.source.kind === 'snapshot') {
          const snapshotSource = beforeRef.source;
          savedRef = await actions.withTransientLibrarySnapshotDocument(
            { tileDocumentId: snapshotSource.tileDocumentId, title: beforeRef.title },
            async () => {
              const published = await actions.applyAskSetFullSize!(applyRequest);
              if (!published) throw new Error(COPY.noteSaveFailed);
              return saveProjectEdit(project.id, beforeRef, published, actions, currentFidelity);
            },
          );
        } else {
          const handleSource = beforeRef.source;
          if (!(await ensureReadPermission(handleSource.handle))) {
            throw new Error(COPY.noteSaveFailed);
          }
          const file = await handleSource.handle.getFile();
          savedRef = await actions.withTransientImageDocument(
            file,
            async () => {
              const published = await actions.applyAskSetFullSize!(applyRequest);
              if (!published) throw new Error(COPY.noteSaveFailed);
              return saveProjectEdit(project.id, beforeRef, published, actions, currentFidelity);
            },
            { allowTextureLimitResize: Boolean(tileView.smallerVersionAvailable && allowSmallerVersion) },
          );
        }

        let projectRestore: AskSetUndoReceipt['projectRestore'];
        if (beforeRef.source.kind === 'snapshot' && savedRef.source.kind === 'snapshot') {
          // Versions are kept oldest first: find the one holding the previous head, never assume an index.
          const { findArchivedHeadVersion } = await import('./askSetProjectRevert');
          const archived = findArchivedHeadVersion(beforeRef, savedRef);
          if (archived) {
            projectRestore = {
              kind: 'version',
              projectId: project.id,
              refId: beforeRef.id,
              keptTileDocumentId: savedRef.source.tileDocumentId,
              archivedVersionId: archived.id,
            };
          }
        } else if (beforeRef.source.kind === 'handle' && savedRef.source.kind === 'snapshot') {
          projectRestore = {
            kind: 'handle',
            projectId: project.id,
            refId: beforeRef.id,
            handle: beforeRef.source.handle,
            keptTileDocumentId: savedRef.source.tileDocumentId,
            keptFidelity: savedRef.source.fidelity,
            keptStorageBytes: savedRef.storageBytes,
            keptRevision: savedRef.revisionAtAdd ?? 1,
            beforeThumbnail: beforeRef.thumbnail,
            beforeWidth: beforeRef.width,
            beforeHeight: beforeRef.height,
            beforeLayerCount: beforeRef.layerCount,
            beforeRevisionAtAdd: beforeRef.revisionAtAdd,
            beforeStorageBytes: beforeRef.storageBytes,
          };
        }

        internal.undoReceipt = {
          ...(tabUndoReceipt ? { tabUndo: tabUndoReceipt } : {}),
          ...(projectRestore ? { projectRestore } : {}),
        };

        commitTiles(current =>
          current.map(item =>
            item.id === tileId
              ? {
                  ...item,
                  status: 'kept',
                  checked: false,
                  busyAction: null,
                  canUndo: Boolean(projectRestore || tabUndoReceipt),
                  note: COPY.noteKeptProject,
                }
              : item,
          ),
        );
        return true;
      } catch (error) {
        const message = error instanceof Error && error.message === PROJECT_LINKED_COPY.full
          ? COPY.noteCapacityFull
          : error instanceof Error
            ? error.message
            : COPY.noteSaveFailed;
        commitTiles(current =>
          current.map(item =>
            item.id === tileId
              ? { ...item, busyAction: null, note: message.includes('texture limit') ? COPY.smallerVersionMeaning(message) : message,
                  smallerVersionAvailable: message.includes('texture limit') && internal.projectId !== null }
              : item,
          ),
        );
        return false;
      } finally {
        if (!wasHubOpen && useEditorStore.getState().hubOpen) {
          useEditorStore.getState().leaveHubForAsk();
        } else if (wasHubOpen && !useEditorStore.getState().hubOpen) {
          useEditorStore.getState().setHubOpen(true);
        }
        if (
          originTabId
          && useDocumentTabsStore.getState().activeTabId !== originTabId
          && useDocumentTabsStore.getState().tabs.some(t => t.id === originTabId)
        ) {
          try {
            await actions.switchDocumentTab(originTabId);
          } catch {
            // Original tab remains accessible in the tab bar.
          }
        }
        releaseHubLease?.();
        transientLeaseDepthRef.current = Math.max(0, transientLeaseDepthRef.current - 1);
      }
    },
    [commitTiles, currentTargetProjectId, retire],
  );

  const undoSingleTileInternal = useCallback(async (tileId: string): Promise<boolean> => {
    const actions = actionsRef.current;
    const internal = internalMapRef.current.get(tileId);
    const receipt = internal?.undoReceipt;
    if (!internal || !receipt) return false;

    commitTiles(current =>
      current.map(item => (item.id === tileId ? { ...item, busyAction: 'undoing' } : item)),
    );

    const originTabId = useDocumentTabsStore.getState().activeTabId;
    try {
      if (receipt.tabUndo) {
        // Undo only the Keep's own command; a later edit on that photo makes this Undo refuse.
        const tabUndo = receipt.tabUndo;
        if (!actions || !useDocumentTabsStore.getState().tabs.some(t => t.id === tabUndo.tabId)) throw new Error(COPY.noteUndoRefused);
        await actions.switchDocumentTab(tabUndo.tabId);
        const state = useEditorStore.getState();
        if (tabUndo.command === null || state.history.undoStack.at(-1) !== tabUndo.command) throw new Error(COPY.noteUndoRefused);
        state.undo();
      }

      if (receipt.projectRestore) {
        const pr = receipt.projectRestore;
        const { planAskSetProjectRevert } = await import('./askSetProjectRevert');
        const now = Date.now();
        const archivedHeadId = createId('library-doc-version');
        let refusal: string | null = null;
        const result = await mutateProjectTileReferences(
          pr.projectId,
          fresh => {
            const plan = planAskSetProjectRevert(fresh, pr, archivedHeadId, now, MAX_DOCUMENT_VERSIONS);
            refusal = plan.refusal;
            return plan.project;
          },
          'version-eviction',
          now,
        );
        if (refusal === 'version-slots-full') throw new Error(COPY.noteUndoNoSlot);
        if (refusal !== null || result.status !== 'changed') throw new Error(COPY.noteUndoRefused);
        useLibraryStore.setState(state => ({
          projects: state.projects.map(item =>
            item.id === pr.projectId && item.updatedAt <= result.project.updatedAt ? result.project : item,
          ),
        }));
      }

      internal.undoReceipt = null;
      commitTiles(current =>
        current.map(item =>
          item.id === tileId
            ? {
                ...item,
                status: 'ready',
                checked: item.matteConfidence !== 'low' && !item.skipped,
                busyAction: null,
                canUndo: false,
                note: COPY.noteUndone,
              }
            : item,
        ),
      );
      return true;
    } catch (error) {
      const note = error instanceof Error && error.message ? error.message : COPY.noteUndoRefused;
      commitTiles(current =>
        current.map(item => (item.id === tileId ? { ...item, busyAction: null, note } : item)),
      );
      return false;
    } finally {
      if (
        originTabId
        && actions
        && useDocumentTabsStore.getState().activeTabId !== originTabId
        && useDocumentTabsStore.getState().tabs.some(t => t.id === originTabId)
      ) {
        try {
          await actions.switchDocumentTab(originTabId);
        } catch {
          // Best-effort restore of previous active tab.
        }
      }
    }
  }, [commitTiles]);

  const savedPhotosForTiles = useCallback((ids: readonly string[]): readonly StoredAskSavedPhoto[] =>
    tilesRef.current.flatMap(tile => ids.includes(tile.id) && tile.status === 'kept' && tile.projectId && tile.projectRefId
      ? [{ projectId: tile.projectId, photoId: tile.projectRefId }] : []), []);

  const keepTile = useCallback(
    async (tileId: string) => {
      if (!intent || keepingAll) return;
      const tile = tilesRef.current.find(t => t.id === tileId);
      if (tile) {
        followUpStateRef.current = {
          ...followUpStateRef.current,
          lastFocusedOrdinals: [tile.ordinal],
        };
      }
      const actionReply = captureReply();
      if (await keepSingleTileInternal(tileId, intent, fidelity, Boolean(tile?.smallerVersionAvailable))) {
        actionReply?.(COPY.replyKeptSet(1, 1), false, createId('ask-set'), savedPhotosForTiles([tileId]));
      }
    },
    [captureReply, fidelity, intent, keepSingleTileInternal, keepingAll, savedPhotosForTiles],
  );

  const keepAll = useCallback(async () => {
    if (!intent || keepingAll || preparing || keepAbortRef.current) return;
    if (scopeRef.current !== 'tabs') {
      const boundProjectId = sessionProjectIdRef.current;
      if (!boundProjectId || currentTargetProjectId() !== boundProjectId) {
        retire();
        return;
      }
    }
    const eligible = tilesRef.current.filter(
      tile => tile.checked && !tile.skipped && !tile.isReferenceSource && !tile.smallerVersionAvailable && tile.status === 'ready',
    );
    if (eligible.length === 0) return;

    const actionId = createId('ask-set');
    const actionReply = captureReply();
    const reply: AskSetReplyHandler = (text, drafted) => actionReply?.(text, drafted, actionId);
    const controller = new AbortController();
    keepAbortRef.current = controller;
    setKeepingAll(true);
    setKeepProgress({ done: 0, total: eligible.length });

    try {
      const targets = eligible.map(tile => {
        const internal = internalMapRef.current.get(tile.id);
        const project = useLibraryStore.getState().projects.find(item => item.id === tile.projectId);
        return { ref: project?.documents.find(item => item.id === tile.projectRefId) ?? null,
          backgroundFill: Boolean(intent.backgroundFill), hasOperations: Boolean(internal?.operations.length) };
      });
      const { projectSnapshotStorageHeadroom } = await loadProjectDocuments();
      const available = targets.some(target => target.ref) ? await projectSnapshotStorageHeadroom() : Infinity;
      const fits = available === null ? 0 : askSetStorageFit(targets, fidelity, available);
      if (available === null || fits < eligible.length) {
        const notice = available === null ? COPY.storageUnavailable : COPY.storageBeforeKeep(fits, eligible.length);
        setStorageNotice(notice);
        reply(notice, false);
        return;
      }
      setStorageNotice(null);
      if (controller.signal.aborted) return;
      let keptCount = 0;
      reply(COPY.keepingAll(0, eligible.length), false);
      for (let i = 0; i < eligible.length; i += 1) {
        if (controller.signal.aborted) break;
        if (await keepSingleTileInternal(eligible[i]!.id, intent, fidelity)) keptCount += 1;
        setKeepProgress({ done: i + 1, total: eligible.length });
        reply(COPY.keepingAll(i + 1, eligible.length), false);
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }
      actionReply?.(COPY.replyKeptSet(keptCount, eligible.length), false, actionId, savedPhotosForTiles(eligible.map(tile => tile.id)));
    } finally {
      keepAbortRef.current = null;
      setKeepingAll(false);
      setKeepProgress(null);
    }
  }, [captureReply, currentTargetProjectId, fidelity, intent, keepSingleTileInternal, keepingAll, preparing, retire, savedPhotosForTiles]);

  const undoTile = useCallback(
    async (tileId: string) => {
      if (keepingAll) return;
      const tile = tilesRef.current.find(t => t.id === tileId);
      if (tile) {
        followUpStateRef.current = {
          ...followUpStateRef.current,
          lastFocusedOrdinals: [tile.ordinal],
        };
      }
      const actionReply = captureReply();
      if (await undoSingleTileInternal(tileId)) {
        if (tile) actionReply?.(COPY.replyUndoneTiles([tile.ordinal]), false, createId('ask-set'));
      }
    },
    [captureReply, keepingAll, undoSingleTileInternal],
  );

  const toggleChecked = useCallback((tileId: string, checked: boolean) => {
    commitTiles(current =>
      current.map(tile => {
        if (tile.id !== tileId) return tile;
        const internal = internalMapRef.current.get(tileId);
        followUpStateRef.current = {
          ...followUpStateRef.current,
          lastFocusedOrdinals: [tile.ordinal],
        };
        return {
          ...tile,
          checked,
          skipped: checked ? false : tile.skipped,
          note: checked && tile.skipped ? internal?.defaultNote ?? tile.note : tile.note,
        };
      }),
    );
  }, [commitTiles]);

  const toggleSkipTile = useCallback((tileId: string) => {
    commitTiles(current =>
      current.map(tile => {
        if (tile.id !== tileId) return tile;
        const nextSkipped = !tile.skipped;
        const internal = internalMapRef.current.get(tileId);
        followUpStateRef.current = {
          ...followUpStateRef.current,
          lastFocusedOrdinals: [tile.ordinal],
        };
        return {
          ...tile,
          skipped: nextSkipped,
          checked: nextSkipped ? false : tile.matteConfidence !== 'low',
          note: nextSkipped ? COPY.noteSkippedManual : internal?.defaultNote ?? tile.note,
        };
      }),
    );
  }, [commitTiles]);

  // ── 5. 100% Inspection ─────────────────────────────────────────────────────

  const inspectTile100 = useCallback(
    async (tileId: string) => {
      const actions = actionsRef.current;
      const internal = internalMapRef.current.get(tileId);
      const tile = tilesRef.current.find(t => t.id === tileId);
      if (!actions?.inspectAskSetFullSize || !internal || !tile || !intent) return;

      followUpStateRef.current = {
        ...followUpStateRef.current,
        lastFocusedOrdinals: [tile.ordinal],
      };

      setInspection({
        tileId: tile.id,
        ordinal: tile.ordinal,
        name: tile.name,
        loading: true,
        width: 0,
        height: 0,
        beforeUrl: null,
        afterUrl: null,
        error: null,
      });

      const inspectReq = {
        label: intent.summaryLabel,
        operations: internal.operations,
        backgroundFill: intent.backgroundFill,
        toneAdjustment: intent.backgroundFill && internal.cutout ? internal.toneAdjustment : null,
        cutout: internal.cutout,
      };

      const wasHubOpen = useEditorStore.getState().hubOpen;
      const releaseHubLease = wasHubOpen ? acquireHubAskTransientLease() : null;
      transientLeaseDepthRef.current += 1;
      try {
        let pair: { width: number; height: number; beforeWidth?: number; beforeHeight?: number; beforePng: Uint8Array; afterPng: Uint8Array };
        const tabsState = useDocumentTabsStore.getState();
        const activeDoc = useEditorStore.getState().document;

        if (internal.tabId) {
          const tab = tabsState.tabs.find(t => t.id === internal.tabId);
          const doc = internal.tabId === tabsState.activeTabId ? activeDoc : tab?.session?.document ?? null;
          if (!doc) throw new Error('Photo unavailable.');
          pair = await actions.inspectAskSetFullSize(doc, inspectReq);
        } else if (internal.projectId && internal.projectRefId) {
          const project = useLibraryStore.getState().projects.find(p => p.id === internal.projectId);
          const ref = project?.documents.find(d => d.id === internal.projectRefId);
          if (!project || !ref || ref.source.kind === 'placeholder') throw new Error('Photo unavailable.');
          const openSess = projectEditorSession(project.id, ref.id, tabsState.tabs, tabsState.activeTabId, activeDoc);
          if (openSess) {
            pair = await actions.inspectAskSetFullSize(openSess.document, inspectReq);
          } else if (ref.source.kind === 'snapshot') {
            pair = await actions.withTransientLibrarySnapshotDocument(
              { tileDocumentId: ref.source.tileDocumentId, title: ref.title },
              async () => {
                const doc = useEditorStore.getState().document;
                if (!doc) throw new Error('Photo unavailable.');
                return actions.inspectAskSetFullSize!(doc, inspectReq);
              },
              { isolateDocument: true },
            );
          } else {
            if (!(await ensureReadPermission(ref.source.handle))) throw new Error('Permission required.');
            const file = await ref.source.handle.getFile();
            pair = await actions.withTransientImageDocument(
              file,
              async () => {
                const doc = useEditorStore.getState().document;
                if (!doc) throw new Error('Photo unavailable.');
                return actions.inspectAskSetFullSize!(doc, inspectReq);
              },
              { isolateDocument: true },
            );
          }
        } else {
          throw new Error('Photo unavailable.');
        }

        const { askSetInspectionRegions } = await import('./askSetInspectionRegions');
        const regions = askSetInspectionRegions(internal.cutout, intent.backgroundFill);
        const beforeUrl = makePngUrl(pair.beforePng);
        const afterUrl = makePngUrl(pair.afterPng);
        setInspection(current =>
          current?.tileId === tile.id
            ? {
                ...current,
                loading: false,
                ...regions,
                width: pair.width,
                height: pair.height,
                beforeWidth: pair.beforeWidth,
                beforeHeight: pair.beforeHeight,
                beforeUrl,
                afterUrl,
              }
            : current,
        );
      } catch (error) {
        setInspection(current =>
          current?.tileId === tile.id
            ? {
                ...current,
                loading: false,
                error: error instanceof Error ? error.message : COPY.noteSaveFailed,
              }
            : current,
        );
      } finally {
        if (!wasHubOpen && useEditorStore.getState().hubOpen) {
          useEditorStore.getState().leaveHubForAsk();
        } else if (wasHubOpen && !useEditorStore.getState().hubOpen) {
          useEditorStore.getState().setHubOpen(true);
        }
        releaseHubLease?.();
        transientLeaseDepthRef.current = Math.max(0, transientLeaseDepthRef.current - 1);
      }
    },
    [intent, makePngUrl],
  );

  // ── 6. Follow-ups by Tile Number ───────────────────────────────────────────

  const handleFollowUp = useCallback(
    async (text: string, onAccepted?: () => AskSetReplyHandler | void): Promise<boolean> => {
      if (!open || !intent || tilesRef.current.length === 0) return false;

      const pendingReference = pendingReferenceRef.current;
      if (pendingReference?.referenceLook) {
        const ordinalReply = /^(?:(?:photo|tile|number)\s*)?#?(\d{1,2})[.!]?$/iu.exec(text.trim());
        if (!ordinalReply) return true;
        const reply = onAccepted?.() ?? captureReply();
        const ordinal = Number(ordinalReply[1]);
        if (ordinal < 1 || ordinal > tilesRef.current.length) {
          reply?.(COPY.replyOutOfRange(ordinal, tilesRef.current.length), false);
          return true;
        }
        await runPreparation({ ...pendingReference, referenceLook: { ...pendingReference.referenceLook, target: { ordinal } } }, scope, reply);
        return true;
      }

      const descriptors: AskSetTileDescriptor[] = tilesRef.current.map(tile => ({
        ordinal: tile.ordinal,
        id: tile.id,
        name: tile.name,
        hasFace: tile.hasFace,
        isBlurry: tile.isBlurry,
        matteConfidence: tile.matteConfidence,
        warmthScore: tile.warmthScore,
        brightnessScore: tile.brightnessScore,
        colorRangeFractions: tile.colorRangeFractions,
        skipped: tile.skipped,
        kept: tile.status === 'kept',
      }));

      const resolved = resolveSetFollowUp(text, descriptors, followUpStateRef.current);
      if (!resolved) return false;

      const reply = onAccepted?.() ?? captureReply();

      if (resolved.kind === 'clarify-once') {
        followUpStateRef.current = {
          ...followUpStateRef.current,
          pendingClarification: resolved.pending,
        };
        reply?.(
          COPY.replyClarifyOnce(resolved.targetPhrase, resolved.candidateOrdinals, descriptors.length),
          false,
        );
        return true;
      }

      if (resolved.kind === 'no-matching-tiles') {
        followUpStateRef.current = { ...followUpStateRef.current, pendingClarification: null };
        const msg = resolved.reason === 'none-blurry'
          ? COPY.replyNoneBlurry(resolved.maxOrdinal)
          : resolved.reason === 'none-uncertain'
            ? COPY.replyNoneUncertain
            : COPY.replyNoPriorFocus(resolved.maxOrdinal);
        reply?.(msg, false);
        return true;
      }

      if (resolved.kind === 'out-of-range') {
        followUpStateRef.current = { ...followUpStateRef.current, pendingClarification: null };
        reply?.(COPY.replyOutOfRange(resolved.requestedOrdinal, resolved.maxOrdinal), false);
        return true;
      }

      if (resolved.kind === 'whole-set-adjust') {
        followUpStateRef.current = { ...followUpStateRef.current, pendingClarification: null };
        const targets = tilesRef.current.filter(t => !t.skipped && !t.isReferenceSource && t.status === 'ready');
        for (const tile of targets) {
          const internal = internalMapRef.current.get(tile.id);
          if (!internal) continue;
          internal.undoDraftStack.push(internal.operations);
          internal.operations = appendSetPhotoFollowUpWords(
            internal.operations,
            resolved.words,
            { width: internal.workingWidth, height: internal.workingHeight },
            internal.statistics,
          );
          await rerenderSingleTile(tile.id, intent);
        }
        reply?.(
          COPY.replyAdjustedTiles(targets.map(t => t.ordinal), resolved.words),
          true,
        );
        return true;
      }

      // `resolved.kind === 'resolved'`
      followUpStateRef.current = {
        lastFocusedOrdinals: resolved.focusOrdinals,
        pendingClarification: null,
      };
      const ordSet = new Set(resolved.ordinals);
      const matchedTiles = tilesRef.current.filter(t => ordSet.has(t.ordinal));
      const { action } = resolved;

      if (action.type === 'skip') {
        commitTiles(current =>
          current.map(tile =>
            ordSet.has(tile.ordinal)
              ? {
                  ...tile,
                  skipped: true,
                  checked: false,
                  note: action.reasonNote ?? COPY.noteSkippedManual,
                }
              : tile,
          ),
        );
        reply?.(COPY.replySkippedTiles(resolved.ordinals), true);
        return true;
      }

      if (action.type === 'include') {
        commitTiles(current =>
          current.map(tile => {
            if (!ordSet.has(tile.ordinal)) return tile;
            const internal = internalMapRef.current.get(tile.id);
            return {
              ...tile,
              skipped: false,
              checked: true,
              note: internal?.defaultNote ?? tile.note,
            };
          }),
        );
        reply?.(COPY.replyIncludedTiles(resolved.ordinals), true);
        return true;
      }

      if (action.type === 'adjust') {
        for (const tile of matchedTiles) {
          const internal = internalMapRef.current.get(tile.id);
          if (!internal) continue;
          internal.undoDraftStack.push(internal.operations);
          internal.operations = appendSetPhotoFollowUpWords(
            internal.operations,
            action.words,
            { width: internal.workingWidth, height: internal.workingHeight },
            internal.statistics,
          );
          await rerenderSingleTile(tile.id, intent);
          commitTiles(current =>
            current.map(item =>
              item.id === tile.id
                ? {
                    ...item,
                    skipped: false,
                    checked: item.matteConfidence !== 'low' ? true : item.checked,
                    note: `${internal.defaultNote} · ${action.words}`,
                  }
                : item,
            ),
          );
        }
        reply?.(COPY.replyAdjustedTiles(resolved.ordinals, action.words), true);
        return true;
      }

      if (action.type === 'undo') {
        let refusedNote: string | null = null;
        for (const tile of matchedTiles) {
          const internal = internalMapRef.current.get(tile.id);
          if (!internal) continue;
          if (tile.status === 'kept' && internal.undoReceipt) {
            if (!(await undoSingleTileInternal(tile.id))) {
              refusedNote = tilesRef.current.find(item => item.id === tile.id)?.note ?? COPY.noteUndoRefused;
            }
          } else if (internal.undoDraftStack.length > 0) {
            internal.operations = internal.undoDraftStack.pop()!;
            await rerenderSingleTile(tile.id, intent);
            commitTiles(current =>
              current.map(item =>
                item.id === tile.id
                  ? { ...item, note: internal.defaultNote }
                  : item,
              ),
            );
          } else {
            commitTiles(current =>
              current.map(item =>
                item.id === tile.id
                  ? { ...item, skipped: true, checked: false, note: COPY.noteUndone }
                  : item,
              ),
            );
          }
        }
        // A refused Undo says so; it never reports a revert that did not happen.
        reply?.(refusedNote ?? COPY.replyUndoneTiles(resolved.ordinals), refusedNote === null);
        return true;
      }

      return false;
    },
    [captureReply, commitTiles, intent, open, rerenderSingleTile, runPreparation, scope, undoSingleTileInternal],
  );

  const changeScope = useCallback(
    (nextScope: AskSetResolvedScope) => {
      if (!intent || keepingAll) return;
      void runPreparation(intent, nextScope);
    },
    [intent, keepingAll, runPreparation],
  );

  const stop = useCallback(() => {
    prepAbortRef.current?.abort();
    keepAbortRef.current?.abort();
    setPreparing(false);
    setKeepingAll(false);
    setKeepProgress(null);
  }, []);

  const close = useCallback(() => {
    prepAbortRef.current?.abort();
    keepAbortRef.current?.abort();
    setOpen(false);
    setInspection(null);
  }, []);

  const observedScopeId = useEffectiveAskProjectScopeId();
  const observedDocId = useEditorStore(state => state.document?.id ?? null);
  const observedIsolated = useEditorStore(state => state.automationDocumentIsolationActive);
  const observedHubProjectId = useLibraryStore(state => state.hubProjectId);
  const observedProjects = useLibraryStore(state => state.projects);
  useLayoutEffect(() => {
    if (transientLeaseDepthRef.current === 0 && !observedIsolated) {
      stableLinkedProjectIdRef.current = observedDocId ? getProjectDocumentLink(observedDocId)?.projectId ?? null : null;
    }
    const boundProjectId = sessionProjectIdRef.current;
    if (boundProjectId !== null) {
      const targetId = observedScopeId ?? stableLinkedProjectIdRef.current ?? observedHubProjectId;
      const exists = observedProjects.some(item => item.id === boundProjectId);
      if (targetId !== boundProjectId || !exists) {
        retire();
      }
    } else if (scopeRef.current === 'tabs' && intent !== null && observedScopeId !== null) {
      retire();
    }
  }, [intent, observedDocId, observedHubProjectId, observedIsolated, observedProjects, observedScopeId, retire]);

  const projectObj = useLibraryStore(state =>
    projectId ? state.projects.find(item => item.id === projectId) ?? null : null,
  );
  const multipleTabs = useDocumentTabsStore(
    state => state.tabs.filter(t => t.kind === 'document').length > 1,
  );
  useSyncExternalStore(subscribeProjectPhotoSelection, projectPhotoSelectionRevision, projectPhotoSelectionRevision);
  const hasSelection = Boolean(projectObj && projectPhotoSelection(projectObj.id).length > 0);

  const view: AskSetSessionView = {
    open,
    intent,
    scope,
    projectId,
    projectName: projectObj?.name ?? null,
    hasProject: Boolean(projectObj && projectObj.documents.length > 0),
    hasSelection,
    hasMultipleTabs: multipleTabs,
    fidelity,
    preparing,
    preparedCount,
    storageNotice,
    keepingAll,
    keepProgress,
    firstPreviewMs,
    allPreviewsMs,
    tiles,
    inspection,
  };

  return {
    view,
    startSetDraft: runPreparation,
    handleFollowUp,
    keepTile,
    keepAll,
    undoTile,
    toggleChecked,
    toggleSkipTile,
    inspectTile100,
    closeInspection: () => setInspection(null),
    changeScope,
    setFidelity,
    stop,
    close,
    retire,
  };
}
