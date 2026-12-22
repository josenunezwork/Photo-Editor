import { describe, expect, it } from 'vitest';
import {
  describeRecordedBindingV1,
  describeRecordedConstraintV1,
  RECORDED_BINDING_KIND_COPY,
  RECORDED_HOLD_REASON_COPY,
  recordedFontMissingSentenceV1,
  RECORDED_PART_NAMES,
  RECORDED_STEP_KIND_COPY,
  RECORDED_STEP_STATUS_COPY,
  RECORDED_STORAGE_COPY,
} from './recordedAutomationCopy';
import { sampleRecordedAutomation } from './recordedAutomationFixtures';
import type { RecordedBindingV1, RecordedConstraintV1 } from './recordedAutomationTypes';

const JARGON = /\b(role|binding|roleprogram|literal|schema|minted?)\b/i;

const BINDINGS: RecordedBindingV1[] = [
  { kind: 'role', where: { role: 'subject' } },
  { kind: 'role', where: { not: { role: 'subject' } } },
  { kind: 'role', where: { kind: 'find', noun: 'bottle', count: 'all' } },
  { kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 1, y1: 1 },
  { kind: 'relative-box', of: { role: 'subject' }, x0: 0, y0: 0, x1: 1, y1: 1 },
  { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 },
  { kind: 'anchor', of: 'canvas', anchor: 'bottom-right', offsetX: 0, offsetY: 0, size: 0.2 },
  { kind: 'frame', frame: { kind: 'frame', width: 2000, height: 2000, square: true, margin: 0.08, marginPixels: null, padding: 'auto' } },
  { kind: 'literal' },
];

const CONSTRAINTS: RecordedConstraintV1[] = [
  ...sampleRecordedAutomation().constraints,
  { kind: 'hold-if', role: 'subject', count: 'more-than-one' },
  { kind: 'pin', stepId: 'brighten', color: { kind: 'explicit', rgb: [255, 255, 255] } },
  { kind: 'frame', width: 2000, height: 2000, margin: 0.08 },
  { kind: 'tone', toneSync: 'set-median' },
  { kind: 'policy', logos: 'keep', shadow: 'remove' },
];

describe('recorded automation copy', () => {
  it('says each placement the way a person would', () => {
    expect(BINDINGS.map(describeRecordedBindingV1)).toEqual([
      'On every photo: the product',
      'On every photo: everything except the product',
      'On every photo: every bottle',
      'Same spot on every photo',
      'Same spot on the product',
      'Kept at the bottom center of the product',
      'Same spot every time: bottom right of the photo',
      'The same size frame around the product',
      'Exactly as recorded',
    ]);
  });

  it('shows steering rules as chips, and unmapped words as ignored', () => {
    const chips = CONSTRAINTS.map(describeRecordedConstraintV1);
    expect(chips).toContain('Skip photos with a person → held for review');
    expect(chips).toContain('Never make photos bigger, Keep small photos at their size');
    expect(chips).toContain('Not understood — this part is ignored');
    expect(chips).toContain('Always: Kept at the bottom center of the product');
    expect(chips.every((chip) => chip.length > 0)).toBe(true);
  });

  it('never shows jargon', () => {
    const strings = [
      ...Object.values(RECORDED_PART_NAMES),
      ...Object.values(RECORDED_STEP_KIND_COPY),
      ...Object.values(RECORDED_STEP_STATUS_COPY),
      ...Object.values(RECORDED_BINDING_KIND_COPY),
      ...Object.values(RECORDED_HOLD_REASON_COPY),
      ...Object.values(RECORDED_STORAGE_COPY),
      ...BINDINGS.map(describeRecordedBindingV1),
      ...CONSTRAINTS.map(describeRecordedConstraintV1),
    ];
    expect(strings.filter((value) => JARGON.test(value))).toEqual([]);
  });
});

describe('font-missing hold copy (rec-fontmissing)', () => {
  it('has a static sentence and names the family once, cleaned and capped', () => {
    expect(RECORDED_HOLD_REASON_COPY['font-missing']).toBe("A font this automation uses isn't installed");
    expect(recordedFontMissingSentenceV1('  Inter ')).toBe('Font "Inter" isn\'t available on this device');
    expect(recordedFontMissingSentenceV1('"Brush\u0007 Script", cursive')).toBe('Font "Brush Script" isn\'t available on this device');
    const long = recordedFontMissingSentenceV1('x'.repeat(200));
    expect(long).toContain(`"${'x'.repeat(60)}…"`);
    expect(long).not.toContain('x'.repeat(61));
  });
});

describe('font-missing name is cleaned (rec-fontmissing fix round 1)', () => {
  const s = recordedFontMissingSentenceV1;
  const cp = String.fromCodePoint;
  it('drops bidi controls, isolates, zero-width characters and line separators', () => {
    const invisible = [0x200b, 0x200e, 0x200f, 0x2028, 0x2029, 0x202a, 0x202e, 0x2066, 0x2069, 0xfeff, 0x061c];
    const out = s('Evil' + invisible.map(n => cp(n)).join('') + 'gnp.exe');
    expect(invisible.filter(n => out.includes(cp(n)))).toEqual([]);
    expect(out).toBe('Font "Evilgnp.exe" isn\'t available on this device');
  });
  it('cuts by code point with an ellipsis, never leaving half an emoji', () => {
    const out = s('x'.repeat(59) + cp(0x1f600) + 'tail');
    expect(out).toBe(`Font "${'x'.repeat(59)}${cp(0x1f600)}…" isn't available on this device`);
    expect(out).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });
  it('keeps a quoted family whole, commas included', () => {
    expect(s('"Foo, Bar", serif')).toBe('Font "Foo, Bar" isn\'t available on this device');
    expect(s("'It\\'s', serif")).toBe('Font "It\'s" isn\'t available on this device');
  });
  it('names the family that is actually missing when the caller says which', () => {
    expect(s('Arial, SomeWebFont, sans-serif', family => family !== 'SomeWebFont')).toBe('Font "SomeWebFont" isn\'t available on this device');
  });
  it('never lets the name close the quotation', () => {
    expect(s('A" is fine. Font "B').split('"').length - 1).toBe(2);
  });
  describe('invisible-only names and lone surrogates (round 2)', () => {
    const generic = 'A font this automation uses isn\'t installed';
    it('falls back to the generic sentence for names of only invisible characters', () => {
      for (const ch of ['\u3164', '\u115F', '\u1160', '\uFFA0', '\u2800', '\uFE0F', '\u034F', '\u{E0100}']) {
        expect(s(ch)).toBe(generic);
        expect(s(`"${ch}${ch}"`)).toBe(generic);
      }
    });
    it('drops fillers and variation selectors inside a name', () => {
      expect(s('"Inter\u3164"')).toBe('Font "Inter" isn\'t available on this device');
      expect(s('In\u034Fter\uFE0F\u{E0101}')).toBe('Font "Inter" isn\'t available on this device');
    });
    it('never emits a lone surrogate', () => {
      const out = s('"A\uD800B\uDC00C"');
      expect(out).toBe('Font "ABC" isn\'t available on this device');
      expect(out).not.toMatch(/[\uD800-\uDFFF]/);
    });
    it('strips the angle-style CJK quotes', () => {
      expect(s('\u301DBrand\u301E')).toBe('Font "Brand" isn\'t available on this device');
      expect(s('\u301FBrand')).toBe('Font "Brand" isn\'t available on this device');
    });
    it('does not leave a space before the ellipsis on a cut', () => {
      const out = s(`${'x'.repeat(59)} y`);
      expect(out).toBe(`Font "${'x'.repeat(59)}…" isn't available on this device`);
    });
  });
});

