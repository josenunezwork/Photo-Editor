import { resolveAskBackReferenceV1 } from '@/lib/automation/agent/creativePartner/backReference';
import { lastCommand } from '@/lib/command/commandFollowUp';

/** The commands an earlier submission has met already. A drafted step is newer than those. */
const met = new WeakSet<object>();

/** The words a submission stands for, read after the newest thing Ask drafted or offered as a button. `drafted` is newest first. */
export function resolveAskBackReference(text: string, drafted: readonly string[], options: Readonly<{ unkeptCount: number }>): string {
  const command = lastCommand();
  const goesFirst = command !== null && (drafted.length === 0 || !met.has(command));
  if (command) met.add(command);
  return resolveAskBackReferenceV1(text, goesFirst ? [command.words, ...drafted] : drafted, options);
}
