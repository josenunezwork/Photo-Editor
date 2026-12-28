import * as Popover from '@radix-ui/react-popover';
import { ChevronDown, X } from 'lucide-react';
import { CopyMask, InvertMask, Mask, MaskLinked, MaskOff, MaskUnlinked, ViewMaskOverlay, ViewPhoto } from '@/ui/icons/glyphs/mask';
import { useEffect, useId, useRef, useState } from 'react';
import { flattenAllLayersTopDown } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { STEP_KEY_RUN_HANDLERS } from '@/lib/history/stepKeyRun';
import { layerMaskEditLockedReason } from '@/lib/layer/layerMaskActions';
import type { MaskProperties as LayerMaskProperties } from '@/lib/layer/maskProperties';
import { useEditorStore } from '@/state/editorStore';
import type { MaskPropertiesDraftToken } from '@/state/slices/layerMaskSlice';
import { MASK_PROPERTIES_COPY as COPY } from './maskPropertiesCopy';
import { useMaskViewStore } from '@/lib/layer/maskViewStore';
import { maskCopyDestinations } from '@/ui/dialogs/maskCommandStore';
import { shortenName } from '@/lib/shell/copyFormat';
import { BUTTON_GHOST } from '@/ui/primitives/buttonStyles';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { DIALOG_HEADER_RICH_CLASS, DIALOG_RICH_TITLE_CLASS, DIALOG_SUBTITLE_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogDetails, DialogIconTile } from '@/ui/primitives/dialogParts';
import { DraftNumberInput } from '@/ui/primitives/DraftNumberInput';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { IconButton } from '@/ui/primitives/IconButton';
import { Select } from '@/ui/primitives/Select';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { TooltipIconButton } from '@/ui/primitives/TooltipIconButton';
import { FillBar } from './adjust/custom/FillBar';
import { RadiusGlyph } from './adjust/custom/RadiusGlyph';
import type { EffectGesture } from './adjust/useEffectDraftGesture';

/** React 18 passes `inert` through only as a string attribute. */
const INERT = { inert: '' } as Record<string, string>;
/** A held key repeats many presses; the bar commits each one, so the burst is joined into one History entry. */
const KEY_BURST_MS = 350;
/** Keys that step the density fill bar so rapid presses join into one History entry. */
const DENSITY_BURST_KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);
/** The feather glyph spans the useful range so 24 px already looks soft; typing keeps the full legal range. */
const GLYPH_SPAN = 50;

/**
 * A typed value outside [0, max] is held to the bound, and the line under the field says so, naming the number typed.
 * When the bound is already the shown value DraftNumberInput skips the commit; it is sent anyway (the store drops a
 * no-op without a History entry) so a clamped entry always reaches the mask the same way.
 * A slider gesture (a drag, a key press or a held key) previews live through the store draft and writes one History
 * entry on release, none when unchanged; Escape or a cancelled pointer restores the starting value.
 */
function MaskNumber({
  layerId,
  kind,
  label,
  unit,
  value,
  defaultValue,
  max,
  onCommit,
}: {
  layerId: string;
  kind: 'feather' | 'density';
  label: string;
  unit: string;
  value: number;
  defaultValue: number;
  max: number;
  onCommit: (value: number) => void;
}) {
  const [notice, setNotice] = useState<string | null>(null);
  // The preview mirrors the live draft while a gesture is open (even if a host passes a stale `layer` prop);
  // every way a gesture ends clears it so the control follows the stored value.
  const [preview, setPreview] = useState<number | null>(null);
  const gesture = useRef<{
    token: MaskPropertiesDraftToken | null;
    baseValue: number | null;
    timer: ReturnType<typeof setTimeout> | null;
    burst: boolean;
  }>({ token: null, baseValue: null, timer: null, burst: false });
  const latest = useRef({ layerId, value, onCommit });
  latest.current = { layerId, value, onCommit };
  const toPatch = (next: number): LayerMaskProperties => (kind === 'feather' ? { feather: next } : { density: next / 100 });
  /** Closes the gesture: commits the live draft as one History entry, or restores the starting value on cancel/no-op. */
  const finish = (cancel = false) => {
    const state = gesture.current;
    const token = state.token;
    if (state.timer !== null) clearTimeout(state.timer);
    state.token = null;
    state.baseValue = null;
    state.timer = null;
    state.burst = false;
    setPreview(null);
    if (!token) return false;
    const store = useEditorStore.getState();
    const result = cancel
      ? store.cancelMaskPropertiesDraft(token)
      : store.commitMaskPropertiesDraft(token);
    return result.status === 'committed';
  };
  const resetToDefault = () => {
    const start = gesture.current.baseValue ?? latest.current.value;
    finish(true);
    setNotice(null);
    if (defaultValue !== start) latest.current.onCommit(defaultValue);
  };
  /**
   * One drag or key press of the glyph or bar is one gesture: it previews live on the document and writes one History
   * entry when it ends, none when unchanged; a cancel restores the pre-gesture document. Density key presses join into
   * one burst while pointer drags commit immediately on release.
   */
  const createGesture = (): EffectGesture<number> => ({
    preview: (next) => {
      const state = gesture.current;
      if (state.timer !== null) { clearTimeout(state.timer); state.timer = null; }
      setNotice(null);
      const store = useEditorStore.getState();
      if (!state.token) {
        const begun = store.beginMaskPropertiesDraft(latest.current.layerId);
        if (begun.status !== 'started') return false;
        state.token = begun.token;
        state.baseValue = Number.isFinite(latest.current.value)
          ? Math.min(max, Math.max(0, latest.current.value))
          : 0;
      }
      const result = store.previewMaskPropertiesDraft(state.token, toPatch(next));
      if (result.status !== 'previewed') {
        state.token = null;
        state.baseValue = null;
        state.burst = false;
        setPreview(null);
        return false;
      }
      setPreview(next);
      return true;
    },
    commit: () => {
      if (kind !== 'density' || !gesture.current.burst) return finish();
      if (gesture.current.timer !== null) clearTimeout(gesture.current.timer);
      gesture.current.timer = setTimeout(() => { finish(); }, KEY_BURST_MS);
      return true;
    },
    cancel: () => { finish(true); return true; },
  });
  // Leaving with a committed keyboard burst waiting on its debounce timer writes it; an uncommitted drag cancels cleanly.
  useEffect(() => () => {
    const state = gesture.current;
    const token = state.token;
    const hadBurstTimer = state.timer !== null;
    if (state.timer !== null) clearTimeout(state.timer);
    state.token = null;
    state.baseValue = null;
    state.timer = null;
    state.burst = false;
    if (!token) return;
    const store = useEditorStore.getState();
    if (hadBurstTimer) store.commitMaskPropertiesDraft(token);
    else store.cancelMaskPropertiesDraft(token);
  }, []);
  // The glyph shows the useful span, but a stored value above it stays the real value: the range grows to hold it with headroom.
  // Keep the starting value fixed while a gesture previews live so the range never shifts under a drag.
  const storedValue = Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 0;
  const stableBase = gesture.current.baseValue ?? storedValue;
  const glyphMax = Math.min(max, Math.max(GLYPH_SPAN, Math.ceil(stableBase * 1.5)));
  const name = label.split(' (')[0]!;
  const shown = preview ?? value;
  const sliderValue = Number.isFinite(shown) ? Math.min(max, Math.max(0, shown)) : 0;
  return (
    <div className="space-y-1.5" data-mask-properties-slider-row={kind}>
      <div className="flex items-center justify-between gap-2">
        <span
          className="min-w-0 cursor-default select-none truncate text-[12px] font-medium text-primary"
          onDoubleClick={resetToDefault}
          title={`Double-click to reset to ${defaultValue} ${unit}`}
        >
          {name}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <DraftNumberInput
            aria-label={label}
            className="selection:bg-action selection:text-on-action"
            label=""
            math
            max={max}
            min={0}
            onClamp={(typed, committed) => {
              if (gesture.current.token) finish(gesture.current.timer === null);
              if (committed === value) onCommit(committed);
              setNotice(clampNoticeText(name, typed, committed, unit) + ' You typed ' + typed.toLocaleString('en-US') + '.');
            }}
            onCommit={(next) => {
              if (gesture.current.token) finish(gesture.current.timer === null);
              setNotice(null);
              onCommit(next);
            }}
            step={1}
            unit={unit}
            value={shown}
            flush
            variant="inline"
          />
        </div>
      </div>
      <div
        className="flex items-center"
        onBlurCapture={(event) => { if (kind === 'density' && !event.currentTarget.contains(event.relatedTarget as Node | null)) finish(); }}
        onDoubleClickCapture={() => { if (kind === 'density') gesture.current.burst = false; }}
        onKeyDownCapture={(event) => {
          if (kind !== 'density') return;
          if (event.key === 'Escape' && gesture.current.token !== null) {
            event.preventDefault();
            event.stopPropagation();
            finish(true);
            return;
          }
          // Any other key (a shortcut) writes a waiting burst first, so a following edit cannot roll it back.
          if (gesture.current.timer !== null && !DENSITY_BURST_KEYS.has(event.key)) finish();
          gesture.current.burst = (event.target as HTMLElement | null)?.getAttribute('role') === 'slider'
            && DENSITY_BURST_KEYS.has(event.key);
        }}
        onPointerDownCapture={() => { if (kind === 'density') gesture.current.burst = false; }}
      >
        {kind === 'density' ? (
          // The header above already names and shows the value, so the bar is the fill alone.
          <FillBar
            className="[&_[role=slider]>span]:hidden"
            createGesture={createGesture}
            defaultValue={defaultValue}
            label={label}
            max={max}
            min={0}
            step={1}
            suffix={' ' + unit}
            value={sliderValue}
          />
        ) : (
          // A row like the density bar: the glyph is the control; its own label and field are hidden because the header has both.
          <div className="w-full rounded-floating bg-inset shadow-[inset_0_0_0_1px_var(--control-edge)] [&_[data-radius-glyph]>div>div:last-child]:hidden [&_[role=slider]]:!bg-transparent">
            <RadiusGlyph
              createGesture={createGesture}
              defaultValue={defaultValue}
              label={label}
              max={glyphMax}
              min={0}
              onSet={(next) => { setNotice(null); onCommit(next); }}
              step={1}
              suffix={unit}
              value={sliderValue}
              variant="blur"
            />
          </div>
        )}
      </div>
      <ClampNotice text={notice} />
    </div>
  );
}

export function MaskProperties({ layer, documentId, maskActive }: { layer: Layer; documentId: string; maskActive: boolean }) {
  const setProperties = useEditorStore(state => state.setLayerMaskProperties);
  const toggleLinked = useEditorStore(state => state.toggleLayerMaskLinked);
  const view = useMaskViewStore();
  const contentRef = useRef<HTMLDivElement>(null);
  const lockedId = useId();
  const document = useEditorStore(state => state.document);
  const [copyTarget, setCopyTarget] = useState('');
  const [copyResult, setCopyResult] = useState<string | null>(null);
  const allRows = document ? flattenAllLayersTopDown(document) : [];
  const destinations = document ? maskCopyDestinations(document, layer.id) : [];
  const destinationId = destinations.some(candidate => candidate.id === copyTarget) ? copyTarget : destinations[0]?.id ?? '';
  const actionButton = 'btn btn-quiet focus-ring mo-press inline-flex h-7 shrink-0 items-center justify-center rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover';
  const viewMode = view.documentId === documentId && view.layerId === layer.id && view.mode ? view.mode : 'photo';
  const changeView = (next: string) => {
    if (next === 'photo') view.clear();
    else if (next !== viewMode) view.toggle(documentId, layer.id, next === 'alone' ? 'alone' : 'overlay');
  };
  // A lock refuses every edit in the store, so the controls say which lock instead of ignoring the press.
  const lockedReason = layerMaskEditLockedReason(document, layer);
  const paintTarget = maskActive ? COPY.maskTarget : layer.type === 'raster' ? COPY.pixelTarget : COPY.noPixels;
  const target = layer.maskEnabled ? paintTarget : COPY.off;
  const linkLabel = layer.maskLinked ? COPY.linked : COPY.unlinked;
  /** copyLayerMask returns nothing: a published document means it copied; a throw means the upload failed and was rolled back. */
  const copyMask = () => {
    const before = useEditorStore.getState().document;
    const name = destinations.find(candidate => candidate.id === destinationId)?.name ?? '';
    try {
      useEditorStore.getState().copyLayerMask(layer.id, destinationId);
      setCopyResult(useEditorStore.getState().document !== before ? COPY.copied(shortenName(name)) : COPY.notCopied);
    } catch {
      setCopyResult(COPY.copyFailed);
    }
  };
  return <Popover.Root onOpenChange={() => setCopyResult(null)}>
    <Popover.Trigger asChild>
      <button type="button" aria-label={COPY.properties + ', ' + target} className={BUTTON_GHOST + ' max-w-full !px-1.5 text-left'}>
        <Mask aria-hidden="true" className="h-4 w-4 shrink-0" />
        <span role="status" className="min-w-0 truncate text-[11px] font-normal">{target}</span>
        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-secondary" />
      </button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content {...STEP_KEY_RUN_HANDLERS} ref={contentRef} tabIndex={-1} aria-label={COPY.properties} side="left" align="start" sideOffset={8} collisionPadding={12}
        onEscapeKeyDown={event => { if (escapeBelongsToActiveDraft(event.target)) event.preventDefault(); }}
        className="z-dialog flex max-h-[var(--radix-popover-content-available-height)] w-[312px] flex-col overflow-hidden rounded-dialog bg-elevated text-primary outline-none [box-shadow:var(--shadow-dialog)]">
        <div className={DIALOG_HEADER_RICH_CLASS}>
          <div className="flex min-w-0 items-center gap-3">
            <DialogIconTile icon={Mask} tone="tool" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className={DIALOG_RICH_TITLE_CLASS}>{COPY.properties}</span>
              <span className={DIALOG_SUBTITLE_CLASS}>{paintTarget}</span>
            </div>
          </div>
          <Popover.Close asChild>
            <IconButton label={COPY.close} size="sm" title={COPY.close}>
              <X aria-hidden="true" className="h-4 w-4" />
            </IconButton>
          </Popover.Close>
        </div>
        <div className="min-h-0 space-y-3.5 overflow-y-auto px-4 pb-4 pt-1">
          <div className="flex items-center justify-between gap-2">
            <ToggleGroup label={COPY.view} value={viewMode} onValueChange={changeView} items={[
              { value: 'photo', label: COPY.photo, icon: <ViewPhoto className="h-4 w-4" />, iconOnly: true, tooltip: COPY.photoHint },
              { value: 'alone', label: COPY.alone, icon: <Mask className="h-4 w-4" />, iconOnly: true, tooltip: COPY.aloneHint },
              { value: 'overlay', label: COPY.overlay, icon: <ViewMaskOverlay className="h-4 w-4" />, iconOnly: true, tooltip: COPY.overlayHint },
            ]} />
            <div aria-describedby={lockedReason ? lockedId : undefined} aria-label={COPY.actions} role="group"
              className={'flex items-center gap-0.5' + (lockedReason ? ' opacity-dim' : '')} {...(lockedReason ? INERT : {})}>
              <TooltipIconButton active={layer.maskProperties?.inverted ?? false} label={COPY.invert} side="bottom" size="sm" tooltip={COPY.invert}
                onClick={() => setProperties(layer.id, { inverted: !layer.maskProperties?.inverted })}>
                <InvertMask aria-hidden="true" className="h-4 w-4" />
              </TooltipIconButton>
              <TooltipIconButton label={linkLabel} onClick={() => toggleLinked(layer.id)} side="bottom" size="sm" tooltip={linkLabel}>
                {layer.maskLinked ? <MaskLinked aria-hidden="true" className="h-4 w-4" /> : <MaskUnlinked aria-hidden="true" className="h-4 w-4" />}
              </TooltipIconButton>
              <TooltipIconButton active={!layer.maskEnabled} label={COPY.turnOff} side="bottom" size="sm" tooltip={layer.maskEnabled ? COPY.turnOff : COPY.enable}
                onClick={() => useEditorStore.getState().toggleLayerMaskEnabled(layer.id)}>
                <MaskOff aria-hidden="true" className="h-4 w-4" />
              </TooltipIconButton>
            </div>
          </div>
          {lockedReason || !layer.maskEnabled ? <div className="flex min-h-8 items-center justify-between gap-2 rounded bg-control-fill px-2.5 py-1" data-mask-properties-notice="">
            <p id={lockedId} className="text-[12px] text-primary">{lockedReason ?? COPY.off}</p>
            {lockedReason ? null : <button className={actionButton} type="button" onClick={() => {
              useEditorStore.getState().toggleLayerMaskEnabled(layer.id);
              // The button leaves with the notice; focus stays in the popover instead of dropping to the page.
              contentRef.current?.focus({ preventScroll: true });
            }}>{COPY.enable}</button>}
          </div> : null}
          <div aria-describedby={lockedReason ? lockedId : undefined} role="group" aria-label={COPY.edits}
            className={'space-y-3.5' + (lockedReason ? ' opacity-dim' : '')} {...(lockedReason ? INERT : {})}>
            <MaskNumber key={layer.id + ':feather'} layerId={layer.id} kind="feather" defaultValue={0} label={COPY.feather} unit="px" max={1000} value={layer.maskProperties?.feather ?? 0} onCommit={feather => setProperties(layer.id, { feather })} />
            <MaskNumber key={layer.id + ':density'} layerId={layer.id} kind="density" defaultValue={100} label={COPY.density} unit="%" max={100} value={Math.round((layer.maskProperties?.density ?? 1) * 1000) / 10} onCommit={density => setProperties(layer.id, { density: density / 100 })} />
          </div>
          {destinations.length > 0 ? <DialogDetails summary={COPY.copyOpen}>
            <div className="flex items-center gap-1.5">
              <Select className="min-w-0 flex-1" label={COPY.copyTo} value={destinationId} onChange={value => { setCopyTarget(value); setCopyResult(null); }}
                options={destinations.map((candidate) => {
                  const ordinal = allRows.indexOf(candidate) + 1;
                  return { value: candidate.id, label: `${ordinal}. ${shortenName(candidate.name)}`, title: candidate.name };
                })} />
              <TooltipIconButton label={COPY.copy} onClick={copyMask} side="bottom" size="sm" tooltip={COPY.copy}>
                <CopyMask aria-hidden="true" className="h-4 w-4" />
              </TooltipIconButton>
            </div>
            {copyResult ? <p role="status" data-mask-copy-result="" className="mt-1.5 text-[12px] text-primary">{copyResult}</p> : null}
            <p className="mt-1.5 text-[11px] leading-4 text-muted">{COPY.copyHint}</p>
          </DialogDetails> : null}
          <DialogDetails summary={COPY.gesturesOpen}>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[11px] leading-4">
              {COPY.gestures.map(([gesture, result]) => <div className="contents" key={gesture}>
                <dt className="whitespace-nowrap text-primary">{gesture}</dt>
                <dd className="text-secondary">{result}</dd>
              </div>)}
            </dl>
          </DialogDetails>
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
