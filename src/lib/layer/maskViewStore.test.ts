import { beforeEach, expect, it } from 'vitest';
import { useMaskViewStore } from './maskViewStore';
import { useEditorStore } from '@/state/editorStore';

beforeEach(() => useMaskViewStore.setState({ documentId: null, layerId: null, mode: null }));
it('toggles inspection modes without changing the document or History', () => {
  const before = useEditorStore.getState();
  useMaskViewStore.getState().toggle('doc', 'layer', 'alone');
  expect(useMaskViewStore.getState().mode).toBe('alone');
  useMaskViewStore.getState().toggle('doc', 'layer', 'overlay');
  expect(useMaskViewStore.getState().mode).toBe('overlay');
  useMaskViewStore.getState().toggle('doc', 'layer', 'overlay');
  expect(useMaskViewStore.getState().mode).toBeNull();
  useMaskViewStore.getState().toggle('other-doc', 'layer', 'alone');
  expect(useMaskViewStore.getState()).toMatchObject({ documentId: 'other-doc', layerId: 'layer', mode: 'alone' });
  useMaskViewStore.getState().clear();
  expect(useMaskViewStore.getState().mode).toBeNull();
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);
});
