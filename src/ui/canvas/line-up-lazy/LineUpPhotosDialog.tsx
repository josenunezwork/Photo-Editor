import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Layers } from 'lucide-react';

import {
  fitManualAlignment, IDENTITY_HOMOGRAPHY, maxCornerDisplacement, warpRgbaHomography,
  type ManualPointPair,
} from '@/lib/align/photoAlign';
import { MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';
import { MATCH_COLOR_LUT_ID, matchColorLutTitle } from '@/lib/effect/effectName';
import { invertHomography, type Homography } from '@/lib/homography';
import { buildLineUpDocumentPlan } from '@/lib/layer/lineUpDocumentPlan';
import { createMatchColorCube } from '@/lib/matchColor';
import { multiLayerMergeInputs } from '@/lib/multiLayerMerge';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { countNoun } from '@/lib/shell/copyFormat';
import {
  isLineUpLayerLocked, useLineUpPhotosDialog,
} from '@/lib/shell/lineUpPhotosState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { createId, type Layer } from '@/model/Layer';
import { createLutAsset, type LutAsset } from '@/model/LutAsset';
import {
  flushPendingRasterCommit, normalizeLayerOperationIds, useEditorStore, type DocumentCommitWitness,
} from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { ResultSplitCompare, type ResultSplitCompareBefore } from '@/ui/canvas/overlay/ResultSplitCompare';
import {
  createMultiLayerMergeWorkerHost, type MultiLayerMergeWorkerHost,
} from '@/ui/canvas/pixelOps/multiLayerMergeWorkerHost';
import type { AlignedLayerOutcome } from '@/ui/canvas/pixelOps/multiLayerMergeWorkerProtocol';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { Checkbox, Dialog, Select } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { chooseDefaultLineUpBaseId, closeLineUpPhotos } from './lineUpBase';
import { ManualPointsStage } from './ManualPointsStage';

interface CapturedLayer { readonly id: string; readonly name: string; readonly locked: boolean; readonly small: RgbaImage }
interface SessionData { readonly source: Document; readonly layers: readonly CapturedLayer[] }

function downsampleRgba(src: RgbaImage, maxEdge: number): RgbaImage {
  const long = Math.max(src.width, src.height);
  if (long <= maxEdge) return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) };
  const s = maxEdge / long, outW = Math.max(8, Math.round(src.width * s)), outH = Math.max(8, Math.round(src.height * s));
  const out = new Uint8ClampedArray(outW * outH * 4), sx = src.width / outW, sy = src.height / outH;
  for (let y = 0; y < outH; y += 1) {
    const sRow = Math.min(src.height - 1, Math.floor((y + 0.5) * sy)) * src.width;
    for (let x = 0; x < outW; x += 1) {
      const sp = (sRow + Math.min(src.width - 1, Math.floor((x + 0.5) * sx))) * 4, dp = (y * outW + x) * 4;
      out[dp] = src.data[sp]!; out[dp + 1] = src.data[sp + 1]!; out[dp + 2] = src.data[sp + 2]!; out[dp + 3] = src.data[sp + 3]!;
    }
  }
  return { width: outW, height: outH, data: out };
}

async function toBitmap(img: RgbaImage): Promise<ImageBitmap | null> {
  if (typeof createImageBitmap !== 'function' || typeof ImageData !== 'function') return null;
  try {
    const s = downsampleRgba(img, 2048);
    return await createImageBitmap(new ImageData(new Uint8ClampedArray(s.data), s.width, s.height));
  } catch { return null; }
}

async function readLayerPixels(doc: Document, layer: Layer, revOffset: number, signal: AbortSignal): Promise<RgbaImage | null> {
  const comp = shopReadyPort()?.renderer() ?? null;
  if (!comp || comp.isContextLost() || signal.aborted) return null;
  const iso: Document = { ...doc, layers: [{ ...layer, parentId: null, clipToBelow: false }], activeLayerId: layer.id, selection: null, revision: doc.revision + revOffset };
  const read = doc.width * doc.height >= 4_000_000 && typeof comp.readCompositePixelsSrgbAsync === 'function'
    ? await readPixelOnlyDocumentOutput('flatten', iso, (t) => comp.readCompositePixelsSrgbAsync(t, signal))
    : readPixelOnlyDocumentOutput('flatten', iso, (t) => comp.readCompositePixelsSrgb(t));
  if (!read || signal.aborted) return null;
  return { width: read.width, height: read.height, data: new Uint8ClampedArray(read.data.buffer, read.data.byteOffset, read.data.length) };
}

async function buildOverlapLut(baseSmall: RgbaImage, movSmall: RgbaImage, backFullH: Homography, docW: number, docH: number, baseName: string): Promise<LutAsset | null> {
  const refS = downsampleRgba(baseSmall, 320), movS = downsampleRgba(movSmall, 320);
  const sx = docW / refS.width, sy = docH / refS.height, ix = refS.width / docW, iy = refS.height / docH;
  const smallH: Homography = [backFullH[0] * ix * sx, backFullH[1] * ix * sy, backFullH[2] * ix, backFullH[3] * iy * sx, backFullH[4] * iy * sy, backFullH[5] * iy, backFullH[6] * sx, backFullH[7] * sy, backFullH[8]];
  const warped = warpRgbaHomography(movS, refS.width, refS.height, smallH);
  const rD = new Uint8ClampedArray(refS.data), mD = new Uint8ClampedArray(warped.data);
  let shared = 0;
  for (let i = 3; i < rD.length; i += 4) { if (rD[i]! > 128 && mD[i]! > 128) shared += 1; else { rD[i] = 0; mD[i] = 0; } }
  return shared >= 64 ? await createLutAsset(createId(MATCH_COLOR_LUT_ID), createMatchColorCube({ width: refS.width, height: refS.height, data: mD }, { width: refS.width, height: refS.height, data: rD }, matchColorLutTitle(baseName))) : null;
}

const nextFrame = () => new Promise<void>((r) => (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame(() => r()) : setTimeout(r, 0)));

function LineUpPhotosSheet() {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions();
  const liveDocId = useEditorStore((s) => s.document?.id ?? null);
  const zoom = useEditorStore((s) => s.viewport.zoom);
  const [ownerToken] = useState(() => `line-up-photos:${createId('preview')}`);
  const [session, setSession] = useState<SessionData | null>(null);
  const [baseId, setBaseId] = useState('');
  const [baseBmp, setBaseBmp] = useState<ImageBitmap | null>(null);
  const [homographies, setHomographies] = useState<ReadonlyMap<string, Homography>>(() => new Map());
  const [identityIds, setIdentityIds] = useState<ReadonlySet<string>>(() => new Set());
  const [unalignedIds, setUnalignedIds] = useState<readonly string[]>([]);
  const [progress, setProgress] = useState<{ fraction: number; step: string } | null>(null);
  const [showProg, setShowProg] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCompare, setShowCompare] = useState(true);
  const [cropToShared, setCropToShared] = useState(true);
  const [matchColor, setMatchColor] = useState(false);
  const [matchColorLuts, setMatchColorLuts] = useState<ReadonlyMap<string, LutAsset>>(() => new Map());
  const [manualMode, setManualMode] = useState(false);
  const [manualLayerId, setManualLayerId] = useState('');
  const [manualPairs, setManualPairs] = useState<Readonly<Record<string, readonly ManualPointPair[]>>>({});
  const [manualErr, setManualErr] = useState<string | null>(null);
  const [keeping, setKeeping] = useState(false);

  const hostRef = useRef<MultiLayerMergeWorkerHost | null>(null);
  const workerHasCacheRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const leaseRef = useRef<string | null>(null);
  const bmpRef = useRef<ImageBitmap | null>(null);
  const sheetPos = usePhotoSheetOverPanels(!manualMode);

  const setBmp = useCallback((next: ImageBitmap | null) => {
    const prev = bmpRef.current; bmpRef.current = next; setBaseBmp(next);
    if (prev && prev !== next) try { prev.close(); } catch { /* closed */ }
  }, []);
  const clearPreview = useCallback(() => {
    const t = leaseRef.current; leaseRef.current = null;
    if (t && actions?.previewTransientDocument) actions.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken: t });
  }, [actions, ownerToken]);
  const cleanup = useCallback(() => {
    abortRef.current?.abort(); abortRef.current = null;
    hostRef.current?.dispose(); hostRef.current = null;
    workerHasCacheRef.current = false;
    clearPreview(); setBmp(null);
  }, [clearPreview, setBmp]);
  const handleClose = useCallback(() => { cleanup(); closeLineUpPhotos(); }, [cleanup]);

  useEffect(() => { if (session && liveDocId !== session.source.id) handleClose(); }, [handleClose, liveDocId, session]);

  const applyOutcomes = useCallback((layers: readonly CapturedLayer[], refId: string, outcomes: readonly AlignedLayerOutcome[], docW: number, docH: number) => {
    const nextH = new Map<string, Homography>(), nextId = new Set<string>(), failed: string[] = [];
    for (const o of outcomes) {
      const l = layers[o.layerIndex];
      if (!l || l.id === refId || l.locked) continue;
      if (o.aligned) {
        const isId = o.isIdentity || maxCornerDisplacement(o.forwardH, docW, docH) < 0.35;
        nextH.set(l.id, isId ? IDENTITY_HOMOGRAPHY : o.forwardH);
        if (isId) nextId.add(l.id);
      } else failed.push(l.id);
    }
    setHomographies(nextH); setIdentityIds(nextId); setUnalignedIds(failed);
    setBusy(false); setProgress(null); setShowProg(false);
    if (failed.length > 0 && nextH.size === 0) setManualLayerId(failed[0]!);
  }, []);

  const runAlignJob = useCallback(async (
    doc: Document, layers: readonly CapturedLayer[], refId: string, buffers: readonly Uint8ClampedArray[] | null, signal: AbortSignal,
  ) => {
    const skipIndices = layers.map((c, i) => (c.id !== refId && c.locked ? i : -1)).filter((i) => i >= 0);
    if (skipIndices.length >= layers.length - 1) { setHomographies(new Map()); setIdentityIds(new Set()); setUnalignedIds([]); setBusy(false); setProgress(null); setShowProg(false); return; }
    const refIdx = Math.max(0, layers.findIndex((c) => c.id === refId));
    let host = hostRef.current;
    if (!host) { host = await createMultiLayerMergeWorkerHost(); hostRef.current = host; workerHasCacheRef.current = false; }
    if (signal.aborted) return;
    let runBuffers = buffers;
    if (!runBuffers && (!host || !workerHasCacheRef.current)) {
      const fresh: Uint8ClampedArray[] = [];
      for (let i = 0; i < layers.length; i += 1) {
        const srcLayer = doc.layers.find((l) => l.id === layers[i]!.id);
        const full = srcLayer ? await readLayerPixels(doc, srcLayer, 2000201 + i, signal) : null;
        if (!full || signal.aborted) return;
        fresh.push(full.data);
      }
      runBuffers = fresh;
    }
    if (host) {
      const res = await host.runAlign({
        identity: host.nextIdentity(doc.id, doc.revision), kind: runBuffers ? 'align' : 'realign',
        width: doc.width, height: doc.height, referenceIndex: refIdx, skipIndices,
        ...(runBuffers ? { inputs: runBuffers } : {}),
        onProgress: (f, step) => { if (!signal.aborted) setProgress({ fraction: runBuffers ? 0.22 + f * 0.78 : f, step }); },
      }, signal);
      if (signal.aborted) { workerHasCacheRef.current = false; return; }
      if (res.kind === 'aligned') { workerHasCacheRef.current = true; applyOutcomes(layers, refId, res.alignments, doc.width, doc.height); return; }
      if (res.kind === 'cancelled') { workerHasCacheRef.current = false; return; }
      throw new Error(res.kind === 'failed' ? res.reason : 'Alignment could not finish.');
    }
    if (!runBuffers) return;
    const { alignPreparedPair, prepareAlignPhoto } = await import('@/lib/align/photoAlign');
    const prep = runBuffers.map((data) => prepareAlignPhoto({ width: doc.width, height: doc.height, data }, 900, 800));
    const skip = new Set(skipIndices);
    const out: AlignedLayerOutcome[] = prep.map((p, i) => (i === refIdx || skip.has(i)
      ? { layerIndex: i, aligned: i === refIdx, forwardH: IDENTITY_HOMOGRAPHY, isIdentity: true }
      : (() => { const r = alignPreparedPair(prep[refIdx]!, p); return { layerIndex: i, aligned: r.aligned, forwardH: r.forwardH, isIdentity: r.isIdentity }; })()));
    if (!signal.aborted) applyOutcomes(layers, refId, out, doc.width, doc.height);
  }, [applyOutcomes]);

  useEffect(() => {
    let dead = false;
    const abort = new AbortController(); abortRef.current = abort;
    const start = async () => {
      flushPendingRasterCommit();
      const st = useEditorStore.getState(), doc = st.document, comp = shopReadyPort()?.renderer() ?? null;
      const eligible = doc ? multiLayerMergeInputs(doc, normalizeLayerOperationIds(doc, st.selectedLayerIds, 'property')) : [];
      if (!doc || !comp || comp.isContextLost() || eligible.length < 2) { setBusy(false); setError('Select 2 to 8 visible photo layers to line up.'); return; }
      if (eligible.length * doc.width * doc.height * 4 > MAX_RGBA8_BUFFER_BYTES) { setBusy(false); setError('These layers are too large to line up all at once.'); return; }
      const defBase = chooseDefaultLineUpBaseId(doc, eligible);
      const isLarge = doc.width * doc.height >= 4_000_000;
      setProgress({ fraction: 0.04, step: 'Preparing photos…' }); setShowProg(isLarge);
      const timer = isLarge ? null : window.setTimeout(() => { if (!abort.signal.aborted && !dead) setShowProg(true); }, 450);
      try {
        comp.invalidate();
        const captured: CapturedLayer[] = [], buffers: Uint8ClampedArray[] = [];
        let refBmp: ImageBitmap | null = null;
        for (let i = 0; i < eligible.length; i += 1) {
          if (doc.width * doc.height >= 1_000_000) { setProgress({ fraction: 0.02 + (0.2 * i) / eligible.length, step: `Reading photo ${i + 1} of ${eligible.length}…` }); await nextFrame(); }
          const full = await readLayerPixels(doc, eligible[i]!, 2000003 + i, abort.signal);
          if (!full || dead || abort.signal.aborted) { refBmp?.close(); return; }
          captured.push({ id: eligible[i]!.id, name: eligible[i]!.name, locked: isLineUpLayerLocked(doc, eligible[i]!), small: downsampleRgba(full, 760) });
          buffers.push(full.data);
          if (eligible[i]!.id === defBase) refBmp = await toBitmap(full);
        }
        if (dead || abort.signal.aborted) { refBmp?.close(); return; }
        setBmp(refBmp); setSession({ source: doc, layers: captured }); setBaseId(defBase);
        setManualLayerId(captured.find((c) => c.id !== defBase && !c.locked)?.id ?? '');
        await runAlignJob(doc, captured, defBase, buffers, abort.signal);
      } catch {
        if (!abort.signal.aborted && !dead) { setBusy(false); setProgress(null); setShowProg(false); setError('Alignment could not finish. Try again or set points by hand.'); }
      } finally { if (timer !== null) window.clearTimeout(timer); }
    };
    void start();
    return () => { dead = true; cleanup(); };
  }, [cleanup, runAlignJob, setBmp]);

  useEffect(() => {
    if (!session || !matchColor || homographies.size === 0) { setMatchColorLuts(new Map()); return undefined; }
    let dead = false;
    void (async () => {
      const base = session.layers.find((l) => l.id === baseId), out = new Map<string, LutAsset>();
      if (!base) return;
      for (const [id, fwd] of homographies) {
        const mov = id !== baseId ? session.layers.find((l) => l.id === id) : undefined;
        const back = mov && !mov.locked ? invertHomography(fwd) : null;
        if (!mov || !back) continue;
        try { const a = await buildOverlapLut(base.small, mov.small, back, session.source.width, session.source.height, base.name); if (!dead && a) out.set(id, a); } catch { /* skip */ }
      }
      if (!dead) setMatchColorLuts(out);
    })();
    return () => { dead = true; };
  }, [baseId, homographies, matchColor, session]);

  const plan = useMemo(() => (session && baseId ? buildLineUpDocumentPlan({
    before: session.source, layerIds: session.layers.map((l) => l.id), baseLayerId: baseId,
    homographyByLayerId: homographies, cropToShared, matchColorLuts: matchColor ? matchColorLuts : undefined,
  }) : null), [baseId, cropToShared, homographies, matchColor, matchColorLuts, session]);

  const baseLayer = session?.layers.find((l) => l.id === baseId) ?? null;
  const movingLayers = session?.layers.filter((l) => l.id !== baseId && !l.locked) ?? [];
  const comparedLayer = movingLayers.filter((l) => homographies.has(l.id)).at(-1) ?? movingLayers.at(-1) ?? null;

  useEffect(() => {
    if (!session || !plan || busy || manualMode || !actions?.previewTransientDocument || plan.movedLayerCount === 0) { clearPreview(); return; }
    const bIdx = session.source.layers.findIndex((l) => l.id === baseId), cIdx = comparedLayer ? session.source.layers.findIndex((l) => l.id === comparedLayer.id) : -1;
    const previewDoc = showCompare && bIdx > cIdx && cIdx >= 0
      ? { ...plan.previewDocument, layers: plan.previewDocument.layers.map((l) => (l.id === baseId ? { ...l, visible: false } : l)) }
      : plan.previewDocument;
    const res = actions.previewTransientDocument({
      kind: 'show', ownerToken, sourceDocument: session.source, previewDocument: { ...previewDoc, revision: session.source.revision },
      affectedEffectNodeIds: [], presentation: { previewAtViewport: false, visualLabel: '', announceShown: '', announceCleared: '' },
      onCleared: (reason) => { leaseRef.current = null; if (reason === 'source-changed') setError('The photo changed while Line Up Photos was open. Close and try again.'); },
    });
    if (res.code === 'shown') leaseRef.current = res.leaseToken;
    else if (res.code === 'occupied') setError('Finish or cancel the other preview before lining up photos.');
    else if (res.code === 'stale') setError('The photo changed while Line Up Photos was open. Close and try again.');
  }, [actions, baseId, busy, clearPreview, comparedLayer, manualMode, ownerToken, plan, session, showCompare]);

  const handleChangeBase = useCallback(async (nextId: string) => {
    if (!session || nextId === baseId) return;
    if (hostRef.current?.busy) workerHasCacheRef.current = false;
    abortRef.current?.abort(); const abort = new AbortController(); abortRef.current = abort;
    setBaseId(nextId); setManualMode(false); setManualPairs({}); setManualErr(null); setError(null);
    setManualLayerId(session.layers.find((l) => l.id !== nextId && !l.locked)?.id ?? '');
    const isLarge = session.source.width * session.source.height >= 4_000_000;
    setBusy(true); setProgress({ fraction: 0.08, step: 'Lining up photos…' }); setShowProg(isLarge);
    const timer = isLarge ? null : window.setTimeout(() => { if (!abort.signal.aborted) setShowProg(true); }, 450);
    try {
      const target = session.source.layers.find((l) => l.id === nextId);
      if (target) {
        const px = await readLayerPixels(session.source, target, 2000101, abort.signal);
        if (px && !abort.signal.aborted) setBmp(await toBitmap(px));
      }
      await runAlignJob(session.source, session.layers, nextId, null, abort.signal);
    } catch {
      if (!abort.signal.aborted) { setBusy(false); setProgress(null); setShowProg(false); setError('Alignment could not finish. Try again or set points by hand.'); }
    } finally { if (timer !== null) window.clearTimeout(timer); }
  }, [baseId, runAlignJob, session, setBmp]);

  const handleApplyManual = () => {
    if (!session || !manualLayerId) return;
    const fit = fitManualAlignment(manualPairs[manualLayerId] ?? [], session.source.width, session.source.height, session.source.width, session.source.height);
    if (!fit.ok) { setManualErr(fit.reason); return; }
    setManualErr(null); setError(null); setManualMode(false);
    setHomographies((prev) => new Map(prev).set(manualLayerId, fit.forwardH));
    setIdentityIds((prev) => { const n = new Set(prev); n.delete(manualLayerId); return n; });
    setUnalignedIds((prev) => prev.filter((id) => id !== manualLayerId));
  };

  const handleKeep = async () => {
    if (!session || !plan || keeping || busy || plan.movedLayerCount === 0) return;
    const live = useEditorStore.getState();
    if (live.document !== session.source) { setError('The photo changed while Line Up Photos was open. Close and try again.'); return; }
    setKeeping(true); clearPreview();
    let witness: DocumentCommitWitness | null = null;
    if (plan.hasMaskCropResources && plan.croppedInCommit && plan.sharedCrop && live.resourceBridge?.executeManualDocumentGeometry) {
      const ids = new Set(session.layers.map((l) => l.id));
      const aligned = new Map(plan.commitDocument.layers.map((l) => [l.id, l]));
      const res = await live.resourceBridge.executeManualDocumentGeometry(
        { kind: 'crop', ...plan.sharedCrop },
        (rawAfter) => ({ ...rawAfter, layers: rawAfter.layers.map((l) => (ids.has(l.id) ? (aligned.get(l.id) ?? l) : l)) }),
        'Line Up Photos',
      );
      witness = (res as DocumentCommitWitness | undefined) ?? null;
    } else {
      witness = live.commitDocumentChange('Line Up Photos', session.source, plan.commitDocument);
      if (witness && plan.croppedInCommit) actions?.fitToWindow?.();
    }
    if (witness) {
      const parts = [plan.croppedInCommit ? 'cropped to shared area' : '', matchColor && matchColorLuts.size > 0 ? 'matched light and color' : ''].filter(Boolean);
      const summary = `Lined up ${countNoun(plan.movedLayerCount, 'photo')}${parts.length ? ` and ${parts.join(', ')}` : ''}.`;
      showDocumentEditSuccess(actions?.showToast ?? (() => undefined), summary, witness);
      cleanup(); closeLineUpPhotos(); return;
    }
    setKeeping(false);
  };

  const beforePic = useMemo<ResultSplitCompareBefore | null>(() => (baseBmp
    ? { image: baseBmp, width: baseBmp.width, height: baseBmp.height, isCurrent: () => true } : null), [baseBmp]);
  const manualTarget = movingLayers.find((l) => l.id === manualLayerId) ?? movingLayers[0] ?? null;
  const curPairs = manualTarget ? (manualPairs[manualTarget.id] ?? []) : [];
  const allLocked = Boolean(session && session.layers.length >= 2 && movingLayers.length === 0);
  const allFailed = !busy && session !== null && !allLocked && homographies.size === 0 && unalignedIds.length > 0;
  const someFailed = !busy && unalignedIds.length > 0 && homographies.size > 0;
  const isAlready = !busy && homographies.size > 0 && [...homographies.keys()].every((id) => identityIds.has(id));
  const canCrop = Boolean(plan?.sharedCrop && session && (plan.sharedCrop.x !== 0 || plan.sharedCrop.y !== 0 || plan.sharedCrop.width !== session.source.width || plan.sharedCrop.height !== session.source.height));
  const canKeep = Boolean(session && plan && !busy && !keeping && plan.movedLayerCount > 0 && (!isAlready || (cropToShared && canCrop) || (matchColor && matchColorLuts.size > 0)));
  const notice = busy ? (progress?.step ?? 'Lining up photos…') : error ?? (allLocked ? 'All other selected layers are locked. Unlock a layer to line it up.'
    : allFailed ? 'Too little in common to line up on its own. Set 2 or 3 matching pairs of points by hand.'
    : someFailed ? `Could not line up ${unalignedIds.map((id) => session?.layers.find((l) => l.id === id)?.name ?? id).join(', ')} on its own. Set points by hand to include it.`
    : isAlready ? 'These photos are already lined up.' : null);
  const isWarn = !busy && Boolean(error || allLocked || allFailed || someFailed);
  const pct = Math.max(4, Math.min(100, Math.round((progress?.fraction ?? 0.1) * 100)));

  return (
    <>
      <Dialog
        dismissable={false} escapeDismissable icon={Layers} open tone="tool" title="Line Up Photos"
        onOpenChange={(open) => { if (!open) handleClose(); }}
        overlayClassName={manualMode ? undefined : PHOTO_SHEET_OVERLAY_CLASS}
        subtitle={manualMode ? 'Set matching points' : session ? `${countNoun(session.layers.length, 'photo')} · ${session.source.width} × ${session.source.height} px` : 'Preparing photos…'}
        surfaceStyle={manualMode ? undefined : sheetPos}
        surfaceWidthClass={manualMode ? 'w-[min(860px,calc(100vw-32px))]' : 'w-[min(360px,calc(100vw-24px))]'}
        footer={manualMode ? (
          <>
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => { setManualErr(null); setManualMode(false); }} type="button">Back</button>
            <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={curPairs.length < 2} onClick={handleApplyManual} type="button">Use These Points</button>
          </>
        ) : (
          <>
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={handleClose} type="button">Cancel</button>
            <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={!canKeep} onClick={() => { void handleKeep(); }} type="button">{keeping ? 'Keeping…' : 'Keep'}</button>
          </>
        )}
      >
        <div className="space-y-4" data-line-up-photos-dialog="true">
          {manualMode && session && baseLayer && manualTarget ? (
            <>
              {movingLayers.length > 1 ? (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[12px] leading-4 text-secondary">Photo to line up</span>
                  <div className="min-w-0 flex-1 max-w-[240px]">
                    <Select className="h-8 w-full text-[13px]" label="Photo to line up" onChange={(id) => { setManualLayerId(id); setManualErr(null); }}
                      options={movingLayers.map((l) => ({ value: l.id, label: l.name }))} value={manualTarget.id} />
                  </div>
                </div>
              ) : null}
              <ManualPointsStage baseImage={baseLayer.small} baseName={baseLayer.name} docHeight={session.source.height} docWidth={session.source.width}
                error={manualErr} movingImage={manualTarget.small} movingName={manualTarget.name}
                onChangePairs={(next) => { setManualErr(null); setManualPairs((p) => ({ ...p, [manualTarget.id]: next })); }} pairs={curPairs} />
            </>
          ) : (
            <>
              {notice ? (
                <div className={'space-y-2 rounded-floating px-3 py-2 text-[12px] leading-5 text-primary ' + (isWarn ? 'bg-warn-surface' : 'bg-control-fill')} data-line-up-status="true" role="status">
                  <div className="flex items-start gap-2">
                    {busy ? <span className="flex h-5 shrink-0 items-center"><BusyMark size={14} /></span> : null}
                    <p className="min-w-0 flex-1">{notice}</p>
                  </div>
                  {busy && showProg ? (
                    <div aria-valuemax={100} aria-valuemin={0} aria-valuenow={pct} className="h-1.5 w-full overflow-hidden rounded-full bg-button-fill" role="progressbar">
                      <div className="h-full rounded-full transition-[width] duration-[var(--mo-swap)] ease-pro motion-reduce:transition-none" style={{ width: `${pct}%`, background: 'var(--door)' }} />
                    </div>
                  ) : null}
                </div>
              ) : null}
              {session && session.layers.length >= 2 && !busy ? (
                <div className="space-y-4">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[12px] leading-4 text-secondary">Keep still</span>
                    <Select className="h-8 w-full text-[13px]" label="Keep still" onChange={(id) => { void handleChangeBase(id); }}
                      options={session.layers.map((l) => ({ value: l.id, label: l.name }))} value={baseId} />
                  </div>
                  {plan && plan.movedLayerCount > 0 ? (
                    <div className="flex flex-col gap-1 border-t border-hairline pt-3">
                      <Checkbox checked={showCompare} data-line-up-toggle="compare" label="Show sliding compare line" onChange={(e) => setShowCompare(e.target.checked)} />
                      <Checkbox checked={cropToShared && canCrop} data-line-up-toggle="crop"
                        description={canCrop && plan.sharedCrop ? `${plan.sharedCrop.width} × ${plan.sharedCrop.height} px` : undefined}
                        disabled={!canCrop} disabledReason="Already shares the full frame" label="Crop to what both share" onChange={(e) => setCropToShared(e.target.checked)} />
                      <Checkbox checked={matchColor} data-line-up-toggle="match-color" description="Matches light and color to the still photo"
                        label="Match light and color" onChange={(e) => setMatchColor(e.target.checked)} />
                    </div>
                  ) : null}
                  {movingLayers.length > 0 ? (
                    <div className="border-t border-hairline pt-3">
                      <button className={`${BUTTON_SECONDARY} w-full`} data-line-up-open-manual="true"
                        onClick={() => { if (!manualLayerId && movingLayers[0]) setManualLayerId(movingLayers[0].id); setManualMode(true); }} type="button">
                        <Crosshair className="h-3.5 w-3.5" />Set points by hand…
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      </Dialog>

      {!manualMode && !busy && session && baseLayer && comparedLayer && plan && plan.movedLayerCount > 0 ? (
        <ResultSplitCompare
          accentColor="neutral" afterLabel={comparedLayer.name} before={beforePic} beforeLabel={baseLayer.name}
          captureBackdrop initialFraction={0.5} showDivider={showCompare}
          overlay={cropToShared && canCrop && plan.sharedCrop ? (photo) => (
            <div aria-hidden="true" className="pointer-events-none absolute overflow-hidden" data-line-up-crop-guide="true"
              style={{ left: photo.left, top: photo.top, width: photo.width, height: photo.height }}>
              <div className="absolute border border-white/90 shadow-[0_0_0_1px_rgba(0,0,0,0.65),0_0_0_9999px_rgba(0,0,0,0.42)]"
                style={{ left: plan.sharedCrop!.x * zoom, top: plan.sharedCrop!.y * zoom, width: plan.sharedCrop!.width * zoom, height: plan.sharedCrop!.height * zoom }} />
            </div>
          ) : undefined}
        />
      ) : null}
    </>
  );
}

export function LineUpPhotosDialog() {
  return useLineUpPhotosDialog((s) => s.open) ? <LineUpPhotosSheet /> : null;
}
