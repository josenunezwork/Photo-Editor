import { useRef } from 'react';
import type { GeneralImageCandidate } from '@/lib/automation/generalImage/types';
import { useCandidateImageUrl } from './useCandidateImageUrl';
import { GENERAL_IMAGE_CANDIDATE_COPY as COPY } from './generalImageCandidateCopy';

function Thumbnail({ candidate, number, selected, disabled, onSelect }: Readonly<{ candidate: GeneralImageCandidate; number: number; selected: boolean; disabled: boolean; onSelect: () => void }>) {
  const url = useCandidateImageUrl(candidate.pixels);
  return <button type="button" className={`focus-ring relative h-14 w-16 shrink-0 overflow-hidden rounded border-2 ${selected ? 'border-action-border' : 'border-border'}`} aria-label={COPY.option(number)} aria-pressed={selected} disabled={disabled} onPointerEnter={onSelect} onFocus={onSelect} onClick={onSelect}>
    {url ? <img src={url} alt="" className="h-full w-full object-contain checkerboard" /> : null}
    <span className="absolute bottom-0 right-0 rounded-tl bg-panel px-1 text-[10px] text-primary">{String(number)}</span>
  </button>;
}

export function GeneralImageCandidateFilmstrip({ candidates, selectedId, busy, onSelect, onTryMore, cost, canTryMore }: Readonly<{
  candidates: readonly GeneralImageCandidate[]; selectedId: string; busy: boolean; onSelect: (id: string) => void;
  onTryMore?: () => void; cost?: number | null; canTryMore: boolean;
}>) {
  const strip = useRef<HTMLDivElement>(null);
  if (candidates.length === 0 || candidates.length < 2 && !onTryMore) return null;
  return <div className="grid gap-1 border-t border-border pt-2" data-general-image-filmstrip="true">
    <div ref={strip} role="group" aria-label={COPY.filmstrip} className="flex items-center gap-2" onKeyDown={event => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const index = candidates.findIndex(candidate => candidate.id === selectedId);
      const next = event.key === 'ArrowLeft' ? (index + candidates.length - 1) % candidates.length : event.key === 'ArrowRight' ? (index + 1) % candidates.length : /^[1-3]$/.test(event.key) ? Number(event.key) - 1 : -1;
      if (next < 0 || next >= candidates.length) return;
      event.preventDefault(); event.stopPropagation();
      if (!busy) { onSelect(candidates[next]!.id); strip.current?.querySelectorAll('button')[next]?.focus(); }
    }}>
      {candidates.map((candidate, index) => <Thumbnail key={candidate.id} candidate={candidate} number={index + 1} selected={selectedId === candidate.id} disabled={busy} onSelect={() => { if (!busy) onSelect(candidate.id); }} />)}
      {onTryMore ? <button type="button" className="focus-ring min-h-11 rounded px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-50" disabled={busy || !canTryMore} onClick={onTryMore}>{COPY.tryMore}</button> : null}
    </div>
    <p className="text-[11px] text-secondary">{COPY.keys}</p>
    {onTryMore ? <p className="max-w-sm text-[11px] text-secondary">{cost ? COPY.cost(cost) : COPY.unknownCost}</p> : null}
  </div>;
}
