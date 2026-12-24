// The only renderer callers of the shell channels that act for a person: a $0 key test (`keys.test`), opening a CLI's
// sign-in in Terminal (`accounts.signIn`), what drives the engine (`engine.configure`) and starting the sandbox
// (`engine.startSandbox`). Restarting a running engine for a changed choice goes through the restart
// Ask hands the host (`windowRestart`), which knows whether a task runs. Each takes the person's own event and refuses anything else, like
// `desktopEngineStart.ts`: a missing event, another event type, or one a script made (`isTrusted` false). A source-pin
// test keeps these calls in this file only.

import type { EngineRestartOutcome, PlatformHost } from '@/lib/platform/host/platformHost';
import type {
  DesktopAccountCliId, DesktopEngineConfigure, DesktopEngineSetup, DesktopKeyProvider,
} from '@/lib/platform/host/desktopBridgeContract';
import type { KeyTestResult } from './accountsCopy';

/** A person's event: the browser event, or React's wrapper of it, which carries the same `isTrusted`. */
export interface PersonClick { readonly type: string; readonly isTrusted?: boolean }

/** Returned instead of calling the shell when the event is not a person's. */
export const REFUSED = 'refused' as const;
export type Refused = typeof REFUSED;

function personEvent(event: PersonClick | null | undefined, types: readonly string[]): boolean {
  return event !== null && typeof event === 'object' && types.includes(event.type) && event.isTrusted === true;
}

const CLICK = ['click'] as const;
// A select and a switch answer a person's pick with `change` as well as `click`.
const PICK = ['click', 'change'] as const;

/** Tests the stored key for `provider` at no cost. A failed or thrown call reads as `failed`. */
export async function testProviderKey(
  click: PersonClick, provider: DesktopKeyProvider, host: PlatformHost,
): Promise<KeyTestResult | Refused> {
  if (!personEvent(click, CLICK)) return REFUSED;
  const keys = host.keys;
  if (keys === null) return 'failed';
  try {
    const reply = await keys.test({ provider });
    return reply.ok ? reply.value.result : 'failed';
  } catch { return 'failed'; }
}

/** Opens the tool's own sign-in in Terminal. True when the shell opened it. */
export async function signInCli(click: PersonClick, id: DesktopAccountCliId, host: PlatformHost): Promise<boolean | Refused> {
  if (!personEvent(click, CLICK)) return REFUSED;
  const accounts = host.accounts;
  if (accounts === null) return false;
  try { return (await accounts.signIn({ id })).ok; } catch { return false; }
}

/** Changes the planner or one key-use switch; the new setup, or null when the shell refused. */
export async function configureEngine(
  click: PersonClick, request: DesktopEngineConfigure, host: PlatformHost,
): Promise<DesktopEngineSetup | null | Refused> {
  if (!personEvent(click, PICK)) return REFUSED;
  const engine = host.engine;
  if (engine === null) return null;
  try {
    const reply = await engine.configure(request);
    return reply.ok ? reply.value : null;
  } catch { return null; }
}

/** Starts the installed sandbox; the new setup, or null when the shell could not. */
export async function startEngineSandbox(click: PersonClick, host: PlatformHost): Promise<DesktopEngineSetup | null | Refused> {
  if (!personEvent(click, CLICK)) return REFUSED;
  const engine = host.engine;
  if (engine === null) return null;
  try {
    const reply = await engine.startSandbox({});
    return reply.ok ? reply.value : null;
  } catch { return null; }
}

/** What became of a saved choice; `idle` = no engine runs, so there is nothing to restart. */
export type RestartOutcome = EngineRestartOutcome | 'idle';

/** Restarts a running engine so it uses what the same click just saved. Never while a task runs, or while nobody can tell. */
export async function restartEngineForChoice(click: PersonClick, host: PlatformHost): Promise<RestartOutcome | Refused> {
  if (!personEvent(click, CLICK)) return REFUSED;
  const engine = host.engine;
  if (engine === null) return 'idle';
  try {
    const status = await engine.status({});
    if (!status.ok) return 'next-start';
    const { state } = status.value;
    // Starting or finishing up: it may already have read the old choice, and a second stop would race the first.
    if (state === 'starting' || state === 'draining') return 'next-start';
    if (state !== 'running') return 'idle';
    const restart = engine.windowRestart?.current;
    return restart ? await restart(click) : 'next-start';
  } catch { return 'failed'; }
}

export interface DesktopAccountsActions {
  readonly restartEngine: (click: PersonClick) => Promise<RestartOutcome | Refused>;
  readonly testProviderKey: (click: PersonClick, provider: DesktopKeyProvider) => Promise<KeyTestResult | Refused>;
  readonly signInCli: (click: PersonClick, id: DesktopAccountCliId) => Promise<boolean | Refused>;
  readonly configureEngine: (click: PersonClick, request: DesktopEngineConfigure) => Promise<DesktopEngineSetup | null | Refused>;
  readonly startEngineSandbox: (click: PersonClick) => Promise<DesktopEngineSetup | null | Refused>;
}

/** The actions bound to one host; the dialog gets the installed host from its opener. */
export function desktopAccountsActionsFor(host: PlatformHost): DesktopAccountsActions {
  return Object.freeze({
    restartEngine: (click: PersonClick) => restartEngineForChoice(click, host),
    testProviderKey: (click: PersonClick, provider: DesktopKeyProvider) => testProviderKey(click, provider, host),
    signInCli: (click: PersonClick, id: DesktopAccountCliId) => signInCli(click, id, host),
    configureEngine: (click: PersonClick, request: DesktopEngineConfigure) => configureEngine(click, request, host),
    startEngineSandbox: (click: PersonClick) => startEngineSandbox(click, host),
  });
}
