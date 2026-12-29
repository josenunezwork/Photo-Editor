import { useMemo, useState } from 'react';
import { CircleAlert, ImageIcon } from 'lucide-react';

import type { DestinationDelivery, PhotoDelivery } from '@/lib/library/deliverables/deliveryState';
import type { PreflightCheck } from '@/lib/library/deliverables/preflight';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import { exactTimeTitle, whenFragment } from '@/lib/shell/timeFormat';
import { BUTTON_GHOST, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { DELIVERABLES_COPY as COPY, recipeSummary } from '@/ui/projects/destinations/deliverablesCopy';

const PAGE = 100;
type Tab = 'waiting' | 'held' | 'current' | 'left-out';
const tabOf = ({ state }: PhotoDelivery): Tab => state === 'changed' || state === 'never' ? 'waiting' : state;

export function CheckLines({ lines, onShow }: { lines: readonly { key: string; text: string; photoIds: readonly string[]; warn: boolean }[]; onShow: (ids: ReadonlySet<string>) => void }) {
  return <ul className="mt-1 space-y-0.5">
    {lines.map(line => <li key={line.key} data-delivery-check={line.key} className="flex min-h-7 items-center gap-2 text-[12px] leading-4 text-secondary">
      <span aria-hidden="true" className={'h-1.5 w-1.5 shrink-0 rounded-full ' + (line.warn ? 'bg-warn' : 'bg-control-track')} />
      <span className="min-w-0 flex-1">{line.text}</span>
      <button type="button" className={BUTTON_GHOST} aria-label={COPY.checks.showName(line.text)} onClick={() => onShow(new Set(line.photoIds))}>{COPY.checks.show}</button>
    </li>)}
  </ul>;
}

export function DestinationPane({ delivery, checks, clash, checking, skipSmall, onSkipSmall, again, onAgain, selectedIds, onChoose, onShow, onEdit }: {
  delivery: DestinationDelivery;
  checks: readonly PreflightCheck[];
  clash: { readonly count: number; readonly name: string; readonly photoIds: readonly string[] } | null;
  checking: boolean;
  skipSmall: boolean;
  onSkipSmall: (skip: boolean) => void;
  again: boolean;
  onAgain: (again: boolean) => void;
  selectedIds: ReadonlySet<string>;
  onChoose: (photoIds: readonly string[], choice: 'leave-out' | 'include' | null) => void;
  onShow: (ids: ReadonlySet<string>) => void;
  onEdit: () => void;
}) {
  const { destination, photos, counts } = delivery;
  const waitingCount = counts.changed + counts.never;
  const [chosenTab, setTab] = useState<Tab | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const tab = chosenTab && (chosenTab !== 'held' || counts.held > 0) ? chosenTab : waitingCount > 0 ? 'waiting' : counts.held > 0 ? 'held' : 'current';
  const inTab = useMemo(() => photos.filter(photo => tabOf(photo) === tab), [photos, tab]);
  const now = Date.now();
  const when = (at: number) => whenFragment(formatRecentRelativeTime(at, now));
  const { recipe } = destination;
  const capKb = recipe.format !== 'png' ? recipe.maxFileKb : null;
  const overCapIds = useMemo(() => photos.filter(photo => photo.state === 'current' && photo.last?.overCap).map(photo => photo.ref.id), [photos]);
  const lines = [
    ...checks.map(check => ({ key: check.id, text: COPY.checks.line(check.id, check.photoIds.length, recipe), photoIds: check.photoIds, warn: check.blocks || check.id === 'edge-band' })),
    ...(clash ? [{ key: 'clash', text: COPY.checks.clash(clash.count, clash.name), photoIds: clash.photoIds, warn: false }] : []),
  ];
  const selected = tab === 'left-out' ? [] : inTab.filter(photo => selectedIds.has(photo.ref.id)).map(photo => photo.ref.id);
  const small = checks.some(check => check.id === 'small');
  return <div className="flex h-full min-h-0 flex-col" data-destination-pane={destination.id}>
    <header className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-[15px] font-semibold leading-5 text-primary">{destination.name}</h3>
        <p className="text-[12px] leading-5 text-secondary">{recipeSummary(recipe)}</p>
        <p className="text-[12px] leading-5 text-muted" title={exactTimeTitle(delivery.lastAt)}>
          {delivery.lastAt === null ? COPY.neverExported : COPY.lastExport(when(delivery.lastAt))}{delivery.settingsOnly > 0 ? `. ${COPY.settingsChanged(delivery.settingsOnly)}` : ''}</p>
      </div>
      <button type="button" className={BUTTON_SECONDARY} onClick={onEdit}>{COPY.edit}</button>
    </header>
    {waitingCount > 0 || again ? <section className="mt-3 rounded-panel bg-control-fill px-3 py-2" data-delivery-checks="true">
      <h4 className="text-[12px] font-medium text-primary">{checking ? COPY.checks.reading : lines.length > 0 ? COPY.checks.heading : COPY.checks.clear}</h4>
      {lines.length > 0 ? <CheckLines lines={lines} onShow={onShow} /> : null}
      {small || skipSmall ? <Checkbox label={COPY.checks.skip} checked={skipSmall} onChange={event => onSkipSmall(event.target.checked)} /> : null}
    </section> : null}
    {overCapIds.length > 0 && capKb !== null ? <section className="mt-2 flex items-center gap-2 rounded-panel bg-warn-surface px-3 py-1.5 text-[12px] text-primary" data-delivery-over-cap={overCapIds.length}>
      <CircleAlert aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-warn" />
      <span className="min-w-0 flex-1">{COPY.overCapLine(overCapIds.length, capKb)}</span>
      <button type="button" className={BUTTON_GHOST} aria-label={COPY.checks.showName(COPY.overCapLine(overCapIds.length, capKb))} onClick={() => onShow(new Set(overCapIds))}>{COPY.checks.show}</button>
    </section> : null}
    {counts.current > 0 ? <div className="mt-2"><Checkbox label={COPY.run.again(counts.current)} checked={again} onChange={event => onAgain(event.target.checked)} /></div> : null}
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <ToggleGroup label={COPY.states.label} value={tab} onValueChange={value => { setTab(value as Tab); setLimit(PAGE); }}
        items={([['waiting', waitingCount], ...(counts.held > 0 ? [['held', counts.held] as const] : []), ['current', counts.current], ['left-out', counts['left-out']]] as const)
          .map(([value, count]) => ({ value, label: `${COPY.states[value]} ${count.toLocaleString('en-US')}` }))} />
      <span className="flex-1" />
      {selected.length > 0 ? <button type="button" className={BUTTON_GHOST} onClick={() => onChoose(selected, 'leave-out')}>{COPY.leaveOutSelected(selected.length)}</button> : null}
      {inTab.length > 0 ? <button type="button" className={BUTTON_GHOST} onClick={() => onShow(new Set(inTab.map(photo => photo.ref.id)))}>{COPY.showInGrid}</button> : null}
    </div>
    {inTab.length === 0 ? <p className="py-6 text-center text-[12px] text-secondary">{COPY.states.empty[tab]}</p>
      : <div className="mt-1.5 min-h-0 flex-1 overflow-y-auto"><ul aria-label={COPY.states[tab]}>
        {inTab.slice(0, limit).map(photo => <li key={photo.ref.id} data-delivery-photo={photo.ref.id}
          className="flex h-11 items-center gap-3 border-t border-hairline text-[12px] first:border-t-0">
          <span className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded bg-control-fill text-muted">
            <LibraryThumbnailImage value={photo.ref.thumbnail} className="h-full w-full object-cover" fallback={<ImageIcon aria-hidden="true" className="h-3.5 w-3.5" />} /></span>
          <span className="min-w-0 flex-1 truncate text-primary" title={photo.ref.title}>{photo.ref.title}</span>
          <span className="min-w-0 shrink truncate text-secondary" title={exactTimeTitle(photo.last?.at)}>
            {photo.original ? `${COPY.original} · ` : ''}{COPY.photo(photo, photo.last ? when(photo.last.at) : null)}
            {photo.state === 'current' && photo.last?.overCap && capKb !== null ? ` · ${COPY.overCapBadge(capKb)}` : ''}</span>
          {/* Left out of the project: that choice is changed where it was made, not for one destination. */}
          {photo.why === 'project' ? null : tab === 'left-out'
            ? <button type="button" className={BUTTON_GHOST} aria-label={COPY.includeName(photo.ref.title)}
              onClick={() => onChoose([photo.ref.id], photo.ref.flag === 'reject' ? 'include' : null)}>{COPY.include}</button>
            : <button type="button" className={BUTTON_GHOST} aria-label={COPY.leaveOutName(photo.ref.title)} onClick={() => onChoose([photo.ref.id], 'leave-out')}>{COPY.leaveOut}</button>}
        </li>)}
      </ul>
      {inTab.length > limit ? <button type="button" className={BUTTON_GHOST} onClick={() => setLimit(value => value + PAGE)}>{COPY.showMore(Math.min(PAGE, inTab.length - limit))}</button> : null}</div>}
  </div>;
}
