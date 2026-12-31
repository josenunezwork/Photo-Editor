/** What a project lends its programs of front 4: the colors and fonts of its brand kit. The app keeps no recipes of lines yet; where it does, they go in here too. */
import type { Lent } from '@/lib/automation/askRoad/foundFirst';
import { declaredIn, recipeFiles } from '@/lib/automation/lineRecipe/recipeFiles';
import { useLibraryStore } from '@/state/libraryStore';

/** Words of the app alone: the name of the kit, its colors and its fonts are not told, and a program reads them in the box. */
const TOLD = '`brand` holds the colors and the fonts of this project’s brand kit: `brand.colors`, `brand.fonts`.';
/** Null where the project has no brand kit, or it is gone or cannot be read. */
export async function lentTo(projectId: string | null): Promise<Lent | null> {
  const project = projectId === null ? undefined : useLibraryStore.getState().projects.find(({ deletedAt, id }) => id === projectId && deletedAt === undefined);
  if (!project) return null;
  const [{ readBrandKits }, { readProjectBrandKitOrStart }] = await Promise.all([import('@/lib/library/brandKitStore'), import('@/lib/library/projectBrandKit')]), kitId = readProjectBrandKitOrStart(project), read = kitId === null ? null : readBrandKits();
  const kit = read?.status === 'ok' ? read.kits.find(({ id }) => id === kitId) : undefined, fonts = [...new Set([kit?.fonts?.heading, kit?.fonts?.body].flatMap((one) => one ?? []))];
  if (!kit || !(kit.swatches.length || fonts.length)) return null;
  return { files: recipeFiles({ brand: { colors: kit.swatches, fonts } }), told: TOLD, declaredIn };
}
