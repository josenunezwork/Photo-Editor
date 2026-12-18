/**
 * The page side of the scripted group run, for an agent with a browser tool. Loaded into the engine build of the dev
 * page with `window.standinFlow = await import('/scripts/standin/pageRun.ts')`; the numbered steps (steps.ts) say
 * when to call what.
 *
 * It reads the page's own stores and DOM and clicks the page's own buttons, found by the attributes the components
 * write (or, on the group card, by the card's own words). It never writes a store, never talks to the engine and never
 * decides anything a person would: it presses what the step names. What it keeps is what only the page knows: when
 * approve, release, Stop and Keep All were pressed, the names the card listed, which project heads moved across Keep
 * All, the money as the page wrote it, and the ledger assignment ids the page asked about (from its own request log).
 * Every count of what was sent comes from the stand-in's journal, never from here.
 *
 * Dev page only, like pageSeed.ts: a production build serves no `/scripts/` URL.
 */
import type {} from '@/driver/driverApi';
import { photoDeliveryHeadWitness } from '@/lib/library/projectDeliveryLedger';
import { useLibraryStore } from '@/state/libraryStore';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { ENGINE_STATE_WORDS, engineConnectionState } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { seedHeldRun, type SeedHeldRunResult } from './pageSeed';
import type { StandinPageRecord } from './report';

type Mark = 'approve' | 'release' | 'stop' | 'keepAll';
type Control = 'send-with-photo' | 'keep-draft' | 'save' | 'offer' | 'show-names' | 'approve' | 'release' | 'stop' | 'keep-all';
type Wait = 'send-card' | 'draft' | 'engine-draft' | 'offer' | 'card' | 'first-shown' | 'rest-sending' | 'stopped' | 'done';

const POLL_MS = 250;
const KEEP_ALL_SETTLE_MS = 3000;
/**
 * A browser tool's page-script call gives up after about 45 s, so no call here waits longer than this by default:
 * a wait that runs out resolves with what the page shows instead of hanging the tool.
 */
const DEFAULT_WAIT_MS = 30_000;
const IDLE_WAIT_MS = 15_000;

let seeded: SeedHeldRunResult | null = null;
let keptRefId: string | null = null;
let cardNames: string[] | null = null;
let keepAll: StandinPageRecord['keepAll'] = null;
let standInShown = false;
const marks: Partial<Record<Mark, number>> = {};
const assignmentIds = new Set<string>();
let observing = false;

function driver() {
  const value = window.__gimpshopDriver;
  if (!value?.ready || !value.goto || !value.errors || !value.idle) throw new Error('No page driver: open the dev server page (it installs window.__gimpshopDriver).');
  return value as Required<typeof value>;
}

/** Ledger reads the page made, from its own resource timing: the set's assignment ids, without asking the page's code. */
function noteLedgerUrl(url: string): void {
  if (!url.includes('/v1/spend/ledger')) return;
  const id = new URL(url).searchParams.get('assignmentId');
  if (id) assignmentIds.add(id);
}

function observeLedgerReads(): void {
  if (observing) return;
  observing = true;
  for (const entry of performance.getEntriesByType('resource')) noteLedgerUrl(entry.name);
  new PerformanceObserver(list => { for (const entry of list.getEntries()) noteLedgerUrl(entry.name); }).observe({ type: 'resource', buffered: true });
}

const text = (element: Element | null) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

function cardButton(card: Element | null, words: RegExp): HTMLButtonElement | null {
  if (!card) return null;
  return [...card.querySelectorAll<HTMLButtonElement>('button')].find(button => words.test(text(button))) ?? null;
}

export interface PageLook {
  readonly engineState: string;
  readonly standInWords: boolean;
  readonly draft: boolean;
  /** The draft on the photo is the image engine's result (its canvas result carries the bar), not a device draft. */
  readonly engineDraft: boolean;
  /** The engine's send card is open, with its main Send with photo button. */
  readonly sendCard: boolean;
  readonly offer: Readonly<{ kind: string | null; text: string }> | null;
  readonly card: Readonly<{ phase: string | null; text: string; names: readonly string[] | null }> | null;
  readonly keepAll: Readonly<{ disabled: boolean }> | null;
  readonly setSpendLine: string | null;
  readonly cardSpend: string | null;
}

/** What the page shows now. Also notes, once seen, that the stand-in's words were on screen. */
export function look(): PageLook {
  const connection = generalImageConnection.get();
  const engineState = engineConnectionState(connection, connection.working === true);
  const chip = document.querySelector('[data-ask-engine-chip-button]')?.getAttribute('aria-label') ?? '';
  const standInWords = chip.includes(ENGINE_STATE_WORDS.standIn) || Boolean(document.querySelector('[data-group-engine-stand-in], [data-general-image-send-stand-in]'))
    || text(document.body).includes(ENGINE_STATE_WORDS.standIn);
  if (standInWords) standInShown = true;
  const offer = document.querySelector('[data-ask-project-repeat]');
  const card = document.querySelector('[data-group-engine-card]');
  const names = card?.querySelector('[data-group-engine-names]');
  const keep = document.querySelector<HTMLButtonElement>('[data-ask-set-keep-all]');
  const setLine = [...document.querySelectorAll('[role="status"]')].map(text).find(line => /Reserved .*Spent .*Remaining/.test(line)) ?? null;
  const cardLine = card ? /\$\d[\d,]*(?:\.\d+)? spent/.exec(text(card))?.[0] ?? null : null;
  return {
    engineState, standInWords,
    draft: Boolean(document.querySelector('[data-ask-keep="bar"]')),
    engineDraft: Boolean(document.querySelector('[data-general-image-canvas-result] [data-ask-keep="bar"]')),
    sendCard: Boolean(document.querySelector('[data-general-image-send-primary]')),
    offer: offer ? { kind: offer.getAttribute('data-ask-project-repeat'), text: text(offer) } : null,
    card: card ? { phase: card.getAttribute('data-group-engine-card'), text: text(card), names: names ? [...names.querySelectorAll('li')].map(text) : null } : null,
    keepAll: keep ? { disabled: keep.disabled || keep.getAttribute('aria-disabled') === 'true' } : null,
    setSpendLine: setLine, cardSpend: cardLine,
  };
}

/** Checks the page before anything is seeded: origin, driver, agentic build. Starts noting ledger reads. */
export async function begin() {
  observeLedgerReads();
  const page = driver();
  await page.ready();
  const origin = window.location.origin;
  const checks = {
    origin: /^http:\/\/127\.0\.0\.1:\d+$/.test(origin),
    driver: document.documentElement.dataset.gimpshopDriver === 'ready',
    agentic: page.build.agentic === true,
  };
  return { ok: checks.origin && checks.driver && checks.agentic, origin, checks, engineState: look().engineState };
}

/**
 * The held run (see pageSeed.ts). The step list passes its numbers; this file imports nothing from the node side, so
 * the dev server can serve it to the page.
 */
export async function seed(held: number, ready: number) {
  observeLedgerReads();
  seeded = await seedHeldRun({ held, ready });
  return { mode: seeded.mode, held: seeded.heldRefIds.length, ready: seeded.readyRefIds.length, reason: seeded.reason, projectId: seeded.projectId };
}

/** Opens the first held photo in the editor with Ask open, through the driver's guarded project open. */
export async function openHeld() {
  if (!seeded) throw new Error('Seed first: await standinFlow.seed().');
  keptRefId = seeded.heldRefIds[0]!;
  await driver().goto('editor', { projectId: seeded.projectId, documentId: keptRefId, ask: 'open' });
  await driver().idle({ timeoutMs: IDLE_WAIT_MS }).catch(() => undefined);
  return { opened: keptRefId };
}

function reached(now: PageLook, what: Wait): boolean {
  switch (what) {
    case 'send-card': return now.sendCard;
    case 'draft': return now.draft;
    case 'engine-draft': return now.engineDraft;
    case 'offer': return now.offer !== null;
    case 'card': return now.card !== null;
    default: return now.card?.phase === what;
  }
}

/**
 * Waits up to `timeoutMs` (30 s by default, under a browser tool's own limit) for `what`. Always resolves: `ok` says
 * whether it showed, and `look` is what the page shows at that moment. Call it again to wait longer.
 */
export async function until(what: Wait, timeoutMs = DEFAULT_WAIT_MS): Promise<Readonly<{ ok: boolean; what: Wait; look: PageLook }>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const now = look();
    if (reached(now, what)) return { ok: true, what, look: now };
    if (Date.now() > deadline) return { ok: false, what, look: now };
    await new Promise(resolve => setTimeout(resolve, POLL_MS));
  }
}

function heads(): Map<string, string> {
  const project = seeded ? useLibraryStore.getState().projects.find(item => item.id === seeded!.projectId) : undefined;
  return new Map((project?.documents ?? []).map(ref => [ref.id, photoDeliveryHeadWitness(ref)]));
}

function find(control: Control): HTMLButtonElement | null {
  const card = document.querySelector('[data-group-engine-card]');
  switch (control) {
    case 'send-with-photo': return document.querySelector('[data-general-image-send-primary="ready"]');
    case 'keep-draft': return document.querySelector('[data-ask-keep="bar"]');
    case 'save': return document.querySelector('[data-ask-project-save-line] button');
    case 'offer': return document.querySelector('[data-ask-project-repeat]');
    case 'show-names': return cardButton(card, /^Show Names$/);
    case 'approve': return cardButton(card, /^Try It/);
    case 'release': return cardButton(card, /^Send the Other/);
    case 'stop': return cardButton(card, /^Stop the Rest$/);
    case 'keep-all': return document.querySelector('[data-ask-set-keep-all]');
  }
}

const MARK_OF: Partial<Record<Control, Mark>> = { approve: 'approve', release: 'release', stop: 'stop', 'keep-all': 'keepAll' };

/** Presses one control by its own attribute or words, noting the time when the report needs it. */
export async function press(control: Control) {
  const button = find(control);
  const disabled = !button || button.disabled || button.getAttribute('aria-disabled') === 'true';
  if (control === 'keep-all' && disabled) {
    keepAll = { offered: Boolean(button), enabled: false, changedRefIds: [] };
    return { pressed: false, note: button ? 'Keep All is offered but disabled' : 'Keep All is not offered' };
  }
  if (!button) return { pressed: false, note: `no ${control} control on the page` };
  if (disabled) return { pressed: false, note: `${control} is disabled` };
  const before = control === 'keep-all' ? heads() : null;
  const mark = MARK_OF[control];
  const t = Date.now();
  if (mark) marks[mark] = t;
  button.click();
  if (control === 'show-names') {
    await new Promise(resolve => setTimeout(resolve, POLL_MS));
    cardNames = look().card?.names?.slice() ?? null;
    return { pressed: true, t, names: cardNames };
  }
  if (before) {
    await new Promise(resolve => setTimeout(resolve, KEEP_ALL_SETTLE_MS));
    await driver().idle({ timeoutMs: IDLE_WAIT_MS }).catch(() => undefined);
    const after = heads();
    keepAll = { offered: true, enabled: true, changedRefIds: [...after].filter(([refId, head]) => before.get(refId) !== head).map(([refId]) => refId) };
    return { pressed: true, t, changed: keepAll.changedRefIds.length };
  }
  return { pressed: true, t };
}

/** Everything the run needs from the page, as one JSON-ready object: write it, unchanged, to the run's page.json. */
export function record(): StandinPageRecord {
  const now = look();
  return {
    version: 1,
    origin: window.location.origin,
    engineState: now.engineState,
    standInShown,
    seed: seeded ? {
      mode: seeded.mode, projectId: seeded.projectId, heldRefIds: seeded.heldRefIds, readyRefIds: seeded.readyRefIds,
      reason: seeded.reason, pictureIndex: seeded.pictureIndex,
    } : null,
    keptRefId,
    marks: { ...marks },
    cardNames,
    keepAll,
    spend: { card: now.cardSpend, setLine: now.setSpendLine },
    assignmentIds: [...assignmentIds],
    errors: driver().errors().map(error => `${error.kind}: ${error.message}`),
  };
}
