/** How Ask reaches Claude, as the person chose it: one small file in the Mac app's own folder. The app and the command line read and write the same one, each time anew. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import { isAskWay, type AskWay } from '@/lib/automation/askWay/askWay';

export const ASK_WAY_FILE = 'ask-way.json';
/** The folder `app.setPath('userData', …)` names in desktop/src/main.ts. */
export const appFolder = (): string => join(homedir(), 'Library', 'Application Support', 'GIMPshop Desktop');

/** Null: nobody has chosen, or it cannot be read. Both mean the way that costs nothing. */
export function readAskWay(folder: string): AskWay | null {
  try { const { way } = JSON.parse(readFileSync(join(folder, ASK_WAY_FILE), 'utf8')) as { way?: unknown }; return isAskWay(way) ? way : null; } catch { return null; }
}
/** Throws when it cannot be written; the choice from before then still stands. */
export function writeAskWay(folder: string, way: AskWay): void {
  const path = join(folder, ASK_WAY_FILE), next = `${path}.${process.pid.toString()}.next`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(next, JSON.stringify({ way }), { mode: 0o600 });
  renameSync(next, path);
}
