import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { askComposerRestLines } from './askComposerRestLines';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';

/** The motion grammar's tokens this overlay uses. */
const MO = { enter: MOTION_MS.enter, exit: MOTION_MS.exit } as const;
const EASE_OUT = MOTION_EASE.out;
const EASE_IN = MOTION_EASE.in;

/** How long the label holds before the first example, and how long each example holds. */
export const ASK_COMPOSER_REST_LABEL_MS = 5000;
export const ASK_COMPOSER_REST_EXAMPLE_MS = 3200;

/**
 * The key of the last pass that ran to the end. Kept outside the component so typing and clearing the box (which
 * unmounts and remounts the overlay) rests on the label instead of starting the pass over; only a send, another
 * photo or a new context makes a new key.
 */
let finishedPass: string | null = null;

/** Test cleanup: forgets which pass already ran. */
export function resetAskComposerRest(): void { finishedPass = null; }

function usePageHidden(): boolean {
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.visibilityState === 'hidden');
  useEffect(() => {
    const update = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return hidden;
}

function useFieldFocused(fieldRef: RefObject<HTMLTextAreaElement | null>): boolean {
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    setFocused(document.activeElement === field);
    const on = () => setFocused(true);
    const off = () => setFocused(false);
    field.addEventListener('focus', on);
    field.addEventListener('blur', off);
    return () => { field.removeEventListener('focus', on); field.removeEventListener('blur', off); };
  }, [fieldRef]);
  return focused;
}

export type AskComposerRestProps = Readonly<{
  continuation: boolean;
  area: boolean;
  /** This thread's requests, oldest first: none of them is offered again as an example. */
  asked?: readonly string[];
  /** Changes on a send or another photo; a new key starts the pass again. */
  restartKey: string;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  /** The example showing now (exact words Right Arrow writes), or null while the label shows. */
  onExample: (example: string | null) => void;
}>;

/**
 * The empty box's resting line, drawn over the field exactly where its placeholder sits. The label holds, then each
 * example once, then it rests on the label. Its words are drawn from an attribute so they are never a second text node
 * naming the field; the field keeps its real placeholder for assistive technology. Mount only while the box is empty.
 */
export function AskComposerRest({ continuation, area, asked, restartKey, fieldRef, onExample }: AskComposerRestProps) {
  const draft = useCanvasDraftPresent();
  const reduced = usePrefersReducedMotion();
  const hidden = usePageHidden();
  const focused = useFieldFocused(fieldRef);
  // Keyed on the words, not the array, so a new array with the same requests does not restart the pass.
  const askedKey = (asked ?? []).join('\u0000');
  const lines = useMemo(() => askComposerRestLines({ continuation, area, draft, asked: askedKey ? askedKey.split('\u0000') : [] }), [continuation, area, draft, askedKey]);
  const passKey = `${restartKey}\u0000${lines.map(line => line.text).join('\u0000')}`;
  const [pass, setPass] = useState({ key: passKey, step: 0 });
  const step = pass.key === passKey && !reduced ? pass.step : 0;
  if (pass.key !== passKey) setPass({ key: passKey, step: 0 });
  const line = lines[step] ?? lines[0]!;

  useEffect(() => {
    if (reduced || hidden || finishedPass === passKey) return;
    const timer = setTimeout(() => {
      const next = step + 1;
      if (next >= lines.length) finishedPass = passKey;
      setPass({ key: passKey, step: next >= lines.length ? 0 : next });
    }, step === 0 ? ASK_COMPOSER_REST_LABEL_MS : ASK_COMPOSER_REST_EXAMPLE_MS);
    return () => clearTimeout(timer);
  }, [passKey, step, reduced, hidden, lines.length]);

  const onExampleRef = useRef(onExample);
  onExampleRef.current = onExample;
  useEffect(() => { onExampleRef.current(line.example); }, [line.example]);
  useEffect(() => () => onExampleRef.current(null), []);

  // The swap: the old line leaves over exit while the new one enters over enter with a 4px rise. Nothing moves on
  // the first paint, under reduced motion, or where the browser has no animation API.
  const [leaving, setLeaving] = useState<string | null>(null);
  const shownText = useRef(line.text);
  const entering = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const before = shownText.current;
    shownText.current = line.text;
    const node = entering.current;
    if (before === line.text || reduced || !node || typeof node.animate !== 'function') return;
    setLeaving(before);
    node.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: MO.enter, easing: EASE_OUT });
  }, [line.text, reduced]);
  const leave = (node: HTMLSpanElement | null) => {
    if (!node || typeof node.animate !== 'function') return;
    const animation = node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MO.exit, easing: EASE_IN, fill: 'forwards' });
    animation.onfinish = () => setLeaving(null);
  };

  return <div data-ask-composer-rest="true" aria-hidden="true"
    className="pointer-events-none absolute inset-x-0 top-0 overflow-hidden pb-1 pl-3 pr-9 pt-2.5 text-[13px] leading-5 text-muted">
    {leaving !== null ? <span key={`leave:${leaving}`} ref={leave} data-ask-composer-rest-leaving={leaving}
      className="absolute left-3 top-2.5 whitespace-nowrap before:content-[attr(data-ask-composer-rest-leaving)]" /> : null}
    <span ref={entering} data-ask-composer-rest-line={line.text} data-ask-composer-rest-example={line.example ?? undefined}
      className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
      <span data-ask-composer-rest-text={line.text} className="min-w-0 truncate before:content-[attr(data-ask-composer-rest-text)]" />
      {line.example !== null && focused ? <kbd data-ask-composer-rest-key="true"
        className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-[4px] border border-border px-1 font-sans text-[11px] leading-none text-muted">
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 5h6M5.5 2.5 8 5 5.5 7.5" />
        </svg>
      </kbd> : null}
    </span>
  </div>;
}
