import { describe, expect, it } from 'vitest';
import { descriptionIssue, rectangleInput } from './authoring';
import { framing, selection, type Photo, type Row } from './contract';
import { COPY } from './copy';

const photo: Photo = { id: 'photo-001', name: 'shoe.png', sha256: 'a'.repeat(64), bytes: 100,
  width: 1969, height: 2560, orientation: 1, status: 'admitted', reason: null, preview: 'proof/photo.png' };
const frame = (scope: string, grant = true) => ({ version: 1, kind: 'photo-crop-framing', job: 'bound', photos: [{
  id: photo.id, sourceSha256: photo.sha256, width: photo.width, height: photo.height, orientation: 1,
  regions: [{ left: 1785, top: 2472, right: 1945, bottom: 2536 }], focus: { x: 950, y: 1500 }, margin: 23, grant, scope,
}] });
const row: Row = { id: 'photo-001-01-square', photo: photo.id, target: { name: 'square', width: 600, height: 600 }, status: 'ready', reason: null,
  crop: null, centered: null, file: 'candidate.png', sha256: 'b'.repeat(64), pixels: null, bytes: 10, oracleMaxError: 0 };
const choice = (note: string, decision = 'rejected') => ({ version: 1, kind: 'photo-crop-selection', render: 'bound',
  rows: [{ id: row.id, sha256: row.sha256, decision, fit: true, native: true, note }] });

describe('description trust boundaries', () => {
  it.each(['Shoe\nReflection and mark', 'Shoe\r\nReflection and mark', '  Keep “鞋”\n<script>literal</script>  ', 'x'.repeat(500)])('preserves ordinary descriptions byte for byte: %j', value => {
    expect(descriptionIssue(value, true)).toBeNull();
    expect(framing(frame(value), 'bound', [photo]).photos[0]!.scope).toBe(value);
    expect(selection(choice(value), 'bound', [row]).rows[0]!.note).toBe(value);
  });
  it.each(['x\tlogo', 'x\0logo', 'x\rlogo', 'x\x1blogo', 'x\x7flogo', 'x\x85logo', '\u200b', '\u202elogo', '\ufefflogo'])('refuses controls in grants, drafts and optional notes: %j', value => {
    for (const grant of [true, false]) expect(() => framing(frame(value, grant), 'bound', [photo])).toThrow(`${COPY.scope}: ${COPY.descriptionControls}`);
    for (const decision of ['selected', 'rejected', 'undecided']) expect(() => selection(choice(value, decision), 'bound', [row], true)).toThrow(`${COPY.reason}: ${COPY.descriptionControls}`);
  });
  it.each(['', ' \n\r\n ', '\u0301', '\ufe0f'])('refuses hollow grants/rejections while admitting ungranted drafts: %j', value => {
    expect(() => framing(frame(value), 'bound', [photo])).toThrow(COPY.descriptionRequired);
    expect(() => selection(choice(value), 'bound', [row])).toThrow(COPY.descriptionRequired);
    expect(framing(frame(value, false), 'bound', [photo]).photos[0]!.grant).toBe(false);
  });
  it('retains length, exact binding, explicit authority and region checks', () => {
    expect(() => framing(frame('x'.repeat(501)), 'bound', [photo])).toThrow(COPY.descriptionLength);
    expect(() => framing(frame('Shoe'), 'new-job', [photo])).toThrow('wrong-framing-job');
    expect(() => framing(frame('Shoe'), 'bound', [{ ...photo, sha256: 'c'.repeat(64) }])).toThrow('wrong-or-reordered');
    const hollow = frame('Shoe'); hollow.photos[0]!.regions = [];
    expect(() => framing(hollow, 'bound', [photo])).toThrow('incomplete-crop-grant');
    const malformed = frame('Shoe'); malformed.photos[0]!.regions[0]!.right = 1970;
    expect(() => framing(malformed, 'bound', [photo])).toThrow('invalid-native-protection');
  });
});
describe('atomic native rectangle input', () => {
  const values = { left: '0', top: '0', right: '1969', bottom: '2560' };
  it('accepts zero and both source edges, separately from margin and focus', () => {
    expect(rectangleInput(values, photo)).toEqual({ box: { left: 0, top: 0, right: 1969, bottom: 2560 } });
    expect(rectangleInput({ left: '1785', top: '2472', right: '1945', bottom: '2536' }, photo)).toEqual({ box: { left: 1785, top: 2472, right: 1945, bottom: 2536 } });
  });
  it.each(['', ' ', '-1', '1.5', '1e3', 'Infinity', '0x10', '1\n', '1\t'])('refuses non-integer text without coercion: %j', value => {
    expect(rectangleInput({ ...values, left: value }, photo)).toEqual({ field: 'left', issue: 'coordinateInteger' });
  });
  it('refuses overflow, crossed and empty rectangles', () => {
    expect(rectangleInput({ ...values, right: '1970' }, photo)).toEqual({ field: 'right', issue: 'coordinateBounds' });
    expect(rectangleInput({ ...values, top: '2560' }, photo)).toEqual({ field: 'bottom', issue: 'coordinateOrder' });
    expect(rectangleInput({ ...values, left: '1969' }, photo)).toEqual({ field: 'right', issue: 'coordinateOrder' });
  });
});
