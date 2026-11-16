import type { RefObject } from 'react';
import { LEVELS_INLINE_COPY } from './toneWidgetsCopy';

export function LevelsReviewLauncher({ active, sectionRef }: { active: boolean; sectionRef: RefObject<HTMLElement | null> }) {
  return <button className="focus-ring min-h-9 w-full rounded border border-control bg-input px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-50"
    disabled={!active} onClick={event => {
      const field = sectionRef.current?.querySelector<HTMLInputElement>('[data-levels-fields] input');
      if (!field) return;
      event.currentTarget.closest('details')?.removeAttribute('open');
      field.focus();
      field.select();
    }} type="button">{LEVELS_INLINE_COPY.edit}</button>;
}
