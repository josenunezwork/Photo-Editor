import { describe, expect, it } from 'vitest';

import type { ReadbackPixels } from '@/engine/Compositor';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { createBlankDocument } from '@/model/Document';
import { ALL_CHANNELS_TARGETED } from '@/model/EditorValueTypes';
import type { EditorDocumentSession } from '@/state/editorStore';
import { createHistoryState, type Command } from '@/state/history';

import {
  assertSnapshotResourcePixels,
  recoveryRgbaToMask,
  resourceCheckpointSignature,
  snapshotRgbaToMask,
} from './snapshotEncode';

function command(label: string): Command {
  return { label, do: () => {}, undo: () => {} };
}

function documentTab(id: string): DocumentTabSession {
  const document = { ...createBlankDocument(2, 2, id), revision: 7 };
  const session: EditorDocumentSession = {
    document,
    dirty: true,
    savedProjectName: null,
    viewport: { zoom: 1, panX: 0, panY: 0 },
    activeLayerId: document.activeLayerId,
    selectedLayerIds: document.activeLayerId ? [document.activeLayerId] : [],
    history: createHistoryState(),
    layerThumbnails: {},
    pendingInitialFit: false,
    opacityDraft: null,
    effectDraft: null,
    selectedEffectId: null,
    activeEditTarget: null,
    quickMaskActive: false,
    channelTarget: ALL_CHANNELS_TARGETED,
    lastPickedColor: null,
    lastPickedColorContext: null,
    compareEffectsEnabled: false,
    compareEffectsSplit: 0.5,
    compareEffectsPeek: false,
    effectSoloTarget: null,
    documentStartContext: null,
  };

  return {
    ...createEmptyDocumentTab(id),
    title: id,
    kind: 'document',
    dirty: true,
    session,
  };
}

describe('resourceCheckpointSignature', () => {
  it('uses a stable empty sentinel and preserves tab order', () => {
    const first = createEmptyDocumentTab('first');
    const second = createEmptyDocumentTab('second');

    expect(resourceCheckpointSignature([])).toBe('');
    expect(resourceCheckpointSignature([first, second])).toBe('first:empty|second:empty');
    expect(resourceCheckpointSignature([second, first])).toBe('second:empty|first:empty');
  });

  it('is stable while the exact document and history resources are unchanged', () => {
    const tab = documentTab('stable');
    const first = resourceCheckpointSignature([tab]);
    const parts = first.split(':');

    expect(resourceCheckpointSignature([tab])).toBe(first);
    expect(parts).toHaveLength(7);
    expect(parts[0]).toBe('stable');
    expect(parts[2]).toBe('7');
    expect(parts.slice(4)).toEqual(['0', '0', '0']);
    expect(Number(parts[1])).toBeGreaterThan(0);
    expect(Number(parts[3])).toBeGreaterThan(0);
  });

  it('invalidates each revision, timeline, memory, identity, and tab-id input independently', () => {
    const tab = documentTab('tracked');
    const session = tab.session;
    expect(session?.document).not.toBeNull();
    if (!session?.document) return;
    const document = session.document;
    const history = session.history;
    const baseline = resourceCheckpointSignature([tab]);

    document.revision += 1;
    expect(resourceCheckpointSignature([tab])).not.toBe(baseline);
    document.revision -= 1;

    history.undoStack.push(command('undo'));
    expect(resourceCheckpointSignature([tab])).not.toBe(baseline);
    history.undoStack.pop();

    history.redoStack.push(command('redo'));
    expect(resourceCheckpointSignature([tab])).not.toBe(baseline);
    history.redoStack.pop();

    history.estimatedMemoryBytes = 2048;
    expect(resourceCheckpointSignature([tab])).not.toBe(baseline);
    history.estimatedMemoryBytes = 0;

    const newDocumentIdentity: DocumentTabSession = {
      ...tab,
      session: { ...session, document: { ...document } },
    };
    expect(resourceCheckpointSignature([newDocumentIdentity])).not.toBe(baseline);

    const newHistoryIdentity: DocumentTabSession = {
      ...tab,
      session: {
        ...session,
        history: { ...history, undoStack: [...history.undoStack], redoStack: [...history.redoStack] },
      },
    };
    expect(resourceCheckpointSignature([newHistoryIdentity])).not.toBe(baseline);
    expect(resourceCheckpointSignature([{ ...tab, id: 'renamed' }])).not.toBe(baseline);

    expect(resourceCheckpointSignature([tab])).toBe(baseline);
  });
});

describe('snapshot mask decoding', () => {
  it('decodes only the red channel as normalized coverage for recovery and snapshots', () => {
    const rgba = new Uint8Array([
      0, 255, 17, 200,
      128, 0, 250, 1,
      255, 32, 64, 0,
    ]);

    const recovery = recoveryRgbaToMask(rgba, 3, 1);
    expect(recovery[0]).toBe(0);
    expect(recovery[1]).toBeCloseTo(128 / 255, 7);
    expect(recovery[2]).toBe(1);

    const snapshot = snapshotRgbaToMask(rgba, 3, 1);
    expect([...snapshot]).toEqual([...recovery]);
    expect(snapshot).not.toBe(recovery);
  });

  it('rejects any RGBA byte length that does not exactly match the declared dimensions', () => {
    expect(() => recoveryRgbaToMask(new Uint8Array(7), 2, 1)).toThrow(
      'A recovery mask tile set has an invalid byte length.',
    );
    expect(() => recoveryRgbaToMask(new Uint8Array(9), 2, 1)).toThrow(
      'A recovery mask tile set has an invalid byte length.',
    );
    expect(() => snapshotRgbaToMask(new Uint8Array(4), 1, 2)).toThrow(
      'A recovery mask tile set has an invalid byte length.',
    );
  });
});

describe('assertSnapshotResourcePixels', () => {
  it('accepts an exact resource and rejects width, height, or byte-count drift with the resource label', () => {
    const exact: ReadbackPixels = { width: 2, height: 1, data: new Uint8Array(8) };
    assertSnapshotResourcePixels(exact, 2, 1, 'layer “Portrait”');

    expect(() => assertSnapshotResourcePixels(exact, 3, 1, 'layer “Portrait”')).toThrow(
      'Library snapshot layer “Portrait” dimensions do not match its document metadata.',
    );
    expect(() => assertSnapshotResourcePixels(exact, 2, 2, 'layer “Portrait”')).toThrow(
      'Library snapshot layer “Portrait” dimensions do not match its document metadata.',
    );

    const wrongBytes: ReadbackPixels = { width: 2, height: 1, data: new Uint8Array(7) };
    expect(() => assertSnapshotResourcePixels(wrongBytes, 2, 1, 'mask “Portrait”')).toThrow(
      'Library snapshot mask “Portrait” dimensions do not match its document metadata.',
    );
  });
});
