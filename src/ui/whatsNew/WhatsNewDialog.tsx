import { useEffect, useRef, useState, type CSSProperties } from 'react';

import { ArrowRight } from 'lucide-react';

import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { START_SECTION_COPY } from '@/ui/hub/startSectionCopy';
import { WHATS_NEW_COPY as COPY } from '@/ui/layout/menuBar/whatsNewCopy';
import { Dialog } from '@/ui/primitives';
import { BUTTON_GHOST } from '@/ui/primitives/buttonStyles';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { whatsNewTry } from './tryWhatsNew';
import { whatsNewGroups } from './whatsNewTable';

type WhatsNewRow = ReturnType<typeof whatsNewGroups>[number]['rows'][number];

/** A drawing that plays once when it comes into view, and again when the pointer or the keyboard comes to its card. */
function Picture({ picture: Drawing, plays }: { picture: WhatsNewRow['picture']; plays: number }) {
  const [isSeen, setSeen] = useState(false);
  const seat = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!seat.current) return;
    const watch = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) { setSeen(true); watch.disconnect(); } }, { threshold: 0.7 });
    watch.observe(seat.current);
    return () => watch.disconnect();
  }, []);
  return (
    <span aria-hidden="true" className="block overflow-hidden rounded-floating bg-[var(--whats-new-ground)] text-secondary" ref={seat}
      style={{ '--whats-new-ground': 'var(--bg-inset-on-raised)' } as CSSProperties}>
      {/* A new key plays it from the start. */}
      <svg className="whats-new-picture block h-auto w-full" data-play={isSeen ? 'play' : 'wait'} fill="none" focusable="false" key={plays} stroke="currentColor"
        strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.05} viewBox="0 0 176 104"><Drawing /></svg>
    </span>
  );
}

function WhatsNewCard({ disabled, onTry, row }: { disabled: boolean; onTry: () => void; row: WhatsNewRow }) {
  const [plays, setPlays] = useState(0);
  const play = () => setPlays((count) => count + 1);
  return (
    <li className="flex min-w-0 flex-col" onFocus={(event) => { if (event.target.matches(':focus-visible')) play(); }} onPointerEnter={play}>
      <Picture picture={row.picture} plays={plays} />
      <h4 className="mt-3 text-[14px] font-semibold leading-5 text-primary">{row.title}</h4>
      <p className="mt-0.5 text-[12px] leading-[18px] text-secondary [text-wrap:pretty]">{row.sentence}</p>
      <div className="-ml-3 mt-auto pt-1">
        <button aria-label={COPY.tryLabel(row.title)} className={BUTTON_GHOST} data-whats-new-try={row.id} disabled={disabled} onClick={onTry} type="button">
          {COPY.tryIt}<ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      </div>
    </li>
  );
}

/** What the app can do since the last updates. Try It closes it and opens the thing itself, on the open photo or on a sample. */
export function WhatsNewDialog({ onOpenChange, open }: { onOpenChange: (open: boolean) => void; open: boolean }) {
  const actions = useCanvasActions();
  /** The first heading: the page starts at its top, and the arrow keys scroll it. */
  const topRef = useRef<HTMLHeadingElement>(null);
  /** The row chosen with Try It; it runs once this dialog has left the page, so that what it opens is not under it. */
  const chosen = useRef<WhatsNewRow | null>(null);
  const [groups] = useState(whatsNewGroups);

  const runChosen = () => {
    const row = chosen.current;
    chosen.current = null;
    if (row && actions) void row.tryIt(whatsNewTry(actions)).catch(() => actions.showToast(START_SECTION_COPY.sampleFailure, 'error'));
  };

  return (
    <Dialog
      bindContent={(surface) => { if (!surface && chosen.current) window.setTimeout(runChosen, 0); }}
      initialFocusRef={topRef}
      onOpenChange={onOpenChange}
      open={open}
      returnFocusTarget={() => (chosen.current ? document.getElementById('canvas-workspace') : null)}
      scrollHint
      surfaceWidthClass="w-[min(900px,calc(100vw-24px))]"
      title={COPY.title}
    >
      <div className="grid grid-cols-1 gap-x-6 gap-y-7 pb-2 sm:grid-cols-3">
        {groups.map(({ name, rows }, index) => {
          const wide = Math.min(3, rows.length);
          return (
            <section aria-label={name} className={['', 'sm:col-span-1', 'sm:col-span-2', 'sm:col-span-3'][wide]} key={name}>
              <h3 className={`mb-2.5 outline-none ${DIALOG_SECTION_LABEL_CLASS}`} ref={index === 0 ? topRef : undefined} tabIndex={index === 0 ? -1 : undefined}>{name}</h3>
              <ul className={`grid grid-cols-1 gap-x-6 gap-y-6 ${['', '', 'sm:grid-cols-2', 'sm:grid-cols-3'][wide]!}`}>
                {rows.map((row) => <WhatsNewCard disabled={!actions} key={row.id} onTry={() => { chosen.current = row; onOpenChange(false); }} row={row} />)}
              </ul>
            </section>
          );
        })}
      </div>
    </Dialog>
  );
}
