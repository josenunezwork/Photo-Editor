/** What the stage (one photo) and the sheet (many) say in the same way. Plain props: none of them knows a road. */
import { useEffect, useRef, type ReactNode } from 'react';

import { hasOpenModalLayer } from '@/lib/shell/focusLayer';
import { isLocalShortcutBoundary } from '@/lib/shell/keymap';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { useBeforeKeyPeek, useBeforePress } from '@/ui/hooks/useBeforePress';
import { BEFORE_COPY } from '@/ui/primitives/beforeCompare';
import { BUTTON_GHOST, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';

import { ASK_FACE_COPY as COPY } from './askFaceCopy';

const LINK = 'focus-ring rounded underline underline-offset-2 hover:text-primary', SMALL = 'text-[12px] leading-[18px]';

export function AskLink({ children, isOpen, onPress, title }: { readonly children: string; /** Of something it opens and closes. */ readonly isOpen?: boolean; readonly onPress: () => void; readonly title?: string }) {
  return <button aria-expanded={isOpen} className={LINK} onClick={onPress} title={title} type="button">{children}</button>;
}

/** What is sent, to whom, and for how much: never quieter than this. */
export const ASK_SENDS = 'text-balance text-[13px] leading-[18px] text-on-canvas-strong';

/** The line under the card, on ground of its own, for the card may stand over a photo. Empty it keeps its height, so that nothing above it moves. */
export function AskUnder({ children }: { readonly children?: ReactNode }) {
  return <div className={`${SMALL} numeric mx-auto flex min-h-[18px] w-fit max-w-full flex-wrap items-center justify-center gap-x-3 rounded-[6px] bg-canvas px-2 text-center text-on-canvas empty:bg-transparent`} data-ask-under="true">{children}</div>;
}

/** Before the press: what leaves, to whom, and the most it can cost. `pays` stands apart where the road gives no single line. */
export function AskSendLine({ isOpen, line, onOpen, pays }: { readonly line: string; readonly pays?: string | undefined; /** The full list is open. */ readonly isOpen: boolean; readonly onOpen: () => void }) {
  return <p className={ASK_SENDS} role="status">{pays === undefined ? null : <><span>{pays}</span>{'. '}</>}{line} <AskLink isOpen={isOpen} onPress={onOpen}>{COPY.showSent}</AskLink></p>;
}

const isTyping = (at: EventTarget | null): boolean => at instanceof HTMLElement && (at.isContentEditable || at.matches('input, textarea, select'));

/** The photo as it was, in the same place: as long as the button or B is held, or from one click to the next. */
export function AskBefore({ onChange, shows }: { readonly shows: boolean; readonly onChange: (shows: boolean) => void }) {
  const press = useBeforePress({ showing: shows, onChange }), peek = useBeforeKeyPeek(), button = useRef<HTMLButtonElement>(null), now = useRef({ onChange, shows });
  useEffect(() => { now.current = { onChange, shows }; });
  useEffect(() => {
    const hear = (event: KeyboardEvent): void => {
      if (event.key.toLowerCase() !== 'b' || event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target) || isLocalShortcutBoundary(event.target) || hasOpenModalLayer() || button.current?.closest('[inert]')) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.repeat) return;
      const { onChange: change, shows: was } = now.current;
      change(!was);
      peek(was ? null : () => { now.current.onChange(false); });
    };
    return addCanvasKeyListener(window, 'keydown', hear, { capture: true, runsBehindHub: 'over the photos of a project the bar lies on the Hub itself' });
  }, [peek]);
  return <button ref={button} aria-keyshortcuts="B" aria-pressed={shows} className={`${BUTTON_GHOST} ${shows ? 'bg-control-fill-hover text-primary' : ''}`} title={`${shows ? BEFORE_COPY.backTip : BEFORE_COPY.tip} (B)`} type="button" {...press}>{COPY.before}</button>;
}

/** What changed, and how many places want a look. */
export function AskResultLine({ doubts, words }: { readonly words: string; /** Still to be answered. */ readonly doubts: number }) {
  return <p className="max-h-32 min-w-0 flex-1 overflow-y-auto text-[15px] leading-[22px] [overflow-wrap:anywhere] [text-wrap:balance]" role="status">{words}{doubts > 0 ? ` ${COPY.toLookAt(doubts)}` : ''}</p>;
}

/** One doubt, said once: what it is, then who found it, a close view, and the two answers. `goes`: what Fix It sends and costs; null where it cannot be fixed from here. */
export function AskDoubt({ children, from, goes, isFirst, isShort = false, near, onFine, onLeave, onMend, why }: { readonly why: string; readonly from?: string | undefined; readonly goes: string | null; /** The close views. */ readonly children?: ReactNode; /** The keyboard comes here first. */ readonly isFirst?: boolean; /** Little height: the words come first. */ readonly isShort?: boolean; /** The button that goes to the place on the photo. */ readonly near?: ReactNode; readonly onFine: () => void; /** One of many: this file stays out of what is kept. */ readonly onLeave?: (() => void) | undefined; readonly onMend: () => void }) {
  return <>
    <div className="flex min-h-0 flex-col gap-2.5 overflow-y-auto">
    <div className="shrink-0"><p className={`max-h-44 overflow-y-auto [overflow-wrap:anywhere] ${isShort ? 'text-[15px] leading-5' : 'text-[20px] leading-[27px]'}`}>{why}</p>{from ? <p className={`${SMALL} opacity-75`}>{from}</p> : null}</div>
    {isShort ? null : children}
    </div>
    {/* Over the buttons: where room is short, Fix It never stands in sight without it. */}
    <div className="flex shrink-0 flex-col gap-2" data-ask-sends="true">
    {goes === null || goes === '' ? null : <p className={`${ASK_SENDS} numeric shrink-0`}><span className="font-medium">{COPY.mend}</span> {goes}</p>}
    {/* On ground of their own: a photo's surround is no panel. */}
    <div className="flex shrink-0 flex-wrap gap-2 [&>button]:!bg-panel [&>button]:shadow [&>button:hover]:!bg-panel-raised">
      <button className={BUTTON_SECONDARY} data-ask-face-first={isFirst || undefined} onClick={onFine} type="button">{COPY.fine}</button>
      {near}
      {goes === null ? null : <button className={BUTTON_SECONDARY} onClick={onMend} type="button">{COPY.mend}</button>}
      {onLeave ? <button className={BUTTON_SECONDARY} onClick={onLeave} type="button">{COPY.leaveOut}</button> : null}
    </div>
    </div>
  </>;
}
