// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { readAskPhotoEditMemory, recordAskPhotoKeep } from '@/lib/library/askPhotoEditMemory';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { askPhotoKeepMemory, readAskEarlierKeep } from './askDocumentConversations';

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

  it('reads a stored operation the planner cannot accept as nothing remembered', () => {
    recordAskPhotoKeep(KEY, { visit: 'v', wordings: [], effects: [{ id: 'ask-1', type: 'color-temperature', print: 'p' }],
      operations: [{ kind: 'temperature', values: { temperaturePermille: 99999, tintPermille: 0 } }] });
    expect(readAskEarlierKeep(KEY, photo([]))).toBeNull();
  });
});
