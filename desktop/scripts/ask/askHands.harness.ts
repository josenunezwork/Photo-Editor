/**
 * For tests of the words: a folder with small drawn photos and a project with one recipe, and hands that count what they were asked for. The box is the
 * real kit without Electron around it (askRoad/kitRun.harness.ts); there is no model and no terminal unless a test hands one in.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import jpeg from 'jpeg-js';

import type { ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import { darker, run, thing } from '@/lib/automation/askRoad/kitRun.harness';
import { WALK_PAGE } from '@/lib/automation/askLook/look';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';

import type { Asker } from './askAskers';
import type { AskBox, Hands, Joined, MacTools, Made } from './askHands';
import { recipeIn } from './askRecipes';

const W = 96, H = 72, THING = { left: 30, top: 18, right: 66, bottom: 60 };
/** A thing of one color on a light ground that is not quite even. */
function drawn(color: readonly [number, number, number]): Buffer {
  const data = Buffer.alloc(W * H * 4, 255);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data.set(x >= THING.left && x < THING.right && y >= THING.top && y < THING.bottom ? color : [208 + (x + y) % 3, 208 + y % 2, 204], (y * W + x) * 4);
  return jpeg.encode({ data, width: W, height: H }, 95).data;
}
export const RECIPE = { is: 'creative-gates-recipe', version: 1, name: 'white-4x5', front: 3, takes: 'photo', program: '(photo, knobs) => photo.light(knobs.by)', knobs: { color: '#ffffff', by: 0.3 }, needs: [], on: [{ width: 96, height: 72 }], did: { ran: 19, good: 18, check: 1, left: 0 } };

/** Every file under a folder with the print of its bytes and when it was written: equal before and after means that nothing was written, changed or added. */
export function stateOf(folder: string): string[] {
  const walk = (under: string): string[] => readdirSync(join(folder, under), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(under, entry.name)) : [`${join(under, entry.name)} ${createHash('sha256').update(readFileSync(join(folder, under, entry.name))).digest('hex')} ${statSync(join(folder, under, entry.name)).mtimeMs.toString()}`]));
  return walk('').sort();
}

export interface StandIn { readonly here: string; readonly hands: Hands; readonly said: string[]; readonly rows: Record<string, unknown>[]; /** How often each thing outside was asked for. */ readonly asked: { boxes: number; programs: number; askers: number; questions: number; recipes: string[]; mends: string[] }; readonly halt: AbortController }
/** `over`: what a test hands in instead. `photos`: so many drawn photos in `photos/`, mug.jpg first. */
export function standIn(over: Partial<Omit<Hands, 'joined'>> & { readonly joined?: Partial<Joined>; readonly photos?: number } = {}): StandIn {
  const here = mkdtempSync(join(tmpdir(), 'ask-words-')), said: string[] = [], rows: Record<string, unknown>[] = [], halt = new AbortController(), asked: StandIn['asked'] = { boxes: 0, programs: 0, askers: 0, questions: 0, recipes: [], mends: [] };
  mkdirSync(join(here, 'photos')); mkdirSync(join(here, 'shop/creative-gates/recipes'), { recursive: true });
  const names = ['mug.jpg', 'jar.jpg', ...Array.from({ length: Math.max(0, (over.photos ?? 2) - 2) }, (_, n) => `more-${(n + 1).toString()}.jpg`)].slice(0, over.photos ?? 2);
  names.forEach((name, n) => { writeFileSync(join(here, 'photos', name), drawn([40 + n * 20, 70, 170 - n * 15])); });
  writeFileSync(join(here, 'shop/creative-gates/recipes/white-4x5.recipe.json'), JSON.stringify(RECIPE));
  const noTools = { now: 0, seed: 1, answer: () => Promise.reject(new Error('No tool is here.')) } as ProgramBoxTools;
  const box = (): AskBox => ({
    run: (program, { given: { names: files }, photos }, tools = noTools, kept) => { asked.programs += 1; return run(program, tools, [...files, ...kept?.names ?? []], (name) => { const held = kept?.read(name), own = photos.get(name); return Promise.resolve(held ?? (own ? { width: own.width, height: own.height, data: new Uint8Array(own.data) } : null)); }); },
    see: async ({ given: { names: files }, photos }, toJpeg) => ({ words: files.map((name) => `${name}: photo`).join('\n'), pictures: await Promise.all(files.map(async (name) => { const own = photos.get(name)!; return { jpeg: await toJpeg(own), width: own.width, height: own.height }; })) }),
    glance: () => Promise.resolve({ words: 'It answered.', pictures: [] }),
    close: () => undefined,
  });
  const tools: MacTools = { cutOut: thing, imagine: darker, lacksCutter: () => false, close: () => undefined, cutout: ({ height, width }: Pixels) => Promise.resolve(Uint8Array.from({ length: width * height }, (_, p) => (p % width >= THING.left && p % width < THING.right && Math.floor(p / width) >= THING.top && Math.floor(p / width) < THING.bottom ? 255 : 0))) };
  const fine = { see: 'x', ok: true };
  /** A writer that answers every wish with one line, and eyes that find nothing. */
  const asker: Asker = { asks: 2, trouble: () => null, cost: () => 'It cost 2 cents on your API key.', usd: () => 0.02, ask: (one: ModelAsk) => { asked.questions += 1; return Promise.resolve({ usd: 0.01, ms: 1, text: one.for === 'steer' ? '```js\nphoto.light(0.3)\n```' : JSON.stringify(one.page === WALK_PAGE ? { asked: [fine], stands: [], whole: [fine], first: fine } : { close: Array.from({ length: Number(/(\d+) close-up/u.exec(one.words)?.[1] ?? 0) }, () => fine) }) }); } };
  /** A lighter copy of the photo, as a recipe or a mend would hand it back. */
  const lighter = (name: string, photos: ReadonlyMap<string, Pixels>): Made => { const { data, height, width } = photos.get(name)!; return { state: 'good', why: '', results: [{ kind: 'picture', name: name.replace(/\.jpg$/u, '-new.png'), width, height, quality: null, bytes: Uint8Array.from(data, (one, at) => (at % 4 === 3 ? one : Math.min(255, one + 30))) }] }; };
  const { joined, photos: _photos, ...more } = over;
  return {
    here, said, rows, asked, halt,
    hands: {
      here, told: { say: (line) => { said.push(line); }, row: (row) => { rows.push(row as Record<string, unknown>); } }, terminal: null, signal: halt.signal,
      openBox: () => { asked.boxes += 1; return Promise.resolve(box()); }, macTools: () => tools, savedWay: () => 'key', wayTrouble: () => null,
      askerFor: () => { asked.askers += 1; return asker; },
      ...more,
      joined: {
        readRecipe: recipeIn,
        runRecipe: ({ files: { photos }, name }) => { asked.recipes.push(name); return Promise.resolve(lighter(name, photos)); },
        mendOne: ({ files: { photos }, row }) => { asked.mends.push(row.name); return Promise.resolve(lighter(row.name, photos)); },
        runSet: null, ...joined,
      },
    },
  };
}
