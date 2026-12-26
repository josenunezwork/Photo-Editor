import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { clsx } from 'clsx';
import { LAYER_OPACITY_DRAFT_COPY } from '@/lib/layer/layerOpacityDraftCopy';
import { givePhotoTheKeyboard } from '@/lib/shell/photoKeyboard';
import { isScrubGesture } from '@/lib/shell/scrub';
import { documentHistoryShortcut } from '@/lib/shell/shortcutBoundaries';
import { useEditorStore } from '@/state/editorStore';
import { useLiveLayerOpacity } from '@/state/effectPreviewDocument';
import { DraftNumberInput, ScrubValue, Slider } from '@/ui/primitives';
import { clampNoticeText } from '@/ui/primitives/clampNotice';
import { useLayerOpacityGesture, type LayerOpacityGesture } from './useLayerOpacityGesture';

const STEP_KEYS = new Set(['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);

/** A second click this soon after the first is the double-click that resets, not a click in the field. */
const DOUBLE_CLICK_MS = 500;

interface LayerOpacityControlProps {
  layerId: string | null;
  value: number;
  mixed: boolean;
  label: string;
  tooltip: string;
  /** Says why a typed number was moved to 0% or 100%. */
  onNotice?: (text: string) => void;
}

export function LayerOpacityControl({ layerId, value: settledValue, mixed: settledMixed, label, tooltip, onNotice }: LayerOpacityControlProps) {
  // The panel holds its document during the drag; one value covers every layer the drag changes.
  const live = useLiveLayerOpacity(layerId);
  const value = live === null ? settledValue : Math.round(live * 100);
  const mixed = live === null && settledMixed;
  const createGesture = useLayerOpacityGesture(layerId);
  const gesture = useRef<{ handle: LayerOpacityGesture | null; keys: Set<string>; pointer: number | null; attempted: boolean; refused: boolean; generation: number;
    scrub: { pointer: number; handle: LayerOpacityGesture | null } | null }>(
    { handle: null, keys: new Set(), pointer: null, attempted: false, refused: false, generation: 0, scrub: null });
  // The layer the figure is being typed for; another layer becoming active closes the field without its number.
  const [typingFor, setTypingFor] = useState<string | null>(null);
  const typing = layerId !== null && typingFor === layerId;
  const readoutPress = useRef({ x: 0, openedAt: 0 });
  const thumbHost = useRef<HTMLDivElement>(null);
  // From a press or a step key until the pointer or the focus leaves: a tooltip whose delay was already running would
  // otherwise open over the layer rows in the middle of the change.
  const [quiet, setQuiet] = useState(false);
  const leaveField = () => {
    setTypingFor(null);
    // After the field has settled: focus leaving it early would commit what Escape is dropping.
    queueMicrotask(() => { if (!givePhotoTheKeyboard()) thumbHost.current?.querySelector<HTMLElement>('[role="slider"]')?.focus(); });
  };
  const setOpacity = (next: number) => {
    const handle = createGesture();
    if (handle?.preview(next)) handle.commit();
  };
  useLayoutEffect(() => {
    const lifetime = gesture.current;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!previous.opacityDraft || previous.opacityDraft.token === state.opacityDraft?.token
        || state.opacityDraft !== useEditorStore.getState().opacityDraft) return;
      gesture.current.generation += 1;
      gesture.current.handle = null;
      gesture.current.refused = false;
      if (gesture.current.scrub) gesture.current.scrub.handle = null;
      // Keep physical gesture ownership so its remaining events cannot admit a new draft.
    });
    return () => {
      unsubscribe();
      lifetime.handle = null; lifetime.scrub = null; lifetime.keys.clear();
    };
  }, []);
  const start = () => {
    gesture.current.generation += 1;
    gesture.current.attempted = true;
    gesture.current.handle = createGesture();
    gesture.current.refused = gesture.current.handle === null;
  };
  const finish = (cancel = false): boolean => {
    const generation = gesture.current.generation;
    const handle = gesture.current.handle;
    gesture.current.handle = null;
    const success = handle ? (cancel ? handle.cancel() : handle.commit()) : !gesture.current.refused;
    // A synchronous native retirement clears future refusal without changing this attempt's result.
    if (gesture.current.generation === generation) {
      gesture.current.refused = !success && useEditorStore.getState().opacityDraft !== null;
    }
    return success;
  };
  const endGesture = () => {
    gesture.current.keys.clear();
    gesture.current.pointer = null;
    return finish();
  };
  const preview = (next: number) => {
    if (!gesture.current.attempted) start();
    const generation = gesture.current.generation;
    const handle = gesture.current.handle;
    if (handle && !handle.preview(next) && gesture.current.generation === generation) {
      gesture.current.handle = null; gesture.current.refused = true;
    }
  };
  return <div data-layer-opacity-control="true" aria-disabled={!layerId}
    className={clsx('flex h-8 items-center gap-2 rounded px-1 [container-type:inline-size] transition-colors duration-150 ease-pro',
      !layerId && 'cursor-default')}
    onPointerDownCapture={event => {
      setQuiet(true);
      readoutPress.current.x = event.clientX;
      if (event.button === 0 && !gesture.current.scrub && event.target instanceof Element
        && event.target.closest('[data-scrub-readout]')) {
        gesture.current.scrub = { pointer: event.pointerId, handle: createGesture() };
      }
    }}
    onPointerUpCapture={event => { if (gesture.current.scrub?.pointer === event.pointerId) gesture.current.scrub = null; }}
    onPointerCancelCapture={event => { if (gesture.current.scrub?.pointer === event.pointerId) gesture.current.scrub = null; }}
    onLostPointerCapture={event => { if (gesture.current.scrub?.pointer === event.pointerId) gesture.current.scrub = null; }}
    onPointerLeave={() => { if (gesture.current.pointer === null) setQuiet(false); }}
    onBlur={() => { if (gesture.current.pointer === null) setQuiet(false); }}>
    {/* The slider and the readout already carry the name; this is the word for the eye, where the row has room (the Pro header gives the control 104 px). */}
    <span aria-hidden="true" className={clsx('hidden shrink-0 text-[12px] [@container(min-width:200px)]:inline', layerId ? 'text-secondary' : 'text-muted')} data-layer-opacity-label="">Opacity</span>
    <div className="min-w-0 flex-1" ref={thumbHost}
      onKeyDownCapture={event => {
        if (event.defaultPrevented || event.nativeEvent.isComposing) return;
        if (layerId && /^[0-9]$/.test(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey && gesture.current.keys.size === 0) {
          // The field takes focus before the browser types the digit, so the digit lands in it and replaces the figure.
          flushSync(() => setTypingFor(layerId));
          return;
        }
        if (event.key === 'Escape' && (gesture.current.handle || gesture.current.refused)) {
          event.preventDefault(); event.stopPropagation(); finish(true); return;
        }
        // A history chord mid-gesture is the kit Slider's to ignore; committing here would turn it into a History entry.
        if (documentHistoryShortcut(event)) return;
        if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z'
          && (gesture.current.handle || gesture.current.refused)) {
          if (!endGesture()) { event.preventDefault(); event.stopPropagation(); }
          return;
        }
        if (STEP_KEYS.has(event.key)) {
          setQuiet(true);
          if (gesture.current.keys.size === 0 && gesture.current.pointer === null) {
            if (gesture.current.handle) finish();
            start();
          }
          gesture.current.keys.add(event.key);
          const rtl = event.target instanceof Element
            && event.target.closest('[data-orientation="horizontal"]')?.getAttribute('dir') === 'rtl';
          const decreases = event.key === 'ArrowDown' || event.key === 'PageDown'
            || event.key === (rtl ? 'ArrowRight' : 'ArrowLeft');
          const endpoint = event.key === 'Home' ? 0 : event.key === 'End' ? 100
            : decreases && value === 0 ? 0 : !decreases && value === 100 ? 100 : null;
          // Radix suppresses equal thumb values; other selected targets can still change.
          if (layerId && endpoint !== null && endpoint === value) {
            event.preventDefault();
            preview(endpoint);
          }
        }
      }}
      onKeyUpCapture={event => {
        if (!STEP_KEYS.has(event.key) || gesture.current.pointer !== null) return;
        gesture.current.keys.delete(event.key);
        if (gesture.current.keys.size === 0) finish();
      }}
      onBlurCapture={event => {
        // Recovery owns its explicit Finish/Cancel decision, including keyboard entry.
        if (event.relatedTarget instanceof HTMLElement && event.relatedTarget.closest('[data-layer-opacity-recovery]')) {
          gesture.current.keys.clear(); gesture.current.pointer = null; return;
        }
        endGesture();
      }}
      onPointerDownCapture={event => {
        if (event.button !== 0 || gesture.current.pointer !== null) return;
        if (gesture.current.keys.size > 0) { gesture.current.keys.clear(); finish(); }
        gesture.current.pointer = event.pointerId;
        if (gesture.current.handle) finish();
        start();
      }}
      onPointerUpCapture={event => {
        if (gesture.current.pointer === event.pointerId) {
          queueMicrotask(() => { givePhotoTheKeyboard(); });
        }
      }}
      onPointerCancelCapture={event => { if (gesture.current.pointer === event.pointerId) endGesture(); }}
      onLostPointerCapture={event => { if (gesture.current.pointer === event.pointerId) endGesture(); }}>
      <Slider kind="opacity" defaultValue={100} onThumbDoubleClick={() => { if (mixed || value !== 100) setOpacity(100); }} deferKeyboardCommit ariaLabel={label} label={label} disabledTooltip={tooltip} tooltip={quiet ? undefined : tooltip} disabled={!layerId}
        value={value} valueText={layerId ? mixed ? LAYER_OPACITY_DRAFT_COPY.mixed : value.toString() + '%' : '--'}
        onChange={next => {
          if (!mixed && next === value) return;
          preview(next);
        }}
        onCommit={() => {
          if (gesture.current.pointer !== null) {
            gesture.current.pointer = null;
            finish();
          }
          else if (gesture.current.keys.size === 0) finish();
        }} />
    </div>
    {typing ? (
      <div className="relative h-6 w-10 shrink-0" onDoubleClick={event => {
        if (event.timeStamp - readoutPress.current.openedAt > DOUBLE_CLICK_MS) return;
        setTypingFor(null);
        setOpacity(100);
      }}>
        <div className="absolute right-0 top-0">
          <DraftNumberInput aria-label={label} autoFocus className="!w-12" label="" math max={100} min={0} mixed={mixed}
            onBlur={() => setTypingFor(null)} onCommit={setOpacity}
            onClamp={(typed, kept) => onNotice?.(clampNoticeText('Opacity', typed, kept, '%'))}
            onEnterCommit={leaveField} onKeyDown={event => { if (event.key === 'Escape') leaveField(); }}
            unit="%" value={Math.round(value)} variant="inline" />
        </div>
      </div>
    ) : <span className="contents" onClick={event => {
      if (!layerId || isScrubGesture(event.clientX - readoutPress.current.x, 0)) return;
      readoutPress.current.openedAt = event.timeStamp;
      setTypingFor(layerId);
    }}><ScrubValue createGesture={() => gesture.current.scrub ? gesture.current.scrub.handle : createGesture()} className="w-10 text-right text-[12px]"
      defaultValue={mixed ? undefined : 100} disabled={!layerId}
      format={next => layerId ? mixed ? LAYER_OPACITY_DRAFT_COPY.mixed : Math.round(next).toString() : '--'}
      label={label} max={100} min={0} pointerOnly step={1} suffix={layerId && !mixed ? '%' : ''} value={value} /></span>}
  </div>;
}
