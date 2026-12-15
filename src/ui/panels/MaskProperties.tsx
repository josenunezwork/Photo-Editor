import * as Popover from '@radix-ui/react-popover';
import { Link2, SlidersHorizontal, Unlink2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { MASK_PROPERTIES_COPY as COPY } from './maskPropertiesCopy';
import { useMaskViewStore } from '@/lib/layer/maskViewStore';
import { shortenName } from '@/lib/shell/copyFormat';
import { ClampNotice, clampNoticeText } from '@/ui/primitives/clampNotice';
import { DIALOG_HEADER_RICH_CLASS, DIALOG_RICH_TITLE_CLASS, DIALOG_SUBTITLE_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogDetails, DialogIconTile } from '@/ui/primitives/dialogParts';
import { DraftNumberInput } from '@/ui/primitives/DraftNumberInput';
import { IconButton } from '@/ui/primitives/IconButton';
import { Select } from '@/ui/primitives/Select';
import { Slider } from '@/ui/primitives/Slider';

const SLIDER_STEP_KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);

/**
 * A typed value outside [0, max] is held to the bound, and the line under the field says so, naming the number typed.
 * When the bound is already the shown value DraftNumberInput skips the commit; it is sent anyway (the store drops a
 * no-op without a History entry) so a clamped entry always reaches the mask the same way.
 * A slider gesture (a drag, a key press or a held key) previews locally and writes one History entry on release, none
 * when unchanged; a cancelled pointer drops the preview.
 */
function MaskNumber({
  kind,
  label,
  unit,
  value,
  defaultValue,
  max,
  onCommit,
}: {
  kind: 'feather' | 'density';
  label: string;
  unit: string;
  value: number;
  defaultValue: number;
  max: number;
  onCommit: (value: number) => void;
}) {
  const [notice, setNotice] = useState<string | null>(null);
  // The preview exists only while a gesture is open (a drag, or a key held down); every way a gesture ends clears it,
  // so the control otherwise shows the stored value, whatever changed it. Same shape as EffectDraftSlider.
  const [preview, setPreview] = useState<number | null>(null);
  const gesture = useRef<{ pending: number | null; keys: Set<string>; pointer: number | null }>({ pending: null, keys: new Set(), pointer: null });
  const latest = useRef({ value, onCommit });
  latest.current = { value, onCommit };
  /** Closes the gesture: one commit of the last previewed value, or none when it is unchanged or cancelled. */
  const finish = (cancel = false) => {
    const state = gesture.current;
    const pending = state.pending;
    state.pending = null; state.pointer = null; state.keys.clear();
    setPreview(null);
    if (!cancel && pending !== null && pending !== latest.current.value) latest.current.onCommit(pending);
  };
  const resetToDefault = () => {
    finish(true);
    setNotice(null);
    if (defaultValue !== latest.current.value) latest.current.onCommit(defaultValue);
  };
  useEffect(() => () => { gesture.current.pending = null; }, []);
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
            className="selection:bg-action selection:text-white"
            label=""
            max={max}
            min={0}
            onClamp={(typed, committed) => {
              if (committed === value) onCommit(committed);
              setNotice(clampNoticeText(name, typed, committed, unit) + ' You typed ' + typed.toLocaleString('en-US') + '.');
            }}
            onCommit={(next) => { setNotice(null); onCommit(next); }}
            step={1}
            value={shown}
            variant="inline"
          />
          <span aria-hidden="true" className="text-[12px] tabular-nums text-secondary">{unit}</span>
        </div>
      </div>
      <div
        onKeyDownCapture={(event) => {
          if (event.key === 'Escape' && gesture.current.pending !== null) {
            event.preventDefault(); event.stopPropagation();
            finish(true);
          } else if (SLIDER_STEP_KEYS.has(event.key) && !event.nativeEvent.isComposing) {
            gesture.current.keys.add(event.key);
          }
        }}
        onKeyUpCapture={(event) => {
          if (!SLIDER_STEP_KEYS.has(event.key) || gesture.current.pointer !== null) return;
          gesture.current.keys.delete(event.key);
          if (gesture.current.keys.size === 0) finish();
        }}
        onBlurCapture={() => finish()}
        onPointerDownCapture={(event) => {
          if (event.button !== 0 || gesture.current.pointer !== null) return;
          if (gesture.current.keys.size > 0) finish();
          gesture.current.pointer = event.pointerId;
        }}
        // Radix skips its commit when a drag ends where it started, so the release closes the gesture itself.
        onPointerUpCapture={(event) => { if (gesture.current.pointer === event.pointerId) finish(); }}
        onPointerCancelCapture={(event) => { if (gesture.current.pointer === event.pointerId) finish(true); }}
        onLostPointerCapture={(event) => { if (gesture.current.pointer === event.pointerId) finish(true); }}
      >
        <Slider
          deferKeyboardCommit
          fineDrag
          label={label}
          max={max}
          min={0}
          onChange={(next) => { setNotice(null); gesture.current.pending = next; setPreview(next); }}
          onCommit={() => {
            // Radix commits on every keydown, repeats included: hold it until the last key is released.
            if (gesture.current.pointer !== null || gesture.current.keys.size === 0) finish();
          }}
          onThumbDoubleClick={resetToDefault}
          step={1}
          value={sliderValue}
          valueText={`${sliderValue} ${unit}`}
        />
      </div>
      <ClampNotice text={notice} />
    </div>
  );
}

export function MaskProperties({ layer, documentId, maskActive }: { layer: Layer; documentId: string; maskActive: boolean }) {
  const setProperties = useEditorStore(state => state.setLayerMaskProperties);
  const toggleLinked = useEditorStore(state => state.toggleLayerMaskLinked);
  const view = useMaskViewStore();
  const document = useEditorStore(state => state.document);
  const [copyTarget, setCopyTarget] = useState('');
  const [copyResult, setCopyResult] = useState<string | null>(null);
  const destinations = document?.layers.filter(candidate => candidate.id !== layer.id && !candidate.locked) ?? [];
  const destinationId = destinations.some(candidate => candidate.id === copyTarget) ? copyTarget : destinations[0]?.id ?? '';
  const toggleButton = 'focus-ring inline-flex h-7 items-center justify-center rounded bg-control-fill px-2.5 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover aria-[pressed=true]:bg-accent-surface aria-[pressed=true]:text-accent aria-[pressed=true]:shadow-[inset_0_0_0_1px_var(--accent)]';
  const actionButton = 'focus-ring inline-flex h-7 shrink-0 items-center justify-center rounded bg-control-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover';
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
      <button type="button" className="focus-ring shrink-0 rounded bg-control-fill px-2.5 py-1.5 text-left text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover">
        <span className="font-medium">{COPY.properties}</span>
        <span role="status" className="block text-[11px] text-secondary">{maskActive ? COPY.maskTarget : COPY.pixelTarget}</span>
      </button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content aria-label={COPY.properties} side="left" align="start" sideOffset={8} collisionPadding={12}
        className="z-50 flex max-h-[var(--radix-popover-content-available-height)] w-[312px] flex-col overflow-hidden rounded-dialog bg-elevated text-primary [box-shadow:var(--shadow-dialog)]">
        <div className={DIALOG_HEADER_RICH_CLASS}>
          <div className="flex min-w-0 items-center gap-3">
            <DialogIconTile icon={SlidersHorizontal} tone="tool" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className={DIALOG_RICH_TITLE_CLASS}>{COPY.properties}</span>
              <span className={DIALOG_SUBTITLE_CLASS}>{maskActive ? COPY.maskTarget : COPY.pixelTarget}</span>
            </div>
          </div>
          <Popover.Close asChild>
            <IconButton label={COPY.close} size="sm" title={COPY.close}>
              <X aria-hidden="true" className="h-4 w-4" />
            </IconButton>
          </Popover.Close>
        </div>
        <div className="min-h-0 space-y-3.5 overflow-y-auto px-4 pb-4 pt-1">
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <button className={toggleButton + ' flex-1'} type="button" aria-pressed={layer.maskProperties?.inverted ?? false}
                onClick={() => setProperties(layer.id, { inverted: !layer.maskProperties?.inverted })}>{COPY.invert}</button>
              <IconButton
                active={layer.maskLinked}
                activeMarkOutside
                className={layer.maskLinked
                  ? 'bg-accent-surface !text-accent shadow-[inset_0_0_0_1px_var(--accent)] hover:bg-accent-surface'
                  : 'bg-control-fill text-primary hover:bg-control-fill-hover'}
                label={linkLabel}
                onClick={() => toggleLinked(layer.id)}
                size="sm"
                title={linkLabel}
              >
                {layer.maskLinked ? <Link2 aria-hidden="true" className="h-3.5 w-3.5" /> : <Unlink2 aria-hidden="true" className="h-3.5 w-3.5" />}
              </IconButton>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {(['alone', 'overlay'] as const).map(mode => <button key={mode} className={toggleButton} type="button"
                aria-pressed={view.documentId === documentId && view.layerId === layer.id && view.mode === mode}
                onClick={() => view.toggle(documentId, layer.id, mode)}>{mode === 'alone' ? COPY.alone : COPY.overlay}</button>)}
            </div>
          </div>
          <MaskNumber key={layer.id + ':feather'} kind="feather" defaultValue={0} label={COPY.feather} unit="px" max={1000} value={layer.maskProperties?.feather ?? 0} onCommit={feather => setProperties(layer.id, { feather })} />
          <MaskNumber key={layer.id + ':density'} kind="density" defaultValue={100} label={COPY.density} unit="%" max={100} value={Math.round((layer.maskProperties?.density ?? 1) * 1000) / 10} onCommit={density => setProperties(layer.id, { density: density / 100 })} />
          {destinations.length > 0 ? <DialogDetails summary={COPY.copyOpen}>
            <div className="flex items-center gap-1.5">
              <Select className="min-w-0 flex-1" label={COPY.copyTo} value={destinationId} onChange={value => { setCopyTarget(value); setCopyResult(null); }}
                options={destinations.map((candidate, index) => ({ value: candidate.id, label: `${index + 1}. ${shortenName(candidate.name)}`, title: candidate.name }))} />
              <button className={actionButton} type="button" onClick={copyMask}>{COPY.copy}</button>
            </div>
            {copyResult ? <p role="status" data-mask-copy-result="" className="mt-1.5 text-[12px] text-primary">{copyResult}</p> : null}
            <p className="mt-1.5 text-[11px] leading-4 text-muted">{COPY.copyHint}</p>
          </DialogDetails> : null}
        </div>
        <div className="space-y-1 border-t border-hairline bg-dialog-footer px-4 py-2.5 text-[11px] leading-4 text-muted">
          <p>{COPY.hint}</p>
          <p>{COPY.selectionHint}</p>
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
