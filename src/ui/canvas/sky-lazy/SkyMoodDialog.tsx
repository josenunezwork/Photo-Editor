import { useEffect, useMemo, useRef, useState } from 'react';

import { CloudSun } from 'lucide-react';

import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { closeSkyMood, useSkyMoodDialog } from '@/lib/shell/skyMoodState';
import { SkyMaskCancelledError, type SkyMaskResult } from '@/lib/sky/skyMask';
import { computeSkyMaskAsync } from '@/lib/sky/skyMaskWorkerClient';
import {
  SKY_MOOD_OPTIONS,
  alpha8ToBottomUpFloatMask,
  alpha8ToFloatMask,
  buildSkyMoodMasks8,
  buildSkyMoodPlan,
  createSkyMoodLayerIds,
  type SkyMoodId,
  type SkyMoodMaskPayload,
} from '@/lib/sky/skyMood';
import type { Document } from '@/model/Document';
import { createId, findLayerById } from '@/model/Layer';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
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
  readonly masks8: { readonly sky: Uint8Array; readonly horizon: Uint8Array; readonly land: Uint8Array };
  readonly previewFloatMasks: {
    readonly sky: Float32Array;
    readonly horizon: Float32Array;
    readonly land: Float32Array;
  };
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
  const previewGenRef = useRef(0);
  const prevMoodRef = useRef<SkyMoodId>(mood);
  const firstButtonRef = useRef<HTMLButtonElement>(null);

  // Run sky segmentation in a worker on open (cancels cleanly on close or document switch).
  useEffect(() => {
    const port = shopReadyPort();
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
    setPrepared(null);
    setNoSky(false);
    setProgress(null);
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
        const masks8 = buildSkyMoodMasks8(result, currentDoc.width, currentDoc.height);
        setPrepared({
          source: currentDoc,
          sky: result,
          masks8,
          // `previewTransientResources` calls `bridge.uploadMask` (WebGL bottom-up rows).
          previewFloatMasks: {
            sky: alpha8ToBottomUpFloatMask(masks8.sky, currentDoc.width, currentDoc.height),
            horizon: alpha8ToBottomUpFloatMask(masks8.horizon, currentDoc.width, currentDoc.height),
            land: alpha8ToBottomUpFloatMask(masks8.land, currentDoc.width, currentDoc.height),
          },
        });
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
    };
  }, [document?.id]);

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

  useEffect(() => () => {
    previewGenRef.current += 1;
    clearPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- unmount cleanup uses the latest lease ref.
  }, [ownerToken]);

  // Show live non-destructive preview through the transient document + resource plane.
  // Coalesce rapid slider drags on large (>8 MP) photos so full-res mask uploads never stall the UI.
  useEffect(() => {
    const moodChanged = prevMoodRef.current !== mood;
    prevMoodRef.current = mood;
    if (!prepared || strength <= 0 || !actions) {
      previewGenRef.current += 1;
      clearPreview();
      return;
    }

    const applyPreview = () => {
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
          if (reason === 'source-changed') setStatus(COPY.changed);
        },
      });
      if (shown.code !== 'shown') {
        clearPreview();
        setStatus(shown.code === 'occupied' ? COPY.occupied : shown.code === 'stale' ? COPY.changed : COPY.unavailable);
        return;
      }
      leaseTokenRef.current = shown.leaseToken;

      const floatByLayer = new Map<string, Float32Array>([
        [previewIds.skyToneLayerId, prepared.previewFloatMasks.sky],
        [previewIds.horizonLayerId, prepared.previewFloatMasks.horizon],
        [previewIds.landLayerId, prepared.previewFloatMasks.land],
      ]);
      const resources = plan.masks
        .map((item) => {
          const data = floatByLayer.get(item.layerId);
          return data ? { kind: 'mask' as const, layerId: item.layerId, width: item.width, height: item.height, data } : null;
        })
        .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

      const installed = actions.previewTransientResources({
        ownerToken,
        leaseToken: shown.leaseToken,
        resources,
      });
      if (installed.code !== 'installed') {
        clearPreview();
        setStatus(installed.code === 'stale' ? COPY.changed : COPY.unavailable);
        return;
      }
      setPreviewShown(true);
      setStatus('');
    };

    const isLargePhoto = prepared.source.width * prepared.source.height > 8_000_000;
    if (isLargePhoto && leaseTokenRef.current !== null && !moodChanged) {
      const timer = window.setTimeout(applyPreview, 65);
      return () => window.clearTimeout(timer);
    }
    applyPreview();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- actions identity is stable via CanvasActionsContext.
  }, [prepared, mood, strength, landLight, ownerToken, previewIds, previewRetry]);

  const handleClose = () => {
    previewGenRef.current += 1;
    clearPreview();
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
    previewGenRef.current += 1;
    clearPreview();

    const store = useEditorStore.getState();
    if (store.document !== prepared.source) {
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
    const { redo, undo } = installCommittedMasks(plan.after, plan.masks);
    const memoryBytes = plan.masks.reduce((sum, item) => sum + item.alpha8.byteLength, 0);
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
        { selectedLayerIdsAfter: [plan.groupId] },
      );
      if (!witness) {
        try { undo(); } catch { /* Best-effort rollback on refused commit. */ }
        setStatus(COPY.changed);
        return;
      }
      shopReadyPort()?.markDirty();
      closeSkyMood();
    } catch {
      if (useEditorStore.getState().document === prepared.source) {
        try { undo(); } catch { /* Ignore cleanup failure after upload error. */ }
      }
      setStatus(COPY.unavailable);
    }
  };

  const isDefault = mood === DEFAULT_MOOD && strength === DEFAULT_STRENGTH && landLight === DEFAULT_LAND_LIGHT;
  const canKeep = Boolean(prepared && strength > 0 && previewShown);
  const isBusy = !prepared && !noSky && status === COPY.finding;
  const isWarnStatus = Boolean(status) && !isBusy && (noSky || status === COPY.unavailable || status === COPY.changed || status === COPY.occupied || status === COPY.busy);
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
