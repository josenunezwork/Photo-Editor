import type { RefObject } from 'react';
import { LEVELS_INLINE_COPY } from './toneWidgetsCopy';

export function LevelsReviewLauncher({ active, sectionRef }: { active: boolean; sectionRef: RefObject<HTMLElement | null> }) {
  return <button className="btn btn-quiet focus-ring mo-press min-h-9 w-full rounded border border-transparent bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
    disabled={!active} onClick={event => {
      const field = sectionRef.current?.querySelector<HTMLInputElement>('[data-levels-fields] input');
      if (!field) return;
      event.currentTarget.closest('details')?.removeAttribute('open');
      field.focus();
      field.select();
    }} type="button">{LEVELS_INLINE_COPY.edit}</button>;
}
