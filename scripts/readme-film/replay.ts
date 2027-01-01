import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import type { Page } from '@playwright/test';

import type { Stage } from './stage';

/** A finished run of the command line, kept to be shown again: `run.json` in a folder of its own, beside the pictures it names. */
export interface SavedRun {
  readonly command: string;
  /** What the run printed, word for word; lines may be left out, never changed. */
  readonly said: readonly string[];
  readonly seconds: number;
  readonly before: readonly string[];
  readonly after: readonly string[];
}

export const runFolder = (env: NodeJS.ProcessEnv = process.env): string => env.GIMPSHOP_FILM_RUNS ?? join(homedir(), '.gimpshop-tools/film-runs');

const SAFE = /^[a-z0-9][a-z0-9.-]*$/;

export function inWords(seconds: number): string {
  const whole = Math.round(seconds);
  return whole < 90 ? `${whole.toString()} seconds` : `${Math.floor(whole / 60).toString()} min ${(whole % 60).toString()} s`;
}

export async function readRun(name: string, folder = runFolder()): Promise<SavedRun & { readonly pictures: Readonly<Record<string, string>> }> {
  const run = JSON.parse(await readFile(join(folder, name, 'run.json'), 'utf8')) as SavedRun;
  if (/\/Users\/|\/home\//.test([run.command, ...run.said].join('\n'))) throw new Error(`The saved run "${name}" names a folder of this Mac.`);
  const pictures: Record<string, string> = {};
  for (const file of [...run.before, ...run.after]) {
    if (!SAFE.test(file)) throw new Error(`Not a picture of a saved run: ${file}`);
    const bytes = await readFile(join(folder, name, file));
    pictures[file] = `data:image/${file.endsWith('.png') ? 'png' : 'jpeg'};base64,${bytes.toString('base64')}`;
  }
  return { ...run, pictures };
}

const LOOK = `
*{box-sizing:border-box;margin:0}
html,body{height:100%;background:#141414;color:#f5f5f5;font:24px/1.45 ui-monospace,Menlo,monospace;overflow:hidden}
main{position:absolute;inset:44px;display:grid;grid-template-columns:560px 1fr;gap:44px}
#words{display:flex;flex-direction:column;overflow:hidden;background:#1f1f1f;border:1px solid #363636;border-radius:18px;padding:30px 32px}
#typed{white-space:pre-wrap;overflow-wrap:break-word}
#typed i{font-style:normal;white-space:nowrap}
#typed b{color:#ff6f61;font-weight:400}
#said{margin-top:22px;color:#a8a8a8;font-size:20px}
#said p{margin-bottom:9px}
#said p:last-child{color:#f5f5f5}
#note{margin-top:auto;padding-top:20px;color:#a8a8a8;font:19px/1.4 -apple-system,system-ui,sans-serif}
#stage{position:relative}
.set{position:absolute;inset:0;display:flex;flex-wrap:wrap;gap:20px;align-content:center;align-items:center;justify-content:center;opacity:0;transition:opacity .35s}
.set.on{opacity:1}
.set img{display:block;border-radius:12px}
`;

/** Shows the run on a page of its own: the command, what it printed, and the pictures before and after. `columns`: how many stand side by side. */
export async function showRun(page: Page, name: string, columns: { readonly before: number; readonly after: number }): Promise<void> {
  const run = await readRun(name);
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${LOOK}</style><main><section id="words"><div id="typed"></div><div id="said"></div><div id="note"></div></section><section id="stage"></section></main>`);
  await page.evaluate(async ({ before, after, pictures, across, note }) => {
    const stage = document.getElementById('stage')!;
    const gap = 20;
    for (const [kind, files, count] of [['before', before, across.before], ['after', after, across.after]] as const) {
      const set = stage.appendChild(Object.assign(document.createElement('div'), { className: kind === 'before' ? 'set before on' : 'set after' }));
      const rows = Math.ceil(files.length / count);
      const room = { width: (stage.clientWidth - gap * (count - 1)) / count, height: (stage.clientHeight - gap * (rows - 1)) / rows };
      for (const file of files) {
        const image = Object.assign(new Image(), { src: pictures[file]! });
        await image.decode();
        const scale = Math.min(room.width / image.naturalWidth, room.height / image.naturalHeight);
        image.width = Math.floor(image.naturalWidth * scale);
        image.height = Math.floor(image.naturalHeight * scale);
        set.append(image);
      }
    }
    document.getElementById('note')!.dataset.text = note;
  }, { before: run.before, after: run.after, pictures: run.pictures, across: columns, note: `A saved run, replayed without its waits. It took ${inWords(run.seconds)}.` });
}

export async function playRun(s: Stage, name: string, hold = 2800): Promise<void> {
  const run = await readRun(name);
  const { page } = s;
  await s.pause(500);
  await s.mark('type');
  const words = run.command.split(/(?<= )/);
  for (let count = 1; count <= words.length; count += 1) {
    await page.evaluate((text) => {
      const parts = text.split(/(--\S+)/).map((part) => (part.startsWith('--') ? Object.assign(document.createElement('i'), { textContent: part }) : part));
      document.getElementById('typed')!.replaceChildren(Object.assign(document.createElement('b'), { textContent: '$ ' }), ...parts);
    }, words.slice(0, count).join(''));
    await s.pause(70);
  }
  await s.mark('typed');
  await s.pause(500);
  for (const line of run.said) {
    await page.evaluate((text) => { document.getElementById('said')!.append(Object.assign(document.createElement('p'), { textContent: text })); }, line);
    await s.pause(330);
  }
  await page.evaluate(() => {
    const note = document.getElementById('note')!;
    note.textContent = note.dataset.text!;
    document.querySelector('.before')!.classList.remove('on');
    document.querySelector('.after')!.classList.add('on');
  });
  await s.mark('made');
  await s.pause(hold);
}
