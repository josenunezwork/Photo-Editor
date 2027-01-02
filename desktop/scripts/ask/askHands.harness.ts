/**
 * For tests of the words: a folder with small drawn photos and a project with one recipe, and hands that count what they were asked for. The box is the
 * real kit without Electron around it (askKit.harness.ts); there is no model and no terminal unless a test hands one in.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import jpeg from 'jpeg-js';

import { scaled } from '@/lib/automation/askChain/picture';
import type { ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import { darker, thing } from '@/lib/automation/askRoad/kitRun.harness';
import { WALK_PAGE } from '@/lib/automation/askLook/look';
import { kindOf, lineRecipeOf, lineRecipeText, type LineRecipe } from '@/lib/automation/lineRecipe/lineRecipe';
import { cut as inkOf } from '@/lib/automation/programBox/kit/pictures';
import type { BoxStart } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { seenEdge } from '@/lib/automation/programBox/seenUnit';
import { gistOf } from '@/lib/automation/projectGist/facts';

import type { DeskTools } from '../pydesk/deskToolsPort';
import type { Asker } from './askAskers';
import type { AskBox, Hands, Joined, MacTools, Made } from './askHands';
import { letters, runInKit } from './askKit.harness';

const W = 240, H = 180, THING = { left: 80, top: 45, right: 160, bottom: 140 }, isThing = (x: number, y: number, by = 1): boolean => x >= THING.left * by && x < THING.right * by && y >= THING.top * by && y < THING.bottom * by;
/** A thing of one color on a light ground that is not quite even. */
function drawn(color: readonly [number, number, number], by = 1): Buffer {
  const width = W * by, height = H * by, data = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set(isThing(x, y, by) ? color : [208 + (x + y) % 3, 208 + y % 2, 204], (y * width + x) * 4);
  return jpeg.encode({ data, width, height }, 95).data;
}
/** The mask a finder would give of a drawn photo, at any size. */
const coverOf = ({ height, width }: { readonly width: number; readonly height: number }): Uint8Array => Uint8Array.from({ length: width * height }, (_, p) => (isThing(p % width, Math.floor(p / width), width / W) ? 255 : 0));
const pixelsOf = (file: Buffer): Pixels => { const { data, height, width } = jpeg.decode(file, { useTArray: true }); return { width, height, data: new Uint8ClampedArray(data) }; };
/** A recipe that was made on such a photo: it is kept as `name` in the project of the stand-in. */
export const recipeOn = (over: Partial<Pick<LineRecipe, 'front' | 'knobs' | 'name' | 'program'>> & { readonly needs?: LineRecipe['needs'] } = {}): LineRecipe => lineRecipeOf({
  name: 'white-4x5', program: '(photo, knobs) => photo.light(knobs.by)', knobs: { color: '#ffffff', by: 0.3 }, wrote: { by: 'a test', door: 'line', on: '2026-12-31', wish: '' }, ...over,
  rows: [{ state: 'good', ran: true, needs: over.needs ?? [], kind: kindOf(gistOf('first.jpg', pixelsOf(drawn([40, 70, 170])), coverOf)) }],
});

/** Every file under a folder with the print of its bytes and when it was written: equal before and after means that nothing was written, changed or added. */
export function stateOf(folder: string): string[] {
  const walk = (under: string): string[] => readdirSync(join(folder, under), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(under, entry.name)) : [`${join(under, entry.name)} ${createHash('sha256').update(readFileSync(join(folder, under, entry.name))).digest('hex')} ${statSync(join(folder, under, entry.name)).mtimeMs.toString()}`]));
  return walk('').sort();
}

export interface StandIn { readonly here: string; readonly hands: Hands; readonly said: string[]; readonly rows: Record<string, unknown>[]; /** How often each thing outside was asked for; `recipes`: the photo of each program of a recipe. */ readonly asked: { boxes: number; programs: number; askers: number; questions: number; recipes: string[]; mends: string[]; /** By a Python program. */ cuts: number; /** With what each program was started. */ readonly starts: BoxStart[] }; readonly halt: AbortController }
/** `over`: what a test hands in instead. `photos`: so many drawn photos in `photos/`, mug.jpg first. `by`: so many times as large as 240 by 180. */
export function standIn(over: Partial<Omit<Hands, 'joined'>> & { readonly joined?: Partial<Joined>; readonly photos?: number; readonly by?: number } = {}): StandIn {
  const here = mkdtempSync(join(tmpdir(), 'ask-words-')), said: string[] = [], rows: Record<string, unknown>[] = [], halt = new AbortController(), asked: StandIn['asked'] = { boxes: 0, programs: 0, askers: 0, questions: 0, recipes: [], mends: [], cuts: 0, starts: [] };
  mkdirSync(join(here, 'photos')); mkdirSync(join(here, 'shop/creative-gates/recipes'), { recursive: true });
  const names = ['mug.jpg', 'jar.jpg', ...Array.from({ length: Math.max(0, (over.photos ?? 2) - 2) }, (_, n) => `more-${(n + 1).toString()}.jpg`)].slice(0, over.photos ?? 2);
  names.forEach((name, n) => { writeFileSync(join(here, 'photos', name), drawn([40 + n * 20, 70, 170 - n * 15], over.by)); });
  writeFileSync(join(here, 'shop/creative-gates/recipes/white-4x5.recipe.json'), lineRecipeText(recipeOn()));
  const noTools = { now: 0, seed: 1, answer: () => Promise.reject(new Error('No tool is here.')) } as ProgramBoxTools;
  const box = (): AskBox => ({
    run: (program, { given: { names: files }, photos }, tools = noTools, kept, start = {}) => {
      asked.programs += 1; asked.starts.push(start);
      if (program.startsWith('const own = ')) asked.recipes.push(files[0]!);
      return runInKit(program, { names: [...files, ...kept?.names ?? []], read: (name) => { const held = kept?.read(name), own = photos.get(name); return held ?? (own ? { width: own.width, height: own.height, data: new Uint8Array(own.data) } : null); }, tools, start, onResult: kept?.onResult });
    },
    see: async ({ given: { names: files }, photos }, toJpeg, front) => ({ words: files.map((name) => `${name}: photo`).join('\n'), pictures: await Promise.all(files.map(async (name) => { const own = scaled(photos.get(name)!, seenEdge(front)); return { jpeg: await toJpeg(own), width: own.width, height: own.height }; })) }),
    glance: () => Promise.resolve({ words: 'It answered.', pictures: [] }),
    close: () => undefined,
  });
  const tools: MacTools = { cutOut: thing, imagine: darker, lacksCutter: () => false, close: () => undefined, cutout: (photo: Pixels) => Promise.resolve(coverOf(photo)) };
  /** What a Python program reaches: the thing of a drawn photo, and the kit, with bars for words. */
  const deskTools: DeskTools = {
    name: 'drawn', close: () => undefined, find: () => Promise.reject(new Error('Not asked here.')),
    more: async () => (await import('../askHarness/pyDeskToolsMore')).moreTools({ set: ({ text, ...how }) => Promise.resolve({ picture: inkOf(letters(text, how)!), text }), close: () => undefined }),
    cutout: ({ height, width }) => { asked.cuts += 1; const by = width / W; return Promise.resolve({ value: { box: [THING.left, THING.top, THING.right, THING.bottom].map((one) => Math.round(one * by)), sure: true, why: '' }, masks: [coverOf({ width, height })] }); },
  };
  const fine = { see: 'x', ok: true };
  /** A writer that answers every wish with one line, and eyes that find nothing. */
  const asker: Asker = { asks: 2, trouble: () => null, cost: () => 'It cost 2 cents on your API key.', usd: () => 0.02, ask: (one: ModelAsk) => { asked.questions += 1; return Promise.resolve({ usd: 0.01, ms: 1, text: one.for === 'steer' ? '```js\nphoto.light(0.3)\n```' : JSON.stringify(one.page === WALK_PAGE ? { asked: [fine], stands: [], whole: [fine], first: fine } : { close: Array.from({ length: Number(/(\d+) close-up/u.exec(one.words)?.[1] ?? 0) }, () => fine) }) }); } };
  /** A lighter copy of the photo, as a mend would hand it back. */
  const lighter = (name: string, photos: ReadonlyMap<string, Pixels>): Made => { const { data, height, width } = photos.get(name)!; return { state: 'good', why: '', results: [{ kind: 'picture', name: name.replace(/\.jpg$/u, '-new.png'), width, height, quality: null, bytes: Uint8Array.from(data, (one, at) => (at % 4 === 3 ? one : Math.min(255, one + 30))) }] }; };
  const { by: _by, joined, photos: _photos, ...more } = over;
  return {
    here, said, rows, asked, halt,
    hands: {
      here, told: { say: (line) => { said.push(line); }, row: (row) => { rows.push(row as Record<string, unknown>); } }, terminal: null, signal: halt.signal,
      openBox: () => { asked.boxes += 1; return Promise.resolve(box()); }, macTools: () => tools, deskTools: () => Promise.resolve(deskTools), today: () => '2026-12-31', savedWay: () => 'key', wayTrouble: () => null, paidBy: () => Promise.resolve('plan'),
      askerFor: () => { asked.askers += 1; return asker; },
      relayAsker: () => { asked.askers += 1; return asker; },
      hasGoogleKey: () => false,
      googleAsker: () => { asked.askers += 1; return asker; },
      hasAgyCommand: () => false,
      openPage: () => undefined,
      ...more,
      joined: {
        mendOne: ({ files: { photos }, row }) => { asked.mends.push(row.name); return Promise.resolve(lighter(row.name, photos)); },
        ...joined,
      },
    },
  };
}
