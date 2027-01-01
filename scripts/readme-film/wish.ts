import type { Page } from '@playwright/test';

import { inWords, readRun } from './replay';
import type { Stage } from './stage';

/** A saved run shown as a wish and its picture: the sentence over the photo, then the photo over the whole window, then what came of it. */
export interface WishScene {
  readonly run: string;
  /** Parts of the wish that stand out; the rest is shown too, in gray. */
  readonly strong: readonly string[];
  readonly read: number;
  readonly hold: number;
}

const LOOK = `
*{box-sizing:border-box;margin:0}
html,body{height:100%;background:#f7f7f6;color:#767676;font-family:-apple-system,system-ui,sans-serif;overflow:hidden}
section{position:absolute;inset:0;visibility:hidden}
section.on{visibility:visible}
h1{position:absolute;left:110px;right:110px;top:0;height:188px;display:flex;align-items:center;justify-content:center;text-align:center;font-size:42px;line-height:1.25;font-weight:600;letter-spacing:-.015em}
h1 b{color:#141414;font-weight:600}
small{position:absolute;left:0;right:0;bottom:18px;text-align:center;font-size:21px}
.photo{position:absolute;inset:0;overflow:hidden;transform:translateY(64px) scale(.72);border-radius:22px;transition:transform .45s ease-in-out}
.big .photo{transform:scale(1.003);border-radius:0}
.photo img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.after{position:absolute;inset:0;clip-path:inset(0 100% 0 0);transition:clip-path .9s ease-in-out}
.photo .after img{object-fit:contain}
.line{position:absolute;top:0;bottom:0;left:-6px;width:5px;background:#ff6f61;transition:left .9s ease-in-out}
.made .after{clip-path:inset(0)}
.made .line{left:100%}
`;

export async function showWishes(page: Page, scenes: readonly WishScene[]): Promise<void> {
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${LOOK}</style>`);
  for (const { run: name, strong } of scenes) {
    const run = await readRun(name);
    const wish = /--say "([^"]+)"/.exec(run.command)?.[1];
    if (wish === undefined || strong.some((part) => !wish.includes(part))) throw new Error(`The saved run "${name}" has no such wish.`);
    await page.evaluate(async ({ wish: text, parts, before, after, note }) => {
      const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '') => Object.assign(document.createElement(tag), { className });
      const scene = make('section');
      const title = make('h1');
      const line = make('span');
      let rest = text;
      for (const part of parts) {
        const at = rest.indexOf(part);
        line.append(rest.slice(0, at), Object.assign(make('b'), { textContent: part }));
        rest = rest.slice(at + part.length);
      }
      line.append(rest);
      title.append(line);
      const photo = make('div', 'photo');
      const result = make('div', 'after');
      const [first, last] = [Object.assign(new Image(), { src: before }), Object.assign(new Image(), { src: after })];
      await Promise.all([first.decode(), last.decode()]);
      // A result of another shape stands on its own ground, so that no edge of it shows.
      const dot = Object.assign(make('canvas'), { width: 1, height: 1 }).getContext('2d')!;
      dot.drawImage(last, 2, 2, 1, 1, 0, 0, 1, 1);
      result.style.background = `rgb(${[...dot.getImageData(0, 0, 1, 1).data.slice(0, 3)].join(' ')})`;
      result.append(last);
      photo.append(first, result, make('div', 'line'));
      scene.append(title, Object.assign(make('small'), { textContent: note }), photo);
      document.body.append(scene);
    }, { wish, parts: strong, before: run.pictures[run.before[0]!]!, after: run.pictures[run.after[0]!]!, note: `A real request, replayed. It took ${inWords(run.seconds)}; the wait is cut.` });
  }
  await page.evaluate(() => { document.querySelector('section')!.classList.add('on'); });
}

export async function playWishes(s: Stage, scenes: readonly WishScene[]): Promise<void> {
  const step = (index: number, name: string) => s.page.evaluate(({ at, state }) => {
    document.querySelectorAll('section').forEach((scene, i) => {
      scene.classList.toggle('on', i === at);
      if (i === at && state !== 'on') scene.classList.add(state);
    });
  }, { at: index, state: name });
  for (const [index, scene] of scenes.entries()) {
    await step(index, 'on');
    await s.mark(`wish-${scene.run}`);
    await s.pause(scene.read);
    await step(index, 'big');
    await s.pause(750);
    await step(index, 'made');
    await s.mark(`made-${scene.run}`);
    await s.pause(900 + scene.hold);
  }
}
