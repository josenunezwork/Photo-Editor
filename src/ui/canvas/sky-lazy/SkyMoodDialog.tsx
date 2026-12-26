import { useEffect, useMemo, useRef, useState } from 'react';

import { CloudSun, Eye } from 'lucide-react';

import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { closeSkyMood, useSkyMoodDialog } from '@/lib/shell/skyMoodState';
import { transientLayerIdIsUncommitted } from '@/lib/shell/transientResourcePlane';
import { SkyMaskCancelledError, type SkyMaskResult } from '@/lib/sky/skyMask';
import {
  FIRST_SKY_MOOD,
  SKY_MOOD_OPTIONS,
  admitSkyMoodKeep,
  alpha8ToBottomUpFloatMask,
  alpha8ToFloatMask,
  buildSkyMoodPlan,
  createSkyMoodLayerIds,
  keptSkyMood,
  landMask8,
  type KeptSkyMood,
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
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { useBeforePress } from '@/ui/hooks/useBeforePress';
import { Dialog, DraftNumberInput, Slider, ToggleGroup, Tooltip } from '@/ui/primitives';
import { BEFORE_COPY } from '@/ui/primitives/beforeCompare';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_RESET_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_SUBMIT_REASON_CLASS,
} from '@/ui/primitives/dialogLayout';

import { findSky } from './findSky';
import { SKY_MOOD_COPY as COPY } from './skyMoodCopy';

const percent = (share: number) => Math.round(share * 100);
const DEFAULT_MOOD = FIRST_SKY_MOOD.mood;
const DEFAULT_STRENGTH = percent(FIRST_SKY_MOOD.strength);
const DEFAULT_LAND_LIGHT = percent(FIRST_SKY_MOOD.landLight);

interface PreparedSky {
  readonly source: Document;
  /** The mood that is there already. The window changes that one, and its masks are in place. */
  readonly kept: KeptSkyMood | null;
  readonly sky: SkyMaskResult;
  readonly land8: Uint8Array;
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
 * Installs the two uncommitted preview masks onto the resource bridge ONCE per
 * open session, converting one temporary Float32Array at a time (never retaining
 * full-res float buffers in React state) and yielding between masks on >8 MP
 * photos so slider drags and mood clicks re-upload 0 bytes to WebGL.
 */
async function installPreviewMasksOnce(
  source: Document,
  sky8: Uint8Array,
  land8: Uint8Array,
  ids: SkyMoodLayerIds,
  signal: AbortSignal,
): Promise<InstalledPreviewMasks | null> {
  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge) return null;

  const entries: readonly { readonly id: string; readonly alpha8: Uint8Array }[] = [
    { id: ids.landLayerId, alpha8: land8 },
    { id: ids.skyLayerId, alpha8: sky8 },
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

/** One value in percent: its name, the number and the slider. */
function SkyValueRow({ label, start, value, disabled, waiting, onChange, onNotice }: Readonly<{
  label: string;
  /** Where the slider starts, and where a double-click puts it back. */
  start: number;
  value: number;
  disabled: boolean;
  /** Why the slider does not move yet. */
  waiting: string;
  onChange: (value: number) => void;
  onNotice: (notice: HeldClampNotice | null) => void;
}>) {
  const change = (next: number) => { onNotice(null); onChange(Math.round(next)); };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] leading-4 text-secondary">{label}</span>
        <DraftNumberInput
          aria-label={`${label} value`}
          disabled={disabled}
          flush
          label=""
          math
          max={100}
          min={0}
          onClamp={(typed, kept) => onNotice(heldClampNotice(label, typed, kept, '%'))}
          onCommit={change}
          step={1}
          unit="%"
          value={value}
          variant="inline"
        />
      </div>
      <Slider
        defaultValue={start}
        disabled={disabled}
        disabledTooltip={waiting}
        label={label}
        max={100}
        min={0}
        onChange={change}
        value={value}
        valueText={`${value}%`}
      />
    </div>
  );
}

function SkyMoodSheet() {
  usePhotoSheetPreviewHold();
  const sheetStyle = usePhotoSheetOverPanels(true);
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const [first, setFirst] = useState(() => keptSkyMood(document)?.choice ?? FIRST_SKY_MOOD);
  const [mood, setMood] = useState(first.mood);
  const [strength, setStrength] = useState(percent(first.strength));
  const [landLight, setLandLight] = useState(percent(first.landLight));
  const [prepared, setPrepared] = useState<PreparedSky | null>(null);
  const [status, setStatus] = useState<string>(COPY.finding);
  const [progress, setProgress] = useState<number | null>(null);
  const [clampNotice, setClampNotice] = useState<HeldClampNotice | null>(null);
  const [comparingBefore, setComparingBefore] = useState(false);
  const [previewRetry, setPreviewRetry] = useState(0);
  const [previewShown, setPreviewShown] = useState(false);

  const [ownerToken] = useState(() => createId('sky-mood-review'));
  const previewIds = useMemo(() => createSkyMoodLayerIds('sky-preview'), []);
  const leaseTokenRef = useRef<string | null>(null);
  const previewMasksRef = useRef<InstalledPreviewMasks | null>(null);
  const previewGenRef = useRef(0);
  const chosenMoodRef = useRef<HTMLElement | null>(null);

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
    setProgress(null);
    setComparingBefore(false);

    const port = shopReadyPort();
    // Flush coalesced brush strokes so Sky does not falsely report busy right after painting.
    try {
      flushPendingRasterCommit();
    } catch {
      // Handled by the pending-commit check below.
    }
    const opened = useEditorStore.getState().document;
    const initialChoice = keptSkyMood(opened)?.choice ?? FIRST_SKY_MOOD;
    setFirst(initialChoice);
    setMood(initialChoice.mood);
    setStrength(percent(initialChoice.strength));
    setLandLight(percent(initialChoice.landLight));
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
        const kept = keptSkyMood(currentDoc);
        const photo = kept?.under ?? currentDoc;
        const composite = typeof renderer.readCompositePixelsSrgbAsync === 'function'
          ? await renderer.readCompositePixelsSrgbAsync(photo, abort.signal)
          : renderer.readCompositePixelsSrgb(photo);
        if (abort.signal.aborted) return;
        if (!composite || composite.width !== currentDoc.width || composite.height !== currentDoc.height) {
          setStatus(COPY.unavailable);
          return;
        }
        const result = await findSky(composite.data, composite.width, composite.height, {
          strictness: 0.55,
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
          setProgress(null);
          setStatus(COPY.noSky);
          return;
        }
        const land8 = landMask8(result.alpha8);
        if (!kept) {
          const installed = await installPreviewMasksOnce(currentDoc, result.alpha8, land8, previewIds, abort.signal);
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
        }
        setPrepared({ source: currentDoc, kept, sky: result, land8 });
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

  const planFor = (found: PreparedSky, ids: SkyMoodLayerIds, preview: boolean) => buildSkyMoodPlan({
    document: found.source,
    mood,
    strength: strength / 100,
    landLight: landLight / 100,
    sky: found.sky,
    land8: found.land8,
    ids,
    kept: found.kept,
    preview,
  });
  // At 0% there is nothing to add. A mood that is there already can go down to 0%.
  const canShow = Boolean(prepared && (strength > 0 || prepared.kept));

  // Show live non-destructive preview through the transient document while keeping
  // the two preview GPU masks resident (zero WebGL mask re-uploads during slider drags).
  useEffect(() => {
    if (!prepared || !canShow || !actions || comparingBefore) {
      previewGenRef.current += 1;
      clearPreview();
      return;
    }

    const installed = previewMasksRef.current;
    if (!prepared.kept && (!installed || useEditorStore.getState().resourceBridge !== installed.bridge)) {
      previewGenRef.current += 1;
      clearPreview();
      disposePreviewMasks();
      setPrepared(null);
      setStatus(COPY.unavailable);
      return;
    }

    const gen = previewGenRef.current + 1;
    previewGenRef.current = gen;
    const plan = planFor(prepared, previewIds, true);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- actions identity is stable via CanvasActionsContext; planFor reads only what is listed.
  }, [prepared, mood, strength, landLight, comparingBefore, ownerToken, previewIds, previewRetry]);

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
    if (!prepared || !canShow) return;

    const store = useEditorStore.getState();
    if (store.document !== prepared.source) {
      previewGenRef.current += 1;
      clearPreview();
      disposePreviewMasks();
      setPrepared(null);
      setStatus(COPY.changed);
      return;
    }
    const plan = planFor(prepared, createSkyMoodLayerIds('sky'), false);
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
        { selectedLayerIdsAfter: [plan.skyLayerId] },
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
  const isBusy = !prepared && status === COPY.finding;
  const isWarnStatus = Boolean(status) && !isBusy;
  const canKeep = canShow && (previewShown || comparingBefore) && !isWarnStatus;
  const statusDisplay = isBusy && progress !== null ? `${COPY.finding} ${Math.round(progress * 100)}%` : status || (prepared && !canShow ? COPY.zeroStrength : '');
  const beforePress = useBeforePress({ showing: comparingBefore, onChange: setComparingBefore });
  const values = [
    { label: COPY.strength, start: DEFAULT_STRENGTH, value: strength, onChange: setStrength },
    { label: COPY.landLight, start: DEFAULT_LAND_LIGHT, value: landLight, onChange: setLandLight },
  ].filter((item) => item.label !== COPY.landLight || !prepared?.kept || prepared.kept.landLayerId);

  return (
    <Dialog
      icon={CloudSun}
      initialFocusRef={chosenMoodRef}
      onOpenChange={(open) => { if (!open) handleClose(); }}
      open
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      subtitle={COPY.subtitle}
      surfaceStyle={sheetStyle}
      surfaceWidthClass="w-[min(372px,calc(100vw-24px))]"
      title={COPY.title}
      tone="tool"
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
            className={`${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}`}
            type="button"
            {...busyRefusal(!canKeep, handleKeep)}
          >
            {COPY.keep}
          </button>
        </>
      }
    >
      <div aria-busy={isBusy} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] leading-4 text-secondary">{COPY.moodLabel}</span>
            <Tooltip content={comparingBefore ? BEFORE_COPY.backTip : BEFORE_COPY.tip} side="top">
              <button
                aria-disabled={!canShow || undefined}
                aria-pressed={comparingBefore}
                className={
                  'focus-ring mo-press inline-flex h-7 shrink-0 select-none items-center gap-1.5 rounded px-2 text-[12px] font-medium aria-disabled:opacity-dim '
                  + (comparingBefore ? 'bg-action text-on-action' : 'text-primary hover:bg-button-fill')
                }
                type="button"
                {...(canShow ? beforePress : {})}
              >
                <Eye aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                {BEFORE_COPY.before}
              </button>
            </Tooltip>
          </div>
          {/* The arrow keys change the mood from the first moment on, also while the sky is still being found. */}
          <div className="grid" ref={(node) => { chosenMoodRef.current = node?.querySelector<HTMLElement>('[tabindex="0"]') ?? null; }}>
            <ToggleGroup
              items={SKY_MOOD_OPTIONS.map((option) => ({ disabled: !prepared && !isBusy, label: option.label, value: option.id }))}
              label={COPY.moodLabel}
              onValueChange={(next) => setMood(next as SkyMoodId)}
              value={mood}
            />
          </div>
        </div>

        {values.map((item) => (
          <SkyValueRow {...item} disabled={!prepared} key={item.label} onNotice={setClampNotice} waiting={status} />
        ))}

        <ClampNotice text={heldClampText(clampNotice, { [COPY.strength]: strength, [COPY.landLight]: landLight })} />

        {statusDisplay ? (
          <div
            className={
              isWarnStatus
                ? 'flex flex-wrap items-center justify-between gap-2 rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-4 text-primary'
                : 'text-[12px] leading-4 text-secondary'
            }
          >
            <p aria-live="polite" role="status">{statusDisplay}</p>
            {status === COPY.occupied ? (
              <button className={BUTTON_SECONDARY} onClick={handleTurnOffCompare} type="button">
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
