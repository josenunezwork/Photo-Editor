import { memo, useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

import { clsx } from 'clsx';
import { Blend, Brush, Eye, EyeOff } from 'lucide-react';

import { channelRows, channelTargetSummary, type ChannelRow } from '@/lib/shell/channelsMeta';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import type { ScopeSource } from '@/lib/shell/scopes';
import { altKeyName, shortcutDisplayLabel, shortcutGestureLabel } from '@/lib/shell/shortcutLabels';
import type { SelectionCombineMode } from '@/model/Selection';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import type { ChannelRowId } from '@/state/slices/channelsSlice';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ToSelection } from '@/ui/icons/glyphs/selection';
import { Tooltip } from '@/ui/primitives';

import { CHANNEL_RESTRICTION_INFO } from './channelRestrictionCopy';
import { useCompositeSample } from './compositeSample';
import { DockPanelEmpty } from './DockPanelEmpty';
import { useRovingRows, type RovingStopProps } from './useRovingRows';

const CHANNEL_ROW_STOPS = ['eye', 'row', 'select'] as const;
const PICTURE_PX = 28;
const COLOR_CHANNELS = ['red', 'green', 'blue'] as const;

/**
 * Two separate things: look at a channel, and restrict a stroke to one. Clicking a row does both; the eye changes
 * visibility alone, so the photo can be back in full colour while the brush still paints into one channel. Neither
 * writes History.
 */
function ChannelsPanelBody() {
  const hasDocument = useEditorStore((state) => state.document !== null);

  if (!hasDocument) {
    return <DockPanelEmpty body={FIRST_RUN_EMPTY_COPY.channelsPhotoBody} icon={Blend} title={FIRST_RUN_EMPTY_COPY.propertiesPhotoTitle} />;
  }

  return <PhotoChannels />;
}

function PhotoChannels() {
  const channelView = useEditorStore((state) => state.channelView);
  const channelTarget = useEditorStore((state) => state.channelTarget);
  const actions = useCanvasActions();
  const selectChannelRow = useEditorStore((state) => state.selectChannelRow);
  const sample = useCompositeSample(PICTURE_PX * 4);
  const rows = channelRows(channelView, channelTarget);
  const roving = useRovingRows(rows.map((row) => row.id), CHANNEL_ROW_STOPS, { id: rows.find((row) => row.targeted)?.id, part: 'row' });
  const swipe = useEyeSwipe();
  const loadSelection = (row: ChannelRow, held: HeldKeys) => {
    const mode: SelectionCombineMode = held.shiftKey && held.altKey ? 'intersect' : held.altKey ? 'subtract' : held.shiftKey ? 'add' : 'replace';
    void import('./channelSelection').then(({ selectFromChannel }) => selectFromChannel(row.id, mode), () => 'unavailable' as const).then((result) => {
      if (result === 'empty') actions?.showToast(`${row.label} is black everywhere, so there is nothing to select.`, 'info');
      else if (result === 'unavailable') actions?.showToast(pixelFailureReason(`Could not select from ${row.label}.`, 'other'), 'error');
    });
  };
  const restricted = !(channelTarget.red && channelTarget.green && channelTarget.blue);

  return (
    <>
      <ul
        aria-description="Arrow keys move between channels"
        aria-label="Channels"
        className="flex flex-col py-1"
        onKeyDownCapture={roving.onKeyDownCapture}
        role="list"
      >
        {rows.map((row) => (
          <ChannelRowItem
            eyeStop={roving.stop(row.id, 'eye')}
            key={row.id}
            onEyeDown={(event) => swipe.start(row, event)}
            onEyeEnter={() => swipe.enter(row)}
            onLoad={(event) => loadSelection(row, event)}
            onSelect={(event) => {
              // As on a layer's picture: Cmd or Ctrl loads it as a selection and leaves the view alone.
              if (event.metaKey || event.ctrlKey) loadSelection(row, event);
              else selectChannelRow(row.id);
            }}
            onToggleVisible={(solo) => { if (!swipe.tookPress()) toggleChannel(row, solo); }}
            restricted={restricted}
            row={row}
            selectStop={roving.stop(row.id, 'select')}
            rowStop={roving.stop(row.id, 'row')}
            source={sample?.source ?? null}
          />
        ))}
      </ul>
      {restricted ? <p className="sr-only" role="status">{channelTargetSummary(channelTarget)}</p> : null}
    </>
  );
}

// Memo is safe here for one reason only: the sole call site renders `<ChannelsPanel />`
// with ZERO props, so the shallow prop compare can never fail and a re-render can only
// come from this component's own subscriptions — none of which memo intercepts. Do not
// copy this onto a panel that receives inline arrow-function props: there the compare
// fails on every parent render and memo is pure overhead.
export const ChannelsPanel = memo(ChannelsPanelBody);

/** Visibility only: the paint target stays where the row click put it. */
function toggleChannel(row: ChannelRow, solo: boolean): void {
  const { channelTarget, channelView, setChannelVisible, showAllChannelsVisible } = useEditorStore.getState();
  if (row.id === 'composite') {
    showAllChannelsVisible();
    return;
  }
  if (!solo) {
    setChannelVisible(row.id, !row.visible);
    return;
  }
  // Doing it again on the channel that is already alone puts every channel back.
  const alone = channelRows(channelView, channelTarget)
    .filter((other) => other.id !== 'composite')
    .every((other) => other.visible === (other.id === row.id));
  if (alone) {
    showAllChannelsVisible();
    return;
  }
  // Showing the channel first clears alpha inspection, so the rest then just switch off.
  setChannelVisible(row.id, true);
  // Alpha inspection already supersedes the colour view, so it needs no switching off.
  if (row.id === 'alpha') return;
  for (const other of COLOR_CHANNELS) if (other !== row.id) setChannelVisible(other, false);
  setChannelVisible('alpha', false);
}

/** Press a colour's eye and drag along the column: every colour passed takes the same visibility, as layer eyes do. */
function useEyeSwipe() {
  const held = useRef<{ id: ChannelRowId; visible: boolean; moved: boolean } | null>(null);
  const end = useCallback(() => {
    // The press's own click comes after this event and still has to know whether the press became a swipe.
    window.setTimeout(() => { held.current = null; }, 0);
  }, []);
  useEffect(() => {
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, [end]);
  const isColor = (id: ChannelRowId): id is 'red' | 'green' | 'blue' => id !== 'composite' && id !== 'alpha';
  return {
    start: (row: ChannelRow, event: ReactPointerEvent) => {
      if (event.button !== 0 || event.pointerType === 'touch' || event.altKey || event.shiftKey || !isColor(row.id)) return;
      held.current = { id: row.id, visible: !row.visible, moved: false };
    },
    enter: (row: ChannelRow) => {
      const press = held.current;
      if (!press || !isColor(row.id) || !isColor(press.id) || (row.id === press.id && !press.moved)) return;
      const { setChannelVisible } = useEditorStore.getState();
      if (!press.moved) setChannelVisible(press.id, press.visible);
      press.moved = true;
      setChannelVisible(row.id, press.visible);
    },
    tookPress: () => held.current?.moved === true,
  };
}

type HeldKeys = Pick<ReactPointerEvent, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>;

// The row list only renders with a document open, so no row here is ever disabled.
function ChannelRowItem({ eyeStop, onEyeDown, onEyeEnter, onLoad, onSelect, onToggleVisible, restricted, row, rowStop, selectStop, source }: {
  eyeStop: RovingStopProps;
  onEyeDown: (event: ReactPointerEvent) => void;
  onEyeEnter: () => void;
  onLoad: (event: HeldKeys) => void;
  onSelect: (event: HeldKeys) => void;
  onToggleVisible: (solo: boolean) => void;
  restricted: boolean;
  row: ChannelRow;
  rowStop: RovingStopProps;
  selectStop: RovingStopProps;
  source: ScopeSource | null;
}) {
  const VisibilityIcon = row.visible ? Eye : EyeOff;

  return (
    <li
      className={clsx(
        'group/channel mx-2 flex h-8 items-center gap-2 rounded pl-2 pr-1 transition-colors duration-150 ease-pro motion-reduce:transition-none [@media(pointer:coarse)]:h-11',
        row.targeted ? 'bg-accent-surface-strong' : 'hover:bg-hover',
      )}
      onPointerEnter={onEyeEnter}
    >
      <Tooltip
        content={row.id === 'composite' ? row.visibilityTooltip : `${row.visibilityTooltip} (${altKeyName()}-click: show only this channel)`}
        side="left"
      >
        <button
          aria-label={row.visibilityLabel}
          aria-pressed={row.visible}
          className="btn btn-ghost focus-ring mo-press -mx-px grid h-6 w-6 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          data-channel-eye={row.id}
          onClick={(event) => onToggleVisible(event.altKey || event.shiftKey)}
          onPointerDown={onEyeDown}
          type="button"
          {...eyeStop}
        >
          <VisibilityIcon aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      </Tooltip>
      <button
        aria-current={row.targeted ? 'true' : undefined}
        aria-label={row.selectLabel}
        className={clsx(
          'focus-ring flex h-full min-w-0 flex-1 items-center gap-2.5 rounded text-left text-[12px] transition-colors duration-150 ease-pro motion-reduce:transition-none',
          row.targeted ? 'font-medium text-primary' : 'text-secondary hover:text-primary',
        )}
        onClick={onSelect}
        type="button"
        {...rowStop}
      >
        <ChannelPicture channel={row.id} dimmed={!row.visible} source={source} />
        <span className={clsx('min-w-0 flex-1 truncate', !row.visible && 'opacity-dim')}>{row.label}</span>
      </button>
      {restricted && row.targeted ? (
        <Tooltip content={<p className="max-w-[260px]">{CHANNEL_RESTRICTION_INFO}</p>} side="left">
          <button
            aria-label="Which tools follow these channels"
            className="focus-ring flex h-6 shrink-0 items-center gap-1 rounded px-1 text-[11px] text-secondary hover:text-primary"
            type="button"
          >
            <Brush aria-hidden="true" className="h-3 w-3" />
            Paints here only
          </button>
        </Tooltip>
      ) : null}
      <Tooltip
        content={row.id === 'composite' ? 'Select by brightness' : row.id === 'alpha' ? 'Select what is not see-through' : `Select where ${row.label} is light`}
        detail={`Or ${shortcutGestureLabel(shortcutDisplayLabel('Cmd+click'))} the row`}
        more={`Shift adds to the selection, ${altKeyName()} takes away from it`}
        side="left"
      >
        <button
          aria-label={`Load ${row.label} as a selection`}
          className="btn btn-ghost focus-ring mo-press grid h-6 w-6 shrink-0 place-items-center rounded text-secondary opacity-0 transition-[opacity,color,background] duration-150 ease-pro hover:bg-button-fill hover:text-primary focus-visible:opacity-100 group-focus-within/channel:opacity-100 group-hover/channel:opacity-100 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:opacity-100"
          data-channel-load={row.id}
          onClick={onLoad}
          type="button"
          {...selectStop}
        >
          <ToSelection aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      </Tooltip>
    </li>
  );
}

/** The photo as this channel holds it: gray for a colour or the transparency, whole for RGB. */
function ChannelPicture({ channel, dimmed, source }: { channel: ChannelRowId; dimmed: boolean; source: ScopeSource | null }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (!source) return;
    const buffer = document.createElement('canvas');
    buffer.width = source.width;
    buffer.height = source.height;
    const target = buffer.getContext('2d');
    if (!target) return;
    const image = target.createImageData(source.width, source.height);
    image.data.set(channelPixels(source, channel));
    target.putImageData(image, 0, 0);
    const side = Math.min(source.width, source.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(buffer, (source.width - side) / 2, (source.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  }, [channel, source]);

  return (
    <span
      aria-hidden="true"
      className={clsx(
        'relative block h-7 w-7 shrink-0 overflow-hidden rounded-inner after:pointer-events-none after:absolute after:inset-0 after:rounded-inner after:shadow-[inset_0_0_0_1px_var(--tile-edge)] after:content-[\'\']',
        channel === 'composite' && source ? 'checkerboard' : 'bg-control-fill',
        dimmed && 'opacity-dim',
      )}
      data-channel-thumb={channel}
    >
      <canvas className="h-full w-full" height={PICTURE_PX * 2} ref={canvasRef} width={PICTURE_PX * 2} />
    </span>
  );
}

function channelPixels({ data }: ScopeSource, channel: ChannelRowId): Uint8Array | Uint8ClampedArray {
  if (channel === 'composite') return data;
  const from = { red: 0, green: 1, blue: 2, alpha: 3 }[channel];
  const out = new Uint8ClampedArray(data.length);
  for (let offset = 0; offset < data.length; offset += 4) {
    out.fill(data[offset + from]!, offset, offset + 3);
    out[offset + 3] = channel === 'alpha' ? 255 : data[offset + 3]!;
  }
  return out;
}
