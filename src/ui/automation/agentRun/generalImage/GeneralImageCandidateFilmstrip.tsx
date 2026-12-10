import { useEffect, useRef, useState } from 'react';
import type { GeneralImageCandidate } from '@/lib/automation/generalImage/types';
import { useCandidateImageUrl } from './useCandidateImageUrl';
import { GeneralImagePreviewImage } from './GeneralImagePreviewImage';
import { GENERAL_IMAGE_CANDIDATE_COPY as COPY } from './generalImageCandidateCopy';

function Thumbnail({ candidate, number, local, selected, disabled, onSelect }: Readonly<{ candidate: GeneralImageCandidate; number: number; local: boolean; selected: boolean; disabled: boolean; onSelect: () => void }>) {
  const url = useCandidateImageUrl(candidate.pixels);
  const label = local ? COPY.localOption(number, candidate.localVariant?.option) : COPY.option(number);
  return <button type="button" className={`focus-ring relative h-8 w-9 shrink-0 overflow-hidden rounded border-2 ${selected ? 'border-action-border' : 'border-border'}`} aria-label={label} title={label} aria-pressed={selected} disabled={disabled} onPointerEnter={onSelect} onFocus={onSelect} onClick={onSelect}>
    {url ? <img src={url} alt="" className="h-full w-full object-contain checkerboard" /> : null}
    <span className="absolute bottom-0 right-0 rounded-tl bg-panel px-1 text-[10px] text-primary">{String(number)}</span>
  </button>;
}

export function GeneralImageCandidateFilmstrip({ compact = false, local = false, candidates, selectedId, busy, onSelect }: Readonly<{
  compact?: boolean; local?: boolean; candidates: readonly GeneralImageCandidate[]; selectedId: string; busy: boolean; onSelect: (id: string) => void;
}>) {
  const strip = useRef<HTMLDivElement>(null);
  if (candidates.length < 2) return null;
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
    </div>
    {!compact ? <GeneralImageCandidateNotes /> : null}
  </div>;
}

/** A try's state as the run knows it now: its check is running, the check flagged something, or it passed. */
export type GeneralImageTryState = Readonly<{ state: 'checking' | 'flagged' | 'passed'; reason: string | null }>;

const TRY_STATE_TONE: Readonly<Record<GeneralImageTryState['state'], string>> = Object.freeze({
  checking: 'text-secondary', flagged: 'text-warn', passed: 'text-success',
});

/**
 * The tries a running request has made, from the first one: each thumbnail carries its true state, a flagged try its
 * short reason as a muted line, and an empty pulsing slot stands for the draft being made now. Choosing one shows it
 * on the photo; nothing here keeps or discards.
 */
export function GeneralImageTriesStrip({ candidates, states, drafting, selectedId, busy, onSelect, copy }: Readonly<{
  candidates: readonly GeneralImageCandidate[];
  states: ReadonlyMap<string, GeneralImageTryState>;
  drafting: boolean;
  selectedId: string | null;
  busy: boolean;
  onSelect: (id: string) => void;
  copy: Readonly<{ tries: string; drafting: string; state: Readonly<Record<GeneralImageTryState['state'], string>>; label: (number: number, state: string) => string }>;
}>) {
  if (candidates.length === 0 && !drafting) return null;
  const shown = candidates.find(candidate => candidate.id === selectedId) ?? candidates[candidates.length - 1] ?? null;
  const shownState = shown ? states.get(shown.id) : undefined;
  return <section data-general-image-tries="true" aria-label={copy.tries} className="grid gap-1">
    <div role="group" aria-label={copy.tries} className="flex items-end gap-1.5 overflow-x-auto pb-0.5">
      {candidates.map((candidate, index) => {
        const tryState = states.get(candidate.id) ?? { state: 'checking', reason: null } as const;
        const word = copy.state[tryState.state];
        return <div key={candidate.id} className="grid shrink-0 justify-items-center gap-0.5" data-general-image-try={tryState.state}>
          <TryThumbnail candidate={candidate} label={copy.label(index + 1, word)} selected={shown?.id === candidate.id} disabled={busy} onSelect={() => { if (!busy) onSelect(candidate.id); }} number={index + 1} />
          <span className={`text-[10px] leading-3 ${TRY_STATE_TONE[tryState.state]}`}>{word}</span>
        </div>;
      })}
      {drafting ? <div className="grid shrink-0 justify-items-center gap-0.5" data-general-image-try="drafting">
        <span aria-hidden="true" className="h-10 w-12 animate-pulse rounded border-2 border-dashed border-border bg-panel-raised" />
        <span className="text-[10px] leading-3 text-secondary">{copy.drafting}</span>
      </div> : null}
    </div>
    {shownState?.state === 'flagged' && shownState.reason ? <p data-general-image-try-reason="true" className="truncate text-[11px] leading-4 text-secondary" title={shownState.reason}>{shownState.reason}</p> : null}
  </section>;
}

function TryThumbnail({ candidate, number, label, selected, disabled, onSelect }: Readonly<{ candidate: GeneralImageCandidate; number: number; label: string; selected: boolean; disabled: boolean; onSelect: () => void }>) {
  return <button type="button" className={`focus-ring relative h-10 w-12 shrink-0 overflow-hidden rounded border-2 animate-fade-in ${selected ? 'border-action-border' : 'border-border'}`} aria-label={label} title={label} aria-pressed={selected} disabled={disabled} onClick={onSelect}>
    <GeneralImagePreviewImage pixels={candidate.pixels} assetId={candidate.id} role="candidate" className="h-full w-full checkerboard" alt="" />
    <span className="absolute bottom-0 right-0 rounded-tl bg-panel px-1 text-[10px] text-primary">{String(number)}</span>
  </button>;
}

const HINT_KEY = 'gimpshop.engine-options-hint-seen';

export function GeneralImageCandidateNotes() {
  const [hint] = useState(() => {
    try { return localStorage.getItem(HINT_KEY) !== 'true'; } catch { return true; }
  });
  useEffect(() => { try { localStorage.setItem(HINT_KEY, 'true'); } catch { /* The hint can repeat when device storage is unavailable. */ } }, []);
  return <div className="grid gap-1 text-[11px] leading-4 text-secondary">
    {hint ? <p>{COPY.keys}</p> : null}
  </div>;
}
