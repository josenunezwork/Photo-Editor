/**
 * What the desk's tools are called in the print of each call (pydesk/deskStore.ts): a print of the files that hold them, `pyDesk….ts` in this folder, and of the number of the app's own cut,
 * and whether the stronger cut-out model and the networks for a fine edge are here. So a kept answer counts only for the tools that gave it, and whoever loads them only when a call needs them knows the name before. Where a
 * function of the kit behind one of them changes, raise the number in its file.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { MADE_BY } from '@/lib/automation/askSet/madeBy';

import { edgeName } from './fineEdge/edgeHost';
import { isStrongCutterHere } from './strongCutterFiles';

export function deskToolsName(): string {
  const made = createHash('sha256').update(MADE_BY.toString());
  for (const name of readdirSync(import.meta.dirname).filter((one) => /^pyDesk\w*\.ts$/u.test(one)).sort()) made.update(`${name}\n`).update(readFileSync(join(import.meta.dirname, name)));
  return [`desk tools ${made.digest('hex').slice(0, 16)}${isStrongCutterHere() ? ' with the stronger cutter' : ''}`, edgeName()].filter(Boolean).join(', ');
}
