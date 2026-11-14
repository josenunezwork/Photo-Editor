import { describe, expect, it } from 'vitest';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { askOnDeviceGraphV1 } from './askOnDevice';
import { ASK_ENGINE_STARTERS, ASK_STARTERS } from './askCopy';

const photo = { documentId: 'document-1', width: 1200, height: 800 } as const;

describe('askOnDeviceGraphV1 (MAGIC1 addition A: quick edits stay on the device)', () => {
  it('serves fixed starters; photo-aware Enhance waits for statistics', () => {
    for (const starter of ASK_STARTERS.filter(starter => starter.id !== 'enhance')) {
      const graph = askOnDeviceGraphV1(starter.text, photo);
      expect(graph?.operations.length, starter.text).toBeGreaterThan(0);
      expect(graph?.operations.every(operation => operation.scope.kind === 'whole-photo'), starter.text).toBe(true);
      expect(askOnDeviceGraphV1(starter.text, { source: creativeAssignmentSourceFixtureV1() }), starter.text).not.toBeNull();
    }
    expect(askOnDeviceGraphV1('enhance', photo)).toBeNull();
  });

  it('serves a plain "Warmer" and a combined quick edit', () => {
    expect(askOnDeviceGraphV1('Warmer', photo)?.operations.map(operation => operation.kind)).toEqual(['temperature']);
    expect(askOnDeviceGraphV1('warmer and brighter', photo)?.operations.map(operation => operation.kind).sort()).toEqual(['exposure', 'temperature']);
  });

  it('serves named colour ranges and split toning on the device', () => {
    expect(askOnDeviceGraphV1('make the sky bluer', photo)?.operations).toMatchObject([{ kind: 'color-range', bluesSaturationPermille: 250 }]);
    expect(askOnDeviceGraphV1('teal and orange', photo)?.operations).toMatchObject([{ kind: 'split-tone', splitTonePermille: 400 }]);
  });

  it('does not serve what the device cannot make, including a mixed request as a whole', () => {
    expect(askOnDeviceGraphV1('remove the background', photo)).toBeNull();
    expect(askOnDeviceGraphV1('warmer and remove the background', photo)).toBeNull();
    expect(askOnDeviceGraphV1('make the dress bluer', photo)).toBeNull();
    for (const starter of ASK_ENGINE_STARTERS) expect(askOnDeviceGraphV1(starter.text, photo), starter.text).toBeNull();
    expect(askOnDeviceGraphV1('   ', photo)).toBeNull();
    expect(askOnDeviceGraphV1('Warmer', { documentId: 'd', width: 0, height: 10 })).toBeNull();
  });
});
