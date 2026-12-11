import { expect, it } from 'vitest';
import { catalogueFindings, type CatalogueMeasurement } from './catalogueFindings';

const regular: CatalogueMeasurement = {
  width: 1000, height: 1000, background: 0, brightness: 0.55,
  framing: { x: 0.49, y: 0.54, fill: 0.74 }, clipped: null, busy: false, subjectReason: null,
};
function photo(id: string, changes: Partial<CatalogueMeasurement> = {}) {
  return { id, measurement: { ...regular, ...changes } };
}
const peers = Array.from({ length: 10 }, (_, index) => photo(`peer-${index}`));

it('uses the set to judge tone, framing and shape and orders stronger differences first', () => {
  const measured = [
    ...peers,
    photo('mild', { brightness: 0.38, framing: { x: 0.57, y: 0.54, fill: 0.58 } }),
    photo('strong', { brightness: 0.22, framing: { x: 0.68, y: 0.54, fill: 0.41 } }),
    photo('wide', { width: 1260 }),
    photo('bright', { brightness: 0.8 }),
  ];
  expect(catalogueFindings(measured)).toEqual({
    checked: 14, different: 4, findings: [
      { kind: 'small-product', ids: ['strong', 'mild'] },
      { kind: 'off-centre', ids: ['strong', 'mild'] },
      { kind: 'dark', ids: ['strong', 'mild'] },
      { kind: 'shape', ids: ['wide'] },
      { kind: 'light', ids: ['bright'] },
    ],
  });
  expect(catalogueFindings(measured.slice(10, 12)).findings).toEqual([]);
});

it('shows the six biggest groups and counts photos once even if findings overlap', () => {
  const result = catalogueFindings([
    ...peers,
    photo('small', { width: 320, height: 320, background: 12 }),
    photo('smaller', { width: 280, height: 280, background: 6 }),
    photo('busy', { busy: true, brightness: 0.2, framing: null, background: 62 }),
    photo('multiple', { busy: true, brightness: 0.25, subjectReason: 'more-than-one-product', framing: null }),
    photo('cropped', { clipped: 0.24 }),
    photo('mismatch', { width: 1000, height: 1200, brightness: 0.2, framing: { x: 0.6, y: 0.54, fill: 0.45 } }),
    { id: 'unavailable', measurement: null },
  ]);
  expect(result.checked).toBe(16);
  expect(result.different).toBe(6);
  expect(result.findings).toHaveLength(6);
  expect(result.findings.slice(0, 4)).toEqual([
    { kind: 'background', ids: ['busy', 'small', 'smaller'] },
    { kind: 'dark', ids: ['busy', 'mismatch', 'multiple'] },
    { kind: 'small-photo', ids: ['smaller', 'small'] },
    { kind: 'busy', ids: ['multiple', 'busy'] },
  ]);
});

it('keeps a matched, consistently framed set quiet even when it is all dark and short-wide', () => {
  const matched = peers.map(({ id }) => photo(id, { brightness: 0.2, width: 1400,
    framing: { x: 0.58, y: 0.6, fill: 0.48 } }));
  expect(catalogueFindings(matched)).toEqual({ checked: 10, different: 0, findings: [] });
});

it('groups corner-logo photos on their own and sorts them with the other findings', () => {
  const result = catalogueFindings([
    ...peers,
    photo('logo-a', { cornerLogo: true }), photo('logo-b', { cornerLogo: true }), photo('logo-c', { cornerLogo: true }),
    photo('busy', { busy: true, subjectReason: 'more-than-one-product' }),
  ]);
  expect(result.findings).toEqual([
    { kind: 'corner-logo', ids: ['logo-a', 'logo-b', 'logo-c'] },
    { kind: 'busy', ids: ['busy'] },
  ]);
  expect(result.different).toBe(4);
});

it('groups photos tilted more than 0.7 degrees, most tilted first, and ignores level or unmeasured ones', () => {
  const result = catalogueFindings([
    ...peers,
    photo('level', { tiltDegrees: 0.4 }), photo('unmeasured', { tiltDegrees: null }), photo('edge', { tiltDegrees: -0.7 }),
    photo('slight', { tiltDegrees: 1.1 }), photo('strong', { tiltDegrees: -3.2 }),
  ]);
  expect(result.findings).toEqual([{ kind: 'tilted', ids: ['strong', 'slight'] }]);
  expect(result.different).toBe(2);
});

it('lets a small tilted group give way to six larger groups and leaves them in their order', () => {
  const base = [
    ...peers,
    photo('small', { width: 320, height: 320, background: 12 }),
    photo('smaller', { width: 280, height: 280, background: 6 }),
    photo('busy', { busy: true, brightness: 0.2, framing: null, background: 62 }),
    photo('multiple', { busy: true, brightness: 0.25, subjectReason: 'more-than-one-product', framing: null }),
    photo('cropped', { clipped: 0.24 }),
    photo('mismatch', { width: 1000, height: 1200, brightness: 0.2, framing: { x: 0.6, y: 0.54, fill: 0.45 } }),
  ];
  const without = catalogueFindings(base);
  const withTilt = catalogueFindings([...base, photo('tilted', { tiltDegrees: 2 })]);
  expect(withTilt.findings).toEqual(without.findings);
  expect(withTilt.findings.map(finding => finding.kind)).not.toContain('tilted');
  const many = catalogueFindings([...base, ...['t1', 't2', 't3', 't4'].map((id, i) => photo(id, { tiltDegrees: 1 + i }))]);
  expect(many.findings[0]).toEqual({ kind: 'tilted', ids: ['t4', 't3', 't2', 't1'] });
  expect(many.findings).toHaveLength(6);
});
