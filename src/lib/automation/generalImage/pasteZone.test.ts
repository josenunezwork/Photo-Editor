import { describe, expect, it } from 'vitest';
import { encodePasteZone, parsePasteZone, PASTE_ZONE, PASTE_ZONE_MAX_RUNS, PASTE_ZONE_TOO_COMPLEX, pasteZoneLabels } from './pasteZone';
import { encodeGeneralImagePixels } from './pixels';
import { parseGeneralImageServiceRequest } from './protocol';
import { GENERAL_IMAGE_PROTOCOL } from './types';

const labels = Uint8Array.from([0, 0, 4, 5, 5, 2, 0, 8, 8, 4, 0, 0]);

describe('paste zone', () => {
  it('reads back exactly, whole and cropped', () => {
    const zone = encodePasteZone(labels, 4, 3)!;
    expect(zone.runs).toEqual([0, 2, 4, 1, 5, 2, 2, 1, 0, 1, 8, 2, 4, 1, 0, 2]);
    expect(pasteZoneLabels(parsePasteZone(JSON.parse(JSON.stringify(zone)), 4, 3)!)).toEqual(labels);
    expect([...pasteZoneLabels(zone, { x: 1, y: 1, width: 3, height: 2 })]).toEqual([2, 0, 8, 4, 0, 0]);
  });

  it.each([
    ['another size', { width: 3, height: 4, runs: [0, 12] }],
    ['too few pixels', { width: 4, height: 3, runs: [0, 11] }],
    ['too many pixels', { width: 4, height: 3, runs: [0, 12, 4, 1] }],
    ['an unknown label', { width: 4, height: 3, runs: [16, 12] }],
    ['a fraction', { width: 4, height: 3, runs: [0, 11.5, 4, 0.5] }],
    ['an empty run', { width: 4, height: 3, runs: [0, 12, 4, 0] }],
    ['half a run', { width: 4, height: 3, runs: [0, 12, 4] }],
    ['text for a number', { width: 4, height: 3, runs: [0, '12'] }],
    ['no runs', { width: 4, height: 3, runs: [] }],
    ['an unknown field', { width: 4, height: 3, runs: [0, 12], note: '' }],
    ['a list', [0, 12]], ['nothing', null],
  ])('refuses %s', (_name, value) => { expect(parsePasteZone(value, 4, 3)).toBeNull(); });

  it('has a hard cap on both sides', () => {
    const busy = Uint8Array.from({ length: 2 * PASTE_ZONE_MAX_RUNS }, (_, i) => i % 2 ? PASTE_ZONE.write : 0);
    expect(encodePasteZone(busy, busy.length, 1)).toBeNull();
    const runs = Array.from({ length: 2 * (PASTE_ZONE_MAX_RUNS + 1) }, (_, i) => i % 2 ? 1 : 4);
    expect(parsePasteZone({ width: PASTE_ZONE_MAX_RUNS + 1, height: 1, runs }, PASTE_ZONE_MAX_RUNS + 1, 1)).toBeNull();
    const long = Array.from({ length: 2 * PASTE_ZONE_MAX_RUNS }, (_, i) => i % 2 ? 10_000_000 : 4), total = PASTE_ZONE_MAX_RUNS * 10_000_000;
    expect(parsePasteZone({ width: total, height: 1, runs: long }, total, 1), 'bytes').toBeNull();
  });
});

describe('a service request with a paste zone', () => {
  const pixels = (role: 'source' | 'mask') => ({ ...encodeGeneralImagePixels(4, 3, new Uint8Array(48).fill(255))!, id: role, name: role, role });
  const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, prompt: 'Remove it.', source: pixels('source'), mask: pixels('mask'),
    maxCostMicros: 1000, cropOnly: true, patchKind: 'remove' };
  const zone = encodePasteZone(labels, 4, 3)!;
  it('keeps a valid one, and one too complex to send', () => {
    expect(parseGeneralImageServiceRequest({ ...request, pasteZone: zone })?.pasteZone).toEqual(zone);
    expect(parseGeneralImageServiceRequest({ ...request, pasteZone: PASTE_ZONE_TOO_COMPLEX })?.pasteZone).toBe(PASTE_ZONE_TOO_COMPLEX);
    expect(parseGeneralImageServiceRequest(request)).not.toHaveProperty('pasteZone');
  });
  it('refuses the whole request for a bad one, or one on an edit that is not a crop-only removal', () => {
    expect(parseGeneralImageServiceRequest({ ...request, pasteZone: { ...zone, runs: zone.runs.slice(2) } })).toBeNull();
    expect(parseGeneralImageServiceRequest({ ...request, pasteZone: 'anything' })).toBeNull();
    expect(parseGeneralImageServiceRequest({ ...request, pasteZone: zone, patchKind: 'surgical-repair' })).toBeNull();
    expect(parseGeneralImageServiceRequest({ ...request, pasteZone: zone, cropOnly: undefined, patchKind: undefined })).toBeNull();
  });
});
