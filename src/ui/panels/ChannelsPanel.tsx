import { memo } from 'react';

import { clsx } from 'clsx';
import { Blend, Eye, EyeOff, Info } from 'lucide-react';

import { channelRows, channelTargetSummary, type ChannelRow } from '@/lib/shell/channelsMeta';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { useEditorStore } from '@/state/editorStore';
import { Tooltip } from '@/ui/primitives';

import { CHANNEL_RESTRICTION_INFO } from './channelRestrictionCopy';
import { DockPanelEmpty } from './DockPanelEmpty';
import { useRovingRows, type RovingStopProps } from './useRovingRows';

const CHANNEL_ROW_STOPS = ['eye', 'row'] as const;

/**
 * Photoshop's Channels panel, reduced to the two things this renderer can honestly do: look at a
 * channel, and restrict a stroke to one.
 *
 * The two are deliberately separate controls. Clicking a row targets that channel AND shows it, the
 * way selecting a row does in Photoshop; the eyeball toggles visibility on its own, so you can turn
 * the composite back on and keep painting into a single channel while watching the full-colour
 * result. Spot channels and stored alpha channels are out of scope — Save/Load Selection already
 * covers stored selections.
 */
function ChannelsPanelBody() {
  const channelView = useEditorStore((state) => state.channelView);
  const channelTarget = useEditorStore((state) => state.channelTarget);
  const selectChannelRow = useEditorStore((state) => state.selectChannelRow);
  const setChannelVisible = useEditorStore((state) => state.setChannelVisible);
  const showAllChannelsVisible = useEditorStore((state) => state.showAllChannelsVisible);
  const hasDocument = useEditorStore((state) => state.document !== null);

  const rows = channelRows(channelView, channelTarget);
  const roving = useRovingRows(rows.map((row) => row.id), CHANNEL_ROW_STOPS, { id: rows.find((row) => row.targeted)?.id, part: 'row' });

  if (!hasDocument) {
    return <DockPanelEmpty body={FIRST_RUN_EMPTY_COPY.channelsPhotoBody} icon={Blend} title={FIRST_RUN_EMPTY_COPY.propertiesPhotoTitle} />;
  }

  const restricted = !(channelTarget.red && channelTarget.green && channelTarget.blue);

  return (
    <div className="flex flex-col gap-2 p-2">
      <ul
        aria-description="Arrow keys move between channels"
        aria-label="Channels"
        className="flex flex-col gap-0.5"
        onKeyDownCapture={roving.onKeyDownCapture}
        role="list"
      >
        {rows.map((row) => (
          <ChannelRowItem
            key={row.id}
            onSelect={() => selectChannelRow(row.id)}
            onToggleVisible={(solo) => {
              if (solo && row.id !== 'composite') {
                // Shift-click: show this channel alone. Doing it again on the channel that is already
                // alone puts every channel back. Visibility only, like the plain click: no history
                // entry, and the paint target is left where it was.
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
                for (const other of ['red', 'green', 'blue'] as const) {
                  if (other !== row.id) setChannelVisible(other, false);
                }
                setChannelVisible('alpha', false);
                return;
              }
              if (row.id === 'composite') {
                // Visibility only. The eyeball says 'Show every channel' and must do exactly that:
                // resetting the paint target here would cancel the restriction the row click set,
                // which is the one workflow the two separate fields exist for.
                showAllChannelsVisible();
                return;
              }

              setChannelVisible(row.id, !row.visible);
            }}
            eyeStop={roving.stop(row.id, 'eye')}
            row={row}
            rowStop={roving.stop(row.id, 'row')}
          />
        ))}
      </ul>

      {/*
        Both halves of the restriction, not just the flattering one. The panel used to say only
        that a mask stroke is exempt, which reads as "everything else obeys the target" — and six
        raster tools do not, because the channel write mask lives on the paint-coverage shader
        alone. The names come from the registry so the sentence cannot drift away from the code.
        Shown only while a restriction is on: unrestricted painting needs no sentence.
      */}
      {restricted ? <div className="flex items-start gap-1 px-1 text-[11px] text-secondary">
        <p className="flex-1 leading-5">{channelTargetSummary(channelTarget)}</p>
        <Tooltip
          content={(
            <p className="max-w-[260px]">{CHANNEL_RESTRICTION_INFO}</p>
          )}
          side="top"
        >
          <button
            aria-label="Which tools follow these channels"
            className="focus-ring grid h-5 w-5 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover"
            type="button"
          >
            <Info aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </Tooltip>
      </div> : null}
    </div>
  );
}

// Memo is safe here for one reason only: the sole call site renders `<ChannelsPanel />`
// with ZERO props, so the shallow prop compare can never fail and a re-render can only
// come from this component's own subscriptions — none of which memo intercepts. Do not
// copy this onto a panel that receives inline arrow-function props: there the compare
// fails on every parent render and memo is pure overhead.
export const ChannelsPanel = memo(ChannelsPanelBody);

// The row list only renders with a document open, so no row here is ever disabled.
function ChannelRowItem({
  eyeStop,
  onSelect,
  onToggleVisible,
  row,
  rowStop,
}: {
  eyeStop: RovingStopProps;
  onSelect: () => void;
  onToggleVisible: (solo: boolean) => void;
  row: ChannelRow;
  rowStop: RovingStopProps;
}) {
  const VisibilityIcon = row.visible ? Eye : EyeOff;

  return (
    <li
      className={clsx(
        'flex items-center rounded transition-colors duration-150 ease-pro motion-reduce:transition-none',
        row.targeted ? 'bg-accent-surface' : 'hover:bg-hover',
      )}
    >
      <Tooltip
        content={row.id === 'composite' ? row.visibilityTooltip : `${row.visibilityTooltip}. Shift-click to show only this channel.`}
        side="right"
      >
        <button
          aria-label={row.visibilityLabel}
          aria-pressed={row.visible}
          className={clsx(
            'focus-ring grid h-8 w-8 shrink-0 place-items-center rounded transition-colors duration-150 ease-pro motion-reduce:transition-none hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11',
            row.visible ? 'text-secondary' : 'text-muted',
          )}
          data-channel-eye={row.id}
          onClick={(event) => onToggleVisible(event.shiftKey)}
          type="button"
          {...eyeStop}
        >
          <VisibilityIcon aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </Tooltip>
      <button
        aria-current={row.targeted ? 'true' : undefined}
        aria-label={row.selectLabel}
        className={clsx(
          'focus-ring flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded px-1 text-left text-[12px] transition-colors duration-150 ease-pro motion-reduce:transition-none [@media(pointer:coarse)]:min-h-11',
          row.targeted ? 'font-medium text-primary' : 'text-secondary hover:text-primary',
        )}
        onClick={onSelect}
        type="button"
        {...rowStop}
      >
        <span
          aria-hidden="true"
          className="grid h-6 w-6 shrink-0 place-items-center rounded bg-canvas"
          data-channel-thumb={row.id}
        >
          <span className="h-4 w-4 rounded-[4px]" style={{ backgroundImage: row.swatch }} />
        </span>
        <span className="min-w-0 flex-1 truncate">{row.label}</span>
        {row.shortcut ? <span className="numeric text-[11px] text-secondary">{row.shortcut}</span> : null}
      </button>
    </li>
  );
}
