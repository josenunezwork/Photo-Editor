import { expect, it } from 'vitest';

import { gistOfDrawn } from '@/lib/automation/lineRecipe/drawn.harness';

import { seenBy } from './eye';
import { groupsOf } from './groups';
import { keptAs, noteIn, noteOf, takeUp } from './note';

const THINGS = [[120, 60, 40], [40, 90, 60], [60, 60, 110], [150, 110, 40]] as const;
const plain = THINGS.map((thing, n) => gistOfDrawn(`plain-${n.toString()}.jpg`, { thing, seed: n })), scenes = THINGS.map((thing, n) => gistOfDrawn(`scene-${n.toString()}.jpg`, { thing, busy: true, ground: [150, 130, 100], seed: n }));

it('gives a new photo the recipe of the group it is like, after the note was saved and read, and still reads a note of version 1', () => {
  const all = [...plain, ...scenes], seen = seenBy('{"project": "blocks", "groups": [{"name": "plain", "photos": [1, 2, 3, 4], "work": "w"}, {"name": "scenes", "photos": [5, 6, 7, 8], "work": "v"}]}', all.map(({ name }) => name), groupsOf(all))!;
  const lined = noteOf('On beige.', seen, new Map([['plain', 'one();'], ['scenes', 'two();']]), new Map(all.map((one) => [one.name, one]))), note = keptAs(lined, 'plain', 'beige-a'), read = noteIn(JSON.stringify(note))!;
  expect(read).toEqual(note);
  const { fresh, known } = takeUp(read, [gistOfDrawn('new.jpg', { thing: [90, 30, 90] }), gistOfDrawn('room.jpg', { busy: true, ground: [150, 130, 100], thing: [90, 30, 90] }), gistOfDrawn('night.jpg', { ground: [20, 20, 30], thing: [200, 200, 190] })]);
  // The group whose line a person kept names its recipe and holds no line any more; the other still has its bare line.
  expect([known.get('new.jpg')?.recipe, known.get('new.jpg')?.line, known.get('room.jpg')?.recipe, known.get('room.jpg')?.line, fresh]).toEqual(['beige-a', undefined, undefined, 'two();', ['night.jpg']]);
  const { learned: _, ...before } = lined;
  expect(noteIn(JSON.stringify({ ...before, version: 1 }))).toEqual(lined);
  // What is no note to its last field is none: a set is then looked at anew.
  for (const none of ['{', JSON.stringify({ ...lined, version: 3 }), JSON.stringify({ ...before, version: 1, groups: [{ ...lined.groups[0]!, recipe: 'beige-a' }] }), JSON.stringify({ ...note, groups: [{ ...note.groups[0]!, like: [{ name: 'a.jpg' }] }] })]) expect(noteIn(none)).toBeNull();
});
