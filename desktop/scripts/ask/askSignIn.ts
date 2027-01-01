/** What the sign-in of the `claude` command on this Mac is paid by, as the Mac app finds it out (desktop/src/cliAccounts.ts). Nothing is sent for it. */
import { execFile } from 'node:child_process';

import type { SignIn } from '@/lib/automation/askWay/signIn';

import { claudeHasAuthCommands, paidByFrom } from '../../src/cliAccounts';
import { plainEnv } from '../askHarness/chainPorts';

const said = (args: readonly string[]): Promise<{ readonly code: number | null; readonly stdout: string }> => new Promise((done) => {
  execFile('claude', [...args], { env: plainEnv(), timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024, encoding: 'utf8' }, (error, stdout) => { done({ code: error ? (typeof error.code === 'number' ? error.code : null) : 0, stdout }); });
});

/** Null where the command does not say. An old one would take the question for a wish and send it, so its help is read first. */
export async function paidByHere(): Promise<SignIn | null> {
  const help = await said(['auth', '--help']);
  return help.code === 0 && claudeHasAuthCommands(help.stdout) ? paidByFrom(await said(['auth', 'status'])) : null;
}
