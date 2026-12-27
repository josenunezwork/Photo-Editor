import { afterEach, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { historyStepIndices } from '@/ui/dialogs/historyStates';

import { historyCommandDocumentSnapshots, useEditorStore } from './editorStore';

const state = () => useEditorStore.getState();
const effectsOf = (at: 'before' | 'after') => state().history.undoStack.map((command) => (
  historyCommandDocumentSnapshots(command)?.[at].layers[0]!.effects.map((node) => node.type)));

afterEach(() => state().setDocument(null));

it('every adjustment a person adds is a step the before and after film can show, also after Undo and Redo', () => {
  state().setDocument(createDocument({ name: 'Photo', width: 8, height: 8, layers: [createRasterLayer({ name: 'Photo', width: 8, height: 8 })] }));
  state().addEffectToActiveLayer('sepia');
  state().addEffectToActiveLayer('vignette');
  const before = [[], ['sepia']], after = [['sepia'], ['sepia', 'vignette']];
  expect([effectsOf('before'), effectsOf('after')]).toEqual([before, after]);
  expect(historyStepIndices(state().history.undoStack)).toEqual([0]);
  state().undo(); state().undo(); state().redo(); state().redo();
  expect([effectsOf('before'), effectsOf('after')]).toEqual([before, after]);
});
