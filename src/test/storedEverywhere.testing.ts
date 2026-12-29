/**
 * One row for each store that goes through `src/lib/platform/storedList.ts`. `open` is a window: it reads what the app reads when it opens; `save`
 * keeps one more thing the way the app does and gives back whether the person was told it is kept (null: no word of its own, so the
 * shared notice speaks); `has` is asked of a window opened afterwards. `newer` is a stored value with a part only a newer version can
 * read, and `mark` a text of that part.
 */
import { PINNED_COLOR_SAMPLERS_STORAGE_KEY } from '@/lib/color/colorSamplers';

type Kept = boolean | null;
export interface StoreWindow { save(mark: string): Kept | Promise<Kept>; has(mark: string): boolean | Promise<boolean> }
export interface StoreRow {
  readonly key: string; readonly newer: string; open(): Promise<StoreWindow>;
  /** An answer the app acts on by itself: beside a part it cannot read it saves nothing and says so. */
  readonly whole?: true;
}

export const NEWER_MARK = 'only-a-newer-version';
/** A color per mark. */
const colorOf = (mark: string): string => `#${[...mark].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 0xffffff, 7).toString(16).padStart(6, '0')}`;
const list = `[{"future":"${NEWER_MARK}"}]`;
const object = `{"future":{"${NEWER_MARK}":1}}`;
const under = (field: string, version = 'version') => `{"${version}":1,"${field}":${list}}`;
const project = { id: 'shop', createdAt: 1 };
const nth = (mark: string) => Number(mark.slice(-1));
const head = { headTileDocumentId: null, revisionAtAdd: 0, versionCount: 0 };
const png = 'data:image/png;base64,iVBORw0KGgo=';

/** Looks, layer styles and text styles, as `presetSlices.ts` saves them. */
const presets = (key: string, load: () => Promise<unknown>, rest: object): StoreRow => ({ key, newer: list, open: async () => {
  const [kept, m] = await Promise.all([load() as Promise<import('@/lib/platform/storedList').StoredList<{ readonly id: string }>>, import('@/lib/platform/storedList')]);
  return { save: mark => m.changeStoredList(kept, { put: { ...rest, id: mark, label: mark } as { id: string } }).code === 'stored', has: mark => m.readStoredList(kept).some(entry => entry.id === mark) };
} });

export const STORE_ROWS: readonly StoreRow[] = [
  presets('gimpshop:customPresets', async () => (await import('@/engine/ops/presets')).CUSTOM_PRESET_LIST, { nodes: [{ type: 'vignette', params: { amount: -0.3, feather: 0.5 } }] }),
  presets('gimpshop:customLayerStylePresets', async () => (await import('@/engine/layerStylePresets')).CUSTOM_LAYER_STYLE_PRESET_LIST, { styles: [] }),
  presets('gimpshop:customTextStylePresets', async () => (await import('@/lib/text/textStylePresets')).CUSTOM_TEXT_STYLE_PRESET_LIST, { patch: { align: 'left', bold: false, color: '#101010', fontFamily: 'Arial', fontSize: 40, italic: false, letterSpacing: 0, lineHeight: 1.2 } }),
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
  { key: 'gimpshop.recentCommands.v1', newer: list, open: async () => {
    const m = await import('@/lib/recent/recentCommands'); m.loadRecentCommands();
    return { save: mark => { m.rememberRecentCommand(mark); return null; }, has: mark => m.loadRecentCommands().includes(mark) };
  } },
  { key: 'gimpshop.recentColors.v1', newer: list, open: async () => {
    const m = await import('@/lib/recent/recentColors'); let mine = m.loadRecentColors();
    return { save: mark => { const before = mine; m.persistRecentColors(mine = [colorOf(mark), ...mine], before); return null; }, has: mark => m.loadRecentColors().includes(colorOf(mark)) };
  } },
  { key: 'gimpshop.recentBrushTips.v1', newer: list, open: async () => {
    const m = await import('@/lib/recent/recentBrushTips'); m.loadRecentBrushTips();
    return { save: mark => { m.rememberBrushTip(mark); return null; }, has: mark => m.loadRecentBrushTips().includes(mark) };
  } },
  { key: 'gimpshop.recentCanvasSizes.v1', newer: list, open: async () => {
    const m = await import('@/lib/recent/recentCanvasSizes'); const width = (mark: string) => 500 + Number(mark.slice(-1));
    return { save: mark => { m.rememberCanvasSize({ width: width(mark), height: 500, dpi: 72 }); return null; }, has: mark => m.loadRecentCanvasSizes().some(size => size.width === width(mark)) };
  } },
  { key: 'gimpshop.recentFiles.v1', newer: list, open: async () => {
    const m = await import('@/lib/recent/recentFiles'); m.loadRecentFiles();
    // A file that could not be stored carries a mark on the list, which is how the person is told.
    return { save: mark => { m.rememberRecentFile({ name: mark, kind: 'image' }); return !m.isUnstoredRecentFile(m.recentEntryId(mark, 'image')); }, has: mark => m.loadRecentFiles().some(file => file.name === mark) };
  } },
  { key: 'gimpshop.hiddenRecentWork.v1', newer: object, open: async () => {
    const m = await import('@/lib/recent/hiddenRecentWork'); m.getHiddenRecentWorkSnapshot();
    return { save: mark => m.hideRecentWork(mark, 5), has: mark => m.isRecentWorkHidden(m.getHiddenRecentWorkSnapshot(), mark, 5) };
  } },
  { key: 'gimpshop:calendars:v1', newer: list, open: async () => {
    const m = await import('@/ui/projects/calendar-lazy/calendarProject'); m.loadCalendarRecord('first');
    return { save: mark => { m.saveCalendarRecord({ calendarId: mark, pages: [] } as never); return null; }, has: mark => m.loadCalendarRecord(mark) !== null };
  } },
  { key: 'gimpshop:lookProposalDismissed', newer: list, open: async () => {
    const m = await import('@/ui/projects/catalogue-flow/catalogueLookProposalMemory'); m.lookProposalDismissed('first');
    return { save: mark => { m.setLookProposalDismissed(mark, true); return null; }, has: mark => m.lookProposalDismissed(mark) };
  } },
  { key: PINNED_COLOR_SAMPLERS_STORAGE_KEY, newer: `{"version":1,"records":[{"future":"${NEWER_MARK}"}]}`, open: async () => {
    const [m, store] = await Promise.all([import('@/lib/color/colorSamplers'), import('@/lib/shell/pinnedColorSamplers')]); let mine = store.loadPinnedColorSamplers();
    return {
      save: mark => {
        const before = mine;
        mine = m.appendPinnedColorSampler(mine, m.createPinnedColorSampler({ hex: colorOf(mark), target: 'foreground', source: 'layer', sampleSize: 3, x: 1, y: 1 }, { documentId: 'photo', documentName: 'Photo', documentRevision: 1, layerId: 'layer', layerName: 'Layer' }, { id: mark, name: mark, now: 1 })!);
        store.persistPinnedColorSamplers(mine, before); return null;
      },
      has: mark => store.loadPinnedColorSamplers().some(record => record.name === mark),
    };
  } },
  { key: 'gimpshop.reshot.v1:shop', newer: list, open: async () => {
    const m = await import('@/ui/projects/away/reshot'); m.list('shop');
    const file = (mark: string) => ({ path: mark, size: 1, modified: 1 });
    return { save: mark => { m.save('shop', [...m.list('shop'), { ...file(mark), key: m.reshotKey(file(mark)), documentId: 'photo', answer: 'pending' }]); return null; }, has: mark => m.list('shop').some(entry => entry.path === mark) };
  } },
  { key: 'gimpshop.batchExportPresets.v1', newer: list, open: async () => {
    const [m, { DEFAULT_BATCH_EXPORT_SETTINGS }] = await Promise.all([import('@/lib/library/batchExportPresets'), import('@/lib/library/batchExportSettings')]);
    return { save: mark => { const added = m.addBatchExportPreset(m.readBatchExportPresets(), mark, DEFAULT_BATCH_EXPORT_SETTINGS); return added.ok && m.writeBatchExportPresets(added.presets); }, has: mark => m.readBatchExportPresets().some(preset => preset.name === mark) };
  } },
  { key: 'gimpshop.projectTemplates.v1', newer: `{"version":1,"templates":[{"future":"${NEWER_MARK}"}]}`, open: async () => {
    const m = await import('@/ui/projects/home-lazy/projectTemplateStore');
    return { save: mark => m.addProjectTemplate(mark, m.EMPTY_PROJECT_SETUP).ok, has: mark => m.readProjectTemplates().templates.some(template => template.name === mark) };
  } },
  { key: 'gimpshop:customAutomationRecipes', newer: list, open: async () => {
    const [m, { BUILT_IN_AUTOMATION_RECIPES: [recipe] }] = await Promise.all([import('@/lib/automation/recipe/recipeStorage'), import('@/lib/automation/recipe/builtInRecipes')]);
    return {
      save: mark => m.persistCustomAutomationRecipesResult([...m.loadCustomAutomationRecipes(), { ...recipe!, id: mark, name: mark }]).status === 'saved',
      has: mark => m.loadCustomAutomationRecipes().some(entry => entry.id === mark),
    };
  } },
  { key: 'gimpshop:recordedAutomations', newer: list, whole: true, open: async () => {
    const [m, { sampleRecordedAutomation }] = await Promise.all([import('@/lib/automation/recorded/recordedAutomationStorage'), import('@/lib/automation/recorded/recordedAutomationFixtures')]);
    return {
      save: mark => m.saveRecordedAutomation({ ...sampleRecordedAutomation(), id: mark }).status === 'saved',
      has: mark => { const at = m.readRecordedAutomationInventory(); return at.status === 'readable' && at.automations.some(entry => entry.id === mark); },
    };
  } },
  { key: 'gimpshop:export-workspace-presets', newer: list, whole: true, open: async () => {
    const m = await import('@/lib/export/exportPresetInventory');
    return {
      save: mark => m.editExportPresetInventory({ type: 'save', candidate: { name: mark, format: 'jpeg', background: 'white', previewBackdrop: 'transparent', quality: 0.82, sizes: [{ scale: 1, suffix: '-1x' }], scope: 'document' } }).kind === 'saved',
      has: mark => { const at = m.readExportPresetInventory(); return at.kind === 'readable' && at.entries.some(entry => entry.preset.name === mark); },
    };
  } },
  { key: 'gimpshop.projectMethodReview.holds.v1:shop:1', newer: `{"v":1,"jobs":{"${NEWER_MARK}":7}}`, whole: true, open: async () => {
    const m = await import('@/ui/projects/projectMethodReviewHolds');
    return { save: mark => m.setHold(project, 'job', nth(mark), mark, true), has: mark => { const at = m.loadHolds(project, 'job'); return at.ok && at.holds.get(nth(mark)) === mark; } };
  } },
  { key: 'gimpshop.projectMethodReview.asides.v1:shop:1', newer: `{"v":1,"jobs":{"${NEWER_MARK}":7}}`, whole: true, open: async () => {
    const m = await import('@/ui/projects/projectMethodReviewHolds');
    return { save: mark => m.setAsideHold(project, 'job', nth(mark), mark, true), has: mark => { const at = m.loadHoldsWithAsides(project, 'job', () => undefined); return at.ok && at.holds.get(nth(mark)) === mark; } };
  } },
  { key: 'gimpshop.projectMethodFixes.v1:shop:1', newer: under('fixes', 'v'), whole: true, open: async () => {
    const [m, { loadFixes }] = await Promise.all([import('@/ui/projects/projectMethodFixRecords'), import('@/ui/projects/projectMethodFixes')]);
    return {
      save: mark => m.recordFix(project, { jobId: 'job', ordinal: nth(mark), kind: 'left-out', recordedHead: { tileDocumentId: null, revisionAtAdd: 0, versionCount: 0 } }, { id: mark, source: { kind: 'snapshot', tileDocumentId: mark } } as never),
      has: mark => { const at = loadFixes(project); return at.ok && at.fixes.some(fix => fix.documentRefId === mark); },
    };
  } },
  { key: 'gimpshop.projectMethodGroupDecisions:["shop",1]', newer: `{"version":1,"lastDecidedAt":1,"entries":${list}}`, whole: true, open: async () => {
    const decisions = (await import('@/ui/projects/project-methods-lazy/projectMethodGroupDecisions')).createProjectMethodGroupDecisions(project);
    return {
      save: mark => decisions.setGroupDecision({ jobId: 'job', kind: 'original', reason: 'edge-disagreement', rows: [{ ordinal: nth(mark), documentRefId: mark, recordedHead: head }] } as never).ok,
      has: mark => { const at = decisions.load('job'); return at.ok && [...at.records.values()].some(record => record.documentRefId === mark); },
    };
  } },
  { key: 'gimpshop.projectContextNotes.v1:["shop","job"]', newer: `{"version":1,"jobId":"job","updatedAt":1,"notes":${list}}`, whole: true, open: async () => {
    const m = await import('@/lib/automation/project/context/contextNotesStore');
    return {
      save: mark => m.recordContextNote('shop', { jobId: 'job', ordinal: nth(mark), holdReason: 'edge-disagreement', wouldApply: 'none', why: { sentence: mark, evidence: { outcome: 'kept', reason: 'edge-disagreement', photos: 1, runs: 1 } } }, 1),
      has: mark => m.readContextNotes('shop').jobs.some(job => job.notes.some(note => note.why.sentence === mark)),
    };
  } },
  { key: 'gimpshop.photoSceneLog.v1:["shop","look","job"]', newer: `{"version":1,"jobId":"job","updatedAt":1,"entries":${list}}`, whole: true, open: async () => {
    const m = await import('@/lib/automation/project/context/photoSceneLog');
    return {
      save: mark => m.recordReleasedScene('shop', 'look', 'job', { ordinal: nth(mark), scene: { backdrop: 'textured', lighting: 'even' } }, 1),
      has: mark => { const at = m.readReleasedScenes('shop', 'look', 'job'); return at !== null && at !== m.UNREADABLE_SCENE_LOG && at.entries.some(entry => entry.ordinal === nth(mark)); },
    };
  } },
  { key: 'gimpshop.projectMethodReviewLedger.v1:["shop","job"]', newer: under('entries', 'v'), open: async () => {
    const m = await import('@/lib/automation/project/context/reviewLedgerStore');
    return { save: mark => m.recordReviewLedgerEntry('shop', 'job', { ordinal: nth(mark), kind: 'keep-size', holdReason: 'edge-disagreement', at: 1 }), has: mark => m.readReviewLedger('shop', 'job').has(nth(mark)) };
  } },
  { key: 'gimpshop:agentAssignments', newer: `{"version":"agent-assignments-store-v1","assignments":${list}}`, whole: true, open: async () => {
    const m = await import('@/lib/automation/agent/delegation/agentAssignmentStore');
    return {
      save: async mark => (await m.createAgentAssignmentV1({ title: mark, brief: 'Keep the whites neutral.', constraints: [], successChecks: ['Whites read neutral'], scope: { kind: 'active-document' } }, { now: 1_756_300_000_000 })).status === 'stored',
      has: async mark => { const at = await m.listAgentAssignmentsV1(); return at.status === 'ready' && at.assignments.some(entry => entry.title === mark); },
    };
  } },
  { key: 'gimpshop:editor-guard-suppressions-v1', newer: `{"version":2,"${NEWER_MARK}":1}`, whole: true, open: async () => {
    const [m, { EDITOR_GUARD_LINE_CODES_V1: codes }] = await Promise.all([import('@/ui/canvas/editor-coach-lazy/editorGuardSuppressionStore'), import('@/ui/canvas/editor-coach-lazy/editorGuardTypes')]);
    let seen = null as Parameters<typeof m.putAwayEditorGuardCodeV1>[0];
    return {
      save: mark => { seen = m.putAwayEditorGuardCodeV1(seen, codes[nth(mark)]!, 1); return null; },
      has: mark => { const at = m.loadEditorGuardSuppressionsV1(); return at.status === 'ready' && m.editorGuardCodeIsSuppressedV1(at.document, codes[nth(mark)]!, 2); },
    };
  } },
  { key: 'gimpshop:ask-set-keep-batches:v1', newer: list, open: async () => {
    const m = await import('@/ui/automation/agentRun/creative/partner/askSetKeepAllBatch'); m.askSetKeepAllSnapshot();
    return { save: mark => { m.recordAskSetKeepBatch({ actionId: mark, projectId: 'shop', projectCreatedAt: 1, entries: [{ refId: mark, title: mark, keptTileDocumentId: mark, kind: 'handle' }] }); return null; }, has: mark => m.readAskSetKeepBatch(mark) !== null };
  } },
  { key: 'gimpshop.engine.estimates.v1', newer: list, open: async () => {
    const m = await import('@/ui/automation/agentRun/generalImage/generalImageEstimate');
    const worker = (mark: string) => ({ provider: 'fixture', model: mark, imageService: null }) as never;
    return { save: mark => { m.recordEngineEstimate(worker(mark), { taskId: mark, phase: 'ready', startedAt: 1, imageCostMicros: 1, modelReceipts: [] } as never, 60_001); return null; }, has: mark => m.engineEstimate(worker(mark)).minutes === 1 };
  } },
  { key: 'gimpshop.engine.imageReceipts.v1', newer: list, open: async () => {
    const m = await import('@/ui/automation/agentRun/generalImage/generalImageEstimate');
    const service = (mark: string) => ({ provider: 'fixture', model: mark }) as never;
    return { save: mark => { m.recordImageServiceReceipts(service(mark), mark, [{ costStatus: 'actual', chargedMicros: 5 } as never]); return null; }, has: mark => m.typicalImageCostMicros(service(mark)) === 5 };
  } },
  { key: 'gimpshop.projectPins.v1', newer: under('pins'), open: async () => {
    const m = await import('@/lib/library/projectsHomePrefs'); m.readProjectPins();
    return { save: mark => m.setProjectPinned({ id: mark, createdAt: 1 }, true, 1), has: mark => m.readProjectPins().some(pin => pin.projectId === mark) };
  } },
  { key: 'gimpshop.projectExportActivity.v1', newer: under('receipts'), open: async () => {
    const m = await import('@/lib/library/projectExportActivity'); m.readProjectExportActivity();
    return { save: mark => m.recordProjectExportReceipt({ id: mark, projectId: 'shop', projectCreatedAt: 1, at: 1, delivery: 'zip', total: 1, requested: 1, failed: 0, unrequested: 0, outcome: 'completed' }), has: mark => m.readProjectExportActivity().some(receipt => receipt.id === mark) };
  } },
  { key: 'gimpshop.batchExportSeveralPresets.v1', newer: list, open: async () => {
    const m = await import('@/lib/library/batchExportPresets');
    return { save: mark => m.writeRememberedSeveralPresetIds(mark, ['web', 'shop']), has: mark => m.readRememberedSeveralPresetIds(mark).length === 2 };
  } },
  { key: 'gimpshop.projectDeliveryLedger.v1', newer: under('projects'), open: async () => {
    const m = await import('@/lib/library/projectDeliveryLedger');
    const ref = (mark: string) => ({ id: mark, source: { kind: 'snapshot', tileDocumentId: mark } }) as never;
    return { save: mark => m.recordProjectDeliveryHeads({ projectId: mark, projectCreatedAt: 1, receiptId: mark, at: 1, heads: m.captureDeliveryHeads([ref(mark)]), delivered: [mark] }), has: mark => m.readProjectDeliveryHeads(mark, 1) !== null };
  } },
  { key: 'gimpshop.givenEdits', newer: under('given'), open: async () => {
    const m = await import('@/ui/projects/give-edit-lazy/givenEdits');
    return {
      save: mark => { m.rememberGivenEdit({ projectId: mark, createdAt: 1, at: 1, fromPhotoId: mark, photoName: mark, toldUpTo: 1, items: [{ node: { id: mark, type: 'vignette', enabled: true, params: { amount: -0.3, feather: 0.5 } }, label: mark, bound: null, layer: null }] } as never); return null; },
      has: mark => m.givenEditOf({ id: mark, createdAt: 1 }) !== null,
    };
  } },
];
