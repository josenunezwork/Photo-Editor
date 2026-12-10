// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import {
  rebindAskMarkedAreaAfterKeep,
  resetAskAreaState,
  setAskAreaToolMode,
  setAskMarkedArea,
} from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { useEditorStore } from '@/state/editorStore';
import { useAskAreaHint } from './askAreaHint';

const photo = (revision: number, width: number, height: number) => ({ id: 'photo', revision, width, height, selection: null });

afterEach(() => {
  resetAskAreaState();
  useAgentWorkspaceStore.setState({ open: false });
});
beforeEach(() => resetAskAreaState());

describe('useAskAreaHint with a size-cleared record', () => {
  it('reports no mark after a size-changing Keep and a later return to the old size', async () => {
    const mask = new Float32Array(16 * 8);
    mask.fill(1, 0, 40);
    setAskMarkedArea({ documentId: 'photo', revision: 4, width: 16, height: 8 }, mask);
    rebindAskMarkedAreaAfterKeep(photo(4, 16, 8), photo(5, 12, 8));
    const doc = { ...useEditorStore.getState().document, ...photo(6, 16, 8) } as never;
    useEditorStore.setState({ document: doc });
    useAgentWorkspaceStore.setState({ open: true });
    const { result } = renderHook(() => useAskAreaHint());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
      setAskAreaToolMode('brush');
    });
    expect(result.current.askAreaToolMode).toBe('brush');
    expect(result.current.askAreaHasMark).toBe(false);
  });
});
