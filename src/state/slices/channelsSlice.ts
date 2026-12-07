import {
  ALL_CHANNELS_TARGETED,
  ALL_CHANNELS_VISIBLE,
  type ChannelTarget,
  type ChannelView,
  type ColorChannelId,
} from '@/model/EditorValueTypes';

type SetState<State> = (
  partial: Partial<ChannelsSliceState> | ((state: State) => Partial<ChannelsSliceState>),
) => void;

export interface ChannelsSliceState {
  channelTarget: ChannelTarget;
  channelView: ChannelView;
}

/** The composite row, plus one row per colour channel and one for the composite's alpha. */
export type ChannelRowId = 'composite' | ColorChannelId;

export interface ChannelsSlice {
  /**
   * Which channels a brush, eraser, or fill may write. Kept SEPARATE from `channelView` exactly as
   * Photoshop keeps the row selection separate from the eyeball column: you can turn the composite
   * back on to watch the full-colour image while still painting into one channel. Deriving the
   * write mask from visibility would mean hiding a channel silently stopped you editing it.
   * The open tab retains its target in memory so switching tabs cannot widen the next stroke.
   */
  channelTarget: ChannelTarget;
  /**
   * Which channels the canvas is showing. Session-only view state: not persisted, not undoable, and
   * reset whenever the document changes. It cannot reach the Document — that would drag in
   * `.gimpshop` schema versioning and PSD round-trip for something that should not survive a reload.
   */
  channelView: ChannelView;
  /** Eyeball column: visibility alone, leaving the paint target where it is. */
  setChannelVisible(channel: ColorChannelId, visible: boolean): void;
  /** Row click: targets that channel and shows it, which is what selecting a row does in Photoshop. */
  selectChannelRow(row: ChannelRowId): void;
  /**
   * Eyeball column, composite row: the counterpart of `setChannelVisible` for the one row that has
   * no single `ColorChannelId`. It restores the full-colour view and NOTHING else, so turning the
   * composite back on to watch the result never cancels the channel a stroke is restricted to —
   * the workflow `channelTarget` above exists for. `resetChannels` is the row-click reset; this is
   * not a substitute for it.
   */
  showAllChannelsVisible(): void;
  /** Back to the ordinary composite, targeting every colour channel. */
  resetChannels(): void;
}

function sameChannelFlags(left: ChannelView, right: ChannelView): boolean {
  return left.red === right.red && left.green === right.green && left.blue === right.blue && left.alpha === right.alpha;
}

export interface ChannelsSlicePorts<State extends ChannelsSliceState> {
  set: SetState<State>;
  get: () => State;
}

export function createChannelsSlice<State extends ChannelsSliceState>(
  ports: ChannelsSlicePorts<State>,
): ChannelsSlice {
  return {
    channelTarget: ALL_CHANNELS_TARGETED,
    channelView: ALL_CHANNELS_VISIBLE,

    setChannelVisible: (channel, visible) => {
      const view = ports.get().channelView;
      // Alpha is an inspection of the composite's coverage, so showing it replaces the colour view
      // rather than tinting it — the same exclusivity Photoshop gives an alpha channel row.
      const next: ChannelView = channel === 'alpha'
        ? { ...view, alpha: visible }
        : { ...view, [channel]: visible, alpha: false };

      // Compare the RESULT, not the one flag. Returning early on `view[channel] === visible` would
      // make "show Red" a no-op while alpha is being inspected — red's flag is already true, so the
      // guard would fire before the exclusivity rule could clear alpha.
      if (sameChannelFlags(next, view)) {
        return;
      }

      ports.set({ channelView: next });
    },

    selectChannelRow: (row) => {
      if (row === 'composite') {
        ports.set({ channelTarget: ALL_CHANNELS_TARGETED, channelView: ALL_CHANNELS_VISIBLE });
        return;
      }

      if (row === 'alpha') {
        // Alpha is not editable here, so selecting it only changes what you are looking at. Leaving
        // the paint target alone avoids re-aiming the brush. Retaining the colour flags lets the
        // Alpha eyeball restore the view that was visible before coverage inspection.
        const view = ports.get().channelView;
        if (!view.alpha) ports.set({ channelView: { ...view, alpha: true } });
        return;
      }

      const flags = { alpha: false, blue: row === 'blue', green: row === 'green', red: row === 'red' };
      const { channelTarget, channelView } = ports.get();
      ports.set({
        channelTarget: sameChannelFlags(channelTarget, flags) ? channelTarget : { ...flags },
        channelView: sameChannelFlags(channelView, flags) ? channelView : { ...flags },
      });
    },

    showAllChannelsVisible: () => {
      ports.set({ channelView: ALL_CHANNELS_VISIBLE });
    },

    resetChannels: () => {
      ports.set({ channelTarget: ALL_CHANNELS_TARGETED, channelView: ALL_CHANNELS_VISIBLE });
    },
  };
}

/** Starting channel state for a new or freshly loaded document. */
export const CHANNELS_SLICE_RESET: ChannelsSliceState = Object.freeze({
  channelTarget: ALL_CHANNELS_TARGETED,
  channelView: ALL_CHANNELS_VISIBLE,
});
