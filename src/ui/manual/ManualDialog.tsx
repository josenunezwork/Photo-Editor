import { useDeferredValue, useEffect, useRef, useState } from 'react';

import { Dialog, SearchInput } from '@/ui/primitives';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { MANUAL_GROUPS, MANUAL_PAGES } from './manualPages';
import { ManualText } from './ManualText';

const COPY = { title: 'Manual', pages: 'Pages', find: 'Find in the manual', none: 'No page has these words.' } as const;

/** Help > Manual: the pages of `docs/manual/`, read inside the app. Nothing is loaded from an address. */
export function ManualDialog({ onOpenChange, open }: { onOpenChange: (open: boolean) => void; open: boolean }) {
  const [place, setPlace] = useState<{ readonly page: string; readonly heading: string | null }>({ page: MANUAL_PAGES[0]?.id ?? '', heading: null });
  const [find, setFind] = useState('');
  const wanted = useDeferredValue(find).trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const findRef = useRef<HTMLInputElement>(null), textRef = useRef<HTMLDivElement>(null);
  const page = MANUAL_PAGES.find(({ id }) => id === place.page);
  const groups = MANUAL_GROUPS.map((group) => ({ ...group, pages: group.pages.filter(({ about, text, title }) => {
    const all = `${title} ${about} ${text}`.toLowerCase();
    return wanted.every((word) => all.includes(word));
  }) })).filter(({ pages }) => pages.length > 0);

  useEffect(() => {
    const text = textRef.current, heading = place.heading && text ? text.querySelector<HTMLElement>(`[data-manual-heading="${CSS.escape(place.heading)}"]`) : null;
    if (heading) { heading.scrollIntoView({ block: 'start' }); heading.focus({ preventScroll: true }); } else if (text) text.scrollTop = 0;
  }, [place]);

  return (
    <Dialog initialFocusRef={findRef} onOpenChange={onOpenChange} open={open} surfaceWidthClass="w-[min(980px,calc(100vw-24px))]" title={COPY.title}>
      <div className="flex h-[min(640px,calc(100vh-180px))] min-h-0 flex-col gap-4 sm:flex-row sm:gap-6">
        <div className="flex max-h-[35%] min-h-0 shrink-0 flex-col sm:max-h-none sm:w-60">
          <SearchInput className="shrink-0" clearLabel="Clear" inputRef={findRef} label={COPY.find} onChange={setFind} onClear={() => setFind('')} placeholder={COPY.find} value={find} />
          <nav aria-label={COPY.pages} className="mt-3 min-h-0 flex-1 space-y-4 overflow-y-auto pb-1">
            {groups.map((group) => (
              <section aria-label={group.title} key={group.title}>
                <h3 className={`mb-1 px-2 ${DIALOG_SECTION_LABEL_CLASS}`}>{group.title}</h3>
                {group.pages.map(({ about, id, title }) => (
                  <button aria-current={id === place.page ? 'page' : undefined} className={`focus-ring block w-full rounded px-2 py-1 text-left text-[13px] leading-5 hover:bg-hover hover:text-primary ${id === place.page ? 'bg-hover font-medium text-primary' : 'text-secondary'}`}
                    key={id} onClick={() => setPlace({ page: id, heading: null })} title={about} type="button">{title}</button>
                ))}
              </section>
            ))}
            {groups.length === 0 ? <p className="px-2 text-[13px] text-secondary" role="status">{COPY.none}</p> : null}
          </nav>
        </div>
        <div aria-label={page?.title} className="focus-ring min-h-0 min-w-0 flex-1 overflow-y-auto pb-6 pr-3 text-[13px] leading-[21px] text-secondary" ref={textRef} role="region" tabIndex={0}>
          {page ? <ManualText onPage={(id, heading) => { if (MANUAL_PAGES.some((one) => one.id === id)) setPlace({ page: id, heading }); }} page={page.id} text={page.text} /> : null}
        </div>
      </div>
    </Dialog>
  );
}
