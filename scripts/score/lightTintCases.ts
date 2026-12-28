/**
 * Forty more cases for `light.ts` (`--half tints`), sealed before the reading of tints was changed: plain tints, tints with haze or
 * missing light, "still too bright" on real white, and good photos whose warm, cool or strong colors are meant. Other photos and
 * other words than in the cases before; only three of the six on white have been used, with another fault: there are no more.
 */
import type { Case, Damage, Kind } from './lightCases';

const lit = (red: number, blue: number, light = 1, green = 1): Damage => ({ gain: [red * light, green * light, blue * light] });
/** Haze in the light of the same lamp: what it adds has the color too. */
const haze = (left: number, veil: number, red: number, blue: number, green = 1): Damage => ({ gain: [left * red, left * green, left * blue], veil: [veil * red, veil * green, veil * blue] });
const bright = (light: number): Damage => ({ gain: [light, light, light] });

type Row = readonly [photo: string, kind: Kind, damage: Damage, say: string, then?: string];
const ROWS: readonly Row[] = [
  ['B04-04', 'tint', lit(1.25, 0.58), 'it has a yellow tinge'], ['B07-04', 'tint', lit(0.72, 1.4), 'it’s bluish'], ['B09-02', 'tint', lit(0.82, 0.76, 1, 1.1), 'it’s greenish'],
  ['B11-05', 'tint', lit(1.3, 0.5), 'it’s too yellow'], ['B17-02', 'tint', lit(0.7, 1.45), 'it’s too blue'], ['B15-08', 'tint', lit(1.2, 0.65), 'there’s a yellowish tint'],
  ['B01-01', 'tint', lit(0.78, 1.32), 'the photo is too blue'], ['B19-10', 'tint', lit(0.88, 0.82, 1, 1.08), 'it has a slight green tint'], ['B25-12', 'tint', lit(0.8, 0.72, 1, 1.1), 'it’s too green'],
  ['B03-06', 'tint', lit(1.33, 0.46), 'it looks yellowish'], ['B22-04', 'tint', lit(0.82, 1.25), 'a slight blue tint'], ['new-sneaker', 'tint', lit(1.28, 0.55), 'it looks orangey'],
  ['B03-05', 'tint and haze', haze(0.6, 0.14, 1.2, 0.65), 'it’s hazy and yellow'], ['B09-04', 'tint and haze', haze(0.55, 0.16, 0.78, 1.32), 'it’s hazy and bluish'],
  ['B17-08', 'tint and haze', haze(0.5, 0.2, 1.25, 0.58), 'it looks foggy and it has a yellow tinge'], ['B03-10', 'tint and haze', haze(0.65, 0.12, 0.72, 1.4), 'it’s hazy and too blue'],
  ['B01-11', 'tint and haze', haze(0.6, 0.14, 0.84, 0.8, 1.1), 'it’s foggy and greenish'], ['B13-09', 'tint and haze', haze(0.7, 0.1, 1.2, 0.65), 'it’s washed out and yellowish'],
  ['B15-02', 'tint and haze', haze(0.6, 0.14, 0.82, 1.25), 'it’s hazy and has a blue tint'],
  ['B03-12', 'tint and dark', lit(1.25, 0.58, 0.4), 'it’s dark and yellowish'], ['B08-06', 'tint and dark', lit(0.82, 0.76, 0.4, 1.1), 'it’s too dark and greenish'],
  ['B09-07', 'tint and dark', lit(0.78, 1.32, 0.35), 'it’s dark and has a blue tint'], ['B22-02', 'tint and dark', lit(1.3, 0.5, 0.45), 'it’s too dark and orangey'],
  ['B09-06', 'tint and dark', lit(0.86, 0.8, 0.3, 1.1), 'it’s too dark and has a greenish tint'],
  ['B08-01', 'still too bright', bright(1.3), 'it’s still too bright'], ['B08-11', 'still too bright', bright(1.35), 'still too bright'], ['B10-08', 'still too bright', bright(1.25), 'it still looks too bright'],
  ['B08-07', 'still too bright', bright(2), 'it’s too bright', 'it’s still too bright'], ['cream-headphones', 'still too bright', bright(1.9), 'it’s too bright', 'still too bright'], ['w09-person-headphones', 'still too bright', bright(2), 'it’s too bright', 'it’s still too bright'],
  ['B15-11', 'nothing wrong', {}, 'enhance'], ['B13-07', 'nothing wrong', {}, 'fix this photo'], ['B13-03', 'nothing wrong', {}, 'make it better'], ['B16-09', 'nothing wrong', {}, 'make it look good'], ['B20-08', 'nothing wrong', {}, 'enhance'],
  ['B09-08', 'nothing wrong', {}, 'fix this photo'], ['B05-12', 'nothing wrong', {}, 'make it better'], ['B25-04', 'nothing wrong', {}, 'make it look good'], ['B10-09', 'nothing wrong', {}, 'enhance'], ['B02-08', 'nothing wrong', {}, 'fix this photo'],
];
export const tintCases = (): Case[] => ROWS.map(([photo, kind, damage, say, then], i) => ({ photo, half: 'tints', kind, damage, say, large: i % 3 === 0, ...(then ? { then } : {}) }));
