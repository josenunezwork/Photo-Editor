import type { KeyboardEvent, Ref } from 'react';

import { Search, X } from 'lucide-react';

import { EFFECT_WORKSPACE_COPY, effectStackCountText } from './effectWorkspaceCopy';

interface EffectStackSearchProps {
  readonly activeAnnouncement: string;
  readonly inputRef: Ref<HTMLInputElement>;
  readonly matching: number;
  readonly onChange: (value: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  readonly total: number;
  readonly value: string;
}

export function EffectStackSearch({ activeAnnouncement, inputRef, matching, onChange, onKeyDown, total, value }: EffectStackSearchProps) {
  // The count only means something while a search filters the stack; idle, it stays the search box's description.
  const filtering = value.trim() !== '';
  return (
    <div className="space-y-1 border-b border-border px-3 py-2">
      <label className="focus-ring-within flex h-7 items-center gap-2 rounded border border-control bg-input px-2 text-secondary [@media(pointer:coarse)]:h-11">
        <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
        <input
          aria-describedby="inspector-effect-stack-results"
          aria-label={EFFECT_WORKSPACE_COPY.searchLabel}
          className="h-full min-w-0 flex-1 rounded bg-transparent text-[12px] text-primary outline-none placeholder:text-muted"
          onChange={(event) => onChange(event.currentTarget.value)}
          onKeyDown={onKeyDown}
          placeholder={EFFECT_WORKSPACE_COPY.searchPlaceholder}
          ref={inputRef}
          type="search"
          value={value}
        />
        <button
          aria-disabled={!value}
          aria-label={EFFECT_WORKSPACE_COPY.clearSearch}
          className="focus-ring grid h-6 w-6 shrink-0 place-items-center rounded text-muted hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          onClick={() => { if (value) onChange(''); }}
          type="button"
        ><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
      </label>
      <p className={filtering ? 'text-[10px] leading-4 text-secondary' : 'sr-only'} id="inspector-effect-stack-results">{effectStackCountText(matching, total)}</p>
      <p aria-live="polite" className="sr-only" role="status">{activeAnnouncement}</p>
      <p className="text-[10px] leading-4 text-muted">{EFFECT_WORKSPACE_COPY.orderHelp}</p>
    </div>
  );
}
