import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { supportsFileSystemAccess } from '@/lib/platform/fsAccess';
import { getOpeningWait } from '@/lib/platform/openingWait';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { useOpeningWait } from '@/ui/primitives/useOpeningWait';

import { dropWaitsItsTurn } from './hooks/openingTurn';
import { OPENING_WAIT_COPY as COPY } from './openingWaitCopy';

/** What the document fence lets through while a photo opens: a press on the card, the Escape that answers it, and the next drop. */
export function reachesOpeningWaitCard(event: Event): boolean {
  if (dropWaitsItsTurn(event)) return true;
  if (getOpeningWait() === null) return false;
  if (event instanceof KeyboardEvent && event.key === 'Escape') return true;
  return event.target instanceof Element && event.target.closest('[data-opening-wait]') !== null;
}

/**
 * What a slow opening waits for, and the way out. It hangs from the body, because the whole app frame is inert while a
 * document changes, and lies over dialogs, since one may have started the opening. The live region is always mounted, so its first words are read.
 */
export function OpeningWaitCard() {
  const wait = useOpeningWait();
  const problem = wait?.problem ?? null;
  const cardRef = useRef<HTMLDivElement>(null);
  const waitRef = useRef(wait);
  useEffect(() => { waitRef.current = wait; });
  const shown = wait !== null;
  const asksPerson = problem !== null;

  useEffect(() => {
    if (!shown) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || !waitRef.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      waitRef.current.answer('cancel');
    };
    return addCanvasKeyListener(window, 'keydown', onKeyDown, {
      capture: true, runsBehindHub: 'cancels an opening, which the start screen can begin too',
    });
  }, [shown]);

  // A question takes the keyboard and gives it back; a plain wait leaves it where the person has it.
  useEffect(() => {
    if (!asksPerson) return undefined;
    const before = document.activeElement;
    cardRef.current?.querySelector<HTMLElement>('[data-opening-again]')?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected && (document.activeElement === null || document.activeElement === document.body)) before.focus();
    };
  }, [asksPerson]);

  const text = wait ? problem ? COPY.problem(problem.kind, wait.name) : COPY.step(wait.step, wait.name) : '';
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-over-dialog flex justify-center px-4" data-opening-wait={wait ? problem?.kind ?? wait.step : undefined}>
      <div
        aria-label={shown ? COPY.region : undefined}
        className={shown ? 'pointer-events-auto flex max-w-[480px] flex-col gap-3 rounded-floating border border-hairline bg-elevated px-4 py-3 text-[13px] leading-5 text-primary shadow-floating' : 'sr-only'}
        // A dialog under the card judges a press after its click, when the pressed button has gone, and would close.
        onPointerDown={(event) => { event.stopPropagation(); }}
        ref={cardRef}
        role={shown ? 'group' : undefined}
      >
        <div className="flex items-start gap-2.5">
          {shown && !problem ? <span aria-hidden="true" className="mt-0.5 inline-flex shrink-0"><BusyMark size={14} /></span> : null}
          <p className="min-w-0 [overflow-wrap:anywhere]" role="status">{text}</p>
          {wait && !problem ? <button className={`${BUTTON_SECONDARY} -my-1 ml-2`} onClick={() => { wait.answer('cancel'); }} type="button">{COPY.cancel}</button> : null}
        </div>
        {wait && problem ? (
          <div className="flex flex-wrap justify-end gap-2">
            <button className={BUTTON_GHOST} onClick={() => { wait.answer('cancel'); }} type="button">{COPY.cancel}</button>
            {problem.hasKeptCopy ? <button className={BUTTON_SECONDARY} onClick={() => { wait.answer('kept'); }} type="button">{COPY.kept}</button> : null}
            {supportsFileSystemAccess() ? <button className={BUTTON_SECONDARY} onClick={() => { wait.answer('choose'); }} type="button">{COPY.choose}</button> : null}
            <button className={BUTTON_PRIMARY} data-opening-again="true" onClick={() => { wait.answer('again'); }} type="button">{COPY.again(problem.kind)}</button>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
