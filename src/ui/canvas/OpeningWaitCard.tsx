import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { supportsFileSystemAccess } from '@/lib/platform/fsAccess';
import { getOpeningWait } from '@/lib/platform/openingWait';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_GHOST, BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { useOpeningWait } from '@/ui/primitives/useOpeningWait';

import { dropWaitsItsTurn, isOpenShortcut } from './hooks/openingTurn';
import { OPENING_WAIT_COPY as COPY } from './openingWaitCopy';

/** What the document fence lets through while a photo opens: a press on the card, the Escape that answers it, Cmd+O, and the next drop. */
export function reachesOpeningWaitCard(event: Event): boolean {
  const wait = getOpeningWait();
  if (wait?.problem == null && (dropWaitsItsTurn(event) || isOpenShortcut(event))) return true;
  if (wait === null) return false;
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
  const wrapperRef = useRef<HTMLDivElement>(null);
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
    cardRef.current?.querySelector<HTMLElement>('[data-opening-primary]')?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected && (document.activeElement === null || document.activeElement === document.body)) before.focus();
    };
  }, [asksPerson]);

  // Portals to body sit outside `.app-chrome`, so mirror `--hub-notice-lift` onto the wait wrapper to clear hub bars.
  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return undefined;
    if (!shown || asksPerson) {
      wrapper.style.removeProperty('--hub-notice-lift');
      return undefined;
    }
    const chrome = document.querySelector<HTMLElement>('.app-chrome');
    if (!chrome) return undefined;
    const syncLift = () => {
      const source = chrome.querySelector<HTMLElement>(':scope > .editor-notice-seat') ?? chrome;
      const lift = getComputedStyle(source).getPropertyValue('--hub-notice-lift').trim();
      if (lift) wrapper.style.setProperty('--hub-notice-lift', lift);
      else wrapper.style.removeProperty('--hub-notice-lift');
    };
    syncLift();
    const observer = new MutationObserver(syncLift);
    observer.observe(chrome, { attributes: true, attributeFilter: ['style', 'data-hub-open'] });
    return () => {
      observer.disconnect();
      wrapper.style.removeProperty('--hub-notice-lift');
    };
  }, [shown, asksPerson]);

  const canChoose = supportsFileSystemAccess();
  const chooseIsPrimary = problem?.kind === 'missing' && canChoose;
  const text = wait ? problem ? COPY.problem(problem.kind, wait.name, canChoose) : COPY.step(wait.step, wait.name) : '';
  return createPortal(
    <div
      className={asksPerson
        ? 'pointer-events-auto fixed inset-0 z-over-dialog flex items-center justify-center bg-scrim p-4'
        : 'pointer-events-none fixed inset-x-0 bottom-[calc(6rem+var(--hub-notice-lift,0px))] z-over-dialog flex justify-center px-4'}
      data-opening-wait={wait ? problem?.kind ?? wait.step : undefined}
      onPointerDown={asksPerson ? (event) => { event.stopPropagation(); } : undefined}
      ref={wrapperRef}
    >
      <div
        aria-label={shown ? COPY.region : undefined}
        aria-modal={asksPerson ? true : undefined}
        className={shown ? 'pointer-events-auto flex max-w-[480px] flex-col gap-3 rounded-floating border border-hairline bg-elevated px-4 py-3 text-[13px] leading-5 text-primary shadow-floating' : 'sr-only'}
        // A dialog under the card judges a press after its click, when the pressed button has gone, and would close.
        onPointerDown={(event) => { event.stopPropagation(); }}
        ref={cardRef}
        role={asksPerson ? 'alertdialog' : shown ? 'group' : undefined}
      >
        <div className="flex items-start gap-2.5">
          {shown && !problem ? <span aria-hidden="true" className="mt-0.5 inline-flex shrink-0"><BusyMark size={14} /></span> : null}
          <p className="min-w-0 [overflow-wrap:anywhere]" role="status">{text}</p>
          {wait && !problem ? <button className={`${BUTTON_SECONDARY} ml-2 shrink-0 self-center`} onClick={() => { wait.answer('cancel'); }} type="button">{COPY.cancel}</button> : null}
        </div>
        {wait && problem ? (
          <div className="flex flex-wrap justify-end gap-2">
            <button className={BUTTON_GHOST} onClick={() => { wait.answer('cancel'); }} type="button">{COPY.cancel}</button>
            {problem.hasKeptCopy ? <button className={BUTTON_SECONDARY} onClick={() => { wait.answer('kept'); }} type="button">{COPY.kept}</button> : null}
            {chooseIsPrimary ? (
              <>
                <button className={BUTTON_SECONDARY} data-opening-again="true" onClick={() => { wait.answer('again'); }} type="button">{COPY.again(problem.kind)}</button>
                <button className={BUTTON_PRIMARY} data-opening-primary="true" onClick={() => { wait.answer('choose'); }} type="button">{COPY.choose}</button>
              </>
            ) : (
              <>
                {canChoose ? <button className={BUTTON_SECONDARY} onClick={() => { wait.answer('choose'); }} type="button">{COPY.choose}</button> : null}
                <button className={BUTTON_PRIMARY} data-opening-again="true" data-opening-primary="true" onClick={() => { wait.answer('again'); }} type="button">{COPY.again(problem.kind)}</button>
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
