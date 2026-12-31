// @vitest-environment jsdom
/** What a project lends its programs of front 4: its brand, and nothing where it has none. */
import { afterEach, expect, it } from 'vitest';

import { BRAND_KEPT, keptFile } from '@/lib/automation/programBox/lineRecipeRules';
import { saveBrandKit } from '@/lib/library/brandKitStore';
import { writeProjectBrandKit } from '@/lib/library/projectBrandKit';
import { useLibraryStore } from '@/state/libraryStore';

import { lentTo } from './lentHere';

afterEach(() => { localStorage.clear(); useLibraryStore.setState({ projects: [] }); });

it('lends the colors and fonts of the brand kit that the project uses, tells no value of them to the writer, and lends nothing without one', async () => {
  useLibraryStore.setState({ projects: [{ id: 'mugs', name: 'Mugs', createdAt: 1 }, { id: 'bare', name: 'Bare', createdAt: 1 }] as never });
  const saved = saveBrandKit({ name: 'Harbor Mugs', swatches: ['#112233', '#ffeecc'], fonts: { heading: 'Georgia, serif' } });
  if (saved.status !== 'saved') throw new Error(saved.status);
  writeProjectBrandKit('mugs', saved.kit.id);
  const lent = await lentTo('mugs'), given = lent!.files.read(keptFile(BRAND_KEPT));
  expect(JSON.parse(new TextDecoder().decode((given as { bytes: Uint8Array }).bytes))).toMatchObject({ value: { colors: ['#112233', '#ffeecc'], fonts: ['Georgia, serif'] } });
  expect(lent!.told).not.toMatch(/Harbor|#112233|Georgia/u);
  expect([await lentTo('bare'), await lentTo('gone'), await lentTo(null)]).toEqual([null, null, null]);
});
