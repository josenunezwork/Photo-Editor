/**
 * A key pressed on the Project Hub must not act on the photo hidden behind it.
 *
 * The canvas stays mounted behind the Hub, inert and invisible. `inert` fences focus and hit-testing but not
 * `window` or `document` listeners. The canvas keyboard handler once had no Hub check, and Delete,
 * Alt/Cmd+Backspace and the arrow keys edited the hidden photo. So every window or document key listener in the
 * canvas goes through `addCanvasKeyListener`, which is fenced unless the call says why it may run behind the Hub.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { addCanvasKeyListener } from './canvasKeyListener';

const canvasRoot = dirname(fileURLToPath(import.meta.url));
/** Ask's canvas folder is closed to this rule's edits; the helper is the one place a raw listener belongs. */
const OUTSIDE_THE_RULE = new Set(['agent', 'canvasKeyListener.ts']);
const RAW_KEY_LISTENER = /(?<![\w$.])(?:(?:globalThis|window|self)\.)?(?:(?:window|document)\.)?addEventListener\(\s*['"`]key(?:down|up)['"`]/g;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (OUTSIDE_THE_RULE.has(relative(canvasRoot, join(directory, entry.name)).split('\\').join('/'))) return [];
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('canvas key listeners behind the Project Hub', () => {
  it('adds every window and document key listener through addCanvasKeyListener', () => {
    const raw = sourceFiles(canvasRoot).flatMap((path) => {
      const source = readFileSync(path, 'utf8');
      return [...source.matchAll(RAW_KEY_LISTENER)].map((match) =>
        `${relative(canvasRoot, path)}:${source.slice(0, match.index).split('\n').length}`);
    });
    expect(raw).toEqual([]);
  });

  it('runs a listener while the Hub is open only when the call says why', () => {
    let hubOpen = true;
    const heard: string[] = [];
    const target = new EventTarget() as Document;
    const removeFenced = addCanvasKeyListener(target, 'keydown', () => heard.push('fenced'), { isHubOpen: () => hubOpen });
    const removeOpen = addCanvasKeyListener(target, 'keydown', () => heard.push('behind Hub'), {
      isHubOpen: () => hubOpen, runsBehindHub: 'changes nothing',
    });
    target.dispatchEvent(new Event('keydown'));
    hubOpen = false;
    target.dispatchEvent(new Event('keydown'));
    removeFenced();
    removeOpen();
    target.dispatchEvent(new Event('keydown'));
    expect(heard).toEqual(['behind Hub', 'fenced', 'behind Hub']);
  });
});
