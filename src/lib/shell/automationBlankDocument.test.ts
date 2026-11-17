import { describe, expect, it, vi } from 'vitest';
import { useEditorStore } from '@/state/editorStore';
import { createAutomationBlankDocument } from './automationBlankDocument';

describe('automation blank document first use', () => {
  it('waits for preparation and retries a failed fetch before publishing', async () => {
    useEditorStore.getState().setDocument(null);
    const prepare = vi.fn().mockRejectedValueOnce(new Error('fetch failed'));
    await expect(createAutomationBlankDocument({ width: 8, height: 8 }, prepare)).rejects.toThrow('fetch failed');
    expect(useEditorStore.getState().document).toBeNull();
    let release!: () => void;
    prepare.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const pending = createAutomationBlankDocument({ width: 8, height: 8, name: 'Ready' }, prepare);
    expect(useEditorStore.getState().document).toBeNull();
    release();
    await pending;
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(useEditorStore.getState().document?.name).toBe('Ready');
    useEditorStore.getState().setDocument(null);
  });
});
