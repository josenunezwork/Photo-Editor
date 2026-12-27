// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { markAskPhotoKeepTakenOff, readAskPhotoEditMemory, recordAskPhotoKeep } from '@/lib/library/askPhotoEditMemory';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { askEarlierKeepNodes, askEarlierKeepUndoTarget, askKeepBakesPixels, askPhotoKeepMemory, readAskEarlierKeep, recordAskKeepCommand } from './askDocumentConversations';
import type { Command } from '@/state/history';

const KEY = 'photo-key';
beforeEach(() => { localStorage.clear(); });

const node = (id: string, temperature: number): AdjustmentNode => ({ id, type: 'color-temperature', params: { temperature, tint: 0 }, enabled: true });
function photo(effects: readonly AdjustmentNode[]): Document {
  const base = createRasterLayer({ id: 'base', name: 'Photo', width: 40, height: 30 });
  return createDocument({ id: 'doc', name: 'Photo', width: 40, height: 30, layers: [{ ...base, effects: [...effects] }] });
}
const graph = (temperaturePermille: number, extra: CreativeAssignmentGraphV1['operations'] = []): CreativeAssignmentGraphV1 => ({
  version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
  operations: [{ instanceId: 'owned-1-0', kind: 'temperature', scope: { kind: 'whole-photo' }, temperaturePermille, tintPermille: 0 }, ...extra],
});
function keep(visit: string, kept: CreativeAssignmentGraphV1, before: Document, after: Document) {
  const memory = askPhotoKeepMemory({ visit, graph: kept, wordings: ['Make it warmer', 'Make it warmer'], before, after, storageKey: KEY });
  if (memory) recordAskPhotoKeep(KEY, memory);
  return memory;
}

describe('Ask edit memory for a saved photo', () => {
  it('records the kept amounts and only the nodes the Keep wrote', () => {
    const memory = keep('visit-1', graph(480), photo([node('manual', 0.1)]), photo([node('manual', 0.1), node('ask-1', 0.24)]));
    expect(memory?.operations).toEqual([{ kind: 'temperature', values: { temperaturePermille: 480, tintPermille: 0 } }]);
    expect(memory?.effects.map(effect => effect.id)).toEqual(['ask-1']);
    expect(memory?.wordings).toEqual(['Make it warmer']);
  });

  it('reads the photo as carrying the Keep, as having lost it, or as neither when a kept node was changed by hand', () => {
    keep('visit-1', graph(480), photo([]), photo([node('ask-1', 0.24)]));
    expect(readAskEarlierKeep(KEY, photo([node('ask-1', 0.24), node('manual', 0.1)]))).toMatchObject({
      onPhoto: true, operations: [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }] });
    // Reopening a saved photo gives its nodes new ids; the settings still identify them.
    expect(readAskEarlierKeep(KEY, photo([node('reopened-7', 0.24)]))?.onPhoto).toBe(true);
    expect(readAskEarlierKeep(KEY, photo([]))?.onPhoto).toBe(false);
    // A node of the kept type with other settings may be the kept one edited by hand: neither, so nothing is offered.
    expect(readAskEarlierKeep(KEY, photo([node('ask-1', 0.5)]))).toBeNull();
    expect(readAskEarlierKeep(null, photo([]))).toBeNull();
  });

  it('a second Keep in the same visit replaces the first and still answers for its nodes', () => {
    keep('visit-1', graph(480), photo([]), photo([node('ask-1', 0.24)]));
    const second = keep('visit-1', graph(480, [{ instanceId: 'owned-2-0', kind: 'exposure', scope: { kind: 'whole-photo' }, exposureMilliEv: 300 }]),
      photo([node('ask-1', 0.24)]), photo([node('ask-1', 0.24), { id: 'ask-2', type: 'exposure', params: { exposure: 0.3 }, enabled: true }]));
    expect(second?.effects.map(effect => effect.id).sort()).toEqual(['ask-1', 'ask-2']);
    expect(readAskPhotoEditMemory(KEY)).toHaveLength(1);
    expect(readAskEarlierKeep(KEY, photo([node('ask-1', 0.24), { id: 'ask-2', type: 'exposure', params: { exposure: 0.3 }, enabled: true }]))?.onPhoto).toBe(true);
    // One of the two nodes edited by hand: the photo neither carries nor lacks the Keep.
    expect(readAskEarlierKeep(KEY, photo([node('ask-1', 0.24), { id: 'ask-2', type: 'exposure', params: { exposure: 0.5 }, enabled: true }]))).toBeNull();
  });

  it('remembers nothing a later visit could not find or stack on: a crop alone, or a Keep that wrote no node', () => {
    // Only the kind matters here: a kept crop is baked into pixels whatever its values.
    const crop = [{ instanceId: 'owned-1-0', kind: 'crop', scope: { kind: 'whole-photo' } }] as unknown as CreativeAssignmentGraphV1['operations'];
    expect(keep('visit-1', { ...graph(0), operations: crop }, photo([]), photo([]))).toBeNull();
    expect(keep('visit-1', graph(480), photo([]), photo([]))).toBeNull();
    expect(readAskEarlierKeep(KEY, photo([]))).toBeNull();
  });

  it('keeps the adjustment in memory without recording a source-bound mark repair', () => {
    const memory = keep('visit-1', graph(480, [
      { instanceId: 'mark', kind: 'mark-removal', scope: { kind: 'whole-photo' }, retouchPermille: 800 },
    ]), photo([]), photo([node('ask-1', 0.24)]));
    expect(memory?.operations).toEqual([{ kind: 'temperature', values: { temperaturePermille: 480, tintPermille: 0 } }]);
  });

  it('reads a stored operation the planner cannot accept as nothing remembered', () => {
    recordAskPhotoKeep(KEY, { visit: 'v', wordings: [], effects: [{ id: 'ask-1', type: 'color-temperature', print: 'p' }],
      operations: [{ kind: 'temperature', values: { temperaturePermille: 99999, tintPermille: 0 } }] });
    expect(readAskEarlierKeep(KEY, photo([]))).toBeNull();
  });

  it('finds the kept nodes to take off only when the photo carries all of them unchanged, under any ids', () => {
    keep('visit-1', graph(480), photo([]), photo([node('ask-1', 0.24)]));
    expect(askEarlierKeepNodes(KEY, photo([node('manual', 0.1), node('reopened-3', 0.24)]))).toEqual([{ layerId: 'base', nodeId: 'reopened-3' }]);
    expect(askEarlierKeepNodes(KEY, photo([]))).toBeNull();
    expect(askEarlierKeepNodes(KEY, photo([node('ask-1', 0.5)]))).toBeNull();
    expect(askEarlierKeepNodes(null, photo([node('ask-1', 0.24)]))).toBeNull();
  });

  it('knows which Keeps bake the photo into pixels', () => {
    const crop = [{ instanceId: 'owned-1-0', kind: 'crop', scope: { kind: 'whole-photo' } }] as unknown as CreativeAssignmentGraphV1['operations'];
    expect(askKeepBakesPixels({ ...graph(0), operations: crop })).toBe(true);
    expect(askKeepBakesPixels(graph(480))).toBe(false);
    const sharpen = { instanceId: 'owned-1-0', kind: 'sharpen', stdDevMilliPixels: 1000, scalePermille: 900, thresholdPermille: 0, scope: { kind: 'whole-photo' } } as const;
    expect(askKeepBakesPixels({ ...graph(0), operations: [sharpen] })).toBe(false);
    expect(askKeepBakesPixels({ ...graph(0), operations: [{ ...sharpen, blurMilliPixels: 1500 }] })).toBe(true);
  });

  it('takes an earlier Keep off only for undo words that fit it, and only when History holds no Ask Keep', () => {
    keep('visit-1', graph(480), photo([]), photo([node('ask-1', 0.24)]));
    const base = { keptUndoAvailable: false, hasDraft: false, undoStack: [] as Command[], storageKey: KEY, document: photo([node('reopened', 0.24)]) };
    expect(askEarlierKeepUndoTarget({ ...base, text: 'undo the warm look' })).toEqual({ nodes: [{ layerId: 'base', nodeId: 'reopened' }], changed: [], visit: 'visit-1', words: 'Make it warmer' });
    expect(askEarlierKeepUndoTarget({ ...base, text: 'undo' })?.nodes).toHaveLength(1);
    expect(askEarlierKeepUndoTarget({ ...base, text: 'get rid of the vignette effect' })).toBeNull();
    expect(askEarlierKeepUndoTarget({ ...base, text: 'undo the bright look' })).toBeNull();
    expect(askEarlierKeepUndoTarget({ ...base, text: 'undo', hasDraft: true })).toBeNull();
    expect(askEarlierKeepUndoTarget({ ...base, text: 'undo', keptUndoAvailable: true })).toBeNull();
    const askKeep: Command = { label: 'Ask Keep', do: () => {}, undo: () => {} };
    recordAskKeepCommand(askKeep);
    expect(askEarlierKeepUndoTarget({ ...base, text: 'undo', undoStack: [askKeep] })).toBeNull();
    expect(askEarlierKeepUndoTarget({ ...base, text: 'undo', document: photo([]) })).toBeNull();
  });
});

describe('an earlier Keep that changed a look in place', () => {
  const undo = (document: Document) => askEarlierKeepUndoTarget({ text: 'undo', keptUndoAvailable: false, hasDraft: false, undoStack: [], storageKey: KEY, document });

  it('goes back to the value its visit began with, however often that visit kept', () => {
    keep('visit-1', graph(240), photo([]), photo([node('a', 0.24)]));
    keep('visit-2', graph(240), photo([node('b', 0.24)]), photo([node('b', 0.48)]));
    keep('visit-2', graph(480), photo([node('b', 0.48)]), photo([node('b', 0.72)]));
    expect(undo(photo([node('c', 0.72), node('manual', 0.1)]))).toMatchObject({ visit: 'visit-2', nodes: [], changed: [{ layerId: 'base', node: node('c', 0.24) }] });
  });

  it('is passed over once Ask took it off, and counts again while the photo carries it', () => {
    keep('visit-1', graph(240), photo([]), photo([node('a', 0.24)]));
    keep('visit-2', graph(240), photo([node('b', 0.24)]), photo([node('b', 0.48)]));
    expect(undo(photo([node('c', 0.24)]))).toBeNull();
    markAskPhotoKeepTakenOff(KEY, 'visit-2');
    expect(undo(photo([node('c', 0.24)]))).toMatchObject({ visit: 'visit-1', nodes: [{ layerId: 'base', nodeId: 'c' }], changed: [] });
    expect(undo(photo([node('c', 0.48)]))?.visit).toBe('visit-2');
    expect(undo(photo([node('c', 0.6)]))).toBeNull();
  });

  it('is left alone when its stored earlier value was damaged', () => {
    const memory = keep('visit-2', graph(240), photo([node('b', 0.24)]), photo([node('b', 0.48)]))!;
    recordAskPhotoKeep(KEY, { ...memory, effects: memory.effects.map(effect => ({ ...effect, earlier: { ...effect.earlier!, params: { temperature: 9, tint: 0 } } })) });
    expect(undo(photo([node('c', 0.48)]))).toBeNull();
  });
});
