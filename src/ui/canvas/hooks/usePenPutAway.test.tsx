// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { publishPointMove } from '@/lib/document/canvasPointMoves';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';

import { usePenPutAway } from './usePenPutAway';

describe('a crop moves the source of Clone with the picture', () => {
  it('to where the chosen thing now lies, and back on Undo; the way of an Aligned stroke stays', () => {
    const before = createBlankDocument(400, 300, 'photo'), after = { ...before, width: 200, height: 100 };
    useEditorStore.getState().setDocument(before);
    const cloneAlignedOffsetRef = { current: { x: 30, y: 10 } };
    renderHook(() => { usePenPutAway({
      activeTool: 'clone', cloneAlignedOffsetRef, containerRef: { current: null }, documentId: before.id,
      interactionRef: { current: null }, setInteraction: vi.fn(), showToast: vi.fn(),
    }); });
    const { history } = useEditorStore.getState(), crop: Command = { label: 'Crop', do: () => undefined, undo: () => undefined };
    const sourceNow = () => useEditorStore.getState().cloneSource?.point;
    act(() => {
      useEditorStore.getState().setCloneSource({ documentId: before.id, point: { x: 120, y: 70 } });
      publishPointMove({
        expectedDocument: before, outputSize: { w: 200, h: 100 }, mapPoint: ({ x, y }) => ({ x: x - 50, y: y - 20 }), operation: { kind: 'rotate-180' }, resourceEntries: [],
        selectionOperation: { kind: 'rotate-180' }, moveSavedSelections: records => [...records],
      }, () => { useEditorStore.setState({ document: after, history: { ...history, undoStack: [crop], redoStack: [] } }); });
    });
    expect(sourceNow()).toEqual({ x: 70, y: 50 });
    expect(cloneAlignedOffsetRef.current).toEqual({ x: 30, y: 10 });
    act(() => { useEditorStore.setState({ document: before, history: { ...history, undoStack: [], redoStack: [crop] } }); });
    expect(sourceNow()).toEqual({ x: 120, y: 70 });
  });
});
