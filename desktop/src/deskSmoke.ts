// The smoke check of the Python desk's host: through the section's own calls it starts, takes a picture, has a program change it, and hands out what came of it.
// The Python alone and its lock are tried in pythonDeskSmoke.ts. Nothing here asks Claude.

import { randomBytes } from 'node:crypto';

import type { DesktopDeskRows, DesktopDeskStatus, DesktopDeskTaken } from '../../src/lib/platform/host/desktopBridgeContract';

type Call = (name: string, given: unknown) => Promise<unknown>;
interface Row { readonly end?: unknown; readonly files?: readonly { readonly file: string }[] }
const CHECK = 'host-does-a-job', SIDE = 64, NAME = 'check.png', MOST_MS = 90_000, PNG = [0x89, 0x50, 0x4e, 0x47];
const PROGRAM = `img = cg.open('${NAME}').copy()\nimg[:, :${String(SIDE / 2)}, 0] = 255\ncg.finish(img, 'The left half is red.')`;

/** An app that was never packaged may lack the host or its Python: there this leaves the check out. */
export async function deskHostChecks(call: Call, isPackaged: boolean, log: (line: string) => void): Promise<Record<string, boolean>> {
  const began = Date.now(), id = randomBytes(16).toString('hex'), no = (why: string): Record<string, boolean> => { log(`desk host: ${why}`); return { [CHECK]: false }; };
  const { lacks } = await call('desk.status', {}) as DesktopDeskStatus;
  if (lacks !== null) return isPackaged ? no(`it lacks ${lacks}`) : {};
  try {
    await call('desk.give', { id, name: NAME, width: SIDE, height: SIDE, pixels: new Uint8Array(SIDE * SIDE * 4).fill(255).map((one, at) => (at % 4 === 3 ? one : 90)) });
    await call('desk.start', { job: { is: 'program', id, program: PROGRAM, photos: [NAME] } });
    const rows: Row[] = [];
    for (let isOver = false; !isOver;) {
      if (Date.now() - began > MOST_MS) return no('its job did not end in time');
      const said = await call('desk.rows', { id, from: rows.length, waitMs: 5000 }) as DesktopDeskRows;
      rows.push(...said.rows as readonly Row[]);
      isOver = said.isOver && said.rows.length === 0;
    }
    const last = rows.at(-1), file = last?.files?.[0]?.file;
    if (last?.end !== 'done' || file === undefined) return no(`its job ended with ${JSON.stringify(last)}`);
    const made = await call('desk.take', { id, file }) as DesktopDeskTaken, seconds = (Date.now() - began) / 1000;
    await call('desk.letGo', { id });
    log(`desk host: a job done after ${seconds.toFixed(1)} s`);
    return { [CHECK]: 'bytes' in made && PNG.every((byte, at) => made.bytes[at] === byte) };
  } catch (error) { return no(String(error)); }
}
