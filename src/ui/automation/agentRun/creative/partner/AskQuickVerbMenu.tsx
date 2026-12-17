import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { GLIDE_TARGET_ATTRIBUTE, useGlidingMark } from '@/ui/primitives/useGlidingMark';
import type { AskStarter } from './askCopy';
import { askQuickVerbs } from './askQuickVerbs';
import { ASK_QUICK_VERBS_COPY } from './askQuickVerbsCopy';
import { MOTION_EASE, MOTION_EXIT_DROP_PX, MOTION_MS } from '@/ui/primitives/motion';

/** The motion grammar's tokens this menu uses; its 4 px travel is the exit drop, used both ways. */
const MO = { swap: MOTION_MS.swap, exit: MOTION_MS.exit, rise: MOTION_EXIT_DROP_PX } as const;

type VerbGroup = 'fixes' | 'moods' | 'finishing';

/** 14 px glyphs: 1.5 screen px of stroke on the 16-unit grid. */
const GLYPH_STROKE = (1.5 * 16) / 14;

/** The kind of word, drawn; the label beside it carries the meaning. `data-ask-verb-group` lets a shared glyph replace it. */
function VerbGroupGlyph({ group }: { readonly group: VerbGroup }) {
  return <svg data-ask-verb-group={group} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={GLYPH_STROKE}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="shrink-0">
    {group === 'fixes' ? <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 2.25A5.75 5.75 0 0 1 8 13.75Z" fill="currentColor" fillOpacity="0.22" stroke="none" />
    </> : group === 'moods' ? <>
      <circle cx="6" cy="8" r="3.75" />
      <circle cx="10" cy="8" r="3.75" fill="currentColor" fillOpacity="0.22" />
    </> : <>
      <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2.75" />
      <path d="M4.75 7.5V4.75H7.5" />
    </>}
  </svg>;
}

function verbGroup(starter: AskStarter): VerbGroup {
  return starter.group === 'fixes' || starter.group === 'finishing' ? starter.group : 'moods';
}

export interface AskQuickVerbState {
  readonly rows: readonly AskStarter[] | null;
  readonly active: number;
  readonly listId: string;
  readonly optionId: (index: number) => string;
  readonly choose: (starter: AskStarter) => void;
  /** Handles the menu's keys while it is open; true means the key was the menu's and goes no further. */
  readonly onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
}

/**
 * The `/` list's state for one composer field. It is open only while the field has focus, the text is a leading `/`
 * with matches, and Escape has not closed it for exactly these words. Choosing writes the words and never sends.
 */
export function useAskQuickVerbs(text: string, area: boolean, fieldRef: RefObject<HTMLTextAreaElement | null>, onChange: (text: string) => void): AskQuickVerbState {
  const listId = useId();
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [cursor, setCursor] = useState<{ text: string; index: number }>({ text, index: 0 });
  const caretAt = useRef<string | null>(null);
  useEffect(() => {
    const field = fieldRef.current;
    if (!field) return undefined;
    setFocused(field.ownerDocument.activeElement === field);
    const focus = () => setFocused(true);
    const blur = () => setFocused(false);
    field.addEventListener('focus', focus);
    field.addEventListener('blur', blur);
    return () => { field.removeEventListener('focus', focus); field.removeEventListener('blur', blur); };
  }, [fieldRef]);
  // A controlled value set from outside can leave the caret anywhere; chosen words keep it at their end.
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (caretAt.current === null || caretAt.current !== text || !field) return;
    caretAt.current = null;
    field.setSelectionRange(text.length, text.length);
  }, [text, fieldRef]);
  const rows = focused && dismissed !== text ? askQuickVerbs(text, { area, measuredEnhance: null }) : null;
  const active = rows && cursor.text === text ? Math.min(cursor.index, rows.length - 1) : 0;
  const choose = (starter: AskStarter) => {
    caretAt.current = starter.text;
    onChange(starter.text);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!rows || event.metaKey || event.ctrlKey || event.altKey) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setCursor({ text, index: (active + step + rows.length) % rows.length });
    } else if (event.key === 'Enter' && !event.shiftKey) {
      choose(rows[active]!);
    } else if (event.key === 'Escape') {
      setDismissed(text);
    } else return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  };
  return { rows, active, listId, optionId: index => `${listId}-${index.toString()}`, choose, onKeyDown };
}

/**
 * The `/` list, risen above the composer surface at its width. It fades in over swap with a 4 px rise and leaves
 * over exit as an inert copy (no listbox role, so nothing reads or targets it). Reduced motion: no rise, no glide.
 */
export function AskQuickVerbMenu({ state }: { readonly state: AskQuickVerbState }) {
  const still = usePrefersReducedMotion();
  const { rows, active } = state;
  const [leaving, setLeaving] = useState<Shown | null>(null);
  const last = useRef<Shown | null>(null);
  const open = rows !== null;
  if (open) last.current = { rows, active };
  useLayoutEffect(() => {
    if (open) { setLeaving(null); return undefined; }
    const previous = last.current;
    last.current = null;
    if (!previous || still) return undefined;
    setLeaving(previous);
    const timer = setTimeout(() => setLeaving(null), MO.exit);
    return () => clearTimeout(timer);
  }, [open, still]);
  const shown = open ? { rows, active } : leaving;
  return shown ? <QuickVerbList state={state} shown={shown} open={open} still={still} /> : null;
}

type Shown = Readonly<{ rows: readonly AskStarter[]; active: number }>;

function QuickVerbList({ state, shown, open, still }: { readonly state: AskQuickVerbState; readonly shown: Shown; readonly open: boolean; readonly still: boolean }) {
  const { listId, optionId, choose } = state;
  const listRef = useRef<HTMLDivElement | null>(null);
  const markRef = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (still || !list || typeof list.animate !== 'function') return;
    const lowered = { opacity: 0, transform: `translateY(${MO.rise.toString()}px)` };
    const raised = { opacity: 1, transform: 'translateY(0)' };
    list.animate(open ? [lowered, raised] : [raised, lowered], open ? { duration: MO.swap, easing: MOTION_EASE.out }
      : { duration: MO.exit, easing: MOTION_EASE.in, fill: 'forwards' });
  }, [open, still]);
  useGlidingMark(listRef, markRef, shown.rows[shown.active]?.id ?? null, shown.rows.map(row => row.id).join('|'));
  return <div ref={listRef} id={open ? listId : undefined} role={open ? 'listbox' : undefined} aria-label={open ? ASK_QUICK_VERBS_COPY.list : undefined}
    aria-hidden={open ? undefined : true} data-ask-quick-verbs={open ? 'open' : 'leaving'}
    className={`absolute inset-x-0 bottom-full z-20 mb-1.5 rounded-panel border border-border bg-panel-raised p-1 shadow-lg ${open ? '' : 'pointer-events-none'}`}>
    <span ref={markRef} aria-hidden="true"
      className={`pointer-events-none absolute left-0 top-0 rounded-[6px] bg-hover opacity-0 ${still ? '' : 'transition-transform duration-[var(--mo-swap)] ease-[var(--ease-out)]'} motion-reduce:transition-none`} />
    {shown.rows.map((starter, index) => {
      const selected = index === shown.active;
      const sameWords = starter.text.trim().toLocaleLowerCase() === starter.label.toLocaleLowerCase();
      return <div key={starter.id} id={open ? optionId(index) : undefined} role={open ? 'option' : undefined} aria-selected={open ? selected : undefined}
        {...{ [GLIDE_TARGET_ATTRIBUTE]: starter.id }} data-ask-quick-verb={starter.id}
        // The field keeps focus (and its caret) through a click; the click itself chooses.
        onMouseDown={event => event.preventDefault()} onClick={() => { if (open) choose(starter); }}
        className={`relative flex h-7 min-w-0 cursor-default items-center gap-2 rounded-[6px] px-2 ${selected ? 'text-primary' : 'text-secondary'}`}>
        <VerbGroupGlyph group={verbGroup(starter)} />
        <span className="shrink-0 text-[12px] leading-4 text-primary">{starter.label}</span>
        {sameWords ? null : <span className="min-w-0 truncate text-[11px] leading-4 text-muted"><span aria-hidden="true">· </span>{starter.text}</span>}
      </div>;
    })}
  </div>;
}
