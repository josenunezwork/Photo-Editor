/**
 * What a wish worked out, as the text of a recipe with knobs. Its line was written for photos that somebody saw: what holds for one of them alone, a
 * number of a found thing or a box that was read off it, becomes what each photo brings itself (`own`). The ground, the size and the share it fills
 * become knobs where the line names each with one value. Whoever proposes it proves it on the same photos.
 */
import { knobsOf, recipeFunction, type Knobs } from '@/lib/automation/programBox/lineRecipeRules';

import { recipeOfLine, recipeProgram } from './lineRecipe';

export interface RecipeText { readonly program: string; readonly knobs: Knobs }

const NUMBER = String.raw`\s*-?\d+(?:\.\d+)?\s*`, WORDS = String.raw`'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"`;
const FOUND = /\bfound\s*\[\s*(\d+)\s*\]/gu, FIND_BOX = new RegExp(String.raw`(\bfind\s*\(\s*(?:${WORDS})\s*,)\s*\[${NUMBER}(?:,${NUMBER}){3}\]`, 'gu'), FIND_WORDS = new RegExp(String.raw`(\bfind\s*\()\s*(?:${WORDS})(?=\s*,\s*own\.(?:box|main)\b)`, 'gu');
const ANY = "'the thing'";
/** Each with the place where a line gives its value: what stands before it, and the value. */
const LIFTED = [
  ['color', /((?:\.\s*(?:ground|background)\s*\(|\bground\s*:)\s*)('#[\da-f]{6}'|"#[\da-f]{6}")/giu],
  ['size', /(\bsize\s*:\s*)('\d+(?:\.\d+)?:\d+(?:\.\d+)?'|"\d+(?:\.\d+)?:\d+(?:\.\d+)?"|\[\s*\d+\s*,\s*\d+\s*\])/gu],
  ['share', /(\bfills\s*:\s*)(0?\.\d+)/gu],
] as const;
const valueOf = (text: string): unknown => JSON.parse(text.startsWith("'") ? `"${text.slice(1, -1)}"` : text.startsWith('.') ? `0${text}` : text) as unknown;

/** What names one photo alone, said for every photo. A line that takes two different numbers speaks of several things in one photo, and stays as it is. */
function forAnyPhoto(line: string): string {
  const numbers = new Set([...line.matchAll(FOUND)].map(([, n]) => n));
  return (numbers.size === 1 ? line.replaceAll(FOUND, `photo.find(${ANY}, own.box)`) : line).replaceAll(FIND_BOX, '$1 own.box');
}
function knobsIn(line: string): { readonly line: string; readonly knobs: Knobs } {
  const none = { line, knobs: {} }, knobs: Record<string, unknown> = {};
  let text = line;
  if (/\bknobs\b/u.test(line)) return none;
  for (const [knob, at] of LIFTED) {
    const [value, ...others] = new Set([...text.matchAll(at)].map((one) => one[2]!.replaceAll('"', "'")));
    if (value === undefined || others.length) continue;
    text = text.replaceAll(at, `$1knobs.${knob}`);
    knobs[knob] = valueOf(value);
  }
  try { return { line: text, knobs: knobsOf(knobs) }; } catch { return none; }
}
const isFunction = (line: string): boolean => { try { recipeFunction(line); return true; } catch { return false; } };
/** The line of a wish as a recipe; one that is a function already stays what it is, with the knobs it was declared with. It throws the sentence why it can be none. */
export function recipeOfWish(line: string, front: number, declared?: unknown): RecipeText {
  if (isFunction(line)) return { program: recipeProgram(line, front), knobs: knobsOf(declared) };
  const { knobs, line: text } = knobsIn(forAnyPhoto(line));
  return { program: recipeProgram(recipeOfLine(text), front), knobs };
}
/** The same recipe whatever its thing is called: with no model the words only name it. So groups of unlike things that need the same work have one recipe. */
export const recipeForAnyThing = ({ knobs, program }: RecipeText): RecipeText => ({ knobs, program: program.replaceAll(FIND_WORDS, `$1${ANY}`) });
