import { beforeEach, expect, it } from 'vitest';
import { createAdjustmentNode } from '@/engine/ops/registry';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useAdjustmentClipboardStore } from '@/state/adjustmentClipboardStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { offerEditToOthers } from './pasteAdjustments';
import { runPasteByNumber } from './pasteAdjustmentsByNumber';

const size = { width: 40, height: 30 };
const photo = (name: string, light = false) => createDocument({ ...size, name, layers: [{ ...createRasterLayer({ ...size, id: `${name}-photo`, name }),
  effects: light ? [{ ...createAdjustmentNode('brightness-contrast'), params: { ...createAdjustmentNode('brightness-contrast').params, brightness: 0.4 } }] : [] }], activeLayerId: `${name}-photo` });
const tabs = () => useDocumentTabsStore.getState().tabs;
const effects = (at: number) => tabs()[at]!.session!.document!.layers[0]!.effects.map(({ params, type }) => [type, params.brightness]);

beforeEach(() => {
  const open = [photo('first', true), photo('second'), photo('third')];
  for (const document of open) useEditorStore.getState().setDocument(document);
  const { history } = useEditorStore.getState();
  useDocumentTabsStore.getState().publish(open.map((document): DocumentTabSession => ({
    id: document.name, title: document.name, session: { ...useEditorStore.getState(), document, history },
  } as unknown as DocumentTabSession)), 'third');
});

it('gives the adjustments of one open photo to others, says so for each, and leaves the clipboard alone', async () => {
  expect(await runPasteByNumber({ from: 1, to: 'all' }, null)).toMatchObject({ status: 'applied', sideEffect: 'other-photos', photos: [{ number: 2, name: 'second', result: 'done' }, { number: 3, result: 'done' }] });
  expect(effects(1)).toEqual([['brightness-contrast', 0.4]]);
  expect(useEditorStore.getState().document!.layers[0]!.effects).toHaveLength(1);
  expect(useAdjustmentClipboardStore.getState().copied).toBeNull();
  // Again: they have them already, and nothing is doubled.
  expect(await runPasteByNumber({ from: 1, to: '2' }, null)).toMatchObject({ status: 'no-op', reason: 'second: Already has these adjustments' });
  expect(effects(1)).toHaveLength(1);
});

it.each([[{ from: 9, to: 'all' }, 'no open photo 9'], [{ from: 1, to: '2;3' }, 'with commas'], [{ from: 2, to: 'all' }, 'no adjustments'], [{ from: 1, to: '1' }, 'other photos']])('refuses %o in words', async (values, words) => {
  expect(await runPasteByNumber(values, null)).toMatchObject({ status: 'no-op', reason: expect.stringContaining(words) });
});

it('offers the adjustments made by hand to the other open photos, and says when there are none', () => {
  const [first, second] = tabs().map(({ session }) => session!.document!);
  expect(offerEditToOthers(second!)).toBe(false);
  expect(useAdjustmentClipboardStore.getState()).toMatchObject({ copied: null, request: null });
  expect(offerEditToOthers(first!)).toBe(true);
  expect(useAdjustmentClipboardStore.getState()).toMatchObject({ copied: { documentId: first!.id }, request: { into: 'others' } });
});
