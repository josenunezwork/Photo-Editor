/**
 * `photos` under front 4: the lines of a program's photos as a set (photoSet.ts), and what its verbs do. A few photos are done in this box, a line
 * for each. Of more, the stages are noted (setPlan.ts) and the host carries them out photo by photo. What is known of the photos is the host's
 * table, for nothing in the box cuts or measures a whole set; without it a set still has its `each`, `save`, `alike` and `sheet`.
 */
import { freeName, nameKey } from '@/lib/automation/programBox/fileNames';
import { toSeen, unitOf, type CountedAs } from '@/lib/automation/programBox/seenUnit';
import { THE_THING } from '@/lib/automation/programBox/seenWords';

import { ownShadow } from './ownShadow';
import type { State, Work } from './photoChain';
import type { PhotoFacts, PhotoSetKit, SameTarget, SaveHow, SetStage, SheetHow } from './photoSet';
import { fill, readColor, resize, type Picture } from './pictures';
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
  /** To the person. */ readonly say?: (words: string) => void;
  /** What stands out in a picture that is made all the same. */ readonly doubt?: ((words: string) => void) | undefined;
}
export interface SetHere {
  readonly kit: PhotoSetKit<Work>;
  /** Reads the table. Before the program runs, for a function of a set gets the row of its photo at once. */ readonly begin: () => Promise<void>;
  /** What the host is to do when the program has ended. */ readonly noted: () => Promise<SetPlan | null>;
  /** Where the thing of that photo is cut out, as a place on its line, where the table knows it. */ readonly boxOf: (name: string) => readonly number[] | null;
}

/** The kit's own shadow at its full strength, as a set measures it beside most things (askSet/measure.ts): a wide one and one that is lit from a side throw more. Less than `NONE` is no shadow. */
const OWN_SHADOW = 0.2, NONE = 0.02;
/** What reckoning adds to a whole number: a box that has to hold a thing is rounded outward, and by no more than that. */
const HAIR = 1e-6;
/** So much of its own width and height more on every side of a thing, when it is cut out: a pale sole on a pale ground lies at the edge of what was measured, and a tight box cuts it off. What is told of a photo stays the tight box. */
const ROOM = 0.06;
/** Two grounds that lie so near in light, 0 to 1, are as light as each other. */
const AS_LIGHT = 0.012;
const WHITE = '#ffffff', THUMB = 256, ON_SHEET = 900;
const makeFunction = (() => undefined).constructor as new (...text: string[]) => (one: Work) => unknown;
const lightOf = ([r = 0, g = 0, b = 0]: readonly number[]): number => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
const middleOf = (all: readonly number[]): number => [...all].sort((a, b) => a - b)[all.length >> 1] ?? 0;
const small = (picture: Picture, edge: number): Picture => { const longer = Math.max(picture.width, picture.height); return longer <= edge ? picture : resize(picture, picture.width >= picture.height ? { width: edge } : { height: edge }); };
/** The target as a plan takes it: a set stands on one line, and only that one is named. */
const onOneLine = ({ center, foot, ...rest }: SameTarget): object => ({ ...rest, ...(center === null ? { foot } : { center }) });

export function setHere({ counted, doubt, lighter, lineOf, names, read, recipe, say, sheet, table: readTable }: SetTools): SetHere {
  let table: SetTable | null = null;
  const rows = new Map<string, PhotoFacts>(), /** What a verb made of a photo here, or will make after this program, with the name of the photo. */ changed = new WeakMap<Work, string>(), nameOf = (one: Work): string => changed.get(one) ?? one.name;
  const unmeasured = (name: string): Error => new Error(`Nobody measured “${name}” for this program, so nothing is known of it but its picture. photos.each((one) => one.light(0.2)) needs no facts; of one photo, await one.facts tells what the line is for.`);
  const rowOf = (name: string): PhotoFacts => { const row = rows.get(name); if (!row) throw unmeasured(name); return row; };
  /** For a function that asks its row for something, and for no other. */
  const rowFor = (name: string): PhotoFacts => rows.get(name) ?? new Proxy({ name } as PhotoFacts, { get: (own, key) => { if (key === 'name' || typeof key === 'symbol' || key === 'then' || key === 'toJSON') return Reflect.get(own, key) as unknown; throw unmeasured(name); } });
  /** The host reckons for all of its photos together, and nothing here can do it for some of them. */
  const whole = <T>(lines: readonly Work[], what: string, own: (of: SetTable) => T | null): T => {
    const asked = lines.map((one) => rowOf(nameOf(one)).name), isAll = asked.length === table?.rows.length && new Set(asked).size === asked.length, said = isAll ? own(table!) : null;
    if (isAll && !said) throw new Error(`${what} was not reckoned for this program. Say it yourself: (await photos.facts) has a row for each, and photos.same({ground: '#f4f1ec', size: [1200, 1200], fills: 0.7, foot: 0.85}) needs nothing of it.`);
    if (!said) throw new Error(`${what} is known here for all photos of this wish together, and not for some of them: take it of photos itself. (await photos.facts) has a row for each, for numbers of your own.`);
    return said;
  };

  /** So much lighter that the ground it was taken on gets as light as the usual one of the set: told by the ground alone, for a dark thing is no dark photo. */
  function lightFor(row: PhotoFacts, light: number): number {
    const ground = row.ground ?? WHITE, own = lightOf(readColor(ground)), usual = table?.steps?.usual, want = Math.min(1, Math.max(0, usual ? lightOf(usual.ground) + light - middleOf(table!.rows.map(({ brightness }) => brightness)) : own + light - row.brightness));
    if (Math.abs(want - own) < AS_LIGHT) return 0;
    const patch = fill(4, 4, ground);
    let [from, to] = [-1, 1];
    for (let n = 0; n < 12; n += 1) { const by = (from + to) / 2; if (lightOf([...lighter(patch, by).data.subarray(0, 3)]) < want) from = by; else to = by; }
    return Math.round((from + to) * 50) / 100;
  }
  /** How strong a shadow is usual among all of them. */
  const usualShadow = (): number | null => (table?.steps?.each.some(Boolean) ? table.steps.usual.shadow : null);
  /** As a line takes it, for one that is so strong beside its thing. */
  const strengthOf = (shadow: number | null): { readonly shadow?: number | false } => (shadow === null ? {} : { shadow: shadow < NONE ? false : Math.min(1, shadow / OWN_SHADOW) });
  /** The place in which the thing of a photo is cut out, on its line. */
  const toCut = (row: PhotoFacts): readonly number[] | null => {
    if (!row.box) return null;
    const [left, top, right, bottom] = row.box, unit = unitOf(row, counted), across = (right - left) * ROOM, down = (bottom - top) * ROOM;
    return [Math.max(0, left - across), Math.max(0, top - down), Math.min(row.width / unit, right + across), Math.min(row.height / unit, bottom + down)];
  };
  /** Whether each thing gets a place on a ground of its own: then one that its photo cuts off sticks to an edge of the new picture, where the others stand free. */
  const isSetDown = ({ center, fills, foot, ground, size }: SameTarget): boolean => ground !== null && (size !== null || fills !== null || foot !== null || center !== null);
  const tellCutOff = (name: string, on: State['on']): void => { const sides = on !== null && 'data' in on && 'cutOff' in on ? on.cutOff ?? [] : []; if (sides.length) doubt?.(`${name}: the photo cuts it off at the ${sides.join(' and the ')}, so it stays at that edge${(table?.rows.length ?? names.length) > 1 ? ' and breaks the one look of the set' : ''}.`); };
  /** One photo of `same`, as the steps of its line: only what the target names is touched. */
  function sameLine(line: Work, { on, photo }: State, row: PhotoFacts, { center, fills, foot, ground, light, shadow, size: asked }: SameTarget): Work {
    const by = light === null ? 0 : lightFor(row, light), isFramed = asked !== null || fills !== null || foot !== null || center !== null;
    const litWhole = (): Work => (by ? line.find({ width: photo.width, height: photo.height, data: new Uint8Array(photo.width * photo.height).fill(255) }).light(by) : line);
    if (ground === null && !isFramed) return litWhole();
    const size = asked ?? [photo.width, photo.height] as const, [left, top, right, bottom] = row.box!, wide = right - left, high = bottom - top, isThing = on !== null && 'data' in on;
    const share = fills ?? Math.min(1, row.fills ?? 1), tall = Math.min(share, share * size[0] * high / (wide * size[1])), own = row.foot ?? 0.9;
    // Where nobody names a line it stands where it stood; made larger than there is room above that, it stands in the middle, or its top would be cut off.
    const stands = foot ?? (center !== null ? Math.min(1, center + tall / 2) : own < tall ? (1 + tall) / 2 : own);
    // Raised or lowered alone, it does not go sideways.
    const across = asked === null && fills === null ? (left + right) / 2 * unitOf(row, counted) / row.width : 0.5, place = { size, at: [across, stands] as const };
    // Its own ground stays: all of the photo gets the light, and the thing its size by the ground that is left around it.
    if (ground === null) return litWhole().find(THE_THING, toCut(row)!).fit(size, { at: place.at, margin: Math.min(0.45, Math.max(0, (1 - share) / 2)) });
    const thing = isThing ? line : line.find(THE_THING, toCut(row)!);
    const lit = by ? thing.light(by) : thing;
    if (shadow !== undefined) return lit.ground(ground, { ...(isFramed ? { ...place, fills: share } : {}), ...strengthOf(shadow) });
    // `ground` draws a new shadow at full strength where that of the photo cannot be taken along, and makes both thinner by the same word.
    return lit.later((one, { on: cut, photo: { data, height, width } }) => ({ line: one.ground(ground, cut !== null && 'data' in cut && !('shadow' in ownShadow({ width, height, data, left: 0, top: 0 }, [cut as Picture])) ? strengthOf(usualShadow()) : {}) }));
  }
  /** One name for each: a photo of the same name with another ending gets a number. */
  function savedAs(lines: readonly Work[], { format, name: named }: SaveHow): (string | null)[] {
    const taken = new Set<string>();
    return lines.map(({ name }, n) => {
      if (named) return named(rowFor(name), n);
      if (!format) return null;
      const own = freeName(`${name.replace(/\.[^./]+$/u, '')}-new.${format}`, (one) => taken.has(nameKey(one)));
      taken.add(nameKey(own));
      return own;
    });
  }
  const workOf = (work: Extract<SetStage<Work>, { verb: 'each' }>['work']): Exclude<typeof work, string> => (typeof work === 'string' ? recipe(work) : work);
  /** A stage done at once, on the lines of this box. */
  function here(stage: SetStage<Work>, lines: readonly Work[]): readonly Work[] {
    if (stage.verb === 'check') return lines;
    if (stage.verb === 'each') { const work = workOf(stage.work); return lines.map((one, n) => { const made: unknown = work(one, n, rowFor(one.name)); return made === undefined ? one : lineOf(one.name, made); }); }
    if (stage.verb === 'same') return lines.map((one) => one.later(async (line, state) => { const { alone, target } = await stage.plan, why = alone.find(({ name }) => name === one.name)?.why; if (why !== undefined) return { left: `“${one.name}” is left as it is: ${why}` }; const next = sameLine(line, state, rowOf(one.name), target); return next === line && !state.said.length ? { left: `“${one.name}” is left as it is: it has what was asked for already` } : { line: isSetDown(target) ? next.later((made, { on }) => { tellCutOff(one.name, on); return { line: made }; }) : next }; }, names.length === 1));
    const { how } = stage, { weight } = how, saved = savedAs(lines, how);
    return lines.map((one, n) => { const name = saved[n]!, ready = weight === undefined ? one : one.later((line, { photo: { height, width } }) => ({ line: line.fit([width, height], { weight }) })); return name === null ? ready.save() : ready.save(name); });
  }
  const askOf = (stage: SetStage<Work>): SetAsk<Work, PhotoFacts> => {
    if (stage.verb === 'same') return { verb: 'same', target: stage.plan.then(({ target }) => onOneLine(target)) };
    if (stage.verb === 'save') return { verb: 'save', how: { ...stage.how } };
    if (stage.verb === 'check') return stage;
    // Checked here, where it is written; each box finds it again under its name.
    if (typeof stage.work === 'string') { recipe(stage.work); return { verb: 'each', work: new makeFunction('one', `return recipes[${JSON.stringify(stage.work)}](one);`) }; }
    return { verb: 'each', work: stage.work };
  };
  const door = names.length > MOST_AT_ONCE ? planDoor<Work, PhotoFacts>({ count: names.length, nameOf: ({ name }) => { if (!names.includes(name)) throw new Error(`“${String(name).slice(0, 80)}” is none of the photos of this program, and a set takes no other.`); return name; }, here: (_, lines) => lines }) : null;

  const kit: PhotoSetKit<Work> = {
    counted, nameOf, ...(say ? { say } : {}), isChanged: (one) => changed.has(one), isLater: (one) => door !== null && changed.has(one),
    uncutOf: async (one) => rowOf(nameOf(one)), factsOf: async (one) => rowOf(nameOf(one)),
    thumbOf: async ({ name }) => small(await read(name), THUMB),
    stepsOf: async (lines) => whole(lines, 'What is usual', ({ rows: all, steps }) => steps && { usual: steps.each.some(Boolean) ? steps.usual : null, each: lines.map((line) => { const one = steps.each[all.findIndex((row) => row.name === nameOf(line))]; return one ? { ...one, words: Object.fromEntries(one.words.map(({ trait, words }) => [trait, words])) } : null; }) }),
    groupsOf: async (lines) => whole(lines, 'Which photos need the same work', ({ groups }) => groups),
    usualShadow,
    get mostLarger() { return table?.mostLarger ?? 1; },
    plan: (stage, lines) => {
      const made = door ? door.plan(askOf(stage), lines) : here(stage, lines);
      for (const [n, one] of made.entries()) if (one !== lines[n]) changed.set(one, nameOf(lines[n]!));
      return made;
    },
    sheetOf: (lines, how) => {
      if (door && lines.some((one) => changed.has(one))) throw new Error(`sheet: these are ${names.length.toString()} photos, and more than ${MOST_AT_ONCE.toString()} are made one by one after this program, so there is no finished picture to lay on a sheet yet. Leave the sheet out, and make it of the finished ones: photos.sheet({columns: 4}) with their folder.`);
      return lineOf('photos.jpg', (async () => { const all: Picture[] = []; for (const one of lines) all.push(small(changed.has(one) ? (await one.pictured(false)).photo : await read(one.name), ON_SHEET)); return sheet(all, how); })());
    },
  };
  return {
    kit, noted: async () => await door?.noted() ?? null, boxOf: (name) => { const row = rows.get(name); return row ? toCut(row) : null; },
    begin: async () => {
      table = await readTable();
      const its = table?.counted ?? 3;
      for (const { box, colors, ground, kind, ...row } of table?.rows ?? []) {
        const by = unitOf(row, its), told = box && toSeen(box.map((one) => one * by), row, counted).map((one, n) => (n < 2 ? Math.floor(one + HAIR) : Math.ceil(one - HAIR))) as unknown as PhotoFacts['box'];
        rows.set(row.name, { ...row, shadow: null, box: told, ground, kind: kind === 'nothing' ? 'nothing found' : kind ?? 'scene', colors: colors as PhotoFacts['colors'] });
      }
    },
  };
}
