import { useEffect, useMemo, useRef, useState } from 'react';

import { CloudSun } from 'lucide-react';

import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { closeSkyMood, useSkyMoodDialog } from '@/lib/shell/skyMoodState';
import { transientLayerIdIsUncommitted } from '@/lib/shell/transientResourcePlane';
import { SkyMaskCancelledError, type SkyMaskResult, type SkyMoodMasks8 } from '@/lib/sky/skyMask';
import { computeSkyMaskAsync } from '@/lib/sky/skyMaskWorkerClient';
import {
  SKY_MOOD_OPTIONS,
  admitSkyMoodKeep,
  alpha8ToBottomUpFloatMask,
  alpha8ToFloatMask,
  buildSkyMoodMasks8,
  buildSkyMoodPlan,
  createSkyMoodLayerIds,
  type SkyMoodId,
  type SkyMoodLayerIds,
  type SkyMoodMaskPayload,
} from '@/lib/sky/skyMood';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, createId, findLayerById } from '@/model/Layer';
import {
  flushPendingRasterCommit,
  hasPendingRasterCommit,
  useEditorStore,
  type LayerResourceBridge,
} from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PHOTO_SHEET_OVERLAY_CLASS } from '@/ui/dialogs/photoSheet';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { Dialog, DraftNumberInput, Slider } from '@/ui/primitives';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_RESET_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';

import { SKY_MOOD_COPY as COPY } from './skyMoodCopy';

const DEFAULT_MOOD: SkyMoodId = 'evening';
const DEFAULT_STRENGTH = 75;
const DEFAULT_LAND_LIGHT = 45;
const LABEL_CLASS = 'text-[12px] leading-4 text-secondary';

interface PreparedSky {
  readonly source: Document;
  readonly sky: SkyMaskResult;
  readonly masks8: SkyMoodMasks8;
}

interface InstalledPreviewMasks {
  readonly bridge: LayerResourceBridge;
  readonly layerIds: readonly string[];
}

function nextFrame(): Promise<void> {
  return new Promise<void>((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}

function disposePreviewLayers(bridge: LayerResourceBridge, layerIds: readonly string[]): void {
  if (useEditorStore.getState().resourceBridge !== bridge) return;
  for (let i = layerIds.length - 1; i >= 0; i -= 1) {
    try { bridge.disposeLayer(layerIds[i]!); } catch { /* Best-effort preview cleanup. */ }
  }
}

/**
 * Installs the three uncommitted preview masks onto the resource bridge ONCE per
 * open session, converting one temporary Float32Array at a time (never retaining
 * full-res float buffers in React state) and yielding between masks on >8 MP
 * photos so slider drags and mood clicks re-upload 0 bytes to WebGL.
 */
async function installPreviewMasksOnce(
  source: Document,
  masks8: SkyMoodMasks8,
  ids: SkyMoodLayerIds,
  signal: AbortSignal,
): Promise<InstalledPreviewMasks | null> {
  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge) return null;

  const entries: readonly { readonly id: string; readonly alpha8: Uint8Array }[] = [
    { id: ids.landLayerId, alpha8: masks8.land },
    { id: ids.skyToneLayerId, alpha8: masks8.sky },
    { id: ids.horizonLayerId, alpha8: masks8.horizon },
  ];
  for (const entry of entries) {
    if (!transientLayerIdIsUncommitted(source, entry.id)) return null;
  }

  const installedIds: string[] = [];
  const isLarge = source.width * source.height > 8_000_000;
  try {
    for (let i = 0; i < entries.length; i += 1) {
      if (signal.aborted || useEditorStore.getState().document !== source || useEditorStore.getState().resourceBridge !== bridge) {
        disposePreviewLayers(bridge, installedIds);
        return null;
      }
      const entry = entries[i]!;
      const layer = {
        ...createAdjustmentLayer({
          id: entry.id,
          name: '',
          width: source.width,
          height: source.height,
          effects: [],
        }),
        hasMask: true,
        maskEnabled: true,
      };
      bridge.createMask(layer, 1);
      installedIds.push(entry.id);
      if (bridge.uploadMaskTopDown) {
        bridge.uploadMaskTopDown(entry.id, source.width, source.height, alpha8ToFloatMask(entry.alpha8));
      } else {
        bridge.uploadMask(entry.id, source.width, source.height, alpha8ToBottomUpFloatMask(entry.alpha8, source.width, source.height));
      }
      if (isLarge && i + 1 < entries.length) {
        await nextFrame();
      }
    }
    if (signal.aborted || useEditorStore.getState().document !== source || useEditorStore.getState().resourceBridge !== bridge) {
      disposePreviewLayers(bridge, installedIds);
      return null;
    }
    return { bridge, layerIds: installedIds };
  } catch {
    disposePreviewLayers(bridge, installedIds);
    return null;
  }
}

function installCommittedMasks(
  document: Document,
  masks: readonly SkyMoodMaskPayload[],
): { redo: () => void; undo: () => void } {
  const apply = () => {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error('The canvas backing store is unavailable for sky masks.');
    const installed: string[] = [];
    try {
      for (const item of masks) {
        const layer = findLayerById(document.layers, item.layerId);
        if (!layer) continue;
        bridge.createMask(layer, 1);
        installed.push(layer.id);
        if (bridge.uploadMaskTopDown) {
          bridge.uploadMaskTopDown(layer.id, item.width, item.height, alpha8ToFloatMask(item.alpha8));
        } else {
          bridge.uploadMask(layer.id, item.width, item.height, alpha8ToBottomUpFloatMask(item.alpha8, item.width, item.height));
        }
      }
      if (useEditorStore.getState().resourceBridge !== bridge) {
        throw new Error('The canvas backing store changed while creating sky masks.');
      }
    } catch (error) {
      for (const id of installed.reverse()) {
        try { bridge.disposeLayer(id); } catch { /* Preserve the original upload error. */ }
      }
      throw error;
    }
  };
  const remove = () => {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error('The canvas backing store is unavailable for sky mask undo.');
    for (let i = masks.length - 1; i >= 0; i -= 1) {
      bridge.disposeLayer(masks[i]!.layerId);
    }
  };
  return { redo: apply, undo: remove };
}

function SkyMoodSheet() {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const [mood, setMood] = useState<SkyMoodId>(DEFAULT_MOOD);
  const [strength, setStrength] = useState(DEFAULT_STRENGTH);
  const [landLight, setLandLight] = useState(DEFAULT_LAND_LIGHT);
  const [prepared, setPrepared] = useState<PreparedSky | null>(null);
  const [status, setStatus] = useState<string>(COPY.finding);
  const [noSky, setNoSky] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [clampNotice, setClampNotice] = useState<HeldClampNotice | null>(null);
  const [previewRetry, setPreviewRetry] = useState(0);
  const [previewShown, setPreviewShown] = useState(false);

  const [ownerToken] = useState(() => createId('sky-mood-review'));
  const previewIds = useMemo(() => createSkyMoodLayerIds('sky-preview'), []);
  const leaseTokenRef = useRef<string | null>(null);
  const previewMasksRef = useRef<InstalledPreviewMasks | null>(null);
  const previewGenRef = useRef(0);
  const firstButtonRef = useRef<HTMLButtonElement>(null);

  const disposePreviewMasks = () => {
    const installed = previewMasksRef.current;
    previewMasksRef.current = null;
    if (installed) disposePreviewLayers(installed.bridge, installed.layerIds);
  };

  const clearPreview = () => {
    const leaseToken = leaseTokenRef.current;
    leaseTokenRef.current = null;
    if (leaseToken && actions) {
      try {
        actions.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken });
      } catch {
        // Best-effort clear; transient preview already auto-clears on document change.
      }
    }
    setPreviewShown(false);
  };

  // Run sky segmentation in a worker on open (cancels cleanly on close or document switch).
  useEffect(() => {
    // Clear any prior tab's state and preview resources BEFORE any busy/unavailable early returns.
    previewGenRef.current += 1;
    clearPreview();
    disposePreviewMasks();
    setPrepared(null);
    setNoSky(false);
    setProgress(null);

    const port = shopReadyPort();
    // Flush coalesced brush strokes so Sky does not falsely report busy right after painting.
    try {
      flushPendingRasterCommit();
    } catch {
      // Handled by the pending-commit check below.
    }
    const opened = useEditorStore.getState().document;
    if (!port || !opened) {
      setStatus(COPY.unavailable);
      return undefined;
    }
    const { automationDocumentIsolationActive, automationIsolationQuarantine } = useEditorStore.getState();
    if (port.editIsActive() || hasPendingRasterCommit() || automationDocumentIsolationActive || Boolean(automationIsolationQuarantine)) {
      setStatus(COPY.busy);
      return undefined;
    }

    const abort = new AbortController();
    const startedAt = Date.now();
    setStatus(COPY.finding);

    const progressTimer = window.setTimeout(() => {
      if (!abort.signal.aborted) setProgress((current) => current ?? 0.05);
    }, 950);

    void (async () => {
      try {
        await awaitPendingFullResolutionUpgrade(opened.id);
        if (abort.signal.aborted) return;
        const currentDoc = useEditorStore.getState().document;
        const renderer = port.renderer();
        if (!currentDoc || currentDoc.id !== opened.id || !renderer || renderer.isContextLost()) {
          setStatus(COPY.unavailable);
          return;
        }
        const composite = typeof renderer.readCompositePixelsSrgbAsync === 'function'
          ? await renderer.readCompositePixelsSrgbAsync(currentDoc, abort.signal)
          : renderer.readCompositePixelsSrgb(currentDoc);
        if (abort.signal.aborted) return;
        if (!composite || composite.width !== currentDoc.width || composite.height !== currentDoc.height) {
          setStatus(COPY.unavailable);
          return;
        }
        const result = await computeSkyMaskAsync(composite.data, composite.width, composite.height, {
          strictness: 0.55,
          includeMoodMasks: true,
          signal: abort.signal,
          onProgress: (p) => {
            if (abort.signal.aborted) return;
            if (Date.now() - startedAt >= 900) setProgress(p);
          },
        });
        if (abort.signal.aborted) return;
        if (useEditorStore.getState().document !== currentDoc) {
          setStatus(COPY.changed);
          return;
        }
        if (!result.hasSky) {
          setNoSky(true);
          setProgress(null);
          setStatus(COPY.noSky);
          return;
        }
        const masks8 = result.masks8 ?? buildSkyMoodMasks8(result, currentDoc.width, currentDoc.height);
        const installed = await installPreviewMasksOnce(currentDoc, masks8, previewIds, abort.signal);
        if (abort.signal.aborted) {
          if (installed) disposePreviewLayers(installed.bridge, installed.layerIds);
          return;
        }
        if (!installed) {
          setProgress(null);
          setStatus(useEditorStore.getState().document !== currentDoc ? COPY.changed : COPY.unavailable);
          return;
        }
        disposePreviewMasks();
        previewMasksRef.current = installed;
        setPrepared({ source: currentDoc, sky: result, masks8 });
        setProgress(null);
        setStatus('');
      } catch (error) {
        if (abort.signal.aborted || error instanceof SkyMaskCancelledError) return;
        setProgress(null);
        setStatus(COPY.unavailable);
      } finally {
        window.clearTimeout(progressTimer);
      }
    })();

    return () => {
      window.clearTimeout(progressTimer);
      abort.abort();
      disposePreviewMasks();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- actions identity is stable; runs per open document id.
  }, [document?.id, previewIds]);

  useEffect(() => () => {
    previewGenRef.current += 1;
    clearPreview();
    disposePreviewMasks();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- unmount cleanup uses the latest lease ref.
  }, [ownerToken]);

  // Show live non-destructive preview through the transient document while keeping
  // the three preview GPU masks resident (zero WebGL mask re-uploads during slider drags).
  useEffect(() => {
    if (!prepared || strength <= 0 || !actions) {
      previewGenRef.current += 1;
      clearPreview();
      return;
    }

    const installed = previewMasksRef.current;
    if (!installed || useEditorStore.getState().resourceBridge !== installed.bridge) {
      previewGenRef.current += 1;
      clearPreview();
      disposePreviewMasks();
      setPrepared(null);
      setStatus(COPY.unavailable);
      return;
    }

    const gen = previewGenRef.current + 1;
    previewGenRef.current = gen;
    const plan = buildSkyMoodPlan({
      document: prepared.source,
      mood,
      strength: strength / 100,
      landLight: landLight / 100,
      sky: prepared.sky,
      masks8: prepared.masks8,
      ids: previewIds,
    });

    const shown = actions.previewTransientDocument({
      kind: 'show',
      ownerToken,
      sourceDocument: prepared.source,
      previewDocument: { ...plan.after, revision: prepared.source.revision },
      affectedEffectNodeIds: plan.affectedEffectNodeIds,
      presentation: {
        previewAtViewport: true,
        visualLabel: '',
        announceShown: COPY.previewShown,
        announceCleared: '',
      },
      onCleared: (reason) => {
        if (previewGenRef.current !== gen) return;
        leaseTokenRef.current = null;
        setPreviewShown(false);
        if (reason === 'source-changed') {
          disposePreviewMasks();
          setPrepared(null);
          setProgress(null);
          setStatus(COPY.changed);
        } else if (reason === 'renderer-unavailable') {
          disposePreviewMasks();
          setPrepared(null);
          setProgress(null);
          setStatus(COPY.unavailable);
        }
      },
    });
    if (shown.code !== 'shown') {
      clearPreview();
      if (shown.code === 'occupied') {
        setStatus(COPY.occupied);
      } else {
        disposePreviewMasks();
        setPrepared(null);
        setStatus(shown.code === 'stale' ? COPY.changed : COPY.unavailable);
      }
      return;
    }
    leaseTokenRef.current = shown.leaseToken;
    setPreviewShown(true);
    setStatus('');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- actions identity is stable via CanvasActionsContext.
  }, [prepared, mood, strength, landLight, ownerToken, previewIds, previewRetry]);

  const handleClose = () => {
    previewGenRef.current += 1;
    clearPreview();
    disposePreviewMasks();
    closeSkyMood();
  };

  const handleReset = () => {
    if (!prepared || (mood === DEFAULT_MOOD && strength === DEFAULT_STRENGTH && landLight === DEFAULT_LAND_LIGHT)) return;
    setClampNotice(null);
    setMood(DEFAULT_MOOD);
    setStrength(DEFAULT_STRENGTH);
    setLandLight(DEFAULT_LAND_LIGHT);
  };

  const handleTurnOffCompare = () => {
    useEditorStore.getState().setCompareEffectsEnabled(false);
    setStatus('');
    setPreviewRetry((count) => count + 1);
  };

  const handleKeep = () => {
    if (!prepared || strength <= 0 || !previewShown) return;

    const store = useEditorStore.getState();
    if (store.document !== prepared.source) {
      previewGenRef.current += 1;
      clearPreview();
      disposePreviewMasks();
      setPrepared(null);
      setStatus(COPY.changed);
      return;
    }
    const plan = buildSkyMoodPlan({
      document: prepared.source,
      mood,
      strength: strength / 100,
      landLight: landLight / 100,
      sky: prepared.sky,
      masks8: prepared.masks8,
      ids: createSkyMoodLayerIds('sky'),
    });
    const memoryBytes = plan.masks.reduce((sum, item) => sum + item.alpha8.byteLength, 0);
    const admission = admitSkyMoodKeep({
      beforeDocument: prepared.source,
      plan,
      historyBytes: store.history.estimatedMemoryBytes,
      history: store.history,
    });
    if (!admission.admitted) {
      setStatus(admission.refusal.message);
      return;
    }

    previewGenRef.current += 1;
    clearPreview();
    disposePreviewMasks();

    const { redo, undo } = installCommittedMasks(plan.after, plan.masks);
    try {
      redo();
      const witness = store.commitCompletedDocumentResourceCommand(
        plan.historyLabel,
        prepared.source,
        plan.after,
        redo,
        undo,
        [],
        memoryBytes,
        { selectedLayerIdsAfter: [plan.skyToneLayerId] },
      );
      if (!witness) {
        try { undo(); } catch { /* Best-effort rollback on refused commit. */ }
        setPrepared(null);
        setStatus(COPY.changed);
        return;
      }
      shopReadyPort()?.markDirty();
      closeSkyMood();
    } catch {
      if (useEditorStore.getState().document === prepared.source) {
        try { undo(); } catch { /* Ignore cleanup failure after upload error. */ }
      }
      setPrepared(null);
      setStatus(COPY.unavailable);
    }
  };

  const isDefault = mood === DEFAULT_MOOD && strength === DEFAULT_STRENGTH && landLight === DEFAULT_LAND_LIGHT;
  const canKeep = Boolean(prepared && strength > 0 && previewShown);
  const isBusy = !prepared && !noSky && status === COPY.finding;
  const isWarnStatus = Boolean(status) && !isBusy;
  const statusDisplay = isBusy && progress !== null ? `${COPY.finding} ${Math.round(progress * 100)}%` : status || (prepared && strength === 0 ? COPY.zeroStrength : '');

  return (
    <Dialog
      open
      icon={CloudSun}
      tone="tool"
      title={COPY.title}
      subtitle={COPY.subtitle}
      initialFocusRef={firstButtonRef}
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceWidthClass="w-[min(380px,calc(100vw-24px))]"
      surfaceStyle={{ left: 'max(50%, calc(100% - 206px))' }}
      onOpenChange={(open) => { if (!open) handleClose(); }}
      footer={
        <>
          <button
            aria-disabled={isDefault || !prepared || undefined}
            className={DIALOG_RESET_BUTTON_CLASS}
            onClick={handleReset}
            type="button"
          >
            {COPY.reset}
          </button>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={handleClose} type="button">{COPY.cancel}</button>
          <button
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            disabled={!canKeep}
            onClick={handleKeep}
            type="button"
          >
            {COPY.keep}
          </button>
        </>
      }
    >
      <div aria-busy={isBusy} className="space-y-4 text-[12px] text-primary">
        <div className="flex flex-col gap-2">
          <span className={LABEL_CLASS}>{COPY.moodLabel}</span>
          <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label={COPY.moodLabel}>
            {SKY_MOOD_OPTIONS.map((option, index) => {
              const selected = option.id === mood;
              return (
                <button
                  key={option.id}
                  ref={index === 0 ? firstButtonRef : undefined}
                  role="radio"
                  aria-checked={selected}
                  disabled={!prepared}
                  onClick={() => setMood(option.id)}
                  title={option.hint}
                  type="button"
                  className={
                    'focus-ring mo-press flex h-9 items-center justify-center rounded border px-1.5 text-[12px] font-medium transition-colors disabled:cursor-default disabled:opacity-45 ' +
                    (selected
                      ? 'border-accent bg-accent-surface text-primary'
                      : 'border-[var(--hairline)] bg-control-fill text-secondary hover:bg-control-fill-hover hover:text-primary')
                  }
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] leading-4 text-muted">
            {SKY_MOOD_OPTIONS.find((item) => item.id === mood)?.hint}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className={LABEL_CLASS}>{COPY.strength}</span>
            <div className="flex shrink-0 items-center gap-0.5">
              <DraftNumberInput
                aria-label={`${COPY.strength} value`}
                disabled={!prepared}
                label=""
                max={100}
                min={0}
                onClamp={(typed, committed) => setClampNotice(heldClampNotice(COPY.strength, typed, committed, '%'))}
                onCommit={(next) => { setClampNotice(null); setStrength(Math.round(next)); }}
                step={1}
                value={strength}
                variant="inline"
              />
              <span aria-hidden="true" className="text-[12px] tabular-nums text-muted">%</span>
            </div>
          </div>
          <Slider
            disabled={!prepared}
            label={COPY.strength}
            defaultValue={DEFAULT_STRENGTH}
            max={100}
            min={0}
            onChange={(next) => setStrength(Math.round(next))}
            onThumbDoubleClick={() => setStrength(DEFAULT_STRENGTH)}
            value={strength}
            valueText={`${strength}%`}
          />
        </div>

        <div className="flex flex-col gap-1.5 border-t border-[var(--hairline)] pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] leading-4 text-muted">{COPY.landLight}</span>
            <div className="flex shrink-0 items-center gap-0.5">
              <DraftNumberInput
                aria-label={`${COPY.landLight} value`}
                disabled={!prepared}
                label=""
                max={100}
                min={0}
                onClamp={(typed, committed) => setClampNotice(heldClampNotice(COPY.landLight, typed, committed, '%'))}
                onCommit={(next) => { setClampNotice(null); setLandLight(Math.round(next)); }}
                step={1}
                value={landLight}
                variant="inline"
              />
              <span aria-hidden="true" className="text-[11px] tabular-nums text-muted">%</span>
            </div>
          </div>
          <Slider
            disabled={!prepared}
            label={COPY.landLight}
            defaultValue={DEFAULT_LAND_LIGHT}
            max={100}
            min={0}
            onChange={(next) => setLandLight(Math.round(next))}
            onThumbDoubleClick={() => setLandLight(DEFAULT_LAND_LIGHT)}
            value={landLight}
            valueText={`${landLight}%`}
          />
          <p className="text-[11px] leading-4 text-muted">{COPY.landLightHint}</p>
        </div>

        <ClampNotice text={heldClampText(clampNotice, { [COPY.strength]: strength, [COPY.landLight]: landLight })} />

        {statusDisplay ? (
          <div
            className={
              isWarnStatus
                ? 'flex flex-wrap items-center justify-between gap-2 rounded-floating border border-[var(--hairline)] bg-control-fill px-3 py-2 text-[12px] leading-4 text-primary'
                : 'text-[12px] leading-4 text-secondary'
            }
          >
            <p role="status" aria-live="polite">{statusDisplay}</p>
            {status === COPY.occupied ? (
              <button
                className="btn btn-quiet focus-ring mo-press h-7 shrink-0 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
                onClick={handleTurnOffCompare}
                type="button"
              >
                {COPY.turnOffCompare}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

export function SkyMoodDialog() {
  const open = useSkyMoodDialog((state) => state.open);
  return open ? <SkyMoodSheet /> : null;
}
