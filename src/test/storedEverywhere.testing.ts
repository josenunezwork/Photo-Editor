/**
 * One row for each store that goes through `src/lib/platform/storedList.ts`. `open` is a window: it reads what the app reads when it opens; `save`
 * keeps one more thing the way the app does and gives back whether the person was told it is kept (null: no word of its own, so the
 * shared notice speaks); `has` is asked of a window opened afterwards. `newer` is a stored value with a part only a newer version can
 * read, and `mark` a text of that part.
 */
export interface StoreWindow { save(mark: string): boolean | null; has(mark: string): boolean }
export interface StoreRow { readonly key: string; readonly newer: string; open(): Promise<StoreWindow> }

export const NEWER_MARK = 'only-a-newer-version';
/** A color per mark. */
const colorOf = (mark: string): string => `#${[...mark].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 0xffffff, 7).toString(16).padStart(6, '0')}`;
const list = `[{"future":"${NEWER_MARK}"}]`;
const object = `{"future":{"${NEWER_MARK}":1}}`;
const png = 'data:image/png;base64,iVBORw0KGgo=';

export const STORE_ROWS: readonly StoreRow[] = [
  { key: 'gimpshop.savedColors.v1', newer: list, open: async () => {
    const { savedColorPalette, savedColorsWith } = await import('@/lib/shell/savedColors');
    return { save: mark => savedColorPalette.change(colors => savedColorsWith(colors, colorOf(mark))).stored, has: mark => savedColorPalette.read().includes(colorOf(mark)) };
  } },
  { key: 'gimpshop.savedColorNames.v1', newer: object, open: async () => {
    const m = await import('@/lib/shell/savedColorNames'); m.savedColorNames();
    return { save: mark => m.nameSavedColor(colorOf(mark), mark), has: mark => m.savedColorNames()[colorOf(mark)] === mark };
  } },
  { key: 'gimpshop.favoriteCommands.v1', newer: list, open: async () => {
    const { favoriteCommands } = await import('@/lib/shell/favoriteCommands'); favoriteCommands.read();
    return { save: mark => { favoriteCommands.change(ids => [mark, ...ids]); return null; }, has: mark => favoriteCommands.read().includes(mark) };
  } },
  { key: 'gimpshop:favoriteLooks', newer: list, open: async () => {
    const m = await import('@/lib/effect/favoriteLooks'); m.favoriteLookIds();
    return { save: mark => { m.setFavoriteLook(mark, true); return null; }, has: mark => m.favoriteLookIds().has(mark) };
  } },
  { key: 'gimpshop.favoriteFonts.v1', newer: list, open: async () => {
    const m = await import('@/lib/shell/fontShelf'); m.getFontShelf();
    return { save: mark => { m.toggleFavoriteFont(mark); return null; }, has: mark => m.getFontShelf().favorites.includes(mark) };
  } },
  { key: 'gimpshop.recentFonts.v1', newer: list, open: async () => {
    const m = await import('@/lib/shell/fontShelf'); m.getFontShelf();
    return { save: mark => { m.rememberFont(mark); return null; }, has: mark => m.getFontShelf().recent.includes(mark) };
  } },
  { key: 'gimpshop.brushTips.v1', newer: list, open: async () => {
    const { brushTipLibrary } = await import('@/lib/shell/brushTipLibrary'); brushTipLibrary.read();
    return { save: mark => brushTipLibrary.change(tips => [...tips, { id: `custom:${mark}`, name: mark, width: 4, height: 4, dataUrl: png }]).stored, has: mark => brushTipLibrary.read().some(tip => tip.name === mark) };
  } },
  { key: 'gimpshop:myShapes', newer: list, open: async () => {
    const m = await import('@/ui/layout/myShapes'); m.myShapes.read();
    return { save: mark => m.saveMyShape({ id: mark, name: mark, aspect: 1, d: 'M0 0 L100 0 L100 100 Z' }) === 'saved', has: mark => m.myShapes.read().some(shape => shape.id === mark) };
  } },
  { key: 'gimpshop:export-last-of-size:v1', newer: list, open: async () => {
    const sizes = (await import('@/lib/export/sizeExports')).sizeExports(id => id); sizes.read('first');
    return { save: mark => { sizes.write(mark, { id: mark } as never); return null; }, has: mark => sizes.read(mark) !== undefined };
  } },
  { key: 'gimpshop:export-quick-presets:v1', newer: list, open: async () => {
    // Four fixed places: each mark changes the one its last digit names.
    const m = await import('@/lib/export/quickPresets'); m.loadQuickExportPresets();
    const at = (mark: string) => m.loadQuickExportPresets()[Number(mark.slice(-1))]!;
    return { save: mark => m.saveQuickExportPreset({ ...at(mark), quality: 0.41 }), has: mark => at(mark).quality === 0.41 };
  } },
  { key: 'gimpshop.historyBookmarks.v1', newer: `{"version":1,"documents":[{"future":"${NEWER_MARK}"}]}`, open: async () => {
    const m = await import('@/lib/history/historyBookmarks'); let mine = m.loadHistoryBookmarks('photo');
    return {
      save: mark => m.persistHistoryBookmarks('photo', mine = [...mine, { id: mark, name: mark, createdAt: 1, targetLabel: 'Crop', anchor: { sessionId: 's', commandToken: null, baselineFirstCommandToken: null, indexHint: 0 } }]).storageState === 'persistent',
      has: mark => m.loadHistoryBookmarks('photo').some(entry => entry.id === mark),
    };
  } },
  { key: 'gimpshop:ask-project-conversation:v1:shop:1', newer: list, open: async () => {
    const m = await import('@/ui/automation/agentRun/creative/partner/host/askProjectConversations');
    const key = m.askProjectConversationKey('shop', 1); m.readAskProjectConversation(key);
    return { save: mark => m.writeAskProjectConversation(key, [...m.readAskProjectConversation(key), { id: mark, role: 'user', text: mark }]), has: mark => m.readAskProjectConversation(key).some(line => line.id === mark) };
  } },
];
