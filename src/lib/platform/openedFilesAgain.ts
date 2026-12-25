// Files opened from Finder arrive as names and bytes, so nothing here could read them a second time. The Mac app
// remembers where they were, for as long as Recents lists them, and opens one again by its name. In a browser every
// answer is no.

import { getPlatformHost } from '@/lib/platform/host/platformHost';

const MOST_NAMES = 64;
let names: ReadonlySet<string> = new Set();

export function canOpenFileAgain(name: string): boolean {
  return names.has(name);
}

/** True when the app is opening it: the file arrives as any file opened from Finder does. */
export async function openFileAgain(name: string): Promise<boolean> {
  const { files } = getPlatformHost();
  return files !== null && names.has(name) && (await files.reopen({ name })).ok;
}

/** Tells the app what Recents lists now, so that it forgets every other file. */
export async function keepFilesToOpenAgain(listed: readonly string[]): Promise<void> {
  const { files } = getPlatformHost();
  if (files === null) return;
  const reply = await files.keepOpened({ names: [...new Set(listed)].slice(0, MOST_NAMES) });
  if (reply.ok) names = new Set(reply.value.names);
}
