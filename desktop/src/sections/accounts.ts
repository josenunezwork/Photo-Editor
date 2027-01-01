// The `accounts` section: whether the person's AI command-line tools are installed and signed in, and opening a
// CLI's own sign-in in Terminal (`cliAccounts.ts` holds the rules). Only the contract's enum state crosses IPC.
//
// - `accounts.list` answers the last probe (probing once if there is none); `accounts.refresh` probes again.
// - `accounts.signIn` answers a person's click only (the renderer's contract). The click time is remembered: when the
//   app is focused again within 15 minutes (the person coming back from Terminal), the section probes again and emits
//   `accounts.changed` if anything changed. Focus after that window, or with no click, probes nothing.
// - `refusedAt` is sent only to a page that asks (`refusals`): an older page reads the list as an exact record and would
//   drop all of it. The event carries it once a page has asked. `paidBy` goes out for the same reason only to `signIns`,
//   which asks for claude alone and always anew: the person may have signed in with another account since.

import type { DesktopAccountCliId, DesktopAccountList, DesktopAccountListRequest } from '../../../src/lib/platform/host/desktopBridgeContract';
import { createCliAccounts, nodeCliAccountsDeps, type CliAccounts } from '../cliAccounts';
import type { DesktopSection, SectionContext } from '../ipcRouter';

export const SIGN_IN_REPROBE_WINDOW_MS = 15 * 60 * 1000;

export interface AccountsDeps {
  readonly accounts: CliAccounts;
  /** Subscribes to the app gaining focus; returns the unsubscribe. */
  readonly onAppFocus: (listener: () => void) => () => void;
  readonly now: () => number;
}

interface FocusApp {
  on(event: 'browser-window-focus', listener: () => void): unknown;
  removeListener(event: 'browser-window-focus', listener: () => void): unknown;
}

function electronDeps(context: SectionContext): AccountsDeps {
  // A runtime require keeps `electron` out of this bundle and out of module load in tests.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- electron is external to the section bundle.
  const app = (require('electron') as { app: FocusApp }).app;
  return {
    accounts: createCliAccounts(nodeCliAccountsDeps(context.userDataPath)),
    onAppFocus: (listener) => {
      app.on('browser-window-focus', listener);
      return () => { app.removeListener('browser-window-focus', listener); };
    },
    now: Date.now,
  };
}

const withoutPaidBy = (list: DesktopAccountList): DesktopAccountList => ({ clis: list.clis.map(({ paidBy: _, ...cli }) => cli) });
const withoutRefusals = (list: DesktopAccountList): DesktopAccountList => ({ clis: list.clis.map(({ refusedAt: _, ...cli }) => cli) });
const same = (a: DesktopAccountList, b: DesktopAccountList) => JSON.stringify(a) === JSON.stringify(b);

export function createSection(context: SectionContext, deps?: AccountsDeps): DesktopSection {
  const { accounts, onAppFocus, now } = deps ?? electronDeps(context);
  let last = null as DesktopAccountList | null;
  let clickedAt = null as number | null;
  let reprobing = false;
  let asked = false;
  let unsubscribe = null as (() => void) | null;

  const probe = async (): Promise<DesktopAccountList> => {
    last = withoutPaidBy(await accounts.list());
    return last;
  };

  const onFocus = (): void => {
    if (clickedAt === null || reprobing) return;
    if (now() - clickedAt > SIGN_IN_REPROBE_WINDOW_MS) { clickedAt = null; return; }
    reprobing = true;
    const seen = (list: DesktopAccountList) => (asked ? list : withoutRefusals(list));
    const before = last;
    void probe().then(after => {
      if (before === null || !same(seen(before), seen(after))) context.emit('accounts.changed', seen(after));
    }, () => undefined).finally(() => { reprobing = false; });
  };

  const answer = async (request: DesktopAccountListRequest, list: DesktopAccountList | Promise<DesktopAccountList>) => {
    if (request.refusals === true) asked = true;
    return request.refusals === true ? list : withoutRefusals(await list);
  };

  const claudeNow = async (): Promise<DesktopAccountList> => {
    const { refusedAt: _, ...claude } = await accounts.one('claude');
    return { clis: [claude] };
  };

  return {
    handlers: {
      'accounts.list': request => (request.signIns === true ? claudeNow() : answer(request, last ?? probe())),
      'accounts.refresh': request => (request.signIns === true ? claudeNow() : answer(request, probe())),
      'accounts.signIn': async ({ id }: { readonly id: DesktopAccountCliId }) => {
        if (last === null) await probe().catch(() => undefined);
        await accounts.signIn(id);
        clickedAt = now();
        return null;
      },
    },
    start: () => { unsubscribe = onAppFocus(onFocus); },
    stop: async () => {
      unsubscribe?.();
      unsubscribe = null;
      await accounts.stop();
    },
  };
}
