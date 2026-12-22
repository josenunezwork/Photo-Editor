// The desktop Accounts dialog (docs/adr/0277-draft-adr-the-desktop-accounts-dialog.md): API keys, the AI command-line tools' sign-in state,
// and the image engine's planner and sandbox. Loaded with a dynamic import from Preferences and the engine panel, and
// rendered only when the shell reports `keys` or `accounts`; the web build never loads it.
//
// Keys are write-only here: the field holds only what the person types, is emptied on every Save, and no reply carries a
// key (the shell gives the last four characters). Every call that acts for the person goes through
// `desktopAccountsActions.ts` with the person's own event.

import {
  useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent,
  type ReactNode, type RefObject,
} from 'react';
import { clsx } from 'clsx';
import {
  ChevronDown, CircleAlert, CircleCheck, CircleHelp, CircleX, Clock, Cpu, Download, KeyRound, Lock, LogIn, SquareTerminal, UserRoundCog, WifiOff, type LucideIcon,
} from 'lucide-react';
import { Dialog } from '@/ui/primitives/Dialog';
import { BUSY_OVERLAY, BUSY_UNDER } from '@/ui/primitives/buttonStyles';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { DRAFT_ACTIVE_ATTRIBUTE } from '@/ui/primitives/draftInput';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import type {
  DESKTOP_ACCOUNT_CLIS as CONTRACT_ACCOUNT_CLIS, DESKTOP_KEY_PROVIDERS as CONTRACT_KEY_PROVIDERS, DesktopAccountCli, DesktopEnginePlanner,
  DesktopEngineSetup, DesktopKeyProvider,
} from '@/lib/platform/host/desktopBridgeContract';
import {
  ACCOUNTS_COPY as COPY, CLI_NAMES, CLI_WHERE, cantTellNextStep, HELPER_STATE_COPY, KEY_TEST_COPY, PROVIDER_NAMES, cliStatusLine, plannerBaseName,
  plannerLabel, plannerReadiness, plannerReadinessLine, type KeyTestResult, type PlannerReadiness,
} from './accountsCopy';
import { REFUSED, desktopAccountsActionsFor, type DesktopAccountsActions } from './desktopAccountsActions';
import { hasDesktopAccounts, providerKeyStoreForAccounts, useDesktopAccounts, type AccountsKeyStore } from './useDesktopAccounts';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

// Feature code reaches the host only through platformHost, so the contract is imported for types only; these lists are
// pinned to its literals at compile time (a provider or tool added there fails the typecheck here).
const DESKTOP_KEY_PROVIDERS: typeof CONTRACT_KEY_PROVIDERS = Object.freeze(['openai', 'gemini'] as const);
const DESKTOP_ACCOUNT_CLIS: typeof CONTRACT_ACCOUNT_CLIS = Object.freeze(['claude', 'codex', 'gemini', 'agy'] as const);

const BUTTON = `btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover`;
const DANGER_BUTTON = `btn btn-solid btn-danger focus-ring-danger mo-press ${DIALOG_ACTION_HEIGHT_CLASS} shrink-0 rounded border border-transparent bg-danger-action px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover`;
// The Forget question's two buttons own the first Escape (Dialog lets a control marked this way keep it), so Escape
// answers Keep instead of closing the whole dialog.
const OWNS_ESCAPE = { [DRAFT_ACTIVE_ATTRIBUTE]: 'true' } as const;
// Filled, not recessed (docs/design/dialog-language.md): no border at rest, the fill lifts on hover.
const FIELD = 'focus-ring h-8 min-w-0 flex-1 rounded bg-control-fill px-2.5 text-[12px] text-primary transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover';
// Glyphs sit beside the words, never instead of them: each is hidden from screen readers and the sentence stays visible.
function Glyph({ icon: Icon, name, className }: Readonly<{ icon: LucideIcon; name: string; className?: string }>) {
  return <Icon aria-hidden="true" focusable="false" data-accounts-icon={name} size={14} strokeWidth={2}
    className={clsx('shrink-0', className ?? 'text-muted')} />;
}
const KEY_TEST_GLYPH = {
  ok: [CircleCheck, 'test-ok', 'text-[var(--success,currentColor)]'], rejected: [CircleX, 'test-refused', 'text-[var(--danger,currentColor)]'],
  'rate-limited': [Clock, 'test-wait', undefined], unreachable: [WifiOff, 'test-offline', undefined],
  failed: [CircleX, 'test-refused', 'text-[var(--danger,currentColor)]'],
} as const satisfies Record<KeyTestResult, readonly [LucideIcon, string, string | undefined]>;
function cliGlyph(cli: DesktopAccountCli): readonly [LucideIcon, string] {
  if (!cli.installed) return [Download, 'missing'];
  return cli.signedIn === 'yes' ? [CircleCheck, 'signed-in'] : cli.signedIn === 'no' ? [LogIn, 'sign-in'] : [CircleHelp, 'cant-tell'];
}

const ROW = 'grid gap-1 border-t border-hairline py-2.5 first:border-t-0';
// The name column (w-28) plus the row's gap: a key's second lines start under its status, not under its name.
const UNDER_STATUS = 'pl-[120px]';
// What the dialog focuses once its rows are in place: the first control that is there and enabled, in reading order.
const USEFUL_CONTROL = 'button:not([disabled]):not([aria-disabled="true"]), input:not([disabled]), select:not([disabled]), summary';
// Beside its glyph a status shows only what the glyph does not say ("Ends in 1234" by the key, "Signed in" by the
// check); the words dropped stay in the tooltip and, for screen readers, in a hidden lead-in, since glyphs are hidden.
function ShortStatus({ full, lead, shown }: Readonly<{ full: string; lead: string; shown: string }>) {
  return <span className="min-w-0 flex-1" title={full}>{lead !== '' ? <span className="sr-only">{lead}</span> : null}{shown}</span>;
}
/** Signed in / Not signed in already mean installed; Sign-in not confirmed keeps "Installed" so it still says what is known. */
function cliShortStatus(cli: DesktopAccountCli): string {
  if (!cli.installed || cli.signedIn === 'unknown') return cliStatusLine(cli);
  return cli.signedIn === 'yes' ? COPY.signedIn : COPY.notSignedIn;
}

export interface DesktopAccountsDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Opens Preferences when Accounts was reached directly (Settings… / Cmd+,) rather than from inside Preferences. */
  readonly onOpenPreferences?: () => void;
  /** The installed host (`getPlatformHost()`), passed by the opener so this chunk imports no runtime from it. */
  readonly host: PlatformHost;
  /** For tests; the app passes nothing. */
  readonly actions?: DesktopAccountsActions;
  readonly keyStore?: AccountsKeyStore;
}

export function DesktopAccountsDialog({
  open, onOpenChange, onOpenPreferences, host: hostProp, actions: actionsProp, keyStore = providerKeyStoreForAccounts,
}: DesktopAccountsDialogProps) {
  // Read once per mount: the host is installed before the app mounts and never changes after.
  const [host] = useState(() => hostProp);
  const [actions] = useState(() => actionsProp ?? desktopAccountsActionsFor(host));
  const { state, reloadKeys, reloadSetup, checkClis, setSetup } = useDesktopAccounts(host, keyStore, open);
  const engineRunning = state.engineRunning;
  // The last Test answer per key in this dialog, so a planner whose key the provider refused is flagged.
  const [keyTests, setKeyTests] = useState<Partial<Record<DesktopKeyProvider, KeyTestResult>>>({});
  const onTested = useCallback((provider: DesktopKeyProvider, result: KeyTestResult | null) => {
    setKeyTests(current => {
      if (current[provider] === (result ?? undefined)) return current;
      const next = { ...current };
      if (result === null) delete next[provider]; else next[provider] = result;
      return next;
    });
  }, []);
  // The dialog opens on its content (never the close button); once the first reads settle, focus moves to the first
  // useful control, unless the person has already moved it.
  const bodyRef = useRef<HTMLDivElement>(null);
  const focusedOnOpen = useRef(false);
  useEffect(() => {
    if (!open) { focusedOnOpen.current = false; return; }
    if (!state.loaded || focusedOnOpen.current) return;
    focusedOnOpen.current = true;
    const body = bodyRef.current;
    const active = body?.ownerDocument.activeElement ?? null;
    if (body === null || (active !== body && active !== body.ownerDocument.body)) return;
    body.querySelector<HTMLElement>(USEFUL_CONTROL)?.focus();
  }, [open, state.loaded]);
  if (!hasDesktopAccounts(host)) return null;
  const setup = state.setup;
  const clis = state.clis === null ? (host.accounts === null ? null : undefined) : state.clis === 'unreadable' ? null : state.clis.clis;
  const readiness = setup === null ? null : plannerReadiness(setup.planner, clis, keyTests);

  const footer = (
    <>
      {onOpenPreferences ? (
        <div className="mr-auto flex items-center">
          <button
            className={`btn btn-ghost focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} inline-flex shrink-0 items-center whitespace-nowrap rounded px-2 text-[12px] font-medium text-secondary transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-control-fill-hover hover:text-primary`}
            onClick={onOpenPreferences}
            type="button"
          >
            {COPY.openPreferences}
          </button>
        </div>
      ) : null}
      <button className={`${DIALOG_CANCEL_BUTTON_CLASS} shrink-0 whitespace-nowrap`} onClick={() => onOpenChange(false)} type="button">
        {COPY.close}
      </button>
    </>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange} footer={footer} title={COPY.title} description={COPY.description} icon={UserRoundCog} tone="ask"
      surfaceWidthClass="w-[min(620px,calc(100vw-32px))]" initialFocusRef={bodyRef as RefObject<HTMLElement>}>
      <div ref={bodyRef} tabIndex={-1} className="grid gap-4 pt-2 text-[12px] text-secondary outline-none" data-desktop-accounts="true">
        {readiness !== null && setup !== null ? <PlannerNotice readiness={readiness} clis={clis ?? undefined} canCheck={host.accounts !== null}
          checking={state.checkingClis} actions={actions} onCheck={checkClis} onSetup={setSetup} /> : null}
        {setup !== null ? <EngineSection setup={setup} actions={actions} onSetup={setSetup} onRecheck={reloadSetup} clis={clis ?? undefined}
          confirmed={readiness?.kind === 'ready'} /> : null}
        {host.accounts !== null ? <Section heading={COPY.clisHeading} id="accounts-clis" glyph={<Glyph icon={SquareTerminal} name="terminal" />}>
          {state.clis === 'unreadable' ? <p role="status">{COPY.clisUnreadable}</p> : null}
          {state.clis !== null && state.clis !== 'unreadable' ? DESKTOP_ACCOUNT_CLIS.map(id => {
            const cli = (state.clis as { clis: readonly DesktopAccountCli[] }).clis.find(entry => entry.id === id);
            return cli ? <CliRow key={id} cli={cli} checking={state.checkingClis} actions={actions} onCheck={checkClis} /> : null;
          }) : null}
        </Section> : null}
        {host.keys !== null ? <Section heading={COPY.keysHeading} id="accounts-keys" glyph={<Glyph icon={Lock} name="lock" />}>
          {state.keys?.saved === null ? <p role="status">{COPY.keysUnreadable}</p> : null}
          {DESKTOP_KEY_PROVIDERS.map(provider => <KeyRow key={provider} provider={provider}
            saved={state.keys?.saved?.has(provider) ?? false} hint={state.keys?.hints[provider] ?? null}
            loaded={state.keys !== null} listed={state.keys?.saved != null} setup={setup} engineConfigurable={typeof host.engine?.setup === 'function'} engineRunning={engineRunning} actions={actions} store={keyStore}
            onStored={reloadKeys} onSetup={setSetup} onTested={onTested} />)}
        </Section> : null}
      </div>
    </Dialog>
  );
}

export default DesktopAccountsDialog;

function Section({ heading, id, glyph, children }: Readonly<{ heading: string; id: string; glyph?: ReactNode; children: ReactNode }>) {
  return <section aria-labelledby={id} className="grid gap-1.5" data-accounts-section={id}>
    <h3 id={id} className={clsx('flex items-center gap-1.5', DIALOG_SECTION_LABEL_CLASS)}>{glyph}{heading}</h3>
    <div className="grid rounded-floating bg-control-fill px-3">{children}</div>
  </section>;
}

type RowFocus = 'field' | 'test' | 'forget' | 'keep' | 'switch';

function KeyRow({ provider, saved, hint, loaded, listed, setup, engineConfigurable, engineRunning, actions, store, onStored, onSetup, onTested }: Readonly<{
  provider: DesktopKeyProvider; saved: boolean; hint: string | null; loaded: boolean; listed: boolean; setup: DesktopEngineSetup | null;
  engineConfigurable: boolean; engineRunning: boolean; actions: DesktopAccountsActions; store: AccountsKeyStore;
  onStored: () => Promise<void>; onSetup: (setup: DesktopEngineSetup) => void;
  onTested: (provider: DesktopKeyProvider, result: KeyTestResult | null) => void;
}>) {
  const name = PROVIDER_NAMES[provider];
  const fieldId = useId();
  const keyUseSpendId = useId();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<'save' | 'test' | 'forget' | 'switch' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [tested, setTested] = useState<KeyTestResult | null>(null);
  const [switched, setSwitched] = useState(false);
  // Forget asks first: the key cannot be got back from the app once it is gone.
  const [confirming, setConfirming] = useState(false);
  // Save and Forget swap the row's controls, so the pressed one unmounts; this names where focus goes next.
  const [focusNext, setFocusNext] = useState<RowFocus | null>(null);
  const refs: Record<RowFocus, RefObject<HTMLElement | null>> = {
    field: useRef<HTMLInputElement>(null), test: useRef<HTMLButtonElement>(null), forget: useRef<HTMLButtonElement>(null),
    keep: useRef<HTMLButtonElement>(null), switch: useRef<HTMLButtonElement>(null),
  };
  useEffect(() => {
    if (focusNext === null || busy !== null) return;
    // The named control first; if the row turned out differently (a Save whose key list could not be read back),
    // whichever of the row's controls is there, so focus never falls to the page.
    const target = [refs[focusNext], refs.test, refs.field].map(ref => ref.current).find(el => el !== null && !(el as HTMLButtonElement).disabled);
    target?.focus();
    setFocusNext(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refs are stable boxes
  }, [focusNext, busy, saved]);
  // Set when Forget could not turn the engine switch off. It is not a note: save errors and repeated Saves leave it,
  // and it clears only when the switch is confirmed off (a reply, or a setup read that shows it off).
  const [switchStillOn, setSwitchStillOn] = useState(false);
  useEffect(() => { if (setup !== null && !setup.keyUse[provider]) setSwitchStillOn(false); }, [setup, provider]);
  // A different stored key (saved, forgotten) drops the last test's answer.
  useEffect(() => { setTested(null); setConfirming(false); }, [saved, hint]);
  useEffect(() => { onTested(provider, tested); }, [onTested, provider, tested]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = draft;
    // The field empties at once, whatever the outcome, so the key is in the page only while it is typed.
    setDraft('');
    if (value.trim() === '') return;
    setBusy('save'); setNote(null);
    let ok = true;
    try { await store.set(provider, value.trim()); } catch { ok = false; setNote(COPY.saveFailed); }
    await onStored();
    // Saved: Test, the next thing to do. Failed: the field (Save stays off until something is typed again).
    setFocusNext(ok ? 'test' : 'field');
    setBusy(null);
  };
  const test = async (event: ReactMouseEvent<HTMLButtonElement>) => {
    setBusy('test'); setNote(null);
    const result = await actions.testProviderKey(event, provider);
    setBusy(null);
    setFocusNext('test');
    if (result !== REFUSED) setTested(result);
  };
  const askForget = () => { setConfirming(true); setNote(null); setFocusNext('keep'); };
  const keep = () => { setConfirming(false); setFocusNext('forget'); };
  const keepOnEscape = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault(); event.stopPropagation();
    keep();
  };
  const forget = async (event: ReactMouseEvent<HTMLButtonElement>) => {
    setConfirming(false);
    setBusy('forget'); setNote(null);
    // The switch goes off first, whatever the cached value says: a key forgotten with its switch on would start the
    // next key saved with engine spending on. If it cannot be turned off the key is still forgotten, and the person is
    // told the switch stayed on, so they can turn it off or save another key knowingly.
    let switchOnAfter = false;
    if (engineConfigurable) {
      const off = await actions.configureEngine(event, { keyUse: { provider, allowed: false } });
      if (off === REFUSED) { setBusy(null); setFocusNext('forget'); return; }
      if (off === null) switchOnAfter = true; else { setSwitchStillOn(false); onSetup(off); }
    }
    const gone = await store.forget(provider).catch(() => false);
    if (!gone) { setNote(COPY.forgetFailed); setSwitchStillOn(false); }
    // The warning is only for a forgotten key; a key still saved shows its own switch, which is still on.
    else if (switchOnAfter) setSwitchStillOn(true);
    await onStored();
    // Forgotten: the key field, to paste another. Failed: back on Forget.
    setFocusNext(gone ? 'field' : 'forget');
    setBusy(null);
  };
  const allowed = setup?.keyUse[provider] ?? false;
  const toggle = async (event: ReactMouseEvent<HTMLButtonElement>) => {
    setBusy('switch'); setNote(null);
    const next = await actions.configureEngine(event, { keyUse: { provider, allowed: !allowed } });
    setBusy(null);
    setFocusNext('switch');
    if (next === REFUSED) return;
    if (next === null) { setNote(COPY.keyUseFailed); return; }
    if (!next.keyUse[provider]) setSwitchStillOn(false);
    onSetup(next);
    setSwitched(true);
  };

  return <div className={ROW} data-key-row={provider} data-key-saved={saved ? 'true' : 'false'}>
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="w-28 shrink-0 text-primary">{name}</span>
      {saved && confirming ? <div role="group" aria-label={COPY.forgetConfirm(name)} className="flex min-w-0 flex-1 items-center gap-2"
        data-key-forget-confirm onKeyDown={keepOnEscape}>
        <span className="min-w-0 flex-1">{COPY.forgetConfirm(name)}</span>
        <button type="button" className={DANGER_BUTTON} {...OWNS_ESCAPE} disabled={busy !== null} onClick={event => void forget(event)}>{COPY.forget}</button>
        <button ref={refs.keep as RefObject<HTMLButtonElement>} type="button" className={BUTTON} {...OWNS_ESCAPE} disabled={busy !== null} onClick={keep}>{COPY.keep}</button>
      </div> : saved ? <>
        <Glyph icon={KeyRound} name="key" />
        <ShortStatus full={COPY.saved(hint)} lead={hint ? `${COPY.saved(null)} · ` : ''} shown={hint ? `Ends in ${hint}` : COPY.saved(null)} />
        <button ref={refs.test as RefObject<HTMLButtonElement>} type="button" className={BUTTON} disabled={busy !== null} onClick={event => void test(event)}><SteadyLabel busy={busy === 'test'} rest={COPY.test} working={COPY.testing} /></button>
        <button ref={refs.forget as RefObject<HTMLButtonElement>} type="button" className={BUTTON} disabled={busy !== null} onClick={askForget}>{COPY.forget}</button>
      </> : <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={event => void save(event)}>
        <label htmlFor={fieldId} className="sr-only">{COPY.keyField(name)}</label>
        <input ref={refs.field as RefObject<HTMLInputElement>} id={fieldId} type="password" className={FIELD} placeholder={COPY.keyPlaceholder} autoComplete="off" spellCheck={false}
          disabled={!loaded || busy !== null} value={draft} onChange={event => setDraft(event.currentTarget.value)} />
        <button type="submit" className={BUTTON} disabled={!loaded || busy !== null || draft.trim() === ''}><SteadyLabel busy={busy === 'save'} rest={COPY.save} working={COPY.saving} /></button>
      </form>}
    </div>
    {tested !== null ? <p role="status" data-key-test={tested} className={clsx('flex items-center gap-1.5', UNDER_STATUS)}>
      <Glyph icon={KEY_TEST_GLYPH[tested][0]} name={KEY_TEST_GLYPH[tested][1]} className={KEY_TEST_GLYPH[tested][2]} />{KEY_TEST_COPY[tested]}</p> : null}
    {saved && setup !== null ? <div className={clsx('flex items-start gap-2', UNDER_STATUS)}>
      <button ref={refs.switch as RefObject<HTMLButtonElement>} type="button" role="switch" aria-checked={allowed} aria-label={COPY.keyUse} aria-describedby={keyUseSpendId} disabled={busy !== null}
        className={clsx('focus-ring mt-px h-[18px] w-[30px] shrink-0 rounded-full p-0.5 transition-colors duration-150 ease-pro disabled:opacity-40', allowed ? 'bg-accent' : 'bg-[var(--control-edge)]')}
        onClick={event => void toggle(event)}>
        <span aria-hidden="true" className={clsx('block h-3.5 w-3.5 rounded-full [box-shadow:var(--thumb-shadow)] transition-transform duration-150 ease-pro', allowed ? 'translate-x-3 bg-on-accent' : 'translate-x-0 bg-white')} />
      </button>
      <span className="min-w-0 leading-5 text-primary">{COPY.keyUse}<span className="block text-[11px] leading-snug text-muted" id={keyUseSpendId}>{COPY.keyUseSpend}</span>{switched && engineRunning ? <span className="block text-[11px] leading-snug text-muted">{COPY.restartToUse}</span> : null}</span>
    </div> : null}
    {/* A saved key with a readable setup shows its own switch, so the note is for a forgotten key or a hidden switch. */}
    {(switchStillOn && listed && (!saved || setup === null)) || (!saved && listed && setup?.keyUse[provider] === true) ? <p role="status" data-key-switch-still-on>{COPY.forgetSwitchKept}</p> : null}
    {note ? <p role="status">{note}</p> : null}
  </div>;
}

function CliRow({ cli, checking, actions, onCheck }: Readonly<{
  cli: DesktopAccountCli; checking: boolean; actions: DesktopAccountsActions; onCheck: () => Promise<void>;
}>) {
  const [note, setNote] = useState<string | null>(null);
  // Pending until the shell answers, so a double click opens Terminal once. aria-disabled rather than disabled, so
  // the button keeps focus while it waits.
  const [signingIn, setSigningIn] = useState(false);
  const pending = useRef(false);
  const signIn = async (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (pending.current) return;
    pending.current = true; setSigningIn(true);
    try {
      const opened = await actions.signInCli(event, cli.id);
      if (opened !== REFUSED) setNote(opened ? COPY.signInOpened : COPY.signInFailed);
    } finally { pending.current = false; setSigningIn(false); }
  };
  // A changed state (signed in from Terminal) clears the note about Terminal.
  useEffect(() => { setNote(null); }, [cli.signedIn, cli.installed]);
  const [cliIcon, cliIconName] = cliGlyph(cli);
  return <div className={ROW} data-cli-row={cli.id} data-cli-state={cli.installed ? cli.signedIn : 'missing'}>
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="w-28 shrink-0 text-primary">{CLI_NAMES[cli.id]}</span>
      <Glyph icon={cliIcon} name={cliIconName} />
      <ShortStatus full={cliStatusLine(cli)} lead={cliShortStatus(cli) === cliStatusLine(cli) ? '' : `${COPY.installed} · `} shown={cliShortStatus(cli)} />
      {cli.installed && cli.signedIn === 'no' ? <button type="button" className={clsx(BUTTON, 'relative')} aria-disabled={signingIn || undefined} aria-busy={signingIn || undefined}
        onClick={event => void signIn(event)}>{signingIn ? <span data-accounts-icon="signing-in" aria-hidden="true" className={BUSY_OVERLAY}><BusyMark size={14} /></span> : null}
        <span className={signingIn ? BUSY_UNDER : undefined}>{COPY.signIn}</span></button> : null}
      {cli.installed && cli.signedIn === 'unknown' ? <button type="button" className={BUTTON} disabled={checking} onClick={() => void onCheck()}>
        <SteadyLabel busy={checking} rest={COPY.checkAgain} working={COPY.checking} /></button> : null}
    </div>
    {!cli.installed ? <p className="text-muted">{CLI_WHERE[cli.id]}</p> : null}
    {cli.installed && cli.signedIn === 'unknown' ? <p className="text-muted">{cantTellNextStep(cli.id)}</p> : null}
    {note ? <p role="status">{note}</p> : null}
  </div>;
}

function EngineSection({ setup, actions, onSetup, onRecheck, clis, confirmed }: Readonly<{
  clis?: readonly DesktopAccountCli[]; confirmed: boolean;
  setup: DesktopEngineSetup; actions: DesktopAccountsActions; onSetup: (setup: DesktopEngineSetup) => void;
  onRecheck: () => Promise<boolean>;
}>) {
  const selectId = useId();
  const [note, setNote] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const recheck = async () => {
    if (rechecking) return;
    setRechecking(true); setNote(null);
    try {
      if (!(await onRecheck())) setNote(COPY.sandboxCheckFailed);
    } finally { setRechecking(false); }
  };
  const pick = async (event: ChangeEvent<HTMLSelectElement>) => {
    const planner = event.currentTarget.value as DesktopEnginePlanner;
    setNote(null);
    const next = await actions.configureEngine(event, { planner });
    if (next === REFUSED) return;
    if (next === null) setNote(COPY.plannerFailed);
    else onSetup(next);
  };
  const startSandbox = async (event: ReactMouseEvent<HTMLButtonElement>) => {
    setStarting(true); setNote(null);
    const next = await actions.startEngineSandbox(event);
    setStarting(false);
    if (next === REFUSED) return;
    if (next === null) setNote(COPY.sandboxFailed);
    else onSetup(next);
  };
  return <Section heading={COPY.engineHeading} id="accounts-engine" glyph={<Glyph icon={Cpu} name="chip" />}>
    <div className={ROW}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <label htmlFor={selectId} className="w-28 shrink-0 text-primary">{COPY.plannerLabel}</label>
        <span className="relative flex min-w-0 flex-1">
          <select id={selectId} className={clsx(FIELD, 'appearance-none pr-7')} value={setup.planner.chosen ?? ''} onChange={event => void pick(event)}
            aria-invalid={confirmed ? undefined : true} data-planner-confirmed={confirmed ? 'true' : 'false'}>
            {setup.planner.chosen === null ? <option value="" disabled>{COPY.plannerNone}</option> : null}
            {setup.planner.choices.map(choice => <option key={choice} value={choice}>{plannerLabel(choice, clis)}</option>)}
          </select>
          <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
        </span>
      </div>
    </div>
    <div className={ROW} data-engine-sandbox={setup.sandbox}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="w-28 shrink-0 text-primary">{COPY.helperLabel}</span>
        {starting ? <span data-accounts-icon="starting" aria-hidden="true" className="inline-flex shrink-0"><BusyMark size={14} /></span> : null}
        {!starting && note === COPY.sandboxFailed ? <Glyph icon={CircleAlert} name="sandbox-failed" /> : null}
        <span className="min-w-0 flex-1">{starting ? COPY.startingSandbox : HELPER_STATE_COPY[setup.sandbox]}</span>
        {setup.sandbox === 'not-installed' ? <button type="button" className={BUTTON} disabled={rechecking} aria-busy={rechecking || undefined}
          onClick={() => void recheck()}><SteadyLabel busy={rechecking} rest={COPY.checkAgain} working={COPY.checking} /></button> : null}
        {setup.sandbox === 'not-installed' ? <details className="w-full text-muted">
          <summary className="focus-ring -mx-1 cursor-pointer rounded px-1 py-0.5 transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary">{COPY.sandboxHowToSummary}</summary>
          <p>{COPY.sandboxHowTo}</p>
        </details> : null}
        {setup.sandbox === 'stopped' ? <button type="button" className={BUTTON} disabled={starting} onClick={event => void startSandbox(event)}>{COPY.startSandbox}</button> : null}
      </div>
      {note === COPY.sandboxCheckFailed ? <p role="status">{note}</p> : null}
    </div>
    {COPY.nativeModels[setup.nativeModels] !== null ? <div className={ROW} data-engine-native={setup.nativeModels}><p>{COPY.nativeModels[setup.nativeModels]}</p></div> : null}
    {note && note !== COPY.sandboxCheckFailed ? <p role="status">{note}</p> : null}
  </Section>;
}

/**
 * Says plainly when Ask has no planner confirmed working, with the one thing to do about it. It never changes the
 * planner by itself: "Use …" is offered only for a signed-in tool, and acts on the person's click.
 */
function PlannerNotice({ readiness, clis, canCheck, checking, actions, onCheck, onSetup }: Readonly<{
  readiness: PlannerReadiness; clis?: readonly DesktopAccountCli[]; canCheck: boolean; checking: boolean;
  actions: DesktopAccountsActions; onCheck: () => Promise<void>; onSetup: (setup: DesktopEngineSetup) => void;
}>) {
  const [note, setNote] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const pending = useRef(false);
  const line = plannerReadinessLine(readiness);
  useEffect(() => { setNote(null); }, [line]);
  if (line === null || readiness.kind === 'ready' || readiness.kind === 'checking') return null;
  const cliId = readiness.kind === 'unconfirmed' ? readiness.cli : null;
  const cli = cliId === null ? undefined : clis?.find(entry => entry.id === cliId);
  const signIn = async (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (pending.current || cliId === null) return;
    pending.current = true; setSigningIn(true);
    try {
      const opened = await actions.signInCli(event, cliId);
      if (opened !== REFUSED) setNote(opened ? COPY.signInOpened : COPY.signInFailed);
    } finally { pending.current = false; setSigningIn(false); }
  };
  const switchTo = readiness.switchTo;
  const use = async (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (switchTo === null) return;
    setNote(null);
    const next = await actions.configureEngine(event, { planner: switchTo });
    if (next === REFUSED) return;
    if (next === null) setNote(COPY.plannerFailed); else onSetup(next);
  };
  const reason = readiness.kind === 'unconfirmed' ? readiness.reason : 'none';
  return <div role="status" data-planner-notice={reason}
    className="grid gap-2 rounded-floating bg-warn-surface px-3 py-2.5 text-primary">
    <p className="flex items-start gap-1.5"><Glyph icon={CircleAlert} name="planner-unconfirmed" className="mt-0.5 text-[var(--warn)]" />
      <span className="min-w-0 flex-1">{line}</span></p>
    <div className="flex flex-wrap items-center gap-2">
      {reason === 'not-signed-in' && cli?.installed ? <button type="button"
        className={clsx(BUTTON, 'aria-disabled:cursor-wait')} aria-disabled={signingIn || undefined} aria-busy={signingIn || undefined}
        onClick={event => void signIn(event)}>{COPY.signIn}</button> : null}
      {reason === 'cant-tell' && canCheck ? <button type="button" className={BUTTON} disabled={checking} onClick={() => void onCheck()}>
        <SteadyLabel busy={checking} rest={COPY.checkAgain} working={COPY.checking} /></button> : null}
      {switchTo !== null ? <button type="button" className={BUTTON} onClick={event => void use(event)}>{COPY.switchPlanner(plannerBaseName(switchTo))}</button> : null}
    </div>
    {note ? <p>{note}</p> : null}
  </div>;
}
