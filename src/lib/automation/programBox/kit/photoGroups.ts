/** The photos of a project put into groups that need the same work, the odd ones named, and for each group the photos on which its line is tried. Free: code alone, from `gistOf`. */
import { groupDoubles } from './doubles';
import { luma } from './evenLight';
import { isOddSize, type PhotoGist } from './setFacts';

/** What a wish can turn on. Without a word about it, all of them count as they do for a new ground. */
export type Matter = 'ground' | 'light' | 'color' | 'size' | 'writing';
export interface Odd { readonly name: string; readonly why: string }
export interface GistGroup {
  /** A, B, C: the largest first. */
  readonly letter: string;
  readonly names: readonly string[];
  /** The photo that is most like all others of it, and the one that a line will stumble over. The same where there is one photo. */
  readonly middle: string;
  readonly hardest: string;
  /** Why it is the hardest, in a few words; empty where none stands out. */
  readonly hard: string;
  readonly words: string;
}
export interface Grouped { readonly groups: readonly GistGroup[]; readonly odd: readonly Odd[] }

const KIND = { even: 0, soft: 0.35, busy: 1.5 } as const;
const WEIGHT: Readonly<Record<Matter, Readonly<Record<'ground' | 'kind' | 'apart' | 'tint' | 'size' | 'shape' | 'color' | 'writing', number>>>> = {
  ground: { ground: 1, kind: 1, apart: 1, tint: 1, size: 0.3, shape: 0.2, color: 0, writing: 1 },
  light: { ground: 1, kind: 0.3, apart: 0.5, tint: 1.5, size: 0.1, shape: 0, color: 0, writing: 1 },
  color: { ground: 0.3, kind: 0.5, apart: 0.5, tint: 0.5, size: 0.1, shape: 0.2, color: 1.5, writing: 1 },
  size: { ground: 0.2, kind: 0.5, apart: 0.3, tint: 0, size: 1, shape: 1, color: 0, writing: 1 },
  writing: { ground: 0.5, kind: 0.5, apart: 0.5, tint: 0, size: 0.5, shape: 0.5, color: 0, writing: 2 },
};
/** So far apart, two groups are different work. */
const OTHER = 0.85;
/** Groups on their own from here on; what stands in smaller ones is odd in a project of so many. */
const FEWEST = 3;
/** So many times as large, as a logarithm: 1.3. */
const MUCH = 0.26;

const rgbOf = (hex: string): readonly [number, number, number] => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as unknown as readonly [number, number, number];
/** Each part is about 1 where a person would treat the two in another way. */
function vectorOf(one: Omit<PhotoGist, 'copy'>, matters: readonly Matter[]): number[] {
  const by = (part: keyof (typeof WEIGHT)['ground']): number => Math.max(...matters.map((matter) => WEIGHT[matter][part])), { facts, ground, thing } = one, [r, g, b] = ground?.color ?? [128, 128, 128], top = Math.max(r, g, b, 64);
  const [hr, hg, hb] = rgbOf(thing?.colors[0]?.color ?? '#808080');
  return [
    // From white to light gray is a small step of work, from light to dark a large one.
    luma([r, g, b]) / 90 * by('ground'), KIND[ground?.kind ?? 'busy'] * by('kind'), (r - b) / top / 0.2 * by('tint'), (g - (r + b) / 2) / top / 0.12 * by('tint'),
    // Pale on pale and dark on dark is hard; past a clear difference more of it changes nothing.
    Math.min(1, (thing?.apart ?? 0) / 60) * by('apart'), Math.log2(Math.max(0.02, facts?.size ?? 1)) * 0.8 * by('size'), Math.log2(Math.max(0.05, thing?.shape ?? 1)) * 0.5 * by('shape'),
    (thing?.beyond.length ? 0.6 : 0) * by('size'), Math.min(2, (thing?.pieces ?? 1) - 1) * 0.35 * by('ground'),
    hr / 70 * by('color'), hg / 70 * by('color'), hb / 70 * by('color'), (one.isWritten ? 1.2 : 0) * by('writing'),
  ];
}
const far = (one: readonly number[], other: readonly number[]): number => Math.hypot(...one.map((v, n) => v - other[n]!));
const middleOf = (all: readonly number[]): number => [...all].sort((a, b) => a - b)[all.length >> 1] ?? 0;

/** What makes one photo harder than others for a line that cuts, clears or lays a new ground, the worst first. */
export function hardIn({ ground, sharp, thing }: PhotoGist): readonly { readonly by: number; readonly why: string }[] {
  if (!thing) return [{ by: 2, why: 'no thing was found' }];
  return [
    { by: ground?.kind === 'busy' ? 0.9 : ground?.kind === 'soft' ? 0.3 : 0, why: ground?.kind === 'busy' ? 'things or a pattern behind it' : 'its ground runs from light to dark' },
    { by: ground?.isMissed ? 0.8 : 0, why: 'the finder holds only a part of it' },
    { by: Math.max(0, 1 - thing.apart / 60), why: 'hardly another light than its ground' },
    { by: Math.min(1.2, Math.max(0, thing.unsure - 0.04) * 10), why: 'parts that are clear, thin or furry' },
    { by: thing.beyond.length ? 0.7 : 0, why: 'it goes on beyond the photo' },
    { by: sharp < 0.35 ? 0.5 : 0, why: 'it is soft' },
    { by: thing.share < 0.05 ? 0.3 : 0, why: 'it is small' },
  ].filter(({ by }) => by > 0.15).sort((a, b) => b.by - a.by);
}
export const hardness = (one: PhotoGist): number => hardIn(one).reduce((sum, { by }) => sum + by, 0);

const LIGHTS = [[232, 'white'], [185, 'light'], [95, 'mid-tone'], [0, 'dark']] as const;
function groundWords(all: readonly PhotoGist[]): string {
  const grounds = all.flatMap(({ ground }) => ground ?? []);
  if (!grounds.length) return 'no ground to be read';
  const color = [0, 1, 2].map((c) => middleOf(grounds.map((one) => one.color[c]!))) as unknown as readonly [number, number, number], kinds = (['busy', 'soft', 'even'] as const).map((kind) => ({ kind, count: grounds.filter((one) => one.kind === kind).length })), usual = kinds.reduce((best, one) => (one.count > best.count ? one : best));
  const light = LIGHTS.find(([least]) => luma(color) >= least)![1];
  return usual.kind === 'busy' ? `a ${light} ground with things or a pattern on it` : `${usual.kind === 'soft' ? 'soft' : 'plain'} ${light} ground, about #${color.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}
function groupWords(all: readonly PhotoGist[]): string {
  const things = all.flatMap(({ thing }) => thing ?? []), shares = things.map(({ share }) => share), said = [groundWords(all)];
  if (things.length) said.push(`the thing fills ${Math.round(middleOf(shares) * 100).toString()} % of the photo`);
  const pale = things.filter(({ apart }) => apart < 40).length, clear = things.filter(({ unsure }) => unsure > 0.09).length, more = things.filter(({ pieces }) => pieces > 1).length, over = things.filter(({ beyond }) => beyond.length > 0).length, written = all.filter(({ isWritten }) => isWritten).length;
  for (const [count, what] of [[pale, 'hardly differ from their ground'], [clear, 'have clear, thin or furry parts'], [more, 'show several things'], [over, 'go on beyond the photo'], [written, 'are mostly writing']] as const) if (count) said.push(`${count === all.length ? 'all' : count.toString()} ${what}`);
  return said.join('; ');
}

/** What sets one photo apart from the others of its group, in words that a person understands. */
function besideGroup(one: PhotoGist, others: readonly PhotoGist[]): string[] {
  const why: string[] = [], usualLight = middleOf(others.map(({ light }) => light)), usualSharp = middleOf(others.map(({ sharp }) => sharp));
  if (one.isWritten && others.filter(({ isWritten }) => isWritten).length * 2 < others.length) why.push('mostly writing, like a screenshot or a label');
  if (one.sharp < 0.35 && one.sharp < usualSharp * 0.72) why.push('blurred');
  if (one.thing && one.thing.unsure > 0.25) why.push('no telling what its one thing is');
  const sizes = others.flatMap(({ facts }) => facts ?? []);
  const usualSize = middleOf(sizes.map(({ size }) => size));
  if (one.facts && isOddSize(one.facts, [...sizes, one.facts]) && Math.abs(Math.log(one.facts.size / usualSize)) > MUCH) why.push(`much ${one.facts.size > usualSize ? 'larger' : 'smaller'} in its photo than the others`);
  const kindOf = ({ ground }: PhotoGist): string => ground?.kind ?? 'none', grounds = others.flatMap(({ ground }) => ground ?? []), usualGround = middleOf(grounds.map(({ color }) => luma(color)));
  const isBusy = kindOf(one) === 'busy', isOther = isBusy && others.filter((other) => kindOf(other) === 'busy').length * 3 < others.length;
  if (isOther) why.push('things or a pattern behind it, where the others have a plain ground');
  else if (one.light < usualLight * 0.68 && (!one.ground || luma(one.ground.color) < usualGround * 0.75)) why.push('much darker than the others');
  const tints = others.flatMap(({ facts }) => facts?.tint ?? []), own = one.facts?.tint;
  if (own && tints.length * 2 >= others.length) { const warm = own.warm - middleOf(tints.map((tint) => tint.warm)), green = own.green - middleOf(tints.map((tint) => tint.green)); if (Math.hypot(warm, green * 2) > 0.07) why.push(`${Math.abs(warm) < Math.abs(green) * 2 ? (green > 0 ? 'greener' : 'pinker') : warm > 0 ? 'warmer' : 'cooler'} light than the others`); }
  if (one.thing?.beyond.length && others.filter(({ thing }) => thing?.beyond.length).length * 3 < others.length) why.push(`cut off at the ${one.thing.beyond.join(' and ')}`);
  if (!one.thing) why.push('no thing was found in it');
  return why;
}

export function groupsOf(all: readonly PhotoGist[], matters: readonly Matter[] = ['ground']): Grouped {
  const at = new Map(all.map((one) => [one.name, vectorOf(one, matters)])), byName = new Map(all.map((one) => [one.name, one])), odd = new Map<string, string[]>();
  const say = (name: string, why: string): void => { odd.set(name, [...odd.get(name) ?? [], why]); };
  const extra = new Set<string>(), pixels = ({ height, width }: PhotoGist): number => width * height;
  for (const some of groupDoubles(all.map(({ copy }) => copy))) {
    // The largest is the one to keep, and of two as large the sharper.
    const [first, ...rest] = some.map((name) => byName.get(name)!).sort((a, b) => pixels(b) - pixels(a) || b.sharp - a.sharp);
    for (const one of rest) { extra.add(one.name); say(one.name, `the same photo as ${first!.name}, ${pixels(one) < pixels(first!) ? 'smaller' : one.sharp < first!.sharp * 0.8 ? 'but soft' : 'again'}`); }
  }

  // Two groups become one as long as their photos are near each other in the middle of all pairs.
  let groups = all.map((one) => [one]);
  const between = (one: readonly PhotoGist[], other: readonly PhotoGist[]): number => { let sum = 0; for (const a of one) for (const b of other) sum += far(at.get(a.name)!, at.get(b.name)!); return sum / (one.length * other.length); };
  for (;;) {
    let best: readonly [number, number] | null = null, least = OTHER;
    for (let n = 0; n < groups.length; n += 1) for (let k = n + 1; k < groups.length; k += 1) { const by = between(groups[n]!, groups[k]!); if (by < least) { least = by; best = [n, k]; } }
    if (!best) break;
    const [n, k] = best, joined = [...groups[n]!, ...groups[k]!];
    groups = groups.filter((_, i) => i !== n && i !== k); groups.push(joined);
  }
  groups.sort((a, b) => b.length - a.length);
  const isOdd = (group: readonly PhotoGist[]): boolean => group.length < FEWEST && all.length >= FEWEST * 3 && groups[0]!.length >= FEWEST;
  const order = new Map(all.map(({ name }, n) => [name, n]));
  for (const group of groups) {
    // What stands alone is held against the group it is nearest to.
    const large = groups.filter((other) => other !== group && !isOdd(other)), nearest = isOdd(group) && large.length ? large.reduce((best, now) => (between(group, now) < between(group, best) ? now : best)) : null;
    for (const one of group) {
      const own = besideGroup(one, nearest ?? (group.length > 3 ? group.filter((other) => other !== one) : all));
      for (const why of own) say(one.name, why);
      if (isOdd(group) && !own.length) say(one.name, `stands alone: ${groundWords([one])}`);
    }
  }
  return {
    groups: groups.map((group, n) => {
      const some = group.filter(({ name }) => !extra.has(name)), from = some.length ? some : group, sums = from.map((one) => ({ one, by: from.reduce((sum, other) => sum + far(at.get(one.name)!, at.get(other.name)!), 0) }));
      const middle = sums.reduce((best, now) => (now.by < best.by ? now : best)).one, hardest = from.reduce((best, now) => (hardness(now) > hardness(best) ? now : best)), isHarder = hardness(hardest) > hardness(middle) + 0.1;
      // Where none is harder, the one furthest from the middle shows what the line has to bear.
      const rest = from.filter((one) => one !== middle), other = isHarder ? hardest : (rest.length ? rest : from).reduce((best, now) => (far(at.get(now.name)!, at.get(middle.name)!) > far(at.get(best.name)!, at.get(middle.name)!) ? now : best));
      return { letter: String.fromCharCode(65 + n % 26) + (n >= 26 ? Math.floor(n / 26).toString() : ''), names: group.map(({ name }) => name).sort((a, b) => order.get(a)! - order.get(b)!), middle: middle.name, hardest: other.name, hard: isHarder ? hardIn(hardest).slice(0, 2).map(({ why }) => why).join(', ') : '', words: groupWords(group) };
    }),
    odd: all.flatMap(({ name }) => (odd.has(name) ? [{ name, why: odd.get(name)!.join(', ') }] : [])),
  };
}

/** The most unlike of these, so many at most: the first, then each time the one that is farthest from those taken. A second one like another never takes the place of a new kind. */
export function unlikeOnes<T extends Omit<PhotoGist, 'copy' | 'name'>>(all: readonly T[], most: number, matters: readonly Matter[] = ['ground']): T[] {
  const at = all.map((one) => vectorOf({ ...one, name: '' }, matters)), taken = all.length ? [0] : [];
  while (taken.length < Math.min(most, all.length)) {
    const away = at.map((one, n) => (taken.includes(n) ? -1 : Math.min(...taken.map((other) => far(one, at[other]!)))));
    taken.push(away.indexOf(Math.max(...away)));
  }
  return taken.sort((a, b) => a - b).map((n) => all[n]!);
}
/** The one of these groups that a new photo belongs to; null when it is like none of them. */
export function nearestOf(one: Omit<PhotoGist, 'copy'>, groups: readonly (readonly Omit<PhotoGist, 'copy'>[])[], matters: readonly Matter[] = ['ground']): number | null {
  const at = vectorOf(one, matters), away = groups.map((group) => middleOf(group.map((other) => far(at, vectorOf(other, matters))))), least = Math.min(...away);
  return least <= OTHER ? away.indexOf(least) : null;
}
