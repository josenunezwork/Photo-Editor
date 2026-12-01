import { useEffect, useRef, useState } from 'react';
import type { GeneralImageCandidate } from '@/lib/automation/generalImage/types';
import { useCandidateImageUrl } from './useCandidateImageUrl';
import { GENERAL_IMAGE_CANDIDATE_COPY as COPY } from './generalImageCandidateCopy';
import { GeneralImagePaidHoldDisclosure, pendingPaidActionSummary } from './generalImagePaidDisclosure';

function Thumbnail({ candidate, number, local, selected, disabled, onSelect }: Readonly<{ candidate: GeneralImageCandidate; number: number; local: boolean; selected: boolean; disabled: boolean; onSelect: () => void }>) {
  const url = useCandidateImageUrl(candidate.pixels);
  const label = local ? COPY.localOption(number, candidate.localVariant?.option) : COPY.option(number);
  return <button type="button" className={`focus-ring relative h-8 w-9 shrink-0 overflow-hidden rounded border-2 ${selected ? 'border-action-border' : 'border-border'}`} aria-label={label} title={label} aria-pressed={selected} disabled={disabled} onPointerEnter={onSelect} onFocus={onSelect} onClick={onSelect}>
    {url ? <img src={url} alt="" className="h-full w-full object-contain checkerboard" /> : null}
    <span className="absolute bottom-0 right-0 rounded-tl bg-panel px-1 text-[10px] text-primary">{String(number)}</span>
  </button>;
}

export function GeneralImageCandidateFilmstrip({ compact = false, local = false, candidates, selectedId, busy, onSelect, onTryMore, cost, canTryMore }: Readonly<{
  compact?: boolean; local?: boolean; candidates: readonly GeneralImageCandidate[]; selectedId: string; busy: boolean; onSelect: (id: string) => void;
  onTryMore?: () => void; cost?: number | null; canTryMore?: boolean;
}>) {
  const strip = useRef<HTMLDivElement>(null);
  if (candidates.length === 0 || candidates.length < 2 && !onTryMore) return null;
  const tryMoreSummary = pendingPaidActionSummary({
    entry: 'try-more',
    allowImageServices: Boolean(cost && cost > 0),
    perImageMicros: cost,
  });
  return <div className={compact ? 'flex shrink-0 items-center' : 'grid gap-1'} data-general-image-filmstrip="true">
    <div ref={strip} role="group" aria-label={local ? COPY.drafts : COPY.filmstrip} className="flex items-center gap-1" onKeyDown={event => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const index = candidates.findIndex(candidate => candidate.id === selectedId);
      const next = event.key === 'ArrowLeft' ? (index + candidates.length - 1) % candidates.length : event.key === 'ArrowRight' ? (index + 1) % candidates.length : /^[1-4]$/.test(event.key) ? candidates.findIndex(candidate => (candidate.humanOptionNumber ?? candidates.indexOf(candidate) + 1) === Number(event.key)) : -1;
      if (next < 0 || next >= candidates.length) return;
      event.preventDefault(); event.stopPropagation();
      if (!busy) { onSelect(candidates[next]!.id); strip.current?.querySelectorAll('button')[next]?.focus(); }
    }}>
      {candidates.map((candidate, index) => <Thumbnail key={candidate.id} candidate={candidate} local={local} number={candidate.humanOptionNumber ?? index + 1} selected={selectedId === candidate.id} disabled={busy} onSelect={() => { if (!busy) onSelect(candidate.id); }} />)}
      {onTryMore ? <button type="button" className="focus-ring h-8 whitespace-nowrap rounded px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-50" title={tryMoreSummary ?? undefined} disabled={busy || !canTryMore} onClick={onTryMore}>{COPY.tryMore}</button> : null}
      {compact && onTryMore && tryMoreSummary ? <GeneralImagePaidHoldDisclosure entry="try-more" summary={tryMoreSummary} inline /> : null}
    </div>
    {!compact && onTryMore && tryMoreSummary ? <GeneralImagePaidHoldDisclosure entry="try-more" summary={tryMoreSummary} /> : null}
    {!compact ? <GeneralImageCandidateNotes cost={onTryMore ? cost : undefined} /> : null}
  </div>;
}

const HINT_KEY = 'gimpshop.engine-options-hint-seen';

export function GeneralImageCandidateNotes({ cost }: Readonly<{ cost?: number | null }>) {
  const [hint] = useState(() => {
    try { return localStorage.getItem(HINT_KEY) !== 'true'; } catch { return true; }
  });
  useEffect(() => { try { localStorage.setItem(HINT_KEY, 'true'); } catch { /* The hint can repeat when device storage is unavailable. */ } }, []);
  return <div className="grid gap-1 text-[11px] leading-4 text-secondary">
    {hint ? <p>{COPY.keys}</p> : null}
    {cost !== undefined ? <p>{cost ? COPY.cost(cost) : COPY.unknownCost}</p> : null}
  </div>;
}
