// A Claude key the person saved for the new Ask, while the new Ask is off: "How Ask runs" is not shown then, but the key is
// still in this Mac's keychain, so it can be taken away here. Without such a key the screen shows nothing of it.

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import type { DesktopAskWayState } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformAskWaySection } from '@/lib/platform/host/platformHost';
import { BUTTON_DANGER, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { DRAFT_ACTIVE_ATTRIBUTE } from '@/ui/primitives/draftInput';
import { ACCOUNTS_COPY } from './accountsCopy';
import { ASK_WAY_CHOICE_COPY as COPY } from './askWayChoiceCopy';
import type { PersonClick } from './desktopAccountsActions';

const OWNS_ESCAPE = { [DRAFT_ACTIVE_ATTRIBUTE]: 'true' } as const;
const isPersonEvent = (event: PersonClick): boolean => event.isTrusted === true;

export function SavedClaudeKey({ askWay, isPerson = isPersonEvent }: Readonly<{
  askWay: Pick<PlatformAskWaySection, 'state' | 'forgetKey'>;
  /** For tests; the app passes nothing. */
  isPerson?: (event: PersonClick) => boolean;
}>) {
  const id = useId();
  const [saved, setSaved] = useState<DesktopAskWayState | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [focusNext, setFocusNext] = useState<'forget' | 'keep' | 'note' | null>(null);
  const forgetButton = useRef<HTMLButtonElement>(null), keepButton = useRef<HTMLButtonElement>(null), said = useRef<HTMLParagraphElement>(null);
  const pending = useRef(false), order = useRef(0);

  const read = useCallback(async () => {
    const mine = order.current += 1;
    const reply = await askWay.state({}).catch(() => null);
    if (mine === order.current && reply?.ok) setSaved(reply.value);
  }, [askWay]);
  useEffect(() => {
    const onFocus = () => { if (!pending.current) void read(); };
    void read();
    window.addEventListener('focus', onFocus);
    return () => { order.current += 1; window.removeEventListener('focus', onFocus); };
  }, [read]);
  useEffect(() => {
    if (focusNext === null || busy) return;
    ({ forget: forgetButton, keep: keepButton, note: said })[focusNext].current?.focus();
    setFocusNext(null);
  }, [focusNext, busy]);

  const keep = () => { setConfirming(false); setFocusNext('forget'); };
  const forget = async (event: PersonClick) => {
    if (pending.current || !isPerson(event)) return;
    pending.current = true;
    setBusy(true); setNote(null);
    const reply = await askWay.forgetKey({}).catch(() => null);
    pending.current = false;
    setBusy(false); setConfirming(false);
    if (!reply?.ok) { setNote(ACCOUNTS_COPY.forgetFailed); setFocusNext('forget'); return; }
    order.current += 1;
    setSaved(reply.value);
    setNote(COPY.forgotten); setFocusNext('note');
  };

  if (saved?.hasKey !== true && note === null) return null;
  return <div className="grid gap-2" data-saved-claude-key>
    {saved?.hasKey === true ? <div className="grid gap-2 rounded-floating bg-control-fill p-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <KeyRound aria-hidden="true" size={16} className="shrink-0 text-muted" />
        <span className="grid min-w-0 flex-1">
          <span className="text-primary">{COPY.keyField}</span>
          <span className="text-[11px] text-muted">{saved.hint === null ? ACCOUNTS_COPY.saved(null) : ACCOUNTS_COPY.endsIn(saved.hint)} · {COPY.newAskOff}</span>
        </span>
        {confirming ? null : <button ref={forgetButton} type="button" className={BUTTON_SECONDARY} aria-label={COPY.forgetNamed}
          onClick={() => { setConfirming(true); setNote(null); setFocusNext('keep'); }}>{ACCOUNTS_COPY.forget}</button>}
      </div>
      {confirming ? <div role="group" aria-labelledby={`${id}-forget`} className="flex flex-wrap items-center gap-1.5"
        onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); keep(); } }}>
        <span id={`${id}-forget`} className="flex-1 text-primary">{COPY.forget}</span>
        <button type="button" className={BUTTON_DANGER} {...OWNS_ESCAPE} {...busyRefusal(busy, event => void forget(event))}>{ACCOUNTS_COPY.forget}</button>
        <button ref={keepButton} type="button" className={BUTTON_SECONDARY} {...OWNS_ESCAPE} {...busyRefusal(busy, keep)}>{ACCOUNTS_COPY.keep}</button>
      </div> : null}
    </div> : null}
    {note === null ? null : <p ref={said} role="status" tabIndex={-1} className="outline-none">{note}</p>}
  </div>;
}
