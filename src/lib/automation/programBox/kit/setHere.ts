/**
 * `photos` under front 4: the lines of a program's photos as a set (photoSet.ts), and what its verbs do. A few photos are done in this box, a line
 * for each. Of more, the stages are noted (setPlan.ts) and the host carries them out photo by photo. What is known of the photos is the host's
 * table, for nothing in the box cuts or measures a whole set; without it a set still has its `each`, `save`, `alike` and `sheet`.
 */
import { toSeen, unitOf, type CountedAs } from '@/lib/automation/programBox/seenUnit';

import type { State, Work } from './photoChain';
import type { PhotoFacts, PhotoSetKit, SameTarget, SaveHow, SetStage, SheetHow } from './photoSet';
import { colorText, fill, readColor, resize, type Picture } from './pictures';
import { MOST_AT_ONCE, planDoor, type SetAsk, type SetPlan, type SetTable } from './setPlan';

export interface SetTools {
  /** All photos of this program. */ readonly names: readonly string[];
  /** How a place counts in its lines. */ readonly counted: CountedAs;
  /** The host's (`TABLE_FILE`); null where it handed none in. */ readonly table: () => Promise<SetTable | null>;
  /** A photo by itself, held by nobody afterwards. */ readonly read: (name: string) => Promise<Picture>;
  readonly lighter: (picture: Picture, by: number) => Picture;
  readonly sheet: (photos: readonly Picture[], how: SheetHow) => Picture;
  /** A recipe by its name; it throws when there is none. */ readonly recipe: (name: string) => (one: Work) => unknown;
  /** What a function gave back for a photo, as a line named for it. */ readonly lineOf: (name: string, made: unknown) => Work;
}
export interface SetHere {
  readonly kit: PhotoSetKit<Work>;
  /** Reads the table. Before the program runs, for a function of a set gets the row of its photo at once. */ readonly begin: () => Promise<void>;
  /** What the host is to do when the program has ended. */ readonly noted: () => Promise<SetPlan | null>;
}

/**
 * The kit's own shadow at its full strength, as a set measures it beside a thing (askSet/measure.ts): 0.20, 0.14, 0.12 and 0.14 for a wide, a tall, a
 * round and a light thing, on white as on gray, and half of it at half its strength. Less than `NONE` is no shadow.
 */
const OWN_SHADOW = 0.14, NONE = 0.02;
/** What reckoning adds to a whole number: a box that has to hold a thing is rounded outward, and by no more than that. */
const HAIR = 1e-6;
/** Two grounds that lie so near in light, 0 to 1, are as light as each other. */
const AS_LIGHT = 0.012;
const THUMB = 256, ON_SHEET = 900;
const makeFunction = (() => undefined).constructor as new (...text: string[]) => (one: Work) => unknown;
const lightOf = ([r = 0, g = 0, b = 0]: readonly number[]): number => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
const middleOf = (all: readonly number[]): number => [...all].sort((a, b) => a - b)[all.length >> 1] ?? 0;
const small = (picture: Picture, edge: number): Picture => { const longer = Math.max(picture.width, picture.height); return longer <= edge ? picture : resize(picture, picture.width >= picture.height ? { width: edge } : { height: edge }); };
/** The target as a plan takes it: a set stands on one line, and only that one is named. */
const onOneLine = ({ center, foot, ...rest }: SameTarget): object => ({ ...rest, ...(center === null ? { foot } : { center }) });

export function setHere({ counted, lighter, lineOf, names, read, recipe, sheet, table: readTable }: SetTools): SetHere {
  let table: SetTable | null = null;
  const rows = new Map<string, PhotoFacts>();
  const unmeasured = (name: string): Error => new Error(`Nobody measured “${name}” for this program, so nothing is known of it but its picture. photos.each((one) => one.light(0.2)) needs no facts; of one photo, await one.facts tells what the line is for.`);
  const rowOf = (name: string): PhotoFacts => { const row = rows.get(name); if (!row) throw unmeasured(name); return row; };
  /** For a function that asks its row for something, and for no other. */
  const rowFor = (name: string): PhotoFacts => rows.get(name) ?? new Proxy({ name } as PhotoFacts, { get: (own, key) => { if (key === 'name' || typeof key === 'symbol' || key === 'then' || key === 'toJSON') return Reflect.get(own, key) as unknown; throw unmeasured(name); } });
  /** The host reckons for all of its photos together, and nothing here can do it for some of them. */
  const whole = <T>(lines: readonly Work[], what: string, own: (of: SetTable) => T | null): T => {
    const asked = lines.map(({ name }) => rowOf(name).name), isAll = asked.length === table?.rows.length && new Set(asked).size === asked.length, said = isAll ? own(table!) : null;
    if (isAll && !said) throw new Error(`${what} was not reckoned for this program. Say it yourself: (await photos.facts) has a row for each, and photos.same({ground, size, fills, foot, light, shadow}) with every one of them said needs nothing else; null leaves a photo its own.`);
    if (!said) throw new Error(`${what} is known here for all photos of this wish together, and not for some of them: take it of photos itself. (await photos.facts) has a row for each, for numbers of your own.`);
    return said;
  };

  /** So much lighter that the ground it was taken on gets as light as the usual one of the set: told by the ground alone, for a dark thing is no dark photo. */
  function lightFor(row: PhotoFacts, light: number): number {
    const own = lightOf(readColor(row.ground)), usual = table?.steps?.usual, want = Math.min(1, Math.max(0, usual ? lightOf(usual.ground) + light - middleOf(table!.rows.map(({ brightness }) => brightness)) : own + light - row.brightness));
    if (Math.abs(want - own) < AS_LIGHT) return 0;
    const patch = fill(4, 4, row.ground);
    let [from, to] = [-1, 1];
    for (let n = 0; n < 12; n += 1) { const by = (from + to) / 2; if (lightOf([...lighter(patch, by).data.subarray(0, 3)]) < want) from = by; else to = by; }
    return Math.round((from + to) * 50) / 100;
  }
  /** One photo of `same`, as the steps of its line. */
  function sameLine(line: Work, { on, photo }: State, row: PhotoFacts, { center, fills, foot, ground, light, shadow, size }: SameTarget): Work {
    const [left, top, right, bottom] = row.box!, wide = right - left, high = bottom - top, by = light === null ? 0 : lightFor(row, light), isThing = on !== null && 'data' in on;
    const share = fills ?? Math.min(1, row.fills ?? 1), tall = Math.min(share, share * size[0] * high / (wide * size[1])), stands = foot ?? (center === null ? row.foot ?? 0.9 : Math.min(1, center + tall / 2)), place = { size, at: [0.5, stands] as const };
    // Its own ground stays: all of the photo gets the light, and the thing its size by the ground that is left around it.
    if (ground === null) { const lit = by ? line.find({ width: photo.width, height: photo.height, data: new Uint8Array(photo.width * photo.height).fill(255) }).light(by) : line; return lit.find('the thing', row.box!).fit(size, { at: place.at, margin: Math.min(0.45, Math.max(0, (1 - share) / 2)) }); }
    const thing = isThing ? line : line.find('the thing', row.box!);
    return (by ? thing.light(by) : thing).ground(ground, { ...place, fills: share, ...(shadow === null ? {} : { shadow: shadow < NONE ? false : Math.min(1, shadow / OWN_SHADOW) }) });
  }
  function savedAs({ name }: Work, n: number, { format, name: named }: SaveHow): string | null {
    if (named) return named(rowFor(name), n);
    return format ? `${name.replace(/\.[^./]+$/u, '')}-new.${format}` : null;
  }
  const workOf = (work: Extract<SetStage<Work>, { verb: 'each' }>['work']): Exclude<typeof work, string> => (typeof work === 'string' ? recipe(work) : work);
  /** A stage done at once, on the lines of this box. */
  function here(stage: SetStage<Work>, lines: readonly Work[]): readonly Work[] {
    if (stage.verb === 'check') return lines;
    if (stage.verb === 'each') { const work = workOf(stage.work); return lines.map((one, n) => { const made: unknown = work(one, n, rowFor(one.name)); return made === undefined ? one : lineOf(one.name, made); }); }
    if (stage.verb === 'same') return lines.map((one) => one.later(async (line, state) => { const { alone, target } = await stage.plan, why = alone.find(({ name }) => name === one.name)?.why; return why === undefined ? { line: sameLine(line, state, rowOf(one.name), target) } : { left: `“${one.name}” is left as it is: ${why}` }; }, names.length === 1));
    return lines.map((one, n) => { const { how } = stage, { weight } = how, name = savedAs(one, n, how), ready = weight === undefined ? one : one.later((line, { photo: { height, width } }) => ({ line: line.fit([width, height], { weight }) })); return name === null ? ready.save() : ready.save(name); });
  }
  const askOf = (stage: SetStage<Work>): SetAsk<Work, PhotoFacts> => {
    if (stage.verb === 'same') return { verb: 'same', target: stage.plan.then(({ target }) => onOneLine(target)) };
    if (stage.verb === 'save') return { verb: 'save', how: { ...stage.how } };
    if (stage.verb === 'check') return stage;
    // Checked here, where it is written; each box finds it again under its name.
    if (typeof stage.work === 'string') { recipe(stage.work); return { verb: 'each', work: new makeFunction('one', `return recipes[${JSON.stringify(stage.work)}](one);`) }; }
    return { verb: 'each', work: stage.work };
  };
  const door = names.length > MOST_AT_ONCE ? planDoor<Work, PhotoFacts>({ count: names.length, nameOf: ({ name }) => name, here: (_, lines) => lines }) : null;

  const kit: PhotoSetKit<Work> = {
    counted,
    uncutOf: async ({ name }) => rowOf(name), factsOf: async ({ name }) => rowOf(name),
    thumbOf: async ({ name }) => small(await read(name), THUMB),
    stepsOf: async (lines) => whole(lines, 'What is usual', ({ rows: all, steps }) => steps && { usual: steps.usual, each: lines.map(({ name }) => { const one = steps.each[all.findIndex((row) => row.name === name)]; return one ? { ...one, words: Object.fromEntries(one.words.map(({ trait, words }) => [trait, words])) } : null; }) }),
    groupsOf: async (lines) => whole(lines, 'Which photos need the same work', ({ groups }) => groups),
    get mostLarger() { return table?.mostLarger ?? 1; },
    plan: (stage, lines) => (door ? door.plan(askOf(stage), lines) : here(stage, lines)),
    sheetOf: (lines, how) => lineOf('photos.jpg', (async () => { const all: Picture[] = []; for (const { name } of lines) all.push(small(await read(name), ON_SHEET)); return sheet(all, how); })()),
  };
  return {
    kit, noted: async () => await door?.noted() ?? null,
    begin: async () => {
      table = await readTable();
      const its = table?.counted ?? 3;
      for (const { box, colors, ground, kind, ...row } of table?.rows ?? []) {
        const by = unitOf(row, its), told = box && toSeen(box.map((one) => one * by), row, counted).map((one, n) => (n < 2 ? Math.floor(one + HAIR) : Math.ceil(one - HAIR))) as unknown as PhotoFacts['box'];
        rows.set(row.name, { ...row, shadow: null, box: told, ground: ground ?? colorText([255, 255, 255]), kind: kind === 'nothing' ? 'nothing found' : kind ?? 'scene', colors: colors as PhotoFacts['colors'] });
      }
    },
  };
}
