// The smoke checks of the Python that the app carries (scripts/packDeskPython.mjs): a cell with every library runs in the lock, the lock holds with either
// of its two holds taken away, and without both, or with a gap in the outer one, the desk does not open. An app started unpackaged on a Mac without that Python leaves them out.

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { lacksDesk, lockedPython } from '../scripts/pydesk/lockedPython';
import { isHeld, isShut, runOneCell, triedLock } from '../scripts/pydesk/lockTried';

import { EVERY_LIBRARY, EVERY_LIBRARY_SAYS } from './warmPython';

export async function pythonDeskChecks(log: (line: string) => void): Promise<Record<string, boolean>> {
  if (lacksDesk() !== null) return {};
  const folder = realpathSync(mkdtempSync(nodePath.join(tmpdir(), 'desk-smoke-')));
  try {
    mkdirSync(nodePath.join(folder, 'work/.tmp'), { recursive: true });
    const cell = await runOneCell(lockedPython(folder), EVERY_LIBRARY), isRight = cell.ok && cell.printed.trim() === EVERY_LIBRARY_SAYS;
    log(`python desk: ready after ${(cell.ms[0] / 1000).toFixed(1)} s, first program done after ${(cell.ms[1] / 1000).toFixed(1)} s${isRight ? '' : `; ${cell.printed} ${cell.why}`}`);
    const tried = await triedLock();
    for (const [hold, said] of tried) log(`python desk, lock held by ${hold}: ${said.printed.trim().replaceAll('\n', ', ') || said.why}${said.ok ? ` (${(said.ms[1] / 1000).toFixed(1)} s)` : ''}`);
    return {
      'python-desk-runs': isRight,
      'python-desk-lock-holds': isHeld(tried.get('both')!) && isHeld(tried.get('outer alone')!) && isHeld(tried.get('own alone')!),
      'python-desk-shut-without-lock': isShut(tried.get('neither')!) && isShut(tried.get('outer with a gap')!),
    };
  } catch (error) {
    log(`python desk: ${String(error)}`);
    return { 'python-desk-runs': false };
  } finally { rmSync(folder, { recursive: true, force: true }); }
}
