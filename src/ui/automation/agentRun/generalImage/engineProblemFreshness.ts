import { useEffect, useState } from 'react';
import type { GeneralImageEngineProblem } from '@/lib/automation/generalImage/engineProblem';
import type { DesktopAccountList } from '@/lib/platform/host/desktopBridgeContract';
import { getPlatformHost, type PlatformAccountsSection } from '@/lib/platform/host/platformHost';

/** The command-line tools the desktop app can check offline (cliAccounts.ts: `claude auth status`, `codex login status`). */
const ACCOUNT_IDS = Object.freeze({ 'claude-cli': 'claude', 'codex-cli': 'codex' } as const);

const checkable = (problem: GeneralImageEngineProblem | null | undefined): problem is GeneralImageEngineProblem & { tool: keyof typeof ACCOUNT_IDS } =>
  Boolean(problem && !problem.checked && problem.kind === 'cli-signed-out' && problem.tool && Object.hasOwn(ACCOUNT_IDS, problem.tool));

/**
 * A remembered sign-out made fresh by the desktop app's own offline sign-in check: signed in now drops it, signed out
 * now makes it `checked` (so it may hold Send back), and anything else leaves it remembered (a warning, Send stays).
 */
export function freshEngineProblem(problem: GeneralImageEngineProblem | null, list: DesktopAccountList | null): GeneralImageEngineProblem | null {
  if (!checkable(problem) || !list) return problem;
  const cli = list.clis.find(entry => entry.id === ACCOUNT_IDS[problem.tool]);
  if (!cli?.installed) return problem;
  if (cli.signedIn === 'yes') return null;
  return cli.signedIn === 'no' ? Object.freeze({ ...problem, checked: true as const }) : problem;
}

/**
 * The engine's problem as the Send card should treat it. Only on the desktop app and only for a remembered Claude or
 * Codex sign-out, the app's check runs again (sandboxed, network denied: no turn, no provider call), and its later
 * changes (the person signing in from Accounts) are followed.
 */
export function useFreshEngineProblem(
  problem: GeneralImageEngineProblem | null, accounts: PlatformAccountsSection | null = getPlatformHost().accounts,
): GeneralImageEngineProblem | null {
  const [list, setList] = useState<DesktopAccountList | null>(null);
  const wanted = Boolean(accounts) && checkable(problem);
  useEffect(() => {
    if (!wanted || !accounts) return undefined;
    let live = true;
    accounts.refresh({}).then(reply => { if (live && reply.ok) setList(reply.value); }, () => { /* No answer: the warning stays. */ });
    const unsubscribe = accounts.onChanged(next => { if (live) setList(next); });
    return () => { live = false; unsubscribe(); };
  }, [wanted, accounts]);
  return wanted ? freshEngineProblem(problem, list) : problem;
}
