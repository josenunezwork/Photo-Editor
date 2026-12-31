/**
 * One row for each thing the app keeps and a person made: `STORE_ROWS` in localStorage, `DATABASE_ROWS` in IndexedDB. `open` is a window: it reads what the app reads
 * when it opens, `save` stores one more thing the way the app does and gives back whether the person was told "saved", and
 * `has` reads it as a fresh window would. The ordinary tests break each row with fakes; `scripts/kill-every-store.mjs`
 * loads the same rows in a real browser and kills it. A file that calls `setItem` and is in neither list fails the test.
 */
export interface StoreWindow {
  save(mark: string): boolean | Promise<boolean>;
}
export interface StoreRow {
  readonly key: string;
  readonly files: readonly string[];
  open(): Promise<StoreWindow>;
  has(mark: string): Promise<boolean>;
  /** The stored value is not a list of rows, so one unreadable row beside good ones cannot exist. */
  readonly single?: true;
}

const project = { id: 'break-project', createdAt: 1 };
const nodes = [{ type: 'vignette' as const, params: { amount: -0.3, feather: 0.5 } }];
/** A color per mark: '#' and six hex digits. */
export const colorOf = (mark: string): string => `#${[...mark].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 0xffffff, 7).toString(16).padStart(6, '0')}`;
const png = 'data:image/png;base64,iVBORw0KGgo=';
const raw = (key: string) => localStorage.getItem(key) ?? '';
const keysOf = (start: string) => Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at)!).filter(key => key.startsWith(start));

/** Rows that go through the shared list: looks, layer styles and text styles, as `presetSlices.ts` saves them. */
function sharedList(key: string, file: string, load: () => Promise<import('@/lib/platform/storedList').StoredList<{ id: string }>>, row: (id: string) => object): StoreRow {
  return {
    key, files: ['src/lib/platform/storedList.ts', file],
    open: async () => {
      const [list, { changeStoredList }] = await Promise.all([load(), import('@/lib/platform/storedList')]);
      return { save: mark => changeStoredList(list, { put: { ...row(mark), id: mark } }).code === 'stored' };
    },
    has: async mark => (await import('@/lib/platform/storedList')).readStoredList(await load()).some(entry => entry.id === mark),
  };
}

export const STORE_ROWS: readonly StoreRow[] = [
  sharedList('gimpshop:customPresets', 'src/engine/ops/presets.ts', async () => (await import('@/engine/ops/presets')).CUSTOM_PRESET_LIST as never, id => ({ label: id, nodes })),
  sharedList('gimpshop:customLayerStylePresets', 'src/engine/layerStylePresets.ts', async () => (await import('@/engine/layerStylePresets')).CUSTOM_LAYER_STYLE_PRESET_LIST as never, id => ({ label: id, styles: [] })),
  sharedList('gimpshop:customTextStylePresets', 'src/lib/text/textStylePresets.ts', async () => (await import('@/lib/text/textStylePresets')).CUSTOM_TEXT_STYLE_PRESET_LIST as never, id => ({ label: id, patch: { align: 'left', bold: false, color: '#101010', fontFamily: 'Arial', fontSize: 40, italic: false, letterSpacing: 0, lineHeight: 1.2 } })),
  {
    key: 'gimpshop:customAutomationRecipes', files: ['src/lib/automation/recipe/recipeStorage.ts'],
    open: async () => {
      const [m, { BUILT_IN_AUTOMATION_RECIPES: [recipe] }] = await Promise.all([import('@/lib/automation/recipe/recipeStorage'), import('@/lib/automation/recipe/builtInRecipes')]);
      return { save: mark => {
        const at = m.readStrictCustomAutomationRecipeInventory();
        return at.status === 'readable' && m.appendCustomAutomationRecipeStrict({ ...recipe!, id: mark, name: mark }, at.raw).status === 'saved';
      } };
    },
    has: async mark => (await import('@/lib/automation/recipe/recipeStorage')).loadCustomAutomationRecipes().some(recipe => recipe.id === mark),
  },
  {
    key: 'gimpshop:export-quick-presets:v1', files: ['src/lib/export/quickPresets.ts'],
    open: async () => {
      const m = await import('@/lib/export/quickPresets');
      // Four fixed places: each mark changes one of them, chosen by its last digit.
      return { save: mark => { const at = m.loadQuickExportPresets(); const one = at[Number(mark.slice(-1)) % at.length]!; return m.saveQuickExportPreset({ ...one, quality: qualityOf(mark) }); } };
    },
    has: async mark => (await import('@/lib/export/quickPresets')).loadQuickExportPresets().some(preset => preset.quality === qualityOf(mark)),
  },
  {
    key: 'gimpshop:export-workspace-presets', files: ['src/lib/export/exportPresetInventory.ts'],
    open: async () => {
      const m = await import('@/lib/export/exportPresetInventory');
      return { save: mark => m.editExportPresetInventory({ type: 'save', candidate: { name: mark, format: 'jpeg', background: 'white', previewBackdrop: 'transparent', quality: 0.82, sizes: [{ scale: 1, suffix: '-1x' }], scope: 'document' } }).kind === 'saved' };
    },
    has: async mark => { const at = (await import('@/lib/export/exportPresetInventory')).readExportPresetInventory(); return at.kind === 'readable' && at.entries.some(entry => entry.preset.name === mark); },
  },
  {
    key: 'gimpshop.batchExportPresets.v1', files: ['src/lib/library/batchExportPresets.ts'],
    open: async () => {
      const [m, { DEFAULT_BATCH_EXPORT_SETTINGS }] = await Promise.all([import('@/lib/library/batchExportPresets'), import('@/lib/library/batchExportSettings')]);
      return { save: mark => { const added = m.addBatchExportPreset(m.readBatchExportPresets(), mark, DEFAULT_BATCH_EXPORT_SETTINGS); return added.ok && m.writeBatchExportPresets(added.presets); } };
    },
    has: async mark => (await import('@/lib/library/batchExportPresets')).readBatchExportPresets().some(preset => preset.name === mark),
  },
  {
    key: 'gimpshop.savedColors.v1', files: ['src/lib/shell/savedColors.ts'],
    open: async () => {
      const { savedColorPalette, savedColorsWith } = await import('@/lib/shell/savedColors');
      savedColorPalette.read();
      return { save: mark => savedColorPalette.change(colors => savedColorsWith(colors, colorOf(mark))).stored };
    },
    has: async mark => (await import('@/lib/shell/savedColors')).savedColorPalette.read().includes(colorOf(mark)),
  },
  {
    key: 'gimpshop.savedColorNames.v1', files: ['src/lib/shell/savedColorNames.ts'], single: true,
    open: async () => { const m = await import('@/lib/shell/savedColorNames'); m.savedColorNames(); return { save: mark => m.nameSavedColor(colorOf(mark), mark) }; },
    has: async mark => raw('gimpshop.savedColorNames.v1').includes(`"${mark}"`),
  },
  {
    key: 'gimpshop.favoriteCommands.v1', files: ['src/lib/shell/favoriteCommands.ts'],
    open: async () => {
      const { favoriteCommands } = await import('@/lib/shell/favoriteCommands');
      favoriteCommands.read();
      return { save: mark => favoriteCommands.change(ids => [`break.${mark}`, ...ids]).stored };
    },
    has: async mark => (await import('@/lib/shell/favoriteCommands')).favoriteCommands.read().includes(`break.${mark}`),
  },
  {
    key: 'gimpshop:favoriteLooks', files: ['src/lib/effect/favoriteLooks.ts'],
    open: async () => { const m = await import('@/lib/effect/favoriteLooks'); m.favoriteLookIds(); return { save: mark => { m.setFavoriteLook(mark, true); return true; } }; },
    has: async mark => raw('gimpshop:favoriteLooks').includes(`"${mark}"`),
  },
  {
    key: 'gimpshop.favoriteFonts.v1', files: ['src/lib/shell/fontShelf.ts'],
    open: async () => { const m = await import('@/lib/shell/fontShelf'); m.getFontShelf(); return { save: mark => { m.toggleFavoriteFont(mark); return true; } }; },
    has: async mark => raw('gimpshop.favoriteFonts.v1').includes(`"${mark}"`),
  },
  {
    key: 'gimpshop.historyBookmarks.v1', files: ['src/lib/history/historyBookmarks.ts'],
    open: async () => {
      const m = await import('@/lib/history/historyBookmarks');
      return { save: mark => m.persistHistoryBookmarks(`photo-${mark}`, [{ id: mark, name: mark, createdAt: 1, targetLabel: 'Crop', anchor: { sessionId: 's', commandToken: null, baselineFirstCommandToken: null, indexHint: 0 } }]).storageState === 'persistent' };
    },
    has: async mark => (await import('@/lib/history/historyBookmarks')).loadHistoryBookmarks(`photo-${mark}`).length === 1,
  },
  {
    key: 'gimpshop:ask-project-conversation:v1:', files: ['src/ui/automation/agentRun/creative/partner/host/askProjectConversations.ts'],
    open: async () => {
      const m = await import('@/ui/automation/agentRun/creative/partner/host/askProjectConversations');
      const key = m.askProjectConversationKey(project.id, 1);
      m.readAskProjectConversation(key);
      return { save: mark => m.writeAskProjectConversation(key, [...m.readAskProjectConversation(key), { id: mark, role: 'user', text: mark }]) };
    },
    has: async mark => { const m = await import('@/ui/automation/agentRun/creative/partner/host/askProjectConversations'); return m.readAskProjectConversation(m.askProjectConversationKey(project.id, 1)).some(line => line.id === mark); },
  },
  {
    key: 'gimpshop.brandKits.v1', files: ['src/lib/library/brandKitStore.ts'],
    open: async () => { const m = await import('@/lib/library/brandKitStore'); return { save: mark => m.saveBrandKit({ name: mark, swatches: [colorOf(mark)] } as never).status === 'saved' }; },
    has: async mark => raw('gimpshop.brandKits.v1').includes(`"${mark}"`),
  },
  {
    key: 'gimpshop.brushTips.v1', files: ['src/lib/shell/brushTipLibrary.ts'],
    open: async () => {
      const { brushTipLibrary } = await import('@/lib/shell/brushTipLibrary');
      brushTipLibrary.read();
      return { save: mark => brushTipLibrary.change(tips => [...tips, { id: `custom:${mark}`, name: mark, width: 4, height: 4, dataUrl: png }]).stored };
    },
    has: async mark => (await import('@/lib/shell/brushTipLibrary')).brushTipLibrary.read().some(tip => tip.name === mark),
  },
  {
    key: 'gimpshop:myShapes', files: ['src/ui/layout/myShapes.ts'],
    open: async () => { const m = await import('@/ui/layout/myShapes'); return { save: mark => m.saveMyShape({ id: mark, name: mark, aspect: 1, d: 'M0 0 L100 0 L100 100 Z' }) === 'saved' }; },
    has: async mark => (await import('@/ui/layout/myShapes')).myShapes.read().some(shape => shape.id === mark),
  },
  {
    key: 'gimpshop.projectTemplates.v1', files: ['src/ui/projects/home-lazy/projectTemplateStore.ts'],
    open: async () => { const m = await import('@/ui/projects/home-lazy/projectTemplateStore'); return { save: mark => m.addProjectTemplate(mark, m.EMPTY_PROJECT_SETUP).ok }; },
    has: async mark => raw('gimpshop.projectTemplates.v1').includes(`"${mark}"`),
  },
  {
    key: 'gimpshop.projectContextNotes.v1:', files: ['src/lib/automation/project/context/contextNotesStore.ts'], single: true,
    open: async () => { const m = await import('@/lib/automation/project/context/contextNotesStore'); return { save: mark => m.recordContextNote(project.id, { jobId: 'job', ordinal: ordinalOf(mark), holdReason: 'edge-disagreement', wouldApply: 'none', why: { sentence: mark, evidence: { outcome: 'kept', reason: 'edge-disagreement', photos: 1, runs: 1 } } }, 1) }; },
    has: async mark => keysOf('gimpshop.projectContextNotes.v1:').some(key => raw(key).includes(`"${mark}"`)),
  },
  {
    key: 'gimpshop.projectMethodReview.holds.v1:', files: ['src/ui/projects/projectMethodReviewHolds.ts'], single: true,
    open: async () => { const m = await import('@/ui/projects/projectMethodReviewHolds'); return { save: mark => m.setHold(project, 'job', ordinalOf(mark), mark, true) }; },
    has: async mark => keysOf('gimpshop.projectMethodReview.holds.v1:').some(key => raw(key).includes(`"${mark}"`)),
  },
];

/** The least a PNG reader accepts, one pixel; the mark makes the pixel. */
const outline = (mark: string) => ({ width: 8, height: 1, alpha: Uint8Array.from({ length: 8 }, (_, at) => (ordinalOf(mark) >> at) & 1 ? 255 : 0) });
const outlineKey = (mark: string) => ({ projectId: project.id, projectCreatedAt: 1, photoId: mark });
const refused = (error: unknown): boolean => { void error; return false; };

export const DATABASE_ROWS: readonly (StoreRow & { readonly table: string })[] = [
  {
    key: 'gimpshop-library', table: 'projects', files: [],
    open: async () => { const m = await import('@/lib/library/libraryDb'); return { save: mark => m.saveProject({ id: mark, name: mark, createdAt: 1, updatedAt: 2, documents: [] }).then(() => true, refused) }; },
    has: async mark => (await (await import('@/lib/library/libraryDb')).loadProjects()).some(entry => entry.id === mark),
  },
  {
    key: 'gimpshop-shown-outlines', table: 'outlines', files: [],
    open: async () => { const m = await import('@/lib/library/shownOutlineStore'); return { save: mark => m.saveShownOutline(outlineKey(mark), 'digest', outline(mark)).then(() => true, refused) }; },
    has: async mark => (await (await import('@/lib/library/shownOutlineStore')).readShownOutline(outlineKey(mark), { pixelDigest: 'digest' })) !== null,
  },
  {
    key: 'gimpshop-project-deliveries', table: 'destinations', files: [],
    open: async () => {
      const [m, d] = await Promise.all([import('@/lib/library/deliverables/deliveryStore'), import('@/lib/library/deliverables/destination')]);
      return { save: mark => m.createDeliveryStore().saveDestination({ v: 1, projectId: project.id, projectCreatedAt: 1, id: mark, name: mark, recipe: d.DESTINATION_STARTERS.shop, createdAt: 1, updatedAt: 1 }).catch(refused) };
    },
    has: async mark => (await (await import('@/lib/library/deliverables/deliveryStore')).createDeliveryStore().read({ projectId: project.id, projectCreatedAt: 1 })).destinations.some(entry => entry.id === mark),
  },
  {
    key: 'gimpshop-ask-photo-conversations', table: 'conversations', files: [],
    open: async () => { const m = await import('@/lib/library/askPhotoConversations'); return { save: mark => m.writeAskPhotoConversation(m.askPhotoConversationKey(project.id, 1, mark), [{ id: mark, role: 'user', text: mark }]) }; },
    has: async mark => {
      const m = await import('@/lib/library/askPhotoConversations'), key = m.askPhotoConversationKey(project.id, 1, mark);
      return await m.loadAskPhotoConversation(key) && m.readAskPhotoConversation(key).length === 1;
    },
  },
  {
    key: 'gimpshop-project-notes', table: 'notes', files: [],
    open: async () => {
      const m = await import('@/lib/library/projectDeliveryLedger');
      return { save: mark => m.recordProjectDeliveryHeads({ projectId: mark, projectCreatedAt: 1, receiptId: mark, at: 1, heads: new Map([[mark, 'a1']]), delivered: [mark] }) };
    },
    has: async mark => (await (await import('@/lib/library/projectDeliveryLedger')).loadProjectDeliveryHeads({ projectId: mark, projectCreatedAt: 1 }))?.heads[mark] === 'a1',
  },
];

function ordinalOf(mark: string): number { return Number.parseInt(colorOf(mark).slice(1), 16) % 400; }
function qualityOf(mark: string): number { return (1001 + ordinalOf(mark) * 2) / 10_000; }
