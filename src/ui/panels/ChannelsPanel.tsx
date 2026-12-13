import { memo } from 'react';

import { clsx } from 'clsx';
import { Eye, EyeOff, Info } from 'lucide-react';

import { channelRows, channelTargetSummary, type ChannelRow } from '@/lib/shell/channelsMeta';
import { useEditorStore } from '@/state/editorStore';
import { Tooltip } from '@/ui/primitives';

import { CHANNEL_RESTRICTION_BOUNDARIES, CHANNEL_RESTRICTION_SCOPE } from './channelRestrictionCopy';
import { CHANNELS_NO_DOCUMENT_BODY } from './channelsPanelCopy';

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

  // With no document the rows had every control disabled and said nothing about why, while a
  // disabled button cannot raise its tooltip either — so the only per-row explanations that
  // existed were unreachable exactly when they were needed. Swap the surface for the sentence,
  // the way Scopes and Navigator do; that also takes five inert controls out of the tab order.
  if (!hasDocument) {
    return (
      <div className="flex flex-col gap-2 p-2">
        <p className="flex h-28 w-full items-center justify-center px-3 text-center text-[11px] text-muted">
          {CHANNELS_NO_DOCUMENT_BODY}
        </p>
      </div>
    );
  }

  const rows = channelRows(channelView, channelTarget);
  const summary = channelTargetSummary(channelTarget);

  return (
    <div className="flex flex-col gap-2 p-2">
      <ul className="flex flex-col gap-1" role="list">
        {rows.map((row) => (
          <ChannelRowItem
            key={row.id}
            onSelect={() => selectChannelRow(row.id)}
            onToggleVisible={() => {
              if (row.id === 'composite') {
                // Visibility only. The eyeball says 'Show every channel' and must do exactly that:
                // resetting the paint target here would cancel the restriction the row click set,
                // which is the one workflow the two separate fields exist for.
                showAllChannelsVisible();
                return;
              }

              setChannelVisible(row.id, !row.visible);
            }}
            row={row}
          />
        ))}
      </ul>

      {/*
        Both halves of the restriction, not just the flattering one. The panel used to say only
        that a mask stroke is exempt, which reads as "everything else obeys the target" — and six
        raster tools do not, because the channel write mask lives on the paint-coverage shader
        alone. The names come from the registry so the sentence cannot drift away from the code.
      */}
      <div className="flex items-start gap-1 text-[11px] text-muted">
        <p className="flex-1">{summary}</p>
        <Tooltip
          content={(
            <div className="flex max-w-[260px] flex-col gap-1.5">
              <p>{CHANNEL_RESTRICTION_SCOPE}</p>
              <p>{CHANNEL_RESTRICTION_BOUNDARIES}</p>
            </div>
          )}
          side="top"
        >
          <button
            aria-label="What the channel restriction covers"
            className="focus-ring grid h-5 w-5 shrink-0 place-items-center rounded text-secondary hover:bg-hover"
            type="button"
          >
            <Info aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </Tooltip>
      </div>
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
  onSelect,
  onToggleVisible,
  row,
}: {
  onSelect: () => void;
  onToggleVisible: () => void;
  row: ChannelRow;
}) {
  const VisibilityIcon = row.visible ? Eye : EyeOff;

  return (
    <li className="flex items-center gap-1">
      <Tooltip content={row.visibilityTooltip} side="right">
        <button
          aria-label={row.visibilityLabel}
          aria-pressed={row.visible}
          className="focus-ring grid h-7 w-7 shrink-0 place-items-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:bg-hover [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          onClick={onToggleVisible}
          type="button"
        >
          <VisibilityIcon aria-hidden="true" className="h-4 w-4" />
        </button>
      </Tooltip>
      <button
        aria-current={row.targeted ? 'true' : undefined}
        aria-label={row.selectLabel}
        className={clsx(
          'focus-ring flex min-h-9 flex-1 items-center gap-2 rounded border px-2 text-left text-[12px] transition-colors duration-150 ease-pro [@media(pointer:coarse)]:min-h-11',
          row.targeted
            ? 'border-accent bg-panel-raised text-primary'
            : 'border-transparent text-secondary hover:bg-hover',
        )}
        onClick={onSelect}
        type="button"
      >
        <span
          aria-hidden="true"
          className="h-4 w-4 shrink-0 rounded-sm border border-border"
          style={{ backgroundImage: row.swatch }}
        />
        <span className="flex-1 truncate">{row.label}</span>
        {row.shortcut ? <span className="numeric text-[11px] text-secondary">{row.shortcut}</span> : null}
      </button>
    </li>
  );
}
