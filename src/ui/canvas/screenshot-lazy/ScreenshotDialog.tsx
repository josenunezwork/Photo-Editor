import { useCallback, useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { Copy, Eye, Image as ImageIcon } from 'lucide-react';

import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { dimensionText } from '@/lib/shell/copyFormat';
import { SCREENSHOT_MAX_CORNERS, SCREENSHOT_MAX_SPACE, SCREENSHOT_SIZES } from '@/lib/shell/screenshotChoices';
import { closeScreenshotStudio, useScreenshotStudio } from '@/lib/shell/screenshotState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { flushPendingRasterCommit, hasPendingRasterCommit, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { useBeforePress } from '@/ui/hooks/useBeforePress';
import { ScreenshotFrame } from '@/ui/icons/glyphs/place';
import { Dialog, Slider, Switch, TextField, ToggleGroup, Tooltip } from '@/ui/primitives';
import { BEFORE_COPY } from '@/ui/primitives/beforeCompare';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_SECONDARY, BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_RESET_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBMIT_REASON_CLASS } from '@/ui/primitives/dialogLayout';

import { analyzeScreenshot, tightenTrim, type PixelBuf, type ScreenshotAnalysis } from './screenshotDetect';
import {
  buildScreenshotPlan, DEFAULT_LOOK, loadLastLook, loadSavedBackdrop, PLAIN_SWATCHES, saveBackdrop, saveLastLook, screenshotRefusal, SIZE_PRESETS,
  type BackgroundMode, type FrameKind, type ScreenshotLayout, type ScreenshotLook, type ShadowMode, type SizePreset, type StoredBackdrop,
} from './screenshotPlan';
import { commitScreenshotPlan, decodeLocalBackdropPhoto, disposeScreenshotLayerIds, installScreenshotPlanResources } from './screenshotResources';

const ERR_READ = 'The screenshot could not be read right now.';
const ERR_CHANGED = 'The document changed while Screenshot was open.';
const ERR_OCCUPIED = 'Turn off Before/After compare to preview the screenshot.';
const FRAMES: readonly { id: FrameKind; label: string }[] = [
  { id: 'none', label: 'None' }, { id: 'browser', label: 'Browser' }, { id: 'window', label: 'Window' }, { id: 'phone', label: 'Phone' }, { id: 'laptop', label: 'Laptop' },
];

function SliderRow({ defaultValue, label, max, onChange, value }: { readonly defaultValue: number; readonly label: string; readonly max: number; readonly onChange: (v: number) => void; readonly value: number }) {
  return (
    <div className="grid grid-cols-[54px_minmax(0,1fr)_42px] items-center gap-x-2">
      <span className="text-[12px] text-secondary">{label}</span>
      <Slider defaultValue={defaultValue} label={label} max={max} min={0} onChange={onChange} value={value} />
      <span className="numeric text-right text-[12px] text-primary">{value}</span>
    </div>
  );
}

function Swatch({ active, bg, dataId, label, onClick, role }: { readonly active: boolean; readonly bg: string; readonly dataId?: string; readonly label: string; readonly onClick: () => void; readonly role?: 'radio' }) {
  return (
    <Tooltip content={label} side="top">
      <button aria-checked={role ? active : undefined} aria-label={label} aria-pressed={role ? undefined : active} className={clsx('focus-ring mo-press h-6 flex-1 rounded-inner border', active ? 'border-primary ring-2 ring-action' : 'border-control')} data-screenshot-softened={dataId} onClick={onClick} role={role} style={{ background: bg }} type="button" />
    </Tooltip>
  );
}

function ScreenshotSheet() {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions(), docId = useEditorStore((s) => s.document?.id ?? null), sheetStyle = usePhotoSheetOverPanels(true);
  const [prepared, setPrepared] = useState<{ source: Document; analysis: ScreenshotAnalysis } | null>(null);
  const [look, setLook] = useState<ScreenshotLook>(loadLastLook), [backdropPhoto, setBackdropPhoto] = useState<StoredBackdrop | null>(null);
  const [status, setStatus] = useState('Reading screenshot…'), [commitError, setCommitError] = useState(''), [photoError, setPhotoError] = useState('');
  const [keeping, setKeeping] = useState(false), [comparingBefore, setComparingBefore] = useState(false);
  const [previewLayout, setPreviewLayout] = useState<ScreenshotLayout | null>(null), [retry, setRetry] = useState(0);
  const [ownerToken] = useState(() => createId('screenshot-studio'));
  const openedDocIdRef = useRef(docId), leaseRef = useRef<string | null>(null);
  const installedRef = useRef<{ bridge: LayerResourceBridge; ids: readonly string[] } | null>(null);
  const backdropDirtyRef = useRef(false), genRef = useRef(0), fileRef = useRef<HTMLInputElement>(null);

  const clearPreview = useCallback(() => {
    const lease = leaseRef.current; leaseRef.current = null;
    if (lease && actions) { try { actions.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken: lease }); } catch { /* Best-effort clear. */ } }
    const inst = installedRef.current; installedRef.current = null;
    if (inst) disposeScreenshotLayerIds(inst.bridge, inst.ids);
  }, [actions, ownerToken]);

  useEffect(() => {
    genRef.current += 1; clearPreview(); backdropDirtyRef.current = false; setPrepared(null); setComparingBefore(false);
    const port = shopReadyPort();
    try { flushPendingRasterCommit(); } catch { /* Checked below. */ }
    const opened = useEditorStore.getState().document;
    const { automationDocumentIsolationActive, automationIsolationQuarantine } = useEditorStore.getState();
    if (!port || !opened) { setStatus(ERR_READ); return; }
    if (port.editIsActive() || hasPendingRasterCommit() || automationDocumentIsolationActive || Boolean(automationIsolationQuarantine)) { setStatus('Finish the current edit before opening Screenshot.'); return; }
    const refusal = screenshotRefusal(opened);
    if (refusal) { setStatus(refusal); return; }
    const abort = new AbortController();
    setStatus('Reading screenshot…');
    void (async () => {
      try {
        const stored = await loadSavedBackdrop();
        if (!abort.signal.aborted && stored) setBackdropPhoto(stored);
        await awaitPendingFullResolutionUpgrade(opened.id);
        if (abort.signal.aborted) return;
        const doc = useEditorStore.getState().document, renderer = port.renderer();
        if (!doc || doc.id !== opened.id || !renderer || renderer.isContextLost()) { setStatus(ERR_READ); return; }
        const raw = typeof renderer.captureCompositeSampleAsync === 'function' ? await renderer.captureCompositeSampleAsync(doc, 640, abort.signal) : renderer.captureCompositeSample(doc, 640);
        if (abort.signal.aborted) return;
        if (!raw || useEditorStore.getState().document !== doc) { setStatus(raw ? ERR_CHANGED : ERR_READ); return; }
        const data = raw.data instanceof Uint8Array ? raw.data : new Uint8Array(raw.data);
        const analysis = await tightenTrim(analyzeScreenshot({ width: raw.width, height: raw.height, data }, doc), Math.max(raw.width, raw.height),
          (rect) => renderer.readCompositeRegionPixelsSrgbAsync(doc, rect, abort.signal) as Promise<PixelBuf | null>);
        if (abort.signal.aborted) return;
        if (useEditorStore.getState().document !== doc) { setStatus(ERR_CHANGED); return; }
        setPrepared({ source: doc, analysis });
        setStatus('');
      } catch { if (!abort.signal.aborted) setStatus(ERR_READ); }
    })();
    return () => { abort.abort(); clearPreview(); };
  }, [docId, clearPreview]);

  useEffect(() => {
    if (!prepared || !actions || keeping || comparingBefore) { if (!keeping) clearPreview(); return; }
    const gen = ++genRef.current;
    const raf = window.requestAnimationFrame(() => {
      if (genRef.current !== gen) return;
      const bridge = useEditorStore.getState().resourceBridge;
      if (!bridge || useEditorStore.getState().document !== prepared.source) { setStatus(ERR_CHANGED); return; }
      const plan = buildScreenshotPlan({ before: prepared.source, analysis: prepared.analysis, look, backdropPhoto, preview: true, maxTextureSize: bridge.maxTextureSize ?? 8192, idPrefix: createId('shot-preview') });
      let ids: string[];
      try { ids = installScreenshotPlanResources(plan, bridge, prepared.source); } catch { setStatus(ERR_READ); return; }
      const shown = actions.previewTransientDocument({
        kind: 'show', ownerToken, sourceDocument: prepared.source, previewDocument: { ...plan.after, revision: prepared.source.revision },
        affectedEffectNodeIds: plan.after.layers.flatMap((l) => l.effects.map((e) => e.id)),
        presentation: { allowDimensionChange: true, previewAtViewport: false, visualLabel: '', announceShown: 'Screenshot preview updated', announceCleared: '' },
        onCleared: (reason) => {
          if (genRef.current !== gen) return;
          leaseRef.current = null;
          const inst = installedRef.current; installedRef.current = null;
          if (inst) disposeScreenshotLayerIds(inst.bridge, inst.ids);
          if (reason === 'source-changed') setStatus(ERR_CHANGED);
        },
      });
      if (shown.code !== 'shown') { disposeScreenshotLayerIds(bridge, ids); setStatus(shown.code === 'occupied' ? ERR_OCCUPIED : shown.code === 'stale' ? ERR_CHANGED : ERR_READ); return; }
      const prev = installedRef.current; installedRef.current = { bridge, ids }; leaseRef.current = shown.leaseToken;
      if (prev) disposeScreenshotLayerIds(prev.bridge, prev.ids);
      setPreviewLayout(plan.layout); setStatus('');
    });
    return () => window.cancelAnimationFrame(raf);
  }, [prepared, look, backdropPhoto, comparingBefore, keeping, retry, actions, ownerToken, clearPreview]);

  const handleClose = useCallback(() => { genRef.current += 1; clearPreview(); closeScreenshotStudio(); }, [clearPreview]);
  useEffect(() => { if (docId !== openedDocIdRef.current) handleClose(); }, [docId, handleClose]);
  const updateLook = (patch: Partial<ScreenshotLook>) => { setComparingBefore(false); setCommitError(''); setPhotoError(''); setLook((c) => ({ ...c, ...patch })); };

  const commitCurrent = (andCopy: boolean) => {
    if (!prepared || keeping || !actions) return;
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge || useEditorStore.getState().document !== prepared.source) { setStatus(ERR_CHANGED); return; }
    setCommitError(''); setKeeping(true);
    const plan = buildScreenshotPlan({ before: prepared.source, analysis: prepared.analysis, look, backdropPhoto, maxTextureSize: bridge.maxTextureSize ?? 8192, idPrefix: createId('shot') });
    genRef.current += 1; clearPreview();
    const res = commitScreenshotPlan(prepared.source, plan);
    if (!res.ok) { setKeeping(false); setCommitError(res.reason); setRetry((n) => n + 1); return; }
    saveLastLook(look);
    if (backdropDirtyRef.current && backdropPhoto) { backdropDirtyRef.current = false; void saveBackdrop(backdropPhoto); }
    shopReadyPort()?.markDirty();
    if (andCopy) void actions.copyCompositeToClipboard();
    closeScreenshotStudio();
  };

  const beforePress = useBeforePress({ showing: comparingBefore, onChange: setComparingBefore });
  const isAtDefault = JSON.stringify(look) === JSON.stringify(DEFAULT_LOOK);
  const isBusy = (!prepared && status === 'Reading screenshot…') || keeping;
  const notice = commitError || status || photoError, canCommit = Boolean(prepared && previewLayout && !keeping && !(status && !isBusy));

  return (
    <Dialog
      icon={ScreenshotFrame} onOpenChange={(o) => { if (!o) handleClose(); }} open overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      subtitle={previewLayout ? dimensionText(previewLayout.canvasWidth, previewLayout.canvasHeight) : 'Trim, frame, and style'}
      surfaceStyle={sheetStyle} surfaceWidthClass="w-[min(372px,calc(100vw-24px))]" title="Screenshot" tone="tool"
      footer={<>
        <button className={clsx(DIALOG_RESET_BUTTON_CLASS, '!px-2 whitespace-nowrap')} type="button" {...busyRefusal(isAtDefault || !prepared || keeping, () => { setComparingBefore(false); setCommitError(''); setLook(DEFAULT_LOOK); })}>Reset</button>
        <button className={clsx(DIALOG_CANCEL_BUTTON_CLASS, '!px-2.5 whitespace-nowrap')} onClick={handleClose} type="button">Cancel</button>
        <button className={clsx(BUTTON_SECONDARY_LARGE, '!px-2.5 whitespace-nowrap')} data-screenshot-keep="true" type="button" {...busyRefusal(!canCommit, () => commitCurrent(false))}>Keep</button>
        <button className={clsx(DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBMIT_REASON_CLASS, 'inline-flex items-center gap-1.5 whitespace-nowrap !px-3')} data-screenshot-copy="true" type="button" {...busyRefusal(!canCommit, () => commitCurrent(true))}><Copy aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />Copy as Picture</button>
      </>}
    >
      <div className="flex flex-col gap-2.5" data-screenshot-dialog="true">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <ToggleGroup items={SCREENSHOT_SIZES.map((p) => ({ label: p[0]!.toUpperCase() + p.slice(1), tooltip: SIZE_PRESETS[p]?.label ?? 'Fits screenshot', value: p }))} label="Size" onValueChange={(v) => updateLook({ sizePreset: v as SizePreset })} value={look.sizePreset} />
          </div>
          <Tooltip content={comparingBefore ? BEFORE_COPY.backTip : BEFORE_COPY.tip} side="top">
            <button aria-disabled={!prepared || keeping || undefined} aria-pressed={comparingBefore} className={clsx('focus-ring mo-press inline-flex h-7 shrink-0 select-none items-center gap-1.5 rounded px-2 text-[12px] font-medium aria-disabled:opacity-dim', comparingBefore ? 'bg-action text-on-action' : 'text-primary hover:bg-button-fill')} data-screenshot-compare={comparingBefore ? 'before' : 'after'} type="button" {...(prepared && !keeping ? beforePress : {})}><Eye aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2} />{BEFORE_COPY.before}</button>
          </Tooltip>
        </div>

        <section className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] text-secondary">Background</span>
            <ToggleGroup items={(['softened', 'plain', 'photo'] as const).map((m) => ({ label: m[0]!.toUpperCase() + m.slice(1), value: m }))} label="Background" onValueChange={(v) => updateLook({ backgroundMode: v as BackgroundMode })} value={look.backgroundMode} />
          </div>
          {look.backgroundMode === 'softened' && prepared ? (
            <div aria-label="Softened backgrounds" className="flex items-center gap-2" role="radiogroup">
              {prepared.analysis.softenedOptions.map((o, i) => <Swatch active={look.softenedIndex === i} bg={`linear-gradient(${o.angleDeg}deg, ${o.from}, ${o.to})`} dataId={o.id} key={o.id} label={o.name} onClick={() => updateLook({ softenedIndex: i })} role="radio" />)}
            </div>
          ) : null}
          {look.backgroundMode === 'plain' ? (
            <div className="flex items-center gap-1.5">
              {PLAIN_SWATCHES.map((s) => <Swatch active={look.plainColor.toLowerCase() === s.color} bg={s.color} key={s.color} label={s.name} onClick={() => updateLook({ plainColor: s.color })} />)}
              <label className="focus-ring relative h-6 w-6 shrink-0 cursor-pointer overflow-hidden rounded-inner border border-control" title="Custom color">
                <input aria-label="Custom background color" className="absolute inset-0 h-full w-full cursor-pointer opacity-0" onChange={(e) => updateLook({ plainColor: e.currentTarget.value })} type="color" value={look.plainColor} />
                <span className="block h-full w-full" style={{ backgroundColor: look.plainColor }} />
              </label>
            </div>
          ) : null}
          {look.backgroundMode === 'photo' ? (
            <div className="space-y-2 rounded-floating bg-control-fill p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-[12px] text-secondary">{backdropPhoto ? backdropPhoto.name : 'Pick a local photo. Nothing is uploaded.'}</span>
                <button className={clsx(BUTTON_SECONDARY, 'inline-flex shrink-0 items-center gap-1.5')} data-screenshot-choose-photo="true" onClick={() => fileRef.current?.click()} type="button"><ImageIcon aria-hidden="true" className="h-3.5 w-3.5" />{backdropPhoto ? 'Change Photo…' : 'Choose Photo…'}</button>
                <input accept="image/*" className="sr-only" onChange={(e) => { const f = e.currentTarget.files?.[0] ?? null; e.currentTarget.value = ''; if (f) void decodeLocalBackdropPhoto(f).then((p) => { if (!p) { setPhotoError('That photo could not be read. Try another one.'); return; } setPhotoError(''); backdropDirtyRef.current = true; setBackdropPhoto(p); updateLook({ backgroundMode: 'photo' }); }); }} ref={fileRef} type="file" />
              </div>
              {backdropPhoto ? <SliderRow defaultValue={DEFAULT_LOOK.photoBlur} label="Blur" max={100} onChange={(photoBlur) => updateLook({ photoBlur })} value={look.photoBlur} /> : null}
            </div>
          ) : null}
        </section>

        <section className="space-y-1.5">
          <span className="block text-[12px] text-secondary">Frame</span>
          <div className="w-full [&>div]:grid [&>div]:w-full"><ToggleGroup items={FRAMES.map((f) => ({ label: f.label, value: f.id }))} label="Frame" onValueChange={(v) => updateLook({ frame: v as FrameKind })} value={look.frame} /></div>
          {look.frame === 'browser' ? <TextField data-screenshot-address="true" label="Address" labelWidth={54} onChange={(e) => updateLook({ browserAddress: e.currentTarget.value })} placeholder="example.com" value={look.browserAddress} /> : null}
        </section>

        <section className="space-y-1.5 border-t border-hairline pt-2">
          {prepared?.analysis.hasEmptyRim ? <div className="flex items-center justify-between gap-2"><span className="text-[12px] text-primary">Trim empty rim</span><Switch aria-label="Trim empty rim" checked={look.trimEmptyRim} label="" onChange={(e) => updateLook({ trimEmptyRim: e.currentTarget.checked })} /></div> : null}
          <SliderRow defaultValue={DEFAULT_LOOK.padding} label="Space" max={SCREENSHOT_MAX_SPACE} onChange={(padding) => updateLook({ padding })} value={look.padding} />
          <SliderRow defaultValue={DEFAULT_LOOK.cornerRadius} label="Corners" max={SCREENSHOT_MAX_CORNERS} onChange={(cornerRadius) => updateLook({ cornerRadius })} value={look.cornerRadius} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] text-secondary">Shadow</span>
            <ToggleGroup items={[{ label: 'Off', value: 'none' }, { label: 'Soft', value: 'soft' }, { label: 'Deep', value: 'deep' }]} label="Shadow" onValueChange={(v) => updateLook({ shadow: v as ShadowMode })} value={look.shadow} />
          </div>
        </section>

        {notice ? (
          <div className={clsx('flex flex-wrap items-center justify-between gap-2 rounded-floating px-3 py-2 text-[12px] leading-4', !isBusy ? 'bg-warn-surface text-primary' : 'text-secondary')}>
            <p aria-live="polite" role="status">{notice}</p>
            {status === ERR_OCCUPIED ? <button className={BUTTON_SECONDARY} onClick={() => { useEditorStore.getState().setCompareEffectsEnabled(false); setStatus(''); setRetry((n) => n + 1); }} type="button">Turn Off Compare</button> : null}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

export function ScreenshotDialog() { return useScreenshotStudio((s) => s.open) ? <ScreenshotSheet /> : null; }
