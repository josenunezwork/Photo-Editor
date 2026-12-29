import { BusyMark } from '@/ui/primitives/BusyMark';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from './askCopy';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { FIRST_THREE_COPY as COPY } from './pickFirstThree';
import type { AskSetSampleView, AskSetTileView } from './askSetTypes';

type Three = NonNullable<AskSetSampleView['three']>;

const PICTURE = 'relative block h-[clamp(72px,12vh,140px)] w-full overflow-hidden rounded bg-panel-raised';
const TAG = 'pointer-events-none absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-medium text-white';

/** The photos the wish is tried on before the rest, each beside how it was. It stands in the set's own review, in place of the cards. */
export function AskSetFirstThree({ tiles, three, disabled, onToggleSkip, onInspect }: {
  readonly tiles: readonly AskSetTileView[];
  readonly three: Three;
  readonly disabled: boolean;
  readonly onToggleSkip: (tileId: string) => void;
  readonly onInspect: (tileId: string) => void;
}) {
  return <ol data-ask-first-three="true" className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))' }}>
    {tiles.map(tile => {
      const why = three.photos.find(({ id }) => id === tile.projectRefId), making = tile.status === 'preparing' || tile.busyAction === 'fixing';
      const shown = tile.skipped ? tile.beforeUrl : tile.afterUrl;
      return <li key={tile.id} data-ask-first-three-photo={tile.ordinal} className="grid min-w-0 gap-1.5">
        <div className="flex min-w-0 items-baseline gap-2 text-[12px] leading-4">
          <span className="shrink-0 font-semibold tabular-nums text-primary">#{tile.ordinal}</span>
          <span className="min-w-0 flex-1 truncate text-secondary" title={tile.name}><span className="text-primary">{tile.name}</span>{why ? ` · ${COPY.why(why)}` : ''}</span>
          <button type="button" className={`${ASK_QUIET_ACTION_CLASS} shrink-0`} aria-pressed={tile.skipped} aria-label={(tile.skipped ? COPY.putInName : COPY.leaveOutName)(tile.name)}
            disabled={disabled || making} onClick={() => onToggleSkip(tile.id)}>{tile.skipped ? COPY.putIn : COPY.leaveOut}</button>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <span className={PICTURE}>
            {tile.beforeUrl ? <img src={tile.beforeUrl} alt="" decoding="async" className="h-full w-full object-contain" /> : null}
            <span className={TAG}>{COPY.before}</span>
          </span>
          <button type="button" className={`${PICTURE} focus-ring cursor-zoom-in disabled:cursor-default`} aria-label={COPY.look(tile.name)} disabled={disabled || making || !tile.beforeUrl} onClick={() => onInspect(tile.id)}>
            {making ? <span className="grid h-full place-items-center text-[12px] text-secondary"><span className="flex items-center gap-1.5"><BusyMark size={14} />{COPY.making}</span></span>
              : shown ? <img src={shown} alt="" decoding="async" className="h-full w-full object-contain" />
                : <span className="grid h-full place-items-center px-3 pt-5 text-center text-[12px] leading-4 text-secondary">{tile.note}</span>}
            {making ? null : <span className={TAG}>{tile.skipped ? COPY.out : tile.noChange ? COPY.same : COPY.after}</span>}
          </button>
        </div>
        {shown && !making && !tile.skipped && tile.subjectReview ? <p className="text-[11px] leading-4 text-secondary">{tile.note}</p> : null}
      </li>;
    })}
  </ol>;
}

export function AskSetFirstThreeActions({ rest, ready, onGoOn, onChangeWish, onStop }: {
  readonly rest: number;
  readonly ready: boolean;
  readonly onGoOn: () => void;
  readonly onChangeWish: () => void;
  readonly onStop: () => void;
}) {
  return <div data-ask-first-three-actions="true" className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border bg-panel px-3 py-2">
    <button type="button" className={`${ASK_CONTROL_CLASS} mr-auto`} onClick={onStop}>{COPY.stop}</button>
    <button type="button" className={ASK_CONTROL_CLASS} onClick={onChangeWish}>{COPY.change}</button>
    <button type="button" data-ask-first-three-go="true" className={ASK_PRIMARY_CLASS} title={ready ? COPY.goOnMeaning(rest) : undefined}
      onKeyDown={event => { if (event.repeat) event.preventDefault(); }} {...busyRefusal(!ready, onGoOn, COPY.waits)}>{COPY.goOn}</button>
  </div>;
}
