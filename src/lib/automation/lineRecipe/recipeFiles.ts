/**
 * How recipes, what each photo brings, the project's note and the brand get into the box, and how what a program left of them comes out: as
 * values under `~kept/` that `keep` would write (programBox/keptNames.ts), with names that no program can give (programBox/lineRecipeRules.ts).
 * Only kit/recipeNames.ts reads and writes them in there, and nothing of them is a file for the person.
 */
import type { KeptFiles } from '@/lib/automation/askRoad/foundFirst';
import { nameOfOut, type KeptSaid } from '@/lib/automation/programBox/keptNames';
import { BRAND_KEPT, keptFile, LEARNED_KEPT, OWN_KEPT, PROJECT_KEPT, RECIPE_KEPT, type BoxProject, type BoxRecipe, type Brand } from '@/lib/automation/programBox/lineRecipeRules';
import type { Own } from '@/lib/automation/projectGist/line';
import { isRecord } from '@/lib/guards';

export interface RecipesIn { readonly recipes?: Readonly<Record<string, BoxRecipe>>; /** By the name of each given photo. */ readonly owns?: Readonly<Record<string, Own>>; readonly project?: BoxProject; readonly brand?: Brand }

/** The files that only the box reads, beside the given ones. */
export function recipeFiles({ brand, owns, project, recipes = {} }: RecipesIn): KeptFiles {
  const values = new Map<string, unknown>([...Object.entries(recipes).map(([name, one]) => [keptFile(`${RECIPE_KEPT}${name}`), one] as const), ...(owns ? [[keptFile(OWN_KEPT), owns] as const] : []), ...(project ? [[keptFile(PROJECT_KEPT), project] as const] : []), ...(brand ? [[keptFile(BRAND_KEPT), brand] as const] : [])]);
  return { names: [...values.keys()], read: (name) => (values.has(name) ? { bytes: new TextEncoder().encode(JSON.stringify({ is: 'value', value: values.get(name) } satisfies KeptSaid)) } : null) };
}

/**
 * What a program left: the recipes it declared, to be proved and proposed, and what it learned for the project, to be written into the note when
 * the run is kept. Of a name left twice the later one counts, and nothing that was left once a stand-in was in hand.
 */
export function declaredIn(results: readonly { readonly kind: string; readonly name?: string; readonly bytes: Uint8Array }[]): { readonly recipes: ReadonlyMap<string, unknown>; readonly learned: ReadonlyMap<string, unknown> } {
  const recipes = new Map<string, unknown>(), learned = new Map<string, unknown>();
  for (const { bytes, kind, name = '' } of results) {
    const kept = kind === 'file' ? nameOfOut(name) : null, into = kept?.startsWith(RECIPE_KEPT) ? recipes : kept?.startsWith(LEARNED_KEPT) ? learned : null;
    if (!kept || !into) continue;
    let said: unknown;
    try { said = JSON.parse(new TextDecoder().decode(bytes)); } catch { continue; }
    if (isRecord(said) && said.is === 'value' && said.mayStandIn !== true) into.set(kept.slice((into === recipes ? RECIPE_KEPT : LEARNED_KEPT).length), said.value);
  }
  return { recipes, learned };
}
