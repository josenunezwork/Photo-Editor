import type { KeyboardEvent, Ref } from 'react';

import { SearchInput } from '@/ui/primitives';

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
    // Stays mounted while hidden so the browser hook's ref and shortcuts keep a target; a short stack needs no search box.
    <div className="space-y-1 border-b border-border px-3 py-2" hidden={total < 6 && !value} title={EFFECT_WORKSPACE_COPY.orderHelp}>
      <SearchInput
        aria-describedby="inspector-effect-stack-results"
        inputRef={inputRef}
        label={EFFECT_WORKSPACE_COPY.searchLabel}
        onChange={onChange}
        onClear={() => onChange('')}
        onKeyDown={onKeyDown}
        placeholder={EFFECT_WORKSPACE_COPY.searchPlaceholder}
        value={value}
      />
      <p className={filtering ? 'text-[11px] leading-4 text-secondary' : 'sr-only'} id="inspector-effect-stack-results">{effectStackCountText(matching, total)}</p>
      <p aria-live="polite" className="sr-only" role="status">{activeAnnouncement}</p>
    </div>
  );
}
