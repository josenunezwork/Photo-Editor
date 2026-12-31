// The desktop Power screen (docs/adr/2082-draft-adr-one-screen-says-what-drives-the-mac-app.md): what does the thinking, what makes pictures, and the accounts
// behind them. Loaded with a dynamic import from Preferences and the engine panel, and rendered only when the shell reports
// `keys` or `accounts`; the web build never loads it. It stays in one file because the on-demand chunk is pinned by path
// (`DESKTOP_HOST_ON_DEMAND_SOURCE_PATHS`): a new module here would be installed for every browser user.
//
// Keys are write-only here: the field holds only what the person types, is emptied on every Save, and no reply carries a
// key (the shell gives the last four characters). Every call that acts for the person goes through
// `desktopAccountsActions.ts` with the person's own event.

import {
  useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent,
  type ReactNode, type RefObject,
} from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { clsx } from 'clsx';
import {
  ChevronDown, CircleAlert, CircleCheck, CircleX, Clock, Code, Image, ImageOff, KeyRound, Lightbulb, MoreHorizontal, SquareTerminal,
  Terminal, WifiOff, type LucideIcon,
} from 'lucide-react';
import { UserCog } from '@/ui/icons/moreIcons';
import { Dialog } from '@/ui/primitives/Dialog';
import { BUSY_OVERLAY, BUSY_UNDER, BUTTON_DANGER, BUTTON_GHOST, BUTTON_ICON_SMALL, BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { DRAFT_ACTIVE_ATTRIBUTE } from '@/ui/primitives/draftInput';
import { MENU_PLACEMENT, MENU_ROW_DANGER_CLASS, MENU_SURFACE_CLASS, ignoreInClosingMenu } from '@/ui/primitives/menuStyles';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import type {
  DESKTOP_ACCOUNT_CLIS as CONTRACT_ACCOUNT_CLIS, DESKTOP_KEY_PROVIDERS as CONTRACT_KEY_PROVIDERS, DesktopAccountCli, DesktopAccountCliId,
  DesktopEngineConfigure, DesktopEnginePictures, DesktopEnginePlanner, DesktopEngineSetup, DesktopKeyProvider,
} from '@/lib/platform/host/desktopBridgeContract';
import {
  ACCOUNTS_COPY as COPY, CLI_NAMES, CLI_WHERE, HELPER_STATE_COPY, KEY_NAMES, KEY_TEST_COPY, PICTURE_SOURCES, PROVIDER_NAMES, SOURCE_STATE_COPY,
  THINKING_SOURCES, accountState, agyPicturesRefusal, canChoose, cantTellNextStep, engineInputs, keysStopped, picturesHeld, picturesFoundLine, picturesHeldLine, picturesReport, picturesHeldText, picturesRequest, plannerReadiness, plannerReadinessLine, powerSuggestion,
  thinkingRequest, type AccountFacts, type KeyTestResult, type PicturesHeld, type PlannerReadiness, type PowerSource, type PowerSuggestion, type SourceAccount, type SourceState,
} from './accountsCopy';
import { AskWayChoice } from './AskWayChoice';
import { SavedClaudeKey } from './SavedClaudeKey';
import { ASK_WAY_CHOICE_COPY, enginePlannerLine } from './askWayChoiceCopy';
import { REFUSED, desktopAccountsActionsFor, type DesktopAccountsActions, type RestartOutcome } from './desktopAccountsActions';
import { hasDesktopAccounts, providerKeyStoreForAccounts, useDesktopAccounts, type AccountsKeyStore } from './useDesktopAccounts';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { usePictureRest } from '@/lib/shell/pictureRest';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

// Feature code reaches the host only through platformHost, so the contract is imported for types only; these lists are
// pinned to its literals at compile time (a provider or tool added there fails the typecheck here).
const DESKTOP_KEY_PROVIDERS: typeof CONTRACT_KEY_PROVIDERS = Object.freeze(['openai', 'gemini'] as const);
const DESKTOP_ACCOUNT_CLIS: typeof CONTRACT_ACCOUNT_CLIS = Object.freeze(['claude', 'codex', 'gemini', 'agy'] as const);

// These controls own the first Escape (Dialog lets a control marked this way keep it), so Escape answers the question or
// closes the open list instead of closing the whole dialog.
const OWNS_ESCAPE = { [DRAFT_ACTIVE_ATTRIBUTE]: 'true' } as const;
type Click = ReactMouseEvent<HTMLButtonElement>;
type Job = 'thinking' | 'pictures';

// Glyphs sit beside the words, never instead of them: each is hidden from screen readers and the sentence stays visible.
function Glyph({ icon: Icon, name, className, size = 14 }: Readonly<{ icon: LucideIcon; name: string; className?: string; size?: number }>) {
  return <Icon aria-hidden="true" focusable="false" data-accounts-icon={name} size={size} strokeWidth={size > 14 ? 1.5 : 2}
    className={clsx('shrink-0', className ?? 'text-muted')} />;
}
const KEY_TEST_GLYPH = {
  ok: [CircleCheck, 'test-ok', 'text-success'], rejected: [CircleX, 'test-refused', 'text-danger'],
  'rate-limited': [Clock, 'test-wait', undefined], unreachable: [WifiOff, 'test-offline', undefined],
  failed: [CircleX, 'test-refused', 'text-danger'],
} as const satisfies Record<KeyTestResult, readonly [LucideIcon, string, string | undefined]>;
const CLI_MARKS = { claude: Terminal, codex: Code, gemini: SquareTerminal, agy: SquareTerminal } as const satisfies Record<DesktopAccountCliId, LucideIcon>;

/** The source's mark in its own tile: 28 px in a list or an account, 44 px on a card. */
function Mark({ account, large = false, lit = false }: Readonly<{ account: SourceAccount; large?: boolean; lit?: boolean }>) {
  const icon = account === null ? ImageOff : 'key' in account ? KeyRound : CLI_MARKS[account.cli];
  return <span aria-hidden="true" className={clsx('flex shrink-0 items-center justify-center', large ? 'h-11 w-11 rounded-floating' : 'h-7 w-7 rounded',
    'bg-control-fill', lit ? 'text-primary' : 'text-secondary')}><Glyph icon={icon} name="mark" size={large ? 22 : 14} className="text-inherit" /></span>;
}

const STATE_DOT: Record<SourceState, string> = {
  ready: 'bg-success', unconfirmed: 'bg-warn', 'not-signed-in': 'bg-warn', 'key-refused': 'bg-danger', unreadable: 'bg-warn', refused: 'bg-warn',
  'not-installed': 'bg-[var(--control-edge)]', 'no-key': 'bg-[var(--control-edge)]', checking: 'bg-[var(--control-edge)]',
};
/** A dot and its words together: the colour never says anything the words do not. */
function StateWords({ state, extra }: Readonly<{ state: SourceState; extra?: string }>) {
  return <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] text-secondary" data-source-state={state}>
    <span aria-hidden="true" className={clsx('h-2 w-2 shrink-0 rounded-full', STATE_DOT[state])} />
    <span>{SOURCE_STATE_COPY[state]}{extra ? ` · ${extra}` : ''}</span></span>;
}

const WARN_LINE = 'flex items-start gap-1.5';
// What the dialog focuses once its rows are in place: the first control that is there and enabled, in reading order.
const USEFUL_CONTROL = 'button:not([disabled]):not([aria-disabled="true"]):not([tabindex="-1"]), input:not([disabled]), summary';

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

const OUTCOME_COPY: Partial<Record<RestartOutcome, string>> = {
  busy: COPY.engineBusy, 'next-start': COPY.nextStart, failed: COPY.restartFailed,
};

/** One save at a time, then the restart that puts it to use. `phase` names the cards that show it. */
interface Applying { readonly jobs: readonly Job[]; readonly phase: 'saving' | 'restarting' }

function useApply(actions: DesktopAccountsActions, setup: DesktopEngineSetup | null, setSetup: (setup: DesktopEngineSetup) => void, reloadSetup: () => Promise<boolean>,
  /** Called as a restart begins; what it answers is called when that ends, with whether the engine let go of the keys it held. */
  onRestarting: () => (released: boolean) => void) {
  const [applying, setApplying] = useState<Applying | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // A ref, not the state: a second click can arrive before React has drawn the first.
  const pending = useRef(false);
  const restart = async (click: Click, jobs: readonly Job[]) => {
    setApplying({ jobs, phase: 'restarting' });
    const ended = onRestarting();
    const outcome = await actions.restartEngine(click);
    // Which keys the engine holds changed with it; the reply to the save was from before.
    // With nothing saved in the same click, an engine that has ended meanwhile holds nothing any more either.
    if (outcome === 'restarted' || outcome === 'failed' || (outcome === 'idle' && jobs.length === 0)) await reloadSetup();
    ended(outcome === 'restarted' || outcome === 'idle');
    return outcome;
  };
  /** The restart alone, for a key the running engine still holds. A no is said by the button that asked. */
  const restartNow = async (click: Click): Promise<RestartOutcome | typeof REFUSED> => {
    if (pending.current) return REFUSED;
    pending.current = true; setNote(null);
    try {
      const outcome = await restart(click, []);
      if (outcome === 'failed') setNote(COPY.restartAloneFailed);
      return outcome;
    } finally { pending.current = false; setApplying(null); }
  };
  /** True once the choice is saved; the restart goes on behind it. */
  const save = async (click: Click, request: DesktopEngineConfigure): Promise<boolean> => {
    if (pending.current) return false;
    pending.current = true;
    const jobs: Job[] = [...(request.planner !== undefined ? ['thinking' as const] : []), ...(request.pictures !== undefined ? ['pictures' as const] : [])];
    setNote(null); setApplying({ jobs, phase: 'saving' });
    const done = () => { pending.current = false; setApplying(null); };
    const next = await actions.configureEngine(click, request);
    if (next === REFUSED || next === null) { done(); if (next === null) setNote(COPY.choiceFailed); return false; }
    setSetup(next);
    if (engineInputs(next) === engineInputs(setup)) done();
    else void restart(click, jobs).then(outcome => { setNote(outcome === REFUSED ? null : OUTCOME_COPY[outcome] ?? null); }).finally(done);
    return true;
  };
  return { applying, note, save, restartNow };
}

export function DesktopAccountsDialog({
  open, onOpenChange, onOpenPreferences, host: hostProp, actions: actionsProp, keyStore = providerKeyStoreForAccounts,
}: DesktopAccountsDialogProps) {
  // Read once per mount: the host is installed before the app mounts and never changes after.
  const [host] = useState(() => hostProp);
  const [actions] = useState(() => actionsProp ?? desktopAccountsActionsFor(host));
  const { state, reloadKeys, reloadSetup, checkClis, setSetup } = useDesktopAccounts(host, keyStore, open);
  // The last Test answer per key in this dialog, so a source whose key the provider refused is flagged.
  const [keyTests, setKeyTests] = useState<Partial<Record<DesktopKeyProvider, KeyTestResult>>>({});
  const onTested = useCallback((provider: DesktopKeyProvider, result: KeyTestResult | null) => {
    setKeyTests(current => {
      if (current[provider] === (result ?? undefined)) return current;
      const next = { ...current };
      if (result === null) delete next[provider]; else next[provider] = result;
      return next;
    });
  }, []);
  const setup = state.setup;
  // How often each key was saved here, so its tile drops what Test said about the one before, and the keys saved while
  // the running engine held an earlier one, each with its place in the order of saves: a key saved while the engine is
  // already restarting may have come too late for it, even when this restart is the first to give it that provider's key.
  const [saves, setSaves] = useState<Partial<Record<DesktopKeyProvider, number>>>({});
  const [outdated, setOutdated] = useState<ReadonlyMap<DesktopKeyProvider, number>>(new Map());
  const replaced = useRef(0);
  const engineRestarting = useRef(false);
  const onReplaced = async (provider: DesktopKeyProvider) => {
    const order = replaced.current += 1;
    if (engineRestarting.current || setup?.keysInUse?.includes(provider)) setOutdated(current => new Map(current).set(provider, order));
    await reloadKeys();
    // Together with the new key, so a list never draws the refusal of the old one again.
    onTested(provider, null);
    setSaves(current => ({ ...current, [provider]: (current[provider] ?? 0) + 1 }));
  };
  const restartNow = async (click: Click) => {
    const outcome = await apply.restartNow(click);
    if (outcome === 'restarted' || outcome === 'idle') await reloadKeys();
    return outcome;
  };
  const rest = usePictureRest(state => state.rest);
  const isNewAskOn = useProgramBoxWindow(({ on }) => on);
  const paidImagesOff = usePaidImageGenerationPreference(preference => preference.choice) === false;
  const apply = useApply(actions, setup, setSetup, reloadSetup, () => {
    const before = replaced.current;
    engineRestarting.current = true;
    return released => {
      engineRestarting.current = false;
      if (released) setOutdated(current => new Map([...current].filter(([, order]) => order > before)));
    };
  });
  const [choosing, setChoosing] = useState<Job | null>(null);
  useEffect(() => { if (!open) { setChoosing(null); setOutdated(new Map()); } }, [open]);
  const cards: Record<Job, RefObject<HTMLButtonElement>> = { thinking: useRef<HTMLButtonElement>(null), pictures: useRef<HTMLButtonElement>(null) };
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
  const clis = state.clis === null ? (host.accounts === null ? null : undefined) : state.clis === 'unreadable' ? null : state.clis.clis;
  const facts: AccountFacts = { clis, savedKeys: host.keys === null ? null : state.keys?.saved ?? (state.keys === null ? undefined : null), keyTests };
  const readiness = setup === null ? null : plannerReadiness(setup.planner, clis, keyTests);
  // Built only from settled reads, so it never flashes up and changes under the pointer.
  const suggestion = setup === null || !state.loaded || apply.applying !== null ? null : powerSuggestion(setup, facts);
  const closeList = () => {
    const job = choosing;
    setChoosing(null);
    if (job !== null) cards[job].current?.focus();
  };
  const choose = async (click: Click, request: DesktopEngineConfigure) => {
    // The list goes and its card takes focus once the choice is saved; a refused save leaves the list to try again.
    if (await apply.save(click, request)) closeList();
  };
  const held = setup === null || apply.applying?.jobs.includes('pictures') ? null : picturesHeld(setup, facts);
  // What makes pictures now is the running engine's word alone; with no engine running, what the next one is set to use.
  const running = setup?.picturesInUse ?? null;
  const making: readonly DesktopEnginePictures[] = running !== null ? picturesReport(setup)?.uses ?? []
    : setup?.pictures?.chosen != null && agyPicturesRefusal(setup.pictures.chosen, facts) === null ? [setup.pictures.chosen] : [];
  const drives = (account: SourceAccount): readonly Job[] => setup === null || account === null ? [] : [
    ...(sameAccount(THINKING_SOURCES.find(source => source.id === setup.planner.chosen)?.account, account) ? ['thinking' as const] : []),
    ...(making.some(id => sameAccount(PICTURE_SOURCES[id].account, account)) ? ['pictures' as const] : []),
  ];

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

  // With the new Ask the screen asks one thing first: how Ask runs. What the image engine alone uses is closed below it.
  const askWay = isNewAskOn ? host.askWay ?? null : null, claude = accountState({ cli: 'claude' }, facts);
  const phase = (job: Job) => apply.applying?.jobs.includes(job) ? apply.applying.phase : null;
  const thinking = setup === null ? undefined : THINKING_SOURCES.find(source => source.id === setup.planner.chosen);
  const pictures = setup?.pictures, isRow = askWay !== null;
  const toggle = (job: Job) => setChoosing(current => (current === job ? null : job));
  const thinkingCard = setup === null ? null : <PowerCard job="thinking" cardRef={cards.thinking} open={choosing === 'thinking'} phase={phase('thinking')} onToggle={() => toggle('thinking')} isRow={isRow}
    source={thinking ?? null} {...thinkingLine(thinking, readiness)} />;
  const picturesCard = setup === null || pictures === undefined ? null : <PowerCard job="pictures" cardRef={cards.pictures} open={choosing === 'pictures'} phase={phase('pictures')} isRow={isRow}
    onToggle={() => toggle('pictures')} source={picturesSource(pictures)} {...picturesLine(setup, facts, paidImagesOff, rest, held)} />;
  const thinkingList = setup !== null && choosing === 'thinking' ? <ChoiceList key="thinking" job="thinking" sources={THINKING_SOURCES} current={setup.planner.chosen} tellsWhere={isRow}
    settled={setup.planner.saved === undefined || setup.planner.saved === setup.planner.chosen} setup={setup} request={id => thinkingRequest(id, setup)} facts={facts} busy={apply.applying !== null} choose={choose} close={closeList} checking={state.checkingClis}
    onCheck={checkClis} actions={actions} store={keyStore} onStored={reloadKeys} onReplaced={onReplaced} /> : null;
  const picturesList = setup !== null && choosing === 'pictures' && pictures !== undefined ? <ChoiceList key="pictures" job="pictures" sources={pictures.choices.map(id => PICTURE_SOURCES[id])} tellsWhere={isRow}
    current={pictures.chosen} settled={pictures.saved === pictures.chosen} held={held !== null} setup={setup} request={picturesRequest} facts={facts} busy={apply.applying !== null} choose={choose} close={closeList}
    checking={state.checkingClis} onCheck={checkClis} actions={actions} store={keyStore} onStored={reloadKeys} onReplaced={onReplaced} /> : null;
  // Seen first, reached after the cards: the cards are what the screen is for, the suggestion a shortcut to them.
  const suggested = suggestion !== null ? <Suggestion suggestion={suggestion} onUse={click => {
    // The button goes as soon as it is pressed; the card it fills is where its result shows.
    cards[suggestion.request.planner !== undefined ? 'thinking' : 'pictures'].current?.focus();
    void apply.save(click, suggestion.request);
  }} /> : null;
  // Claude's own step stands in "How Ask runs" already.
  const isClaudesTrouble = isRow && readiness?.kind === 'unconfirmed' && readiness.cli === 'claude';
  const plannerNotice = readiness !== null && suggestion?.request.planner === undefined && !isClaudesTrouble ? <PlannerNotice readiness={readiness} line={isRow ? enginePlannerLine(readiness) : plannerReadinessLine(readiness)} clis={clis ?? undefined} canCheck={host.accounts !== null}
    checking={state.checkingClis} actions={actions} onCheck={checkClis} /> : null;
  const keyTile = (provider: DesktopKeyProvider, isBare = false) => <KeyTile key={provider} provider={provider} jobs={isRow ? [] : drives({ key: provider })} isBare={isBare}
    saved={state.keys?.saved?.has(provider) ?? false} hint={state.keys?.hints[provider] ?? null}
    loaded={state.keys !== null} listed={state.keys?.saved != null} setup={setup} engineConfigurable={typeof host.engine?.setup === 'function'}
    actions={actions} store={keyStore} onStored={reloadKeys} onSetup={setSetup} onTested={onTested} saves={saves[provider] ?? 0}
    outdated={outdated.has(provider)} onReplaced={onReplaced} restarting={apply.applying !== null} onRestart={restartNow} />;
  const unread = <>
    {state.clis === 'unreadable' ? <p role="status">{COPY.clisUnreadable}</p> : null}
    {host.keys !== null && state.keys?.saved === null ? <p role="status">{COPY.keysUnreadable}</p> : null}
  </>;
  const mac = setup !== null ? <Section heading={COPY.macHeading} id="accounts-mac">
    <MacRow setup={setup} actions={actions} onSetup={setSetup} onRecheck={reloadSetup} />
  </Section> : null;
  // Worth hearing about from anywhere on the screen, so it is not inside the card, which is a button.
  const said = <>
    <p role="status" className="sr-only">{apply.applying?.phase === 'restarting' ? COPY.restarting : ''}</p>
    {apply.note !== null ? <p role="status" data-power-note className="-mt-2 text-primary">{apply.note}</p> : null}
    {held !== null ? <HeldNotice held={held} restarting={apply.applying !== null} onRestart={restartNow} onReleased={() => cards.pictures.current?.focus()} /> : null}
  </>;
  const pictureAccount = pictures === undefined ? null : picturesSource(pictures)?.account ?? null, pictureKey = host.keys !== null && pictureAccount !== null && 'key' in pictureAccount ? pictureAccount.key : null;
  // An account is signed in to, or a key added, where it is chosen. What is left are other keys that are there or in use, to test or forget.
  const otherKeys = host.keys === null ? [] : KEY_TILES.filter(provider => provider !== pictureKey && (state.keys?.saved?.has(provider) === true || setup?.keysInUse?.includes(provider) === true || setup?.keyUse[provider] === true));
  const isPlannerSuggested = suggestion?.request.planner !== undefined;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} footer={footer} title={COPY.title} description={askWay === null ? COPY.description : ASK_WAY_CHOICE_COPY.description} icon={UserCog} tone="ask"
      surfaceWidthClass="w-[min(720px,calc(100vw-24px))]" initialFocusRef={bodyRef as RefObject<HTMLElement>}>
      {askWay !== null ? <div ref={bodyRef} tabIndex={-1} className="flex flex-col gap-4 pt-3 text-[12px] text-secondary outline-none" data-desktop-accounts="true">
        <AskWayChoice askWay={askWay} plan={claude}
          planStep={<NextStep key={claude} account={{ cli: 'claude' }} state={claude} checking={state.checkingClis} actions={actions} onCheck={checkClis} />} />
        {picturesCard !== null ? <Section heading={COPY.pictures} id="accounts-pictures">
          <div className="flex flex-wrap items-center gap-1.5 rounded-floating bg-control-fill p-1.5" data-power-cards>
            {picturesCard}
            {pictureKey !== null && choosing !== 'pictures' ? keyTile(pictureKey, true) : null}
          </div>
          {picturesList}
        </Section> : null}
        {said}
        {isPlannerSuggested ? null : suggested}
        {unread}
        {setup !== null || otherKeys.length > 0 ? <details className="group" data-power-engine>
          <summary className={clsx(DIALOG_SECTION_LABEL_CLASS, 'focus-ring -mx-1 flex w-fit cursor-pointer list-none items-center gap-1.5 rounded px-1 py-0.5 hover:text-primary [&::-webkit-details-marker]:hidden')}>
            <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 -rotate-90 transition-transform duration-[var(--motion-fast)] ease-pro group-open:rotate-0" />
            {ASK_WAY_CHOICE_COPY.engineHeading}
            {isPlannerSuggested || (plannerNotice !== null && readiness?.kind !== 'ready' && readiness?.kind !== 'checking') ? <span title={ASK_WAY_CHOICE_COPY.engineNeeds}><Glyph icon={CircleAlert} name="engine-needs" className="text-warn" /><span className="sr-only">{ASK_WAY_CHOICE_COPY.engineNeeds}</span></span> : null}
          </summary>
          <div className="flex flex-col gap-3 pt-2">
            {isPlannerSuggested ? suggested : null}
            {thinkingCard}
            {thinkingList}
            {plannerNotice}
            {otherKeys.length > 0 ? <div className="grid grid-cols-3 gap-2">{otherKeys.map(provider => keyTile(provider))}</div> : null}
            {mac}
          </div>
        </details> : null}
      </div> : <div ref={bodyRef} tabIndex={-1} className="flex flex-col gap-5 pt-4 text-[12px] text-secondary outline-none" data-desktop-accounts="true">
        {setup !== null ? <div className="grid gap-3" data-power-cards>
          <div className={clsx('grid gap-3', pictures !== undefined && 'grid-cols-2')}>
            {thinkingCard}
            {picturesCard}
          </div>
          {thinkingList}
          {picturesList}
        </div> : null}
        {said}
        {suggested}
        {plannerNotice}
        <Section heading={COPY.accountsHeading} id="accounts-tiles">
          {unread}
          <div className="grid grid-cols-3 gap-2">
            {DESKTOP_ACCOUNT_CLIS.map(id => {
              const cli = clis?.find(entry => entry.id === id);
              return cli ? <CliTile key={id} cli={cli} jobs={drives({ cli: id })} checking={state.checkingClis} actions={actions} onCheck={checkClis} /> : null;
            })}
            {host.keys !== null ? KEY_TILES.map(provider => keyTile(provider)) : null}
          </div>
          {host.askWay ? <SavedClaudeKey askWay={host.askWay} /> : null}
        </Section>
        {mac}
      </div>}
    </Dialog>
  );
}

export default DesktopAccountsDialog;

// Gemini first, as in the Pictures list; the names come from the contract's own list.
const KEY_TILES: readonly DesktopKeyProvider[] = [...DESKTOP_KEY_PROVIDERS].reverse();

function sameAccount(a: SourceAccount | undefined, b: SourceAccount): boolean {
  if (a == null || b === null) return false;
  return 'key' in a ? 'key' in b && a.key === b.key : 'cli' in b && a.cli === b.cli;
}

/** The card's line for the planner: what it costs, or why it cannot be counted on. */
function thinkingLine(source: PowerSource<DesktopEnginePlanner> | undefined, readiness: PlannerReadiness | null): { readonly line: string; readonly warn: boolean } {
  if (source === undefined) return { line: '', warn: false };
  if (readiness?.kind !== 'unconfirmed') return { line: source.cost, warn: false };
  const state: SourceState = readiness.reason === 'cant-tell' ? 'unconfirmed' : readiness.reason;
  return { line: SOURCE_STATE_COPY[state], warn: true };
}

type Pictures = NonNullable<DesktopEngineSetup['pictures']>;
/** What the card names: what is used, else a saved choice that cannot be used, so the person sees which one stopped. */
function picturesSource(pictures: Pictures): PowerSource<DesktopEnginePictures> | null {
  const id = pictures.chosen ?? pictures.saved;
  return id === null ? null : PICTURE_SOURCES[id];
}
function picturesLine(setup: DesktopEngineSetup, facts: AccountFacts, paidImagesOff: boolean, rest: ReturnType<typeof usePictureRest.getState>['rest'], held: PicturesHeld | null): { readonly line: string; readonly warn: boolean } {
  const pictures = setup.pictures;
  if (pictures === undefined) return { line: '', warn: false };
  // First what the running engine says of itself. Nothing below may say otherwise.
  if (setup.picturesInUse === 'checking') return { line: COPY.picturesChecking, warn: false };
  const now = picturesReport(setup);
  // Whatever still gets photos, and can be charged, comes before why the choice itself does not work.
  if (held !== null && (held.now === null || held.now.uses.length > 0)) return { line: picturesHeldLine(held), warn: true };
  const source = picturesSource(pictures);
  if (now !== null && now.uses.length > 0 && pictures.chosen === null) return { line: picturesFoundLine(now.uses), warn: true };
  if (source === null) return { line: held === null ? '' : picturesHeldLine(held), warn: held !== null };
  const state = accountState(source.account, facts);
  const inUse = now !== null && pictures.chosen !== null && pictures.chosen !== 'none' && now.uses.includes(pictures.chosen);
  const missing = state === 'not-installed' || state === 'refused';
  if (missing && pictures.chosen === null) return { line: COPY.picturesNoTool(source.name), warn: true };
  // Not whether the app can find it, which the engine has settled, but whether its account works.
  if (state === 'not-signed-in' || state === 'key-refused' || !inUse && (missing || state === 'unreadable')) return { line: SOURCE_STATE_COPY[state], warn: true };
  if (pictures.chosen === null && source.account !== null && 'cli' in source.account) {
    // Gone when the setup was read. The tool list may not know yet, not answer, or have found it since.
    return { line: state === 'checking' ? COPY.checking : facts.clis === null ? COPY.clisUnreadable : COPY.picturesNoTool(source.name), warn: true };
  }
  if (pictures.chosen === null) return { line: state === 'no-key' ? COPY.picturesNoKey : COPY.picturesNotAllowed, warn: true };
  // The engine refuses such a version too; here the person hears it before a picture is asked for.
  const refusal = inUse ? null : agyPicturesRefusal(pictures.chosen, facts);
  if (refusal !== null) return { line: `${refusal} ${COPY.picturesOffRefused}`, warn: true };
  if (held !== null) return { line: picturesHeldLine(held), warn: true };
  if (now !== null && !inUse && now.uses.length > 0) return { line: picturesFoundLine(now.uses), warn: true };
  if (now !== null && !inUse && pictures.chosen !== 'none') return state === 'checking' ? { line: COPY.checking, warn: false } : { line: COPY.picturesNotUsed, warn: true };
  if (paidImagesOff && source.account !== null) return { line: COPY.paidImagesOff, warn: true };
  if (rest !== null && rest.provider === pictures.chosen) return { line: rest.text, warn: true };
  if (state === 'unconfirmed') return { line: COPY.cantTell, warn: true };
  // From before there was a choice: with both keys allowed the engine tries Gemini, then OpenAI. Both can spend, so both are named.
  const backup = pictures.chosen === 'gemini' && (now !== null ? now.uses.includes('openai') : pictures.saved === null && setup.keyUse.openai && facts.savedKeys?.has('openai'));
  return { line: backup ? `${source.cost} · ${COPY.backup(KEY_NAMES.openai)}` : source.cost, warn: false };
}

/** The running engine differs from the saved choice. The restart is the person's to press; this goes with it. */
function HeldNotice({ held, restarting, onRestart, onReleased }: Readonly<{
  held: PicturesHeld; restarting: boolean; onRestart: (click: Click) => Promise<RestartOutcome | typeof REFUSED>; onReleased: () => void;
}>) {
  const [refusal, setRefusal] = useState<string | null>(null);
  const restart = async (click: Click) => {
    setRefusal(null);
    const outcome = await onRestart(click);
    if (outcome === 'busy') setRefusal(COPY.engineBusy);
    else if (outcome === 'next-start') setRefusal(COPY.restartLater);
    else if (outcome !== REFUSED) onReleased();
  };
  return <div role="group" aria-label={picturesHeldLine(held)} data-pictures-held={held.now?.uses.join(' ') || 'none'} className="-mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-floating bg-warn-surface px-4 py-3 text-primary">
    <p role="status" className="min-w-0 flex-1">{picturesHeldText(held)}</p>
    <button type="button" className={BUTTON_SECONDARY} {...busyRefusal(restarting, (click: Click) => void restart(click))}>{COPY.restartEngine}</button>
    <p role="status" className="w-full empty:hidden">{refusal}</p>
  </div>;
}

function Section({ heading, id, children }: Readonly<{ heading: string; id: string; children: ReactNode }>) {
  return <section aria-labelledby={id} className="grid gap-2" data-accounts-section={id}>
    <h3 id={id} className={DIALOG_SECTION_LABEL_CLASS}>{heading}</h3>
    {children}
  </section>;
}

function PowerCard({ job, source, line, warn, phase, open, isRow, onToggle, cardRef }: Readonly<{
  job: Job; source: PowerSource<string> | null; line: string; warn: boolean; phase: Applying['phase'] | null; open: boolean;
  /** One line high, as beside "How Ask runs". */
  isRow: boolean; onToggle: () => void; cardRef: RefObject<HTMLButtonElement>;
}>) {
  const chosen = source !== null;
  if (isRow) return <button ref={cardRef} type="button" data-power-card={job} data-power-source={source?.id ?? 'nothing'} aria-expanded={open} aria-label={`${job === 'thinking' ? COPY.thinking : COPY.pictures}: ${source?.name ?? COPY.nothingChosen}`} aria-describedby={`power-${job}-line`} onClick={onToggle}
    className={clsx('flex min-h-[52px] min-w-[280px] flex-1 items-center gap-3 rounded px-3 py-2 text-left', choiceCard(false))}>
    {chosen ? <Mark account={source.account} lit={!warn && source.account !== null} /> : <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-control-fill"><Glyph icon={job === 'thinking' ? Lightbulb : Image} name={job} /></span>}
    <span className="grid min-w-0 flex-1">
      <span className="text-[13px] font-medium text-primary">{job === 'thinking' ? <span className="font-normal text-secondary">{COPY.thinking} · </span> : null}{source?.name ?? COPY.nothingChosen}</span>
      <span id={`power-${job}-line`} className="text-[12px] text-secondary empty:hidden">{phase !== null ? <span className="flex items-center gap-1.5" data-power-phase={phase}><BusyMark size={12} />{phase === 'saving' ? COPY.savingChoice : COPY.restarting}</span>
        : line !== '' ? <span className={clsx(warn && `${WARN_LINE} text-primary`)} data-power-line={warn ? 'warn' : 'plain'}>{warn ? <Glyph icon={CircleAlert} name="card-warn" className="mt-0.5 text-warn" /> : null}<span>{line}</span></span> : null}</span>
    </span>
    <ChevronDown aria-hidden="true" className={clsx('h-4 w-4 shrink-0 text-muted transition-transform duration-[var(--motion-fast)] ease-pro', open && 'rotate-180')} />
  </button>;
  return <button ref={cardRef} type="button" data-power-card={job} data-power-source={source?.id ?? 'nothing'} aria-expanded={open} onClick={onToggle}
    className={clsx('flex min-h-[132px] min-w-0 flex-col justify-between gap-4 rounded-floating p-4 text-left', choiceCard(chosen))}>
    <span className="flex w-full items-center gap-1.5 text-[13px] font-medium text-secondary">
      <Glyph icon={job === 'thinking' ? Lightbulb : Image} name={job} />
      <span className="flex-1">{job === 'thinking' ? COPY.thinking : COPY.pictures}</span>
      <ChevronDown aria-hidden="true" className={clsx('h-4 w-4 shrink-0 text-muted transition-transform duration-[var(--motion-fast)] ease-pro', open && 'rotate-180')} />
    </span>
    <span className="flex min-w-0 items-center gap-3">
      {chosen ? <Mark account={source.account} large lit={!warn && source.account !== null} /> : null}
      <span className="grid min-w-0 gap-0.5">
        <span className={clsx('text-primary', chosen ? 'text-[20px] font-semibold leading-6' : 'text-[15px] font-medium leading-5')}>{source?.name ?? COPY.nothingChosen}</span>
        {phase !== null ? <span className="flex items-center gap-1.5 text-[12px] text-secondary" data-power-phase={phase}><BusyMark size={12} />{phase === 'saving' ? COPY.savingChoice : COPY.restarting}</span>
          : line !== '' ? <span className={clsx('text-[12px]', warn ? `${WARN_LINE} text-primary` : 'text-secondary')} data-power-line={warn ? 'warn' : 'plain'}>
            {warn ? <Glyph icon={CircleAlert} name="card-warn" className="mt-0.5 text-warn" /> : null}<span>{line}</span></span> : null}
        {/* Drawn as the primary button; the whole card is the control, so there is one thing to press, not two. */}
        {!chosen && phase === null ? <span className={clsx(BUTTON_PRIMARY, 'mt-1.5 w-fit')}>{COPY.choose}</span> : null}
      </span>
    </span>
  </button>;
}

const CHOICE_ROW = 'flex min-h-12 w-full min-w-0 items-center gap-3 rounded px-3 py-2 text-left';

function ChoiceList<Id extends string>({ job, sources, current, settled, held = false, tellsWhere, setup, request, facts, busy, choose, close, checking, onCheck, actions, store, onStored, onReplaced }: Readonly<{
  job: Job; sources: readonly PowerSource<Id>[]; current: Id | null;
  /** False while `current` is only what the app would use and nobody chose it: picking it then saves it. */
  settled: boolean;
  /** No tile below says where to get a tool. */
  tellsWhere: boolean;
  /** The running engine still does something else than `current`. */
  held?: boolean; setup: DesktopEngineSetup; request: (id: Id) => DesktopEngineConfigure; facts: AccountFacts; busy: boolean;
  choose: (click: Click, request: DesktopEngineConfigure) => Promise<void>; close: () => void; checking: boolean; onCheck: () => Promise<void>;
  actions: DesktopAccountsActions; store: AccountsKeyStore; onStored: () => Promise<void>; onReplaced: (provider: DesktopKeyProvider) => Promise<void>;
}>) {
  const headingId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  // The source waiting for its yes, and the one whose key is being pasted here.
  const [asking, setAsking] = useState<Id | null>(null);
  const [adding, setAdding] = useState<Id | null>(null);
  // The row to focus once it is drawn: closing a question or a key field swaps the row's controls, so focusing in the
  // handler would land on one that is about to go. It starts on what is used now.
  const [focusOn, setFocusOn] = useState<{ readonly id: Id | null } | null>({ id: current });
  useEffect(() => {
    if (focusOn === null) return;
    const row = focusOn.id === null ? null : listRef.current?.querySelector<HTMLElement>(`[data-power-choice="${focusOn.id}"] button`);
    (row ?? listRef.current?.querySelector<HTMLElement>('button:not([disabled])'))?.focus();
    setFocusOn(null);
  }, [focusOn]);
  // Check Again goes once its answer is good, so focus moves to the source, unless the person has moved it meanwhile.
  const checkedFrom = async (id: Id, check: () => Promise<void>) => {
    await check();
    const active = document.activeElement;
    const row = active?.closest<HTMLElement>('[data-power-choice]')?.dataset.powerChoice;
    if (row === id || !active?.matches(USEFUL_CONTROL)) setFocusOn({ id });
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault(); event.stopPropagation();
    if (asking !== null || adding !== null) { setFocusOn({ id: asking ?? adding }); setAsking(null); setAdding(null); return; }
    close();
  };
  return <div ref={listRef} role="group" aria-labelledby={headingId} data-power-choices={job} onKeyDown={onKeyDown}
    className="grid animate-fade-in gap-0.5 rounded-floating bg-control-fill p-1.5">
    <h3 id={headingId} className="px-3 pb-1 pt-1.5 text-[13px] font-medium text-primary">{job === 'thinking' ? COPY.thinkingQuestion : COPY.picturesQuestion}</h3>
    {sources.map(source => {
      const state = accountState(source.account, facts);
      // What the app already knows the engine will refuse is not on offer: choosing it would only stop what works now.
      const refusal = job === 'pictures' ? agyPicturesRefusal(source.id as DesktopEnginePictures, facts) : null;
      const ready = canChoose(state) && refusal === null;
      const isCurrent = source.id === current;
      // A key asks before it may be spent; a source with terms of its own asks with those.
      const asks = source.consent !== undefined || (source.account !== null && 'key' in source.account);
      const words = <>
        <Mark account={source.account} lit={isCurrent} />
        <span className="grid min-w-0 flex-1">
          <span className="text-[13px] font-medium text-primary">{source.name}</span>
          <span className="text-[12px] text-secondary">{source.cost}</span>
        </span>
      </>;
      return <div key={source.id} data-power-choice={source.id} data-power-ready={ready ? 'true' : 'false'}>
        {ready ? <button type="button" aria-pressed={isCurrent} {...OWNS_ESCAPE} className={clsx(CHOICE_ROW, choiceCard(isCurrent), !isCurrent && 'bg-transparent')}
          {...busyRefusal(busy, (click: Click) => {
            if (isCurrent && settled) { close(); return; }
            setAdding(null);
            // The row stays where it is under the question, so the second click of a double click cannot answer it.
            if (asks) { setAsking(source.id); return; }
            void choose(click, request(source.id));
          })}>{words}
          {isCurrent ? <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-primary"><Glyph icon={CircleCheck} name="current" className="text-accent" />{held ? COPY.chosen : COPY.inUse}</span>
            : source.account !== null ? <StateWords state={state} /> : null}
        </button> : <div className={CHOICE_ROW}>
          <span className="flex min-w-0 flex-1 items-center gap-3 opacity-dim">{words}</span>
          <StateWords state={refusal === null ? state : 'refused'} />
          <NextStep account={source.account} state={refusal === null ? state : 'refused'} checking={checking} actions={actions} onCheck={() => checkedFrom(source.id, onCheck)} onReadKeys={() => checkedFrom(source.id, onStored)} ownsEscape
            onAddKey={adding === source.id ? undefined : () => { setAsking(null); setAdding(source.id); }} />
        </div>}
        {tellsWhere && refusal === null && source.account !== null && 'cli' in source.account && (state === 'not-installed' || state === 'unconfirmed') ? <p className="px-3 pb-2 pl-[52px]">{state === 'not-installed' ? CLI_WHERE[source.account.cli] : cantTellNextStep(source.account.cli)}</p> : null}
        {refusal !== null ? <p data-power-refused className="px-3 pb-2 pl-[52px] text-primary">{refusal} {COPY.agyNextStep}</p> : null}
        {!ready && adding === source.id && source.account !== null && 'key' in source.account ? <div className="px-3 pb-2 pl-[52px]">
          <KeyForm provider={source.account.key} store={store} autoFocus disabled={false} ownsEscape
            onDone={async (saved, provider) => { await (saved ? onReplaced(provider) : onStored()); if (saved) { setAdding(null); setFocusOn({ id: source.id }); } }} />
        </div> : null}
        {ready && asking === source.id ? <ChoiceQuestion job={job} consent={source.consent} busy={busy} stops={keysStopped(request(source.id), setup, facts)} onYes={click => void choose(click, request(source.id))}
          onNo={() => { setAsking(null); setFocusOn({ id: source.id }); }} /> : null}
      </div>;
    })}
  </div>;
}

/** The one question before a key may be spent, or before a source with terms of its own. Focus lands on the answer that changes nothing. */
function ChoiceQuestion({ job, consent, busy, stops, onYes, onNo }: Readonly<{ job: Job; consent: PowerSource<string>['consent']; busy: boolean; stops: readonly DesktopKeyProvider[]; onYes: (click: Click) => void; onNo: () => void }>) {
  const no = useRef<HTMLButtonElement>(null);
  useEffect(() => { no.current?.focus(); }, []);
  const stopped = stops.map(key => COPY.otherKeyStops(KEY_NAMES[key]));
  const lines = consent === undefined ? [[job === 'thinking' ? COPY.thinkingSpend : COPY.picturesSpend, ...stopped].join(' ')]
    : [...consent.lines, ...(stopped.length > 0 ? [stopped.join(' ')] : [])];
  return <div role="group" aria-label={lines.join(' ')} data-power-spend={job} className="flex animate-fade-in flex-wrap items-center gap-2 px-3 pb-2 pl-[52px]">
    <div className={clsx('grid min-w-0 gap-1', consent === undefined ? 'flex-1' : 'w-full')}>
      {lines.map((line, index) => <p key={line} className={index === 0 ? 'text-primary' : undefined}>{line}</p>)}
    </div>
    <button ref={no} type="button" className={clsx(BUTTON_GHOST, consent !== undefined && 'ml-auto')} {...OWNS_ESCAPE} onClick={onNo}>{COPY.notNow}</button>
    <button type="button" className={BUTTON_PRIMARY} {...OWNS_ESCAPE} {...busyRefusal(busy, onYes)}>{consent?.yes ?? COPY.useKey}</button>
  </div>;
}

/** The one thing to do about a source that is not ready, or nothing. Shared by the lists and the account tiles. */
function NextStep({ account, state, checking, actions, onCheck, onReadKeys, onAddKey, ownsEscape = false }: Readonly<{
  account: SourceAccount; state: SourceState; checking: boolean; actions: DesktopAccountsActions; onCheck: () => Promise<void>;
  onReadKeys?: () => Promise<void>; onAddKey?: () => void; ownsEscape?: boolean;
}>) {
  const escape = ownsEscape ? OWNS_ESCAPE : {};
  if (account === null) return null;
  if ('key' in account) {
    if (state === 'unreadable' && onReadKeys) return <button type="button" className={BUTTON_SECONDARY} {...escape} onClick={() => void onReadKeys()}>{COPY.checkAgain}</button>;
    return (state === 'no-key' || state === 'key-refused') && onAddKey
      ? <button type="button" className={BUTTON_SECONDARY} {...escape} onClick={onAddKey}>{state === 'no-key' ? COPY.addKey : COPY.replaceKey}</button> : null;
  }
  if (state === 'not-signed-in') return <SignIn id={account.cli} actions={actions} ownsEscape={ownsEscape} />;
  if (state === 'unconfirmed' || state === 'not-installed' || state === 'refused') return <button type="button" className={BUTTON_SECONDARY} {...escape} {...busyRefusal(checking, () => void onCheck())}>
    <SteadyLabel busy={checking} rest={COPY.checkAgain} working={COPY.checking} /></button>;
  return null;
}

function SignIn({ id, actions, ownsEscape = false }: Readonly<{ id: DesktopAccountCliId; actions: DesktopAccountsActions; ownsEscape?: boolean }>) {
  const [note, setNote] = useState<string | null>(null);
  // Pending until the shell answers, so a double click opens Terminal once. aria-disabled rather than disabled, so
  // the button keeps focus while it waits.
  const [signingIn, setSigningIn] = useState(false);
  const pending = useRef(false);
  const signIn = async (event: Click) => {
    if (pending.current) return;
    pending.current = true; setSigningIn(true);
    try {
      const opened = await actions.signInCli(event, id);
      if (opened !== REFUSED) setNote(opened ? COPY.signInOpened : COPY.signInFailed);
    } finally { pending.current = false; setSigningIn(false); }
  };
  return <span className="grid min-w-0 justify-items-start gap-1.5">
    <button type="button" className={clsx(BUTTON_SECONDARY, 'relative')} {...(ownsEscape ? OWNS_ESCAPE : {})} aria-disabled={signingIn || undefined} aria-busy={signingIn || undefined}
      onClick={event => void signIn(event)}>{signingIn ? <span data-accounts-icon="signing-in" aria-hidden="true" className={BUSY_OVERLAY}><BusyMark size={14} /></span> : null}
      <span className={signingIn ? BUSY_UNDER : undefined}>{COPY.signIn}</span></button>
    {note ? <span role="status">{note}</span> : null}
  </span>;
}

/** The only place a key is typed. The field empties at once, whatever the outcome, so the key is in the page only while it is typed. */
function KeyForm({ provider, store, disabled, onDone, fieldRef, autoFocus = false, ownsEscape = false }: Readonly<{
  provider: DesktopKeyProvider; store: AccountsKeyStore; disabled: boolean; onDone: (saved: boolean, provider: DesktopKeyProvider) => Promise<void>;
  fieldRef?: RefObject<HTMLInputElement>; autoFocus?: boolean; ownsEscape?: boolean;
}>) {
  const fieldId = useId();
  const own = useRef<HTMLInputElement>(null);
  const field = fieldRef ?? own;
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the field appears
  useEffect(() => { if (autoFocus) field.current?.focus(); }, []);
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const value = draft;
    setDraft('');
    if (value.trim() === '') return;
    setSaving(true); setFailed(false);
    let ok = true;
    try { await store.set(provider, value.trim()); } catch { ok = false; setFailed(true); }
    await onDone(ok, provider);
    setSaving(false);
    if (!ok) field.current?.focus();
  };
  const idle = disabled || saving || draft.trim() === '';
  return <form className="grid min-w-0 gap-1.5" onSubmit={event => void save(event)}>
    <span className="flex min-w-0 items-center gap-1.5">
      <label htmlFor={fieldId} className="sr-only">{COPY.keyField(PROVIDER_NAMES[provider])}</label>
      <input ref={field} id={fieldId} type="password" className={clsx(FIELD_CLASS.panel, 'w-0 flex-1')} placeholder={COPY.keyPlaceholder} autoComplete="off" spellCheck={false}
        {...(ownsEscape ? OWNS_ESCAPE : {})} disabled={disabled} readOnly={saving} value={draft} onChange={event => setDraft(event.currentTarget.value)} />
      <button type="submit" className={BUTTON_SECONDARY} {...(ownsEscape ? OWNS_ESCAPE : {})} aria-disabled={idle || undefined}><SteadyLabel busy={saving} rest={COPY.save} working={COPY.saving} /></button>
    </span>
    {failed ? <span role="status">{COPY.saveFailed}</span> : null}
  </form>;
}

function Tile({ name, account, jobs, isBare = false, menu, children, ...data }: Readonly<{ name: string; account: SourceAccount; jobs: readonly Job[]; isBare?: boolean; menu?: ReactNode; children: ReactNode }> & Readonly<Record<`data-${string}`, unknown>>) {
  if (isBare) return <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 px-1.5" {...data}>{children}{menu}</div>;
  return <div className="flex min-w-0 flex-col gap-2 rounded-floating bg-control-fill p-3" {...data}>
    <div className="flex min-h-7 min-w-0 items-center gap-2">
      <Mark account={account} />
      <span className="min-w-0 flex-1 text-[13px] font-medium leading-4 text-primary">{name}</span>
      {menu}
    </div>
    {jobs.length > 0 ? <div className="flex flex-wrap gap-1">{jobs.map(job => <span key={job} data-power-badge={job}
      className="rounded-full bg-accent-surface px-2 py-0.5 text-[11px] font-medium text-primary">{job === 'thinking' ? COPY.thinking : COPY.pictures}</span>)}</div> : null}
    {children}
  </div>;
}

function CliTile({ cli, jobs, checking, actions, onCheck }: Readonly<{
  cli: DesktopAccountCli; jobs: readonly Job[]; checking: boolean; actions: DesktopAccountsActions; onCheck: () => Promise<void>;
}>) {
  const account = { cli: cli.id } as const;
  const state = accountState(account, { clis: [cli], savedKeys: null, keyTests: {} });
  return <Tile name={CLI_NAMES[cli.id]} account={account} jobs={jobs} data-cli-row={cli.id} data-cli-state={cli.installed ? cli.signedIn : 'missing'}>
    <StateWords state={state} />
    {state === 'not-installed' ? <p className="text-muted">{CLI_WHERE[cli.id]}</p> : null}
    {cli.refusedAt !== undefined ? <p className="break-words text-muted">{COPY.refusedToolWhy(cli.refusedAt)}</p> : null}
    {state === 'unconfirmed' ? <p className="text-muted">{cantTellNextStep(cli.id)}</p> : null}
    {/* A changed state (signed in from Terminal) starts afresh, so the note about Terminal goes. */}
    <div className="mt-auto" key={state}><NextStep account={account} state={state} checking={checking} actions={actions} onCheck={onCheck} /></div>
  </Tile>;
}

type TileFocus = 'field' | 'test' | 'more' | 'keep';

function KeyTile({ provider, jobs, isBare, saved, hint, loaded, listed, setup, engineConfigurable, actions, store, onStored, onSetup, onTested, saves, outdated, onReplaced, restarting, onRestart }: Readonly<{
  provider: DesktopKeyProvider; jobs: readonly Job[]; /** Beside the card that names it already. */ isBare: boolean; saved: boolean; hint: string | null; loaded: boolean; listed: boolean; setup: DesktopEngineSetup | null;
  engineConfigurable: boolean; actions: DesktopAccountsActions; store: AccountsKeyStore;
  onStored: () => Promise<void>; onSetup: (setup: DesktopEngineSetup) => void;
  onTested: (provider: DesktopKeyProvider, result: KeyTestResult | null) => void;
  /** How many times this key was saved while the dialog was open. */
  saves: number;
  /** Saved again while the running engine held the one before. */
  outdated: boolean;
  onReplaced: (provider: DesktopKeyProvider) => Promise<void>;
  restarting: boolean;
  /** Restarts the engine if it is idle. */
  onRestart: (click: Click) => Promise<RestartOutcome | typeof REFUSED>;
}>) {
  const name = PROVIDER_NAMES[provider];
  const [busy, setBusy] = useState<'test' | 'forget' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [tested, setTested] = useState<KeyTestResult | null>(null);
  // Forget asks first: the key cannot be got back from the app once it is gone.
  const [confirming, setConfirming] = useState(false);
  // Save and Forget swap the tile's controls, so the pressed one unmounts; this names where focus goes next.
  const [focusNext, setFocusNext] = useState<TileFocus | null>(null);
  const field = useRef<HTMLInputElement>(null), testButton = useRef<HTMLButtonElement>(null), more = useRef<HTMLButtonElement>(null), keepButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusNext === null || busy !== null) return;
    const refs: Record<TileFocus, HTMLElement | null> = { field: field.current, test: testButton.current, more: more.current, keep: keepButton.current };
    // The named control first; if the tile turned out differently (a Save whose key list could not be read back),
    // whichever of its controls is there, so focus never falls to the page.
    [refs[focusNext], refs.test, refs.field, refs.more].find(el => el !== null && !(el as HTMLButtonElement).disabled)?.focus();
    setFocusNext(null);
  }, [focusNext, busy]);
  // Set when Forget could not turn the engine switch off. It is not a note: save errors and repeated Saves leave it,
  // and it clears only when the switch is confirmed off (a reply, or a setup read that shows it off).
  const [switchStillOn, setSwitchStillOn] = useState(false);
  useEffect(() => { if (setup !== null && !setup.keyUse[provider]) setSwitchStillOn(false); }, [setup, provider]);
  // A different stored key (saved, forgotten) drops the last test's answer.
  useEffect(() => { setTested(null); setConfirming(false); }, [saved, hint, saves]);
  // The running engine keeps the key it was started with, whatever is saved here since.
  const held = setup?.keysInUse?.includes(provider) === true && listed && (!saved || outdated);
  // The offer goes with the engine that held the key, so focus moves to the tile's own control.
  const [refusal, setRefusal] = useState<string | null>(null);
  useEffect(() => { if (!held) setRefusal(null); }, [held]);
  const restart = async (event: Click) => {
    setRefusal(null);
    const outcome = await onRestart(event);
    if (outcome === 'busy') setRefusal(COPY.engineBusy);
    else if (outcome === 'next-start') setRefusal(COPY.restartLater);
    else if (outcome !== REFUSED) setFocusNext(saved ? 'test' : 'field');
  };
  useEffect(() => { onTested(provider, tested); }, [onTested, provider, tested]);

  const test = async (event: Click) => {
    setBusy('test'); setNote(null);
    const result = await actions.testProviderKey(event, provider);
    setBusy(null);
    if (result !== REFUSED) setTested(result);
  };
  const keep = () => { setConfirming(false); setFocusNext('more'); };
  const keepOnEscape = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault(); event.stopPropagation();
    keep();
  };
  const forget = async (event: Click) => {
    setConfirming(false);
    setBusy('forget'); setNote(null);
    // The switch goes off first, whatever the cached value says: a key forgotten with its switch on would start the
    // next key saved with engine spending on. If it cannot be turned off the key is still forgotten, and the person is
    // told the switch stayed on, so they can save another key knowingly.
    let switchOnAfter = false;
    if (engineConfigurable) {
      const off = await actions.configureEngine(event, { keyUse: { provider, allowed: false } });
      if (off === REFUSED) { setBusy(null); setFocusNext('more'); return; }
      if (off === null) switchOnAfter = true; else { setSwitchStillOn(false); onSetup(off); }
    }
    const gone = await store.forget(provider).catch(() => false);
    if (!gone) { setNote(COPY.forgetFailed); setSwitchStillOn(false); }
    // The warning is only for a forgotten key; a key still saved shows on its card whether it can spend.
    else if (switchOnAfter) setSwitchStillOn(true);
    await onStored();
    // Forgotten: the key field, to paste another. Failed: back on the menu that holds Forget.
    setFocusNext(gone ? 'field' : 'more');
    setBusy(null);
  };
  const state: SourceState = !loaded ? 'checking' : !saved ? 'no-key' : tested === 'rejected' ? 'key-refused' : 'ready';

  return <Tile name={KEY_NAMES[provider]} account={{ key: provider }} jobs={jobs} isBare={isBare} data-key-row={provider} data-key-saved={saved ? 'true' : 'false'}
    menu={saved && !confirming ? <ForgetMenu name={name} trigger={more} disabled={busy !== null} hint={isBare && hint ? COPY.endsIn(hint) : undefined} onForget={() => { setConfirming(true); setNote(null); setFocusNext('keep'); }} /> : null}>
    {saved && confirming ? <div role="group" aria-label={COPY.forgetConfirm(name)} className="grid gap-2" data-key-forget-confirm onKeyDown={keepOnEscape}>
      <span className="text-primary">{COPY.forgetConfirm(name)}</span>
      <span className="flex flex-wrap gap-1.5">
        <button type="button" className={BUTTON_DANGER} {...OWNS_ESCAPE} disabled={busy !== null} onClick={event => void forget(event)}>{COPY.forget}</button>
        <button ref={keepButton} type="button" className={BUTTON_SECONDARY} {...OWNS_ESCAPE} disabled={busy !== null} onClick={keep}>{COPY.keep}</button>
      </span>
    </div> : <>
      {(listed || !loaded) && !(isBare && (state === 'ready' || state === 'no-key' || state === 'checking')) ? <StateWords state={state} extra={saved && hint ? COPY.endsIn(hint) : undefined} /> : null}
      {tested !== null ? <p role="status" data-key-test={tested} className="flex items-center gap-1.5">
        <Glyph icon={KEY_TEST_GLYPH[tested][0]} name={KEY_TEST_GLYPH[tested][1]} className={KEY_TEST_GLYPH[tested][2]} />{KEY_TEST_COPY[tested]}</p> : null}
      {tested === 'rejected' ? <p className="text-muted">{COPY.keyRefusedNext}</p> : null}
      <div className="mt-auto empty:hidden">{saved ? <button ref={testButton} type="button" className={BUTTON_SECONDARY} {...busyRefusal(busy !== null, (event: Click) => void test(event))}>
        <SteadyLabel busy={busy === 'test'} rest={COPY.test} working={COPY.testing} /></button>
        : <KeyForm provider={provider} store={store} fieldRef={field} disabled={!loaded || busy !== null}
          onDone={async ok => { setNote(null); await (ok ? onReplaced(provider) : onStored()); if (ok) setFocusNext('test'); }} />}</div>
    </>}
    {held ? <div role="group" aria-label={COPY.keyHeld} data-key-held={provider} className="grid justify-items-start gap-1.5">
      <p role="status">{saved ? COPY.oldKeyHeld : COPY.keyHeld}</p>
      <button type="button" className={BUTTON_SECONDARY} {...busyRefusal(restarting, (event: Click) => void restart(event))}>{COPY.restartEngine}</button>
      <p role="status">{refusal}</p>
    </div> : null}
    {(switchStillOn && listed && (!saved || setup === null)) || (!saved && listed && setup?.keyUse[provider] === true) ? <p role="status" data-key-switch-still-on>{COPY.forgetSwitchKept}</p> : null}
    {note ? <p role="status">{note}</p> : null}
  </Tile>;
}

function ForgetMenu({ name, trigger, disabled, hint, onForget }: Readonly<{ name: string; trigger: RefObject<HTMLButtonElement>; disabled: boolean; /** What stands on no tile. */ hint?: string; onForget: () => void }>) {
  return <DropdownMenu.Root modal={false}>
    <DropdownMenu.Trigger asChild><button ref={trigger} type="button" className={BUTTON_ICON_SMALL} aria-label={COPY.more(name)} disabled={disabled}>
      <MoreHorizontal aria-hidden="true" size={14} /></button></DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content align="end" sideOffset={4} {...MENU_PLACEMENT} aria-label={COPY.more(name)} className={`min-w-32 ${MENU_SURFACE_CLASS}`}>
        {hint ? <DropdownMenu.Label className="px-2 py-1 text-[11px] text-muted">{hint}</DropdownMenu.Label> : null}
        <DropdownMenu.Item className={MENU_ROW_DANGER_CLASS} onPointerMove={ignoreInClosingMenu} onPointerLeave={ignoreInClosingMenu} onSelect={onForget}>{COPY.forget}</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

function Suggestion({ suggestion, onUse }: Readonly<{ suggestion: PowerSuggestion; onUse: (click: Click) => void }>) {
  return <div data-power-suggestion className="order-first flex items-center gap-3 rounded-floating bg-accent-surface px-4 py-3">
    <span className="grid min-w-0 flex-1 gap-0.5">
      <span className="text-[13px] font-medium text-primary">{suggestion.line}</span>
      {suggestion.spend !== null ? <span className="text-secondary" data-power-suggestion-spend>{suggestion.spend}</span> : null}
    </span>
    <button type="button" className={BUTTON_PRIMARY} onClick={onUse}>{COPY.useSetup}</button>
  </div>;
}

function MacRow({ setup, actions, onSetup, onRecheck }: Readonly<{
  setup: DesktopEngineSetup; actions: DesktopAccountsActions; onSetup: (setup: DesktopEngineSetup) => void; onRecheck: () => Promise<boolean>;
}>) {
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
  const startSandbox = async (event: Click) => {
    setStarting(true); setNote(null);
    const next = await actions.startEngineSandbox(event);
    setStarting(false);
    if (next === REFUSED) return;
    if (next === null) setNote(COPY.sandboxFailed);
    else onSetup(next);
  };
  return <div className="grid gap-1" data-engine-sandbox={setup.sandbox}>
    <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-2">
      <span className="shrink-0 text-primary">{COPY.helperLabel}</span>
      {starting ? <span data-accounts-icon="starting" aria-hidden="true" className="inline-flex shrink-0"><BusyMark size={14} /></span> : null}
      {!starting && note === COPY.sandboxFailed ? <Glyph icon={CircleAlert} name="sandbox-failed" /> : null}
      <span className="min-w-0 flex-1">{starting ? COPY.startingSandbox : HELPER_STATE_COPY[setup.sandbox]}</span>
      {setup.sandbox === 'not-installed' ? <button type="button" className={BUTTON_SECONDARY} aria-busy={rechecking || undefined} {...busyRefusal(rechecking, () => void recheck())}>
        <SteadyLabel busy={rechecking} rest={COPY.checkAgain} working={COPY.checking} /></button> : null}
      {setup.sandbox === 'not-installed' ? <details className="w-full text-muted">
        <summary className="focus-ring -mx-1 w-fit cursor-pointer rounded px-1 py-0.5 transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary">{COPY.sandboxHowToSummary}</summary>
        <p>{COPY.sandboxHowTo}</p>
      </details> : null}
      {setup.sandbox === 'stopped' ? <button type="button" className={BUTTON_SECONDARY} {...busyRefusal(starting, (event: Click) => void startSandbox(event))}>{COPY.startSandbox}</button> : null}
    </div>
    {note ? <p role="status">{note}</p> : null}
    {COPY.nativeModels[setup.nativeModels] !== null ? <p data-engine-native={setup.nativeModels}>{COPY.nativeModels[setup.nativeModels]}</p> : null}
  </div>;
}

/** Says plainly when Ask has no planner confirmed working, with the one thing to do about it. It never picks one. */
function PlannerNotice({ readiness, line, clis, canCheck, checking, actions, onCheck }: Readonly<{
  readiness: PlannerReadiness; line: string | null; clis?: readonly DesktopAccountCli[]; canCheck: boolean; checking: boolean; actions: DesktopAccountsActions; onCheck: () => Promise<void>;
}>) {
  if (line === null || readiness.kind === 'ready' || readiness.kind === 'checking') return null;
  const reason = readiness.kind === 'unconfirmed' ? readiness.reason : 'none';
  const cli = readiness.kind === 'unconfirmed' ? clis?.find(entry => entry.id === readiness.cli) : undefined;
  return <div role="status" data-planner-notice={reason} className="grid gap-2 rounded-floating bg-warn-surface px-4 py-3 text-primary">
    <p className={WARN_LINE}><Glyph icon={CircleAlert} name="planner-unconfirmed" className="mt-0.5 text-warn" /><span className="min-w-0 flex-1">{line}</span></p>
    {reason === 'not-signed-in' && cli?.installed ? <SignIn key={cli.id} id={cli.id} actions={actions} /> : null}
    {reason === 'cant-tell' && canCheck ? <button type="button" className={clsx(BUTTON_SECONDARY, 'w-fit')} {...busyRefusal(checking, () => void onCheck())}>
      <SteadyLabel busy={checking} rest={COPY.checkAgain} working={COPY.checking} /></button> : null}
  </div>;
}
