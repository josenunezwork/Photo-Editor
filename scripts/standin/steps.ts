/**
 * The scripted group run's options and the numbered steps an agent with a browser tool follows (run.ts prints them).
 *
 * The run does not drive a browser itself: it starts the stand-in engine and an engine build of the dev server, prints
 * these steps, and waits for the page record the steps end with. The steps lean on the page helper (pageRun.ts), loaded
 * into the dev page by URL, which reads the page's own stores and clicks the page's own buttons, so each step is one
 * navigate, one click or one short script. Every count that matters is taken from the stand-in's journal, not from the
 * page; the page record only says when the person-side presses happened and what the page showed.
 */
import { isAbsolute, join, relative, resolve } from 'node:path';

export const FLOW_DEFAULT_PAGE_PORT = 5173;
export const FLOW_DEFAULT_ENGINE_PORT = 48732;
/** The seed the steps ask for: six held for one reason (the kept one plus five on the card) and three finished (a look is proved on three). */
export const FLOW_HELD = 6;
export const FLOW_READY = 3;
/**
 * The request typed into Ask for the single fix the offer needs. It names the image engine, which is Ask's own
 * route for "the person asked for the engine" (`isExplicitImageEngineRequest`): plain words such as "Make the photo a
 * little warmer." are drafted on the device, and a device Keep is not the engine fix the group offer repeats.
 * askRoute.test.ts checks each routing rule Ask applies before that one, and the stand-in's answer to it.
 */
export const FLOW_REQUEST = 'Use the image engine to make the photo a little warmer.';
const DEFAULT_TIMEOUT_MINUTES = 30;
const MAX_TIMEOUT_MINUTES = 240;

export interface FlowOptions {
  readonly scenario: string;
  /** Preferred ports; the run takes them only if nothing answers there, else a free loopback port. */
  readonly pagePort: number;
  readonly enginePort: number;
  /** Run folder: journal, pairing link, steps, page record and report. */
  readonly out: string;
  readonly timeoutMs: number;
  /** Start both, check that they answer and pair, stop. No page record is waited for. */
  readonly check: boolean;
}

const VALUE_FLAGS = ['--scenario', '--page-port', '--engine-port', '--out', '--timeout-min'] as const;
const SWITCHES = ['--check'] as const;
export const FLOW_USAGE = `Usage: npm run flow:group -- [--scenario default] [--page-port ${FLOW_DEFAULT_PAGE_PORT.toString()}] [--engine-port ${FLOW_DEFAULT_ENGINE_PORT.toString()}] [--out .tmp/standin/<time>] [--timeout-min ${DEFAULT_TIMEOUT_MINUTES.toString()}] [--check]`;

function port(flag: string, text: string): number {
  const value = Number(text);
  if (!/^\d+$/.test(text) || !Number.isInteger(value) || value < 1024 || value > 65535) throw new Error(`${flag} must be a port from 1024 to 65535.`);
  return value;
}

/** Parses the command line; throws one sentence naming the bad flag. `now` names the default run folder. */
export function parseFlowArguments(args: readonly string[], now: Date = new Date(), cwd: string = process.cwd()): FlowOptions {
  const values = new Map<string, string>();
  const switches = new Set<string>();
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index]!;
    if (flag === '--') continue;
    if ((SWITCHES as readonly string[]).includes(flag)) { switches.add(flag); continue; }
    if (!(VALUE_FLAGS as readonly string[]).includes(flag)) throw new Error(`Unknown option ${flag}. ${FLOW_USAGE}`);
    const value = args[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value.`);
    values.set(flag, value);
    index += 1;
  }
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const outText = values.get('--out') ?? join('.tmp', 'standin', stamp);
  if (/holdout|heldout/i.test(outText)) throw new Error('--out may not name a held-out folder.');
  const out = isAbsolute(outText) ? outText : resolve(cwd, outText);
  // The run folder holds the pairing link: keep it inside the repo's git-ignored .tmp/, never a tracked or shared place.
  const insideTmp = relative(resolve(cwd, '.tmp'), out);
  if (insideTmp === '' || insideTmp.startsWith('..') || isAbsolute(insideTmp)) throw new Error('--out must be a folder inside the repo\'s .tmp/ (it holds the pairing link).');
  const minutes = Number(values.get('--timeout-min') ?? DEFAULT_TIMEOUT_MINUTES);
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > MAX_TIMEOUT_MINUTES) throw new Error(`--timeout-min must be more than 0 and at most ${MAX_TIMEOUT_MINUTES.toString()}.`);
  const pagePort = port('--page-port', values.get('--page-port') ?? String(FLOW_DEFAULT_PAGE_PORT));
  const enginePort = port('--engine-port', values.get('--engine-port') ?? String(FLOW_DEFAULT_ENGINE_PORT));
  if (pagePort === enginePort) throw new Error('--page-port and --engine-port must differ.');
  return {
    scenario: values.get('--scenario') ?? 'default',
    pagePort, enginePort,
    out,
    timeoutMs: Math.round(minutes * 60_000),
    check: switches.has('--check'),
  };
}

/** Files of one run, all inside its folder. */
export function flowFiles(out: string) {
  return {
    journal: join(out, 'journal.jsonl'),
    /** The `#engine=` link. It carries the pairing token: written with owner-only permissions and never printed. */
    link: join(out, 'pairing-link.txt'),
    steps: join(out, 'steps.txt'),
    /** Written by the agent at the last step: the page helper's `record()`, as JSON. The run waits for it. */
    page: join(out, 'page.json'),
    report: join(out, 'report.json'),
    session: join(out, 'session.json'),
  } as const;
}

export interface FlowStepContext {
  readonly pageUrl: string;
  readonly linkFile: string;
  readonly pageRecordFile: string;
  readonly scenario: string;
}

/**
 * The numbered steps. `standinFlow` is the page helper the second step installs on `window`. Clicks the page helper
 * makes with `press` are the page's own buttons found by their own attributes; it records the time of each press the
 * report needs (approve, release, stop, Keep All).
 */
export function flowSteps(context: FlowStepContext): string[] {
  const helper = `${context.pageUrl.replace(/\/$/, '')}/scripts/standin/pageRun.ts`;
  return [
    `Read the link in ${context.linkFile} (it holds the pairing token: do not paste it anywhere else) and navigate the browser to it. The page must be ${context.pageUrl} (127.0.0.1, not localhost).`,
    `Run in the page: \`window.standinFlow = await import('${helper}'); await standinFlow.begin()\`. It must return ok: true (the driver is ready, the build is agentic, the origin is right). If its engineState is not 'replay', open the engine from Ask (the engine chip in Ask's header, or the engine setup Ask shows on arrival), connect, keep the default sharing and spending choices and confirm, until \`standinFlow.look().engineState\` is 'replay'. The engine chip's tip must read "Stand-in engine".`,
    `Run: \`await standinFlow.seed(${FLOW_HELD.toString()}, ${FLOW_READY.toString()})\`. It usually takes a few seconds. It must return mode 'real-run', ${FLOW_HELD.toString()} held photos and ${FLOW_READY.toString()} finished ones, all held for one reason. The journal is still empty: the on-device run never calls the engine. The seed runs the look on the device only and skips the question about the on-device object model that a person's Apply would ask; it adds a project named "Stand-in held run" to this page's library.`,
    `Run: \`await standinFlow.openHeld()\`. A held photo opens with Ask open. No step depends on which photo comes first, here or in the group (in a real run the first photo shown was the third tile).`,
    `Click into Ask's text box and type exactly "${FLOW_REQUEST}" (it names the image engine; plain words such as "Make the photo a little warmer." are drafted on the device and give no group offer). Click Ask's send button; do not press Return (a scripted Return does not send). If the send card does not appear within a few seconds, click send once more: the first click may only switch the hint under the text box ("On this device") without sending. The page must now show the image engine's send card: \`await standinFlow.until('send-card')\` returns ok: true, and the card says "Stand-in engine: nothing leaves this computer and nothing is charged." above its recipients (under it the planner shows a real provider id, openai, because the page accepts only those; nothing goes to it). If instead a draft bar such as "Warmer" appears, the words went to the device: undo it and retype the request exactly.`,
    `Click the send card's main button, Send with photo (\`await standinFlow.press('send-with-photo')\` does the same click). The page must show the engine working, then its result on the photo: \`await standinFlow.until('engine-draft')\` returns ok: true within about 30 seconds (call it again if it returns ok: false while the engine still shows as working). The run's journal now has its first lines (one photo sent). If the page answers with a refusal or asks you to mark an area instead, stop: that is a finding, not a step to work around.`,
    `Click Keep on the result bar over the photo (\`await standinFlow.press('keep-draft')\`). The result is kept as one change in History, and Ask offers to try the same on the other held photos: \`await standinFlow.until('offer')\` returns ok: true, its look.offer.kind is 'needs-consent' and its text says the other ${(FLOW_HELD - 1).toString()}.`,
    `Run \`await standinFlow.press('save')\`, then \`await standinFlow.until('offer')\` again: the photo is saved to the project and the offer is still there.`,
    `Run: \`await standinFlow.press('offer')\`, then \`await standinFlow.until('card')\` and \`await standinFlow.press('show-names')\`. The card asks to try the same on ${(FLOW_HELD - 1).toString()} photos and says "Stand-in engine: nothing is made or charged."; the press returns the names it listed.`,
    `Run: \`await standinFlow.press('approve')\` (the card's Try It on ${(FLOW_HELD - 1).toString()}), then \`await standinFlow.until('first-shown')\` until it returns ok: true. Wait five more seconds before the next step: nothing else may be sent while you wait.`,
    `Run: \`await standinFlow.press('release')\` (Send the Other ${(FLOW_HELD - 2).toString()}). Then \`await standinFlow.until('rest-sending')\`, wait about 20 seconds (in the default scenario the fourth photo is scripted to take 20 seconds, so it is still out), and run \`await standinFlow.press('stop')\` (Stop the Rest). Wait 30 seconds.`,
    `Run: \`await standinFlow.until('stopped')\` until ok: true, then \`await standinFlow.press('keep-all')\`. If Keep All is not offered or is disabled, the press says so; that is a pass by construction.`,
    `Run: \`JSON.stringify(standinFlow.record())\` and write its text, unchanged, to ${context.pageRecordFile}. The run then reads its own journal and ledger, prints the five numbers, writes report.json and stops everything it started.`,
  ];
}

export function formatFlowSteps(context: FlowStepContext): string {
  return flowSteps(context).map((step, index) => `${(index + 1).toString().padStart(2, ' ')}. ${step}`).join('\n');
}
