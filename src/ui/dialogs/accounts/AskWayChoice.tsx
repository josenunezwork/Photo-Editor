// How the new Ask reaches Claude: by the person's plan or by their own API key, which is paid for each request.
//
// Nothing here goes from the plan to the key by itself. The key becomes the choice when the person picks it, or adds one
// while the plan is known to be missing and nobody has chosen. A chosen way that is gone stays chosen and says what is missing.

import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { clsx } from 'clsx';
import { CircleAlert, CircleCheck, KeyRound, MoreHorizontal, Terminal } from 'lucide-react';
import { wayOf, type AskWay } from '@/lib/automation/askWay/askWay';
import type { DesktopAskWayState } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformAskWaySection } from '@/lib/platform/host/platformHost';
import { BUTTON_DANGER, BUTTON_ICON_SMALL, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { DRAFT_ACTIVE_ATTRIBUTE } from '@/ui/primitives/draftInput';
import { MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DANGER_CLASS, MENU_SURFACE_CLASS, ignoreInClosingMenu } from '@/ui/primitives/menuStyles';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { ACCOUNTS_COPY, CLI_WHERE, SOURCE_STATE_COPY, canChoose, cantTellNextStep, type KeyTestResult, type SourceState } from './accountsCopy';
import { ASK_WAY_CHOICE_COPY as COPY } from './askWayChoiceCopy';
import type { PersonClick } from './desktopAccountsActions';

const WAYS = ['plan', 'key'] as const satisfies readonly AskWay[];
const ICONS = { plan: Terminal, key: KeyRound } as const;
const OWNS_ESCAPE = { [DRAFT_ACTIVE_ATTRIBUTE]: 'true' } as const;
const isPersonEvent = (event: PersonClick): boolean => event.isTrusted === true;
type Busy = 'choose' | 'save' | 'test' | 'forget';
type FocusNext = 'field' | 'more' | 'keep';

export interface AskWayChoiceProps {
  readonly askWay: PlatformAskWaySection;
  /** The `claude` command's state, as the accounts list has it. */
  readonly plan: SourceState;
  /** The dialog's own next step for that state: Sign In or Check Again. */
  readonly planStep: ReactNode;
  /** For tests; the app passes nothing. */
  readonly isPerson?: (event: PersonClick) => boolean;
}

export function AskWayChoice({ askWay, plan, planStep, isPerson = isPersonEvent }: AskWayChoiceProps) {
  const id = useId();
  const [state, setState] = useState<DesktopAskWayState | 'unreadable' | null>(null);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [note, setNote] = useState<{ readonly text: string; readonly good: boolean } | null>(null);
  const [tested, setTested] = useState<KeyTestResult | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [draft, setDraft] = useState('');
  const [focusNext, setFocusNext] = useState<FocusNext | null>(null);
  const [roving, setRoving] = useState<AskWay | null>(null);
  const radios = { plan: useRef<HTMLButtonElement>(null), key: useRef<HTMLButtonElement>(null) };
  const field = useRef<HTMLInputElement>(null), moreButton = useRef<HTMLButtonElement>(null), keepButton = useRef<HTMLButtonElement>(null);
  // A ref, not the state: a second click can arrive before React has drawn the first.
  const pending = useRef(false);
  // A read that was under way while something was saved is older than the reply to that save.
  const order = useRef(0);

  const isPlanMissing = !canChoose(plan) && plan !== 'checking';
  const planMissingNow = useRef(isPlanMissing);
  planMissingNow.current = isPlanMissing;

  const read = useCallback(async () => {
    const mine = order.current += 1;
    const reply = await askWay.state({}).catch(() => null);
    if (mine === order.current) setState(reply?.ok ? reply.value : 'unreadable');
  }, [askWay]);
  // The command line writes the same choice, so it is read again when the person comes back.
  useEffect(() => {
    const onFocus = () => { if (!pending.current) void read(); };
    void read();
    window.addEventListener('focus', onFocus);
    return () => { order.current += 1; window.removeEventListener('focus', onFocus); };
  }, [read]);
  useEffect(() => {
    if (focusNext === null || busy !== null) return;
    const refs = { field: field.current, more: moreButton.current, keep: keepButton.current };
    (refs[focusNext] ?? refs.more ?? refs.field)?.focus();
    setFocusNext(null);
  }, [focusNext, busy]);

  const known = state === null || state === 'unreadable' ? null : state;
  const chosen = known?.chosen ?? null, hasKey = known?.hasKey ?? false;
  const isThere: Record<AskWay, boolean> = { plan: canChoose(plan), key: hasKey && tested !== 'rejected' };
  // With nobody's choice the plan is what Ask takes; it is only shown as picked while it can be used.
  const current = known === null || (chosen === null && isPlanMissing) ? null : wayOf(chosen);
  const tabStop = roving ?? current ?? (isThere.key && !isThere.plan ? 'key' : 'plan');

  /** One thing at a time, and only for a person's own event. */
  const act = async (event: PersonClick, what: Busy, work: () => Promise<void>) => {
    if (pending.current || !isPerson(event)) return;
    pending.current = true;
    setBusy(what); setNote(null);
    try { await work(); } finally { pending.current = false; setBusy(null); }
  };
  const taken = (next: DesktopAskWayState) => { order.current += 1; setState(next); };
  const choose = async (way: AskWay): Promise<boolean> => {
    const reply = await askWay.choose({ way }).catch(() => null);
    if (!reply?.ok) { setNote({ text: ACCOUNTS_COPY.choiceFailed, good: false }); return false; }
    taken(reply.value);
    return true;
  };
  const pick = (event: PersonClick, way: AskWay) => {
    if (known === null || !isThere[way] || way === chosen) return;
    void act(event, 'choose', async () => { await choose(way); });
  };
  const willUseKey = known !== null && chosen === null && isPlanMissing;
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current) return;
    const value = draft.trim();
    setDraft('');
    if (value === '') return;
    void act(event, 'save', async () => {
      const reply = await askWay.saveKey({ value }).catch(() => null);
      if (!reply?.ok) { setNote({ text: ACCOUNTS_COPY.saveFailed, good: false }); setFocusNext('field'); return; }
      setTested(null);
      taken(reply.value);
      setFocusNext('more');
      const now = reply.value.chosen;
      // Both what the person was told before the click and what is so after it, or the key waits to be picked.
      if (willUseKey && now === null && planMissingNow.current) {
        if (await choose('key')) setNote({ text: COPY.savedAndUsed, good: true });
        return;
      }
      setNote({ text: now === 'key' ? COPY.savedForChoice : planMissingNow.current ? COPY.savedPickIt : COPY.savedPlanStays, good: true });
    });
  };
  const test = (event: PersonClick) => void act(event, 'test', async () => {
    setTested(null);
    const reply = await askWay.testKey({}).catch(() => null);
    setTested(reply?.ok ? reply.value.result : 'failed');
  });
  const forget = (event: PersonClick) => void act(event, 'forget', async () => {
    const reply = await askWay.forgetKey({}).catch(() => null);
    setConfirming(false);
    if (!reply?.ok) { setNote({ text: ACCOUNTS_COPY.forgetFailed, good: false }); setFocusNext('more'); return; }
    setTested(null);
    taken(reply.value);
    setFocusNext('field');
  });
  const keep = () => { setConfirming(false); setFocusNext('more'); };

  const missing = known === null ? null
    : chosen === 'key' ? (hasKey ? null : isPlanMissing ? COPY.keyGoneNoPlan : COPY.keyGone)
      : !isPlanMissing ? null
        : chosen === null && !hasKey ? `${plan === 'not-signed-in' ? COPY.neither : COPY.neitherNotHere} ${COPY.usedAtOnce}`
          : `${plan === 'not-signed-in' ? COPY.planGone : COPY.planNotHere}${isThere.key ? ` ${COPY.orPickKey}` : ''}`;
  const said = note ?? (tested === null ? missing === null ? null : { text: missing, good: false } : { text: COPY.tests[tested], good: tested === 'ok' });

  const onArrow = (event: ReactKeyboardEvent<HTMLButtonElement>, way: AskWay) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    // Moves only: with a key, picking is a yes to paying, so it takes Space, Enter or a click.
    radios[way === 'plan' ? 'key' : 'plan'].current?.focus();
  };
  const says: Record<AskWay, string> = {
    plan: plan === 'ready' ? ACCOUNTS_COPY.signedIn : `${SOURCE_STATE_COPY[plan]}${plan === 'not-installed' ? `. ${CLI_WHERE.claude}` : plan === 'unconfirmed' ? `. ${cantTellNextStep('claude')}` : ''}`,
    key: known === null ? (state === null ? ACCOUNTS_COPY.checking : ACCOUNTS_COPY.keyUnreadable) : !hasKey ? ACCOUNTS_COPY.notSaved : known.hint === null ? ACCOUNTS_COPY.saved(null) : ACCOUNTS_COPY.endsIn(known.hint),
  };
  // A mark or the button beside it says these already; a screen reader still hears them.
  const isPlain: Record<AskWay, boolean> = { plan: plan === 'ready' || plan === 'not-signed-in' || plan === 'checking', key: state !== 'unreadable' };
  const steps: Record<AskWay, ReactNode> = {
    plan: plan === 'ready' || plan === 'checking' ? null : planStep,
    key: known === null ? null
      : !hasKey ? <form className="flex min-w-0 items-center gap-1.5" onSubmit={save}>
        <label htmlFor={`${id}-field`} className="sr-only">{COPY.keyField}</label>
        <input ref={field} id={`${id}-field`} type="password" className={clsx(FIELD_CLASS.panel, 'w-0 flex-1')} placeholder={COPY.keyPlaceholder} autoComplete="off" spellCheck={false}
          readOnly={busy !== null} value={draft} onChange={event => setDraft(event.currentTarget.value)} />
        <button type="submit" className={BUTTON_SECONDARY} aria-disabled={busy !== null || draft.trim() === '' || undefined}><SteadyLabel busy={busy === 'save'} rest={COPY.addKey} working={COPY.adding} /></button>
      </form>
        : confirming ? <div role="group" aria-labelledby={`${id}-forget`} className="grid gap-2" data-ask-way-forget
          onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); keep(); } }}>
          <span id={`${id}-forget`} className="text-primary">{chosen === 'key' ? COPY.forgetChosen : COPY.forget}</span>
          <span className="flex flex-wrap gap-1.5">
            <button type="button" className={BUTTON_DANGER} {...OWNS_ESCAPE} {...busyRefusal(busy !== null, forget)}>{ACCOUNTS_COPY.forget}</button>
            <button ref={keepButton} type="button" className={BUTTON_SECONDARY} {...OWNS_ESCAPE} {...busyRefusal(busy !== null, keep)}>{ACCOUNTS_COPY.keep}</button>
          </span>
        </div> : null,
  };
  const keyMenu = hasKey && !confirming ? <DropdownMenu.Root modal={false}>
    <DropdownMenu.Trigger asChild><button ref={moreButton} type="button" className={clsx(BUTTON_ICON_SMALL, 'absolute bottom-1.5 right-1.5')} aria-label={COPY.more} aria-busy={busy === 'test' || undefined} disabled={busy !== null && busy !== 'test'}>
      <MoreHorizontal aria-hidden="true" size={14} /></button></DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content align="end" sideOffset={4} {...MENU_PLACEMENT} aria-label={COPY.more} className={`min-w-32 ${MENU_SURFACE_CLASS}`}>
        <DropdownMenu.Label className="px-2 py-1 text-[11px] text-muted">{says.key}</DropdownMenu.Label>
        {/* The menu's own event is not a person's: the click or the key press under it is. */}
        <DropdownMenu.Item className={MENU_ROW_CLASS} onPointerMove={ignoreInClosingMenu} onPointerLeave={ignoreInClosingMenu} onClick={test} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') test(event); }}>{ACCOUNTS_COPY.test}</DropdownMenu.Item>
        <DropdownMenu.Item className={MENU_ROW_DANGER_CLASS} onPointerMove={ignoreInClosingMenu} onPointerLeave={ignoreInClosingMenu} onSelect={() => { setConfirming(true); setNote(null); setTested(current => (current === 'rejected' ? current : null)); setFocusNext('keep'); }}>{ACCOUNTS_COPY.forget}</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root> : null;

  return <section aria-labelledby={`${id}-heading`} className="grid gap-2" data-ask-way={chosen ?? 'nobody'}>
    <h3 id={`${id}-heading`} className={DIALOG_SECTION_LABEL_CLASS}>{COPY.heading}</h3>
    <div className="rounded-floating bg-control-fill p-1.5">
      <div role="radiogroup" aria-labelledby={`${id}-heading`} className="grid grid-cols-2 gap-1.5">
        {WAYS.map(way => {
          const Icon = ICONS[way], isCurrent = way === current;
          return <div key={way} className="grid min-w-0 content-start gap-2" data-ask-way-choice={way}>
            <div className="relative">
            <button ref={radios[way]} type="button" role="radio" aria-checked={isCurrent} aria-disabled={!isThere[way] || undefined} aria-label={COPY.names[way]} aria-describedby={`${id}-${way}-line ${id}-${way}-state`}
              tabIndex={known !== null && way === tabStop ? 0 : -1} onFocus={() => setRoving(way)} onBlur={() => setRoving(null)} onKeyDown={event => onArrow(event, way)} onClick={event => pick(event, way)}
              className={clsx('flex min-h-[70px] w-full min-w-0 items-start gap-3 rounded px-3 py-2.5 text-left', choiceCard(isCurrent), !isThere[way] && 'cursor-default', !isThere[way] && !isCurrent && 'bg-transparent hover:bg-transparent active:bg-transparent')}>
              <span aria-hidden="true" className={clsx('flex h-7 w-7 shrink-0 items-center justify-center rounded bg-control-fill', isCurrent ? 'text-primary' : 'text-secondary', !isThere[way] && 'opacity-dim')}><Icon size={14} strokeWidth={2} /></span>
              <span className={clsx('grid min-w-0 flex-1', !isThere[way] && 'opacity-dim')}>
                <span className="text-[13px] font-medium text-primary">{COPY.names[way]}</span>
                <span id={`${id}-${way}-line`} className="text-balance text-[12px] text-secondary">{COPY.lines[way]}</span>
              </span>
              {isCurrent ? <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] font-medium text-primary"><CircleCheck aria-hidden="true" size={14} strokeWidth={2} className="text-accent" />{isThere[way] ? ACCOUNTS_COPY.inUse : ACCOUNTS_COPY.chosen}</span>
                : isThere[way] ? <span aria-hidden="true" title={says[way]} className="mr-1 mt-[5px] h-2 w-2 shrink-0 rounded-full bg-success" data-ask-way-there /> : null}
            </button>
            {way === 'key' ? keyMenu : null}
            </div>
            <span id={`${id}-${way}-state`} className={isPlain[way] ? 'sr-only' : 'pl-[52px] pr-3 text-secondary'}>{says[way]}</span>
            {steps[way] === null ? null : <div className="pb-2 pl-[52px] pr-3 text-secondary">{steps[way]}</div>}
          </div>;
        })}
      </div>
      <p role="status" className="flex items-start gap-1.5 px-3 pb-1.5 pt-2 text-primary empty:hidden" data-ask-way-says data-ask-way-test={note === null && tested !== null ? tested : undefined}>
        {said === null ? null : <>{said.good ? <CircleCheck aria-hidden="true" size={14} className="mt-0.5 shrink-0 text-accent" /> : <CircleAlert aria-hidden="true" size={14} className="mt-0.5 shrink-0 text-warn" />}<span>{said.text}</span></>}
      </p>
      {state === 'unreadable' ? <div className="flex items-center gap-3 px-3 pb-2"><span role="alert" className="flex-1 text-primary">{COPY.readFailed}</span>
        <button type="button" className={BUTTON_SECONDARY} onClick={() => void read()}>{ACCOUNTS_COPY.checkAgain}</button></div> : null}
    </div>
  </section>;
}
