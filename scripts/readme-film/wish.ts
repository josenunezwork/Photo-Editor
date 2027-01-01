import type { Page } from '@playwright/test';

import { inWords, readRun } from './replay';
import type { Stage } from './stage';

/** The README's column on GitHub: what stands outside the pictures has GitHub's own colors, light and dark. */
const LOOK = `
*{box-sizing:border-box;margin:0}
:root{--ground:#fff;--ink:#1f2328;--quiet:#59636e}
@media(prefers-color-scheme:dark){:root{--ground:#0d1117;--ink:#f0f6fc;--quiet:#9198a1}}
html,body{height:100%;background:var(--ground);color:var(--ink);font-family:-apple-system,system-ui,sans-serif;overflow:hidden;text-align:center}
.pair{position:relative;overflow:hidden}
.pair img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.pair img+img{opacity:0;transition:opacity 1.1s ease-in-out}
.pair.made img+img{opacity:1}
#photo{height:519px;border-radius:13px}
#wish{position:relative;height:72px;margin-top:22px;font-size:27px;line-height:1.3;font-weight:500;letter-spacing:-.016em}
#line{position:absolute;inset:0 30px;text-wrap:balance}
#line i{font-style:normal;color:transparent}
#line i.typed{color:inherit}
#empty{position:absolute;inset:18px 0 auto;color:var(--quiet);font-weight:400}
svg{width:.8em;height:.8em;vertical-align:-.05em;margin-right:.35em;fill:#ff6a5c}
#set{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
#set .pair{height:270px;border-radius:10px}
#set img:first-child{inset:auto;top:50%;left:50%;width:auto;height:auto;max-width:100%;max-height:100%;transform:translate(-50%,-50%);border-radius:10px;transition:opacity .7s ease-in-out}
#set .made img:first-child{opacity:0}
#set .pair::after{content:'';position:absolute;inset:0;border-radius:10px;box-shadow:inset 0 0 0 4px #ff6a5c;opacity:0;transition:opacity .4s}
#set .pair.doubt::after{opacity:1}
#set img+img{transition-duration:.7s}
#told{margin-top:10px;font-size:22px;line-height:30px;height:30px;color:var(--quiet)}
#set+#told{margin-top:16px}
`;
const MARK = '<svg viewBox="0 0 24 24"><path d="M12 1c1.3 6.7 4.3 9.7 11 11-6.7 1.3-9.7 4.3-11 11-1.3-6.7-4.3-9.7-11-11 6.7-1.3 9.7-4.3 11-11Z"/></svg>';

const tell = (page: Page, text: string): Promise<void> => page.evaluate((words) => { document.getElementById('told')!.textContent = words; }, text);

/** Lays the result over the photo, or takes it off again: of the pair with that number, or of all. */
const show = (page: Page, isMade: boolean, only?: number): Promise<void> => page.evaluate(({ made, at }) => {
  document.querySelectorAll('.pair').forEach((pair, index) => { if (at === undefined || index === at) pair.classList.toggle('made', made); });
}, { made: isMade, at: only });

const addPairs = (page: Page, into: string, pairs: readonly (readonly [before: string, after: string])[]): Promise<void> => page.evaluate(async ({ selector, sources }) => {
  for (const source of sources) {
    const pair = Object.assign(document.createElement('div'), { className: 'pair' });
    pair.append(...source.map((src) => Object.assign(new Image(), { src })));
    await Promise.all([...pair.querySelectorAll('img')].map((image) => image.decode()));
    document.querySelector(selector)!.append(pair);
  }
}, { selector: into, sources: pairs });

/** A photo with the wish of a saved run under it. */
export async function showWish(page: Page, name: string): Promise<void> {
  const run = await readRun(name);
  const wish = /--say "([^"]+)"/.exec(run.command)?.[1];
  if (wish === undefined) throw new Error(`The saved run "${name}" has no wish.`);
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${LOOK}</style><main></main><div id="wish"><div id="empty">${MARK}Say what should change</div><div id="line"></div></div><div id="told"></div>`);
  await addPairs(page, 'main', [[run.pictures[run.before[0]!]!, run.pictures[run.after[0]!]!]]);
  await page.evaluate(({ words, mark }) => {
    document.querySelector('.pair')!.id = 'photo';
    const line = document.getElementById('line')!;
    line.innerHTML = mark;
    line.style.visibility = 'hidden';
    line.append(...[...words].map((letter) => Object.assign(document.createElement('i'), { textContent: letter })));
  }, { words: wish, mark: MARK });
}

export async function playWish(s: Stage, name: string, steps: readonly number[]): Promise<void> {
  const { page } = s;
  const run = await readRun(name);
  const letters = await page.evaluate(() => document.querySelectorAll('#line i').length);
  await s.pause(1100);
  await page.evaluate(() => { document.getElementById('empty')!.remove(); document.getElementById('line')!.style.visibility = ''; });
  for (let typed = 2; typed < letters + 2; typed += 2) {
    await page.evaluate((count) => { document.querySelectorAll('#line i').forEach((letter, index) => { letter.classList.toggle('typed', index < count); }); }, typed);
    await s.pause(50);
  }
  await s.mark('typed');
  await s.pause(500);
  for (const step of steps) {
    await tell(page, run.said[step]!);
    await s.pause(700);
  }
  await tell(page, `Done after ${inWords(run.seconds)}. The wait is cut.`);
  await show(page, true);
  await s.pause(4200);
  await s.mark('before');
  await tell(page, 'Before');
  await show(page, false);
  await s.pause(1900);
  await tell(page, `Done after ${inWords(run.seconds)}. The wait is cut.`);
  await show(page, true);
  await s.pause(3800);
}

/** The photos of a saved run side by side. */
export async function showSet(page: Page, name: string): Promise<void> {
  const run = await readRun(name);
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${LOOK}</style><div id="set"></div><div id="told">As they came</div>`);
  await addPairs(page, '#set', run.before.map((before, index) => [run.pictures[before]!, run.pictures[run.after[index]!]!]));
}

export async function playSet(s: Stage, name: string, doubt: { readonly photos: readonly string[]; readonly why: string }): Promise<void> {
  const { page } = s;
  const run = await readRun(name);
  const places = doubt.photos.map((photo) => run.before.indexOf(photo));
  if (places.includes(-1)) throw new Error(`The saved run "${name}" lacks one of ${doubt.photos.join(', ')}.`);
  await s.pause(1500);
  await tell(page, 'One background, one size');
  for (const index of run.before.keys()) {
    await show(page, true, index);
    await s.pause(560);
  }
  await s.pause(500);
  await tell(page, `Done after ${inWords(run.seconds)}. The wait is cut.`);
  await s.pause(2200);
  const mark = (isOn: boolean) => page.evaluate((o) => { document.querySelectorAll('.pair').forEach((pair, index) => { pair.classList.toggle('doubt', o.isOn && o.places.includes(index)); }); }, { places, isOn });
  await mark(true);
  await tell(page, doubt.why);
  await s.pause(3000);
  await s.mark('before');
  await mark(false);
  await tell(page, 'As they came');
  await show(page, false);
  await s.pause(1700);
  await show(page, true);
  await mark(true);
  await tell(page, doubt.why);
  await s.pause(3600);
}
