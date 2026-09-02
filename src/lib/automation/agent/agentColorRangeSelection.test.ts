import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { computeAgentColorRangeSelectionV1, parseAgentColorRangeSelectionV1 } from './agentColorRangeSelection';
import { executeAgentManageSelectionV1 } from './selection/agentSelectionExecution';

beforeEach(() => useEditorStore.getState().setDocument(null));

describe('Agent Color Range selection', () => {
  const valid = { reference: 'foreground', threshold: 12 };

  it('accepts only the closed human-source DTO and defaults non-authority fields', () => {
    expect(parseAgentColorRangeSelectionV1(valid)).toMatchObject({ reference: 'foreground', threshold: 12, feather: 0, criterion: 'composite', combine: 'replace' });
    for (const value of [
      { ...valid, rgb: [1, 2, 3] }, { ...valid, hex: '#123456' }, { ...valid, x: 1 }, { ...valid, coordinate: { x: 1, y: 2 } },
      { ...valid, threshold: -1 }, { ...valid, threshold: 256 }, { ...valid, feather: -1 }, { ...valid, feather: 257 },
    ]) expect(parseAgentColorRangeSelectionV1(value)).toBeNull();
  });

  it('rejects polluted, inherited, and accessor-backed input before calculation', () => {
    const polluted = Object.create({ reference: 'foreground', threshold: 2 });
    const getter: Record<string, unknown> = { reference: 'foreground' };
    Object.defineProperty(getter, 'threshold', { enumerable: true, get: () => 3 });
    expect(parseAgentColorRangeSelectionV1(polluted)).toBeNull();
    expect(parseAgentColorRangeSelectionV1(getter)).toBeNull();
  });

  it('uses the human colour locally and returns a selection rather than pixel bytes', () => {
    const request = parseAgentColorRangeSelectionV1({ reference: 'foreground', threshold: 0 })!;
    const result = computeAgentColorRangeSelectionV1({ width: 2, height: 1, data: Uint8Array.of(255, 0, 0, 255, 0, 0, 255, 255) }, request, '#ff0000');
    expect(result.width).toBe(2);
    expect(result.height).toBe(1);
    expect(result.bounds).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(Object.keys(result)).not.toContain('pixels');
    expect(JSON.stringify(result)).not.toContain('data:image');
  });

  it('rejects an absent last-picked source before the Canvas port is invoked', async () => {
    const document = createDocument({ id: 'private', name: 'Private', width: 2, height: 1 });
    useEditorStore.getState().setDocument(document);
    const compute = vi.fn();
    await expect(executeAgentManageSelectionV1({ documentId: document.id, revision: document.revision }, { operation: 'color-range', reference: 'last-picked', threshold: 0 }, { expectedDocument: document, computeColorRangeSelection: compute })).resolves.toEqual({ code: 'color-range-unavailable' });
    expect(compute).not.toHaveBeenCalled();
  });

  it('refuses a selection when the document revision changes during local readback', async () => {
    const document = createDocument({ id: 'private', name: 'Private', width: 2, height: 1 });
    useEditorStore.getState().setDocument(document);
    const compute = vi.fn(async () => { useEditorStore.setState({ document: { ...document, revision: document.revision + 1 } }); return computeAgentColorRangeSelectionV1({ width: 2, height: 1, data: Uint8Array.of(0, 0, 0, 255, 0, 0, 0, 255) }, parseAgentColorRangeSelectionV1({ reference: 'foreground', threshold: 0 })!, '#000000'); });
    await expect(executeAgentManageSelectionV1({ documentId: document.id, revision: document.revision }, { operation: 'color-range', reference: 'foreground', threshold: 0 }, { expectedDocument: document, computeColorRangeSelection: compute })).resolves.toEqual({ code: 'color-range-unavailable' });
  });
});
