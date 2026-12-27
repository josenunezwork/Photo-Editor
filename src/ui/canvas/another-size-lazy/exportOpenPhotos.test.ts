// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { assignDocumentTabLabels, stripDocumentTabExtension } from '@/lib/document/documentTabLabels';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { forgetExportedNames, rememberExportedName } from '@/lib/export/exportedNames';
import { lastExportOf, loadLastExportPreset, ofSizes, QUICK_EXPORT_PRESETS, saveLastExportPreset } from '@/lib/export/quickPresets';
import * as fullResolution from '@/lib/image/fullResolution';
import { SEARCH_ONLY_PHRASES } from '@/lib/command/searchWords';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import * as CanvasActionsContext from '@/ui/canvas/CanvasActionsContext';
import type { CanvasActions, InteractiveExportRequest } from '@/ui/canvas/CanvasActionsContext';
import { repeatLastExport } from '@/ui/dialogs/quickExport';

import { exportOpenPhotos, openPhotos, type OpenPhotosExportRequest } from './exportSizes';

const initialEditor = useEditorStore.getState();
const initialTabs = useDocumentTabsStore.getState();

function publishCanvasActions(actions: CanvasActions | null) {
  vi.spyOn(CanvasActionsContext, 'peekPublishedCanvasActions').mockReturnValue(actions);
}

function makeDoc(name: string, width: number, height: number, hidden = false) {
  const doc = { ...createBlankDocument(width, height), name };
  return hidden ? { ...doc, layers: doc.layers.map((layer) => ({ ...layer, visible: false })) } : doc;
}

function setupOpenTabs(docs: ReturnType<typeof makeDoc>[], activeIndex = 0) {
  const sessions = docs.map((doc, index) => {
    useEditorStore.getState().setDocument(doc);
    return {
      tabId: `tab-${index}`,
      doc,
      session: useEditorStore.getState().captureDocumentSession(),
    };
  });
  const tabs = assignDocumentTabLabels(sessions.map(({ tabId, doc, session }) => ({
    ...createEmptyDocumentTab(tabId),
    kind: 'document' as const,
    title: doc.name,
    dirty: false,
    session,
  })));
  const active = sessions[activeIndex]!;
  useEditorStore.getState().restoreDocumentSession(active.session);
  useDocumentTabsStore.getState().publish(tabs, active.tabId);
  return { sessions, tabs };
}

function requestFrom(
  tabId: string,
  doc: ReturnType<typeof makeDoc>,
  preset: OpenPhotosExportRequest['preset'],
  authored?: OpenPhotosExportRequest['authored'],
): OpenPhotosExportRequest {
  return {
    frontTabId: tabId,
    frontDocumentId: doc.id,
    frontReplacementEpoch: useEditorStore.getState().documentReplacementEpoch,
    preset,
    ...(authored ? { authored } : {}),
  };
}

afterEach(() => {
  publishCanvasActions(null);
  ofSizes.exports = null;
  forgetExportedNames();
  localStorage.clear();
  useEditorStore.setState(initialEditor);
  useDocumentTabsStore.setState(initialTabs);
  vi.restoreAllMocks();
});

describe('exportOpenPhotos', () => {
  it('applies window settings over prior per-photo presets, preserves other photos and linked-size presets, keeps typed name and authorship on front only, and never stores withSizes', async () => {
    const front = makeDoc('holiday', 6000, 4000);
    const sameName = makeDoc('holiday', 1200, 800);
    const linked = makeDoc('poster', 3000, 2000);
    const { sessions } = setupOpenTabs([front, sameName, linked], 0);

    // Other photos were previously exported as PNG with withSizes: true, plus a linked-size store hook.
    const pngPreset = QUICK_EXPORT_PRESETS.find((p) => p.id === 'png')!;
    saveLastExportPreset({ ...pngPreset, withSizes: true }, undefined, sameName.id);
    saveLastExportPreset({ ...pngPreset, withSizes: true }, undefined, linked.id);
    const writeSize = vi.fn();
    const sendAllSizes = vi.fn(() => Promise.resolve(true));
    ofSizes.exports = { read: () => undefined, write: writeSize, sendAll: sendAllSizes, Button: () => null };

    const webRequest = requestFrom(
      sessions[0]!.tabId,
      front,
      { ...QUICK_EXPORT_PRESETS.find((p) => p.id === 'web')!, fileName: 'cover-shot.jpg', sourceName: front.name },
      { author: 'Alice', copyright: '© Alice' },
    );

    const exported: Array<{ docId: string; fileName: string; request: InteractiveExportRequest }> = [];
    const toasts: Array<{ message: string; tone: string }> = [];

    const actions = {
      showToast: (message: string, tone = 'info') => { toasts.push({ message, tone }); },
      switchDocumentTab: async (tabId: string) => {
        const target = sessions.find((s) => s.tabId === tabId)!;
        useEditorStore.getState().restoreDocumentSession(target.session);
        useDocumentTabsStore.setState({ activeTabId: tabId });
      },
      exportCompositeWithMetadata: async (request: InteractiveExportRequest) => {
        const doc = useEditorStore.getState().document!;
        const scale = request.scale ?? 1;
        const w = Math.max(1, Math.round(doc.width * scale));
        const h = Math.max(1, Math.round(doc.height * scale));
        const fileName = request.fileName ?? `${doc.name}.jpg`;
        rememberExportedName(fileName, `${w}x${h}`);
        exported.push({ docId: doc.id, fileName, request });
        return { status: 'download-requested' as const, fileName, byteSize: 1000 };
      },
    } as unknown as CanvasActions;
    publishCanvasActions(actions);

    await expect(exportOpenPhotos(webRequest)).resolves.toBe(true);

    // All three photos exported in JPEG (window setting won over PNG), front photo went last and is back in front.
    expect(exported.map((e) => e.docId)).toEqual([sameName.id, linked.id, front.id]);
    expect(useDocumentTabsStore.getState().activeTabId).toBe(sessions[0]!.tabId);
    expect(exported.every((e) => e.request.format === 'jpeg' && e.request.quality === 0.82)).toBe(true);

    // 6000x4000 scaled to 2048 long edge; 1200x800 stayed at scale 1 (not enlarged).
    const byId = new Map(exported.map((e) => [e.docId, e]));
    expect(byId.get(front.id)!.request.scale).toBeCloseTo(2048 / 6000, 6);
    expect(byId.get(sameName.id)!.request.scale).toBe(1);
    expect(byId.get(linked.id)!.request.scale).toBeCloseTo(2048 / 3000, 6);

    // Typed fileName and author applied ONLY to the front photo; others used their own name and no author.
    expect(byId.get(front.id)!.fileName).toBe('cover-shot.jpg');
    expect(byId.get(front.id)!.request.metadata).toEqual({ author: 'Alice', copyright: '© Alice' });
    expect(byId.get(sameName.id)!.fileName).toBe('holiday.jpg');
    expect(byId.get(sameName.id)!.request.metadata).toBeUndefined();
    expect(byId.get(linked.id)!.fileName).toBe('poster.jpg');
    expect(byId.get(linked.id)!.request.metadata).toBeUndefined();

    // Linked-size presets and other photos' own lastExportOf were NEVER overwritten!
    expect(writeSize).not.toHaveBeenCalled();
    expect(lastExportOf(sameName.id)?.format).toBe('png');
    expect(lastExportOf(linked.id)?.format).toBe('png');

    // Completion notice says "3 photos exported".
    expect(toasts.at(-1)).toEqual({ message: '3 photos exported', tone: 'success' });

    // withSizes was NEVER stored on front photo, so Quick Export sends only 1 file and never calls ofSizes.exports.sendAll.
    expect(loadLastExportPreset(front.id)?.withSizes).toBeUndefined();
    exported.length = 0;
    await repeatLastExport(actions, () => undefined);
    expect(sendAllSizes).not.toHaveBeenCalled();
    expect(exported).toHaveLength(1);
    expect(exported[0]!.docId).toBe(front.id);
    expect(exported[0]!.request.metadata).toEqual({ author: 'Alice', copyright: '© Alice' });
  });

  it('works even when localStorage fails, passes per-photo fitQualityToLimit with wantedQuality, and remembers fittedQuality on front', async () => {
    const front = makeDoc('detailed', 4000, 3000);
    const simple = makeDoc('simple', 1200, 800);
    const { sessions } = setupOpenTabs([front, simple], 0);

    const req = requestFrom(sessions[0]!.tabId, front, {
      ...QUICK_EXPORT_PRESETS.find((p) => p.id === 'web')!,
      quality: 0.35,
      wantedQuality: 0.82,
      maxBytes: 150_000,
      sourceName: front.name,
    });

    const seen: InteractiveExportRequest[] = [];
    const actions = {
      showToast: () => undefined,
      switchDocumentTab: async (tabId: string) => {
        const target = sessions.find((s) => s.tabId === tabId)!;
        useEditorStore.getState().restoreDocumentSession(target.session);
        useDocumentTabsStore.setState({ activeTabId: tabId });
      },
      exportCompositeWithMetadata: async (request: InteractiveExportRequest) => {
        const doc = useEditorStore.getState().document!;
        seen.push(request);
        const fittedQuality = doc.id === front.id ? 0.44 : undefined;
        return { status: 'download-requested' as const, fileName: `${doc.name}.jpg`, byteSize: 120_000, ...(fittedQuality ? { fittedQuality } : {}) };
      },
    } as unknown as CanvasActions;
    publishCanvasActions(actions);

    // Simulate QuotaExceededError on localStorage writes: run still uses exact in-memory settings!
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError');
    });
    await expect(exportOpenPhotos(req)).resolves.toBe(true);
    expect(seen).toHaveLength(2);
    expect(seen.every((r) => r.maxBytes === 150_000 && r.fitQualityToLimit === true && r.quality === 0.82)).toBe(true);

    // With storage working, front photo's fittedQuality is persisted as Last used.
    setItemSpy.mockRestore();
    await expect(exportOpenPhotos(req)).resolves.toBe(true);
    expect(loadLastExportPreset(front.id)).toMatchObject({ quality: 0.44, wantedQuality: 0.82, maxBytes: 150_000 });
  });

  it('preserves front photo settings across a tab switch before start, respects cancel during full-res upgrade, and keeps Last used on front photo', async () => {
    const front = makeDoc('holiday.jpg', 2000, 1500);
    const second = makeDoc('holiday.jpg', 2000, 1500);
    const third = makeDoc('mountain.jpg', 2000, 1500);
    const { sessions } = setupOpenTabs([front, second, third], 0);

    // Duplicate tab titles strip extensions consistently while keeping (2).
    expect(stripDocumentTabExtension('holiday.jpg')).toBe('holiday');
    expect(stripDocumentTabExtension('holiday.jpg (2)')).toBe('holiday (2)');
    expect(openPhotos().map((p) => p.title)).toEqual(['holiday', 'holiday (2)', 'mountain']);

    const req = requestFrom(
      sessions[0]!.tabId,
      front,
      { ...QUICK_EXPORT_PRESETS.find((p) => p.id === 'web')!, fileName: 'hero.jpg', sourceName: front.name },
      { author: 'Alice' },
    );

    // User switches to tab-1 during lazy chunk load before exportOpenPhotos runs.
    useEditorStore.getState().restoreDocumentSession(sessions[1]!.session);
    useDocumentTabsStore.setState({ activeTabId: sessions[1]!.tabId });

    const exported: Array<{ docId: string; fileName: string; author?: string }> = [];
    const actions = {
      showToast: () => undefined,
      switchDocumentTab: async (tabId: string) => {
        const target = sessions.find((s) => s.tabId === tabId)!;
        useEditorStore.getState().restoreDocumentSession(target.session);
        useDocumentTabsStore.setState({ activeTabId: tabId });
      },
      exportCompositeWithMetadata: async (request: InteractiveExportRequest) => {
        const doc = useEditorStore.getState().document!;
        const fileName = request.fileName ?? `${doc.name}.jpg`;
        rememberExportedName(fileName, `${doc.width}x${doc.height}`);
        exported.push({ docId: doc.id, fileName, author: request.metadata?.author });
        return { status: 'download-requested' as const, fileName, byteSize: 500 };
      },
    } as unknown as CanvasActions;
    publishCanvasActions(actions);

    await exportOpenPhotos(req);
    // Front photo still got its custom fileName & author, went last, and was restored to front.
    expect(exported.at(-1)).toEqual({ docId: front.id, fileName: 'hero.jpg', author: 'Alice' });
    expect(exported.slice(0, 2).every((e) => e.author === undefined)).toBe(true);
    expect(useDocumentTabsStore.getState().activeTabId).toBe(sessions[0]!.tabId);

    // Cancel while awaiting full-resolution upgrade stops before exporting that tab and never clobbers Last used with intermediate tab.
    let cancelAction: (() => void) | undefined;
    let calls = 0;
    const upgradeSpy = vi.spyOn(fullResolution, 'awaitPendingFullResolutionUpgrade').mockImplementation(async () => {
      calls += 1;
      if (calls === 2) cancelAction?.();
    });
    const toasts: Array<{ message: string; tone: string }> = [];
    exported.length = 0;
    publishCanvasActions({
      ...actions,
      showToast: (message: string, tone = 'info', action?: { run: () => void }) => {
        toasts.push({ message, tone });
        if (action) cancelAction = action.run;
      },
    });
    await exportOpenPhotos(req);
    upgradeSpy.mockRestore();
    expect(exported).toHaveLength(1);
    expect(toasts.at(-1)).toEqual({ message: 'Stopped after 1 photo', tone: 'info' });
    expect(loadLastExportPreset()?.sourceName).toBe(front.name);
    expect(useDocumentTabsStore.getState().activeTabId).toBe(sessions[0]!.tabId);
  });

  it('distinguishes partial multi-file delivery from completely unexported photos and skips all-hidden photos', async () => {
    const first = makeDoc('one', 1600, 1200);
    const hidden = makeDoc('all-hidden', 1600, 1200, true);
    const partialDoc = makeDoc('beach-dog', 1600, 1200);
    const { sessions } = setupOpenTabs([first, hidden, partialDoc], 0);
    const multiPreset = {
      ...QUICK_EXPORT_PRESETS.find((p) => p.id === 'web')!,
      sourceName: first.name,
      files: [
        { format: 'jpeg' as const, quality: 0.82, background: 'white' as const, size: { kind: 'long-edge' as const, pixels: 2048 }, suffix: '' },
        { format: 'webp' as const, quality: 0.82, background: 'white' as const, size: { kind: 'long-edge' as const, pixels: 2048 }, suffix: '' },
      ],
    };

    const toasts: Array<{ message: string; tone: string }> = [];
    const actions = {
      showToast: (message: string, tone = 'info') => { toasts.push({ message, tone }); },
      switchDocumentTab: async (tabId: string) => {
        const target = sessions.find((s) => s.tabId === tabId)!;
        useEditorStore.getState().restoreDocumentSession(target.session);
        useDocumentTabsStore.setState({ activeTabId: tabId });
      },
      exportCompositeWithMetadata: async (request: InteractiveExportRequest) => {
        const doc = useEditorStore.getState().document!;
        if (doc.id === partialDoc.id && request.format === 'webp') {
          return { status: 'not-requested' as const, fileName: `${doc.name}.webp`, reason: 'This file is 220 KB, over the 150 KB limit.' };
        }
        return { status: 'download-requested' as const, fileName: request.fileName ?? `${doc.name}.${request.format}`, byteSize: 500 };
      },
    } as unknown as CanvasActions;
    publishCanvasActions(actions);

    await exportOpenPhotos(requestFrom(sessions[0]!.tabId, first, multiPreset));
    expect(toasts.at(-1)).toEqual({
      message: '1 photo exported. Only some files exported: beach-dog. Not exported: all-hidden',
      tone: 'error',
    });
  });

  it('routes export-all search phrases to Export Image first', () => {
    for (const phrase of ['export all', 'export all open photos', 'export all photos', 'export open photos', 'export every photo', 'save all as jpeg', 'save all as jpg']) {
      const targets = SEARCH_ONLY_PHRASES[phrase];
      expect(Array.isArray(targets) ? targets[0] : targets, phrase).toBe('File > Export Image');
    }
  });
});
