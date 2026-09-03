import { describe, expect, it } from 'vitest';
import { DESIGN_SPEC_BUDGETS_V2 } from '@/lib/automation/studio/grammar/designSpecV2';
import {
  BRAND_KIT_BUDGETS_V1,
  BRAND_KIT_V1,
  brandKitFactsV1,
  canonicalBrandKitV1,
  describeBrandKitV1,
  digestBrandKitV1,
  parseBrandKitV1,
  resolveBrandColorV1,
  resolveBrandFontV1,
} from './brandKit';

function kit(): Record<string, unknown> {
  return {
    version: BRAND_KIT_V1,
    kind: 'brand-kit',
    name: 'Northwind Studio',
    colors: [
      { slot: 'primary', hex: '#123456' },
      { slot: 'accent', hex: '#ff8800' },
      { slot: 'ink', hex: '#101014' },
    ],
    fonts: [
      { slot: 'display', family: 'Sofia Pro' },
      { slot: 'text', family: 'Inter' },
    ],
    typeScale: [
      { id: 'display', sizePm: 1_200, lineHeightBp: 10_500, trackingBp: -200, weight: 700 },
      { id: 'body', sizePm: 300, lineHeightBp: 14_000, trackingBp: 0, weight: 400 },
    ],
    spacingScale: [
      { id: 'sm', pm: 100 },
      { id: 'md', pm: 200 },
      { id: 'lg', pm: 400 },
    ],
    voice: ['plain-language', 'confident'],
    doNot: ['no-centred-body', 'no-drop-shadow'],
  };
}

function parsed() {
  const value = parseBrandKitV1(kit());
  if (!value) throw new Error('Expected the brand kit fixture to parse.');
  return value;
}

describe('Brand kit grammar', () => {
  it('admits a coherent kit and keeps every value it was given', () => {
    const value = parsed();

    expect(value.name).toBe('Northwind Studio');
    expect(value.colors.map((entry) => entry.slot)).toEqual(['primary', 'accent', 'ink']);
    expect(value.typeScale.map((step) => step.sizePm)).toEqual([1_200, 300]);
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(value.colors)).toBe(true);
  });

  it('pins its colour-slot budget to the grammar that indexes it', () => {
    // A kit with more colour slots than DesignColorSourceV2 can address would
    // hold values no specification could ever name.
    expect(BRAND_KIT_BUDGETS_V1.maxColorSlots).toBe(DESIGN_SPEC_BUDGETS_V2.maxBrandSlots);
    expect(BRAND_KIT_BUDGETS_V1.maxTypeSteps).toBe(DESIGN_SPEC_BUDGETS_V2.maxTypeSteps);
  });

  it('refuses every incoherent kit', () => {
    const cases: readonly (readonly [string, unknown])[] = [
      ['not a record', 'brand-kit'],
      ['wrong version', { ...kit(), version: 'brand-kit-v2' }],
      ['wrong kind', { ...kit(), kind: 'brand-policy' }],
      ['an extra key', { ...kit(), logo: 'mark.svg' }],
      ['a missing key', (() => { const value = kit(); delete value.voice; return value; })()],
      ['an empty name', { ...kit(), name: '' }],
      ['a name with a control character', { ...kit(), name: 'North\u0007wind' }],
      ['a name carrying a CSS terminator', { ...kit(), name: 'Northwind"; }' }],
      ['a name that is not NFKC', { ...kit(), name: 'Northwind ﬁn' }],
      ['a padded name', { ...kit(), name: ' Northwind ' }],
      ['no colours at all', { ...kit(), colors: [] }],
      ['an uppercase hex', { ...kit(), colors: [{ slot: 'primary', hex: '#12345F' }] }],
      ['a three-digit hex', { ...kit(), colors: [{ slot: 'primary', hex: '#123' }] }],
      ['an eight-digit hex', { ...kit(), colors: [{ slot: 'primary', hex: '#12345678' }] }],
      ['a named colour', { ...kit(), colors: [{ slot: 'primary', hex: 'rebeccapurple' }] }],
      ['an unknown colour slot', { ...kit(), colors: [{ slot: 'brand', hex: '#123456' }] }],
      ['a duplicate colour slot', { ...kit(), colors: [{ slot: 'primary', hex: '#123456' }, { slot: 'primary', hex: '#654321' }] }],
      ['colour slots out of canonical order', { ...kit(), colors: [{ slot: 'ink', hex: '#101014' }, { slot: 'primary', hex: '#123456' }] }],
      ['more colour slots than the grammar can index', {
        ...kit(),
        colors: [...Array.from({ length: 9 }, (_, index) => ({ slot: `slot-${index}`, hex: '#123456' }))],
      }],
      ['an unknown font slot', { ...kit(), fonts: [{ slot: 'headline', family: 'Inter' }] }],
      ['a font family with a quote', { ...kit(), fonts: [{ slot: 'display', family: 'Sofia "Pro"' }] }],
      ['a font family with a semicolon', { ...kit(), fonts: [{ slot: 'display', family: 'Inter; color:red' }] }],
      ['a font family with a double space', { ...kit(), fonts: [{ slot: 'display', family: 'Sofia  Pro' }] }],
      ['font slots out of canonical order', { ...kit(), fonts: [{ slot: 'text', family: 'Inter' }, { slot: 'display', family: 'Sofia Pro' }] }],
      ['an unquantized type size', { ...kit(), typeScale: [{ id: 'display', sizePm: 1_205, lineHeightBp: 10_500, trackingBp: -200, weight: 700 }] }],
      ['an off-step weight', { ...kit(), typeScale: [{ id: 'display', sizePm: 1_200, lineHeightBp: 10_500, trackingBp: -200, weight: 750 }] }],
      ['a weight past the range', { ...kit(), typeScale: [{ id: 'display', sizePm: 1_200, lineHeightBp: 10_500, trackingBp: -200, weight: 1_000 }] }],
      ['a line height below the range', { ...kit(), typeScale: [{ id: 'display', sizePm: 1_200, lineHeightBp: 4_999, trackingBp: 0, weight: 700 }] }],
      ['type steps out of canonical order', {
        ...kit(),
        typeScale: [
          { id: 'body', sizePm: 1_200, lineHeightBp: 14_000, trackingBp: 0, weight: 400 },
          { id: 'display', sizePm: 300, lineHeightBp: 10_500, trackingBp: 0, weight: 700 },
        ],
      }],
      ['a type ladder that does not descend', {
        ...kit(),
        typeScale: [
          { id: 'display', sizePm: 300, lineHeightBp: 10_500, trackingBp: 0, weight: 700 },
          { id: 'body', sizePm: 1_200, lineHeightBp: 14_000, trackingBp: 0, weight: 400 },
        ],
      }],
      ['a type ladder with two identical steps', {
        ...kit(),
        typeScale: [
          { id: 'display', sizePm: 300, lineHeightBp: 10_500, trackingBp: 0, weight: 700 },
          { id: 'body', sizePm: 300, lineHeightBp: 14_000, trackingBp: 0, weight: 400 },
        ],
      }],
      ['a spacing scale that does not ascend', { ...kit(), spacingScale: [{ id: 'sm', pm: 400 }, { id: 'md', pm: 100 }] }],
      ['a spacing scale with a repeated step', { ...kit(), spacingScale: [{ id: 'sm', pm: 100 }, { id: 'md', pm: 100 }] }],
      ['an unknown voice rule', { ...kit(), voice: ['friendly-but-not-too-friendly'] }],
      ['free-text voice guidance', { ...kit(), voice: ['Speak plainly and warmly.'] }],
      ['a repeated voice rule', { ...kit(), voice: ['confident', 'confident'] }],
      ['voice rules out of canonical order', { ...kit(), voice: ['confident', 'plain-language'] }],
      ['an unknown do-not rule', { ...kit(), doNot: ['no-comic-sans'] }],
      ['too many do-not rules', { ...kit(), doNot: ['no-centred-body', 'no-all-caps-body', 'no-drop-shadow', 'no-gradient-fill', 'no-stretched-type', 'no-text-over-faces', 'no-more-than-two-families'] }],
      ['a sparse colour array', (() => { const colors = [{ slot: 'primary', hex: '#123456' }]; delete (colors as unknown[])[0]; return { ...kit(), colors }; })()],
      ['a colour entry with an extra key', { ...kit(), colors: [{ slot: 'primary', hex: '#123456', name: 'blue' }] }],
    ];

    for (const [label, value] of cases) {
      expect(parseBrandKitV1(value), label).toBeNull();
    }
  });

  it('admits a brand name a person would actually type', () => {
    // The family charset excludes parentheses because a family string lands in
    // a CSS stack; a kit NAME does not, and refusing "Fold (UK)" would be a
    // usability bug wearing a safety rule's clothes.
    expect(parseBrandKitV1({ ...kit(), name: 'Fold (UK) & Co. — 2026' })).not.toBeNull();
    expect(parseBrandKitV1({ ...kit(), fonts: [{ slot: 'display', family: 'Sofia (Pro)' }] })).toBeNull();
  });

  it('projects the evaluator port facts in brand-index order', () => {
    expect(brandKitFactsV1(parsed())).toEqual({
      colors: ['#123456', '#ff8800', '#101014'],
      fontFamilies: ['Sofia Pro', 'Inter'],
    });
  });

  it('resolves a brand index positionally, or not at all', () => {
    const value = parsed();

    expect(resolveBrandColorV1(value, 0)).toBe('#123456');
    expect(resolveBrandColorV1(value, 2)).toBe('#101014');
    expect(resolveBrandColorV1(value, 3)).toBeNull();
    expect(resolveBrandColorV1(value, -1)).toBeNull();
    expect(resolveBrandColorV1(value, 1.5)).toBeNull();
    expect(resolveBrandFontV1(value, 1)).toBe('Inter');
    expect(resolveBrandFontV1(value, 2)).toBeNull();
  });

  it('changes what an index means when a slot is dropped, and says so in its digest', async () => {
    // This is the whole reason a DesignCandidateSpecV2 pins `brandKitDigest`:
    // brand indices are positional, so editing the kit re-points every spec
    // authored against the old one. The digest is what catches it.
    const shortened = { ...kit(), colors: [{ slot: 'accent', hex: '#ff8800' }, { slot: 'ink', hex: '#101014' }] };
    const edited = parseBrandKitV1(shortened);
    if (!edited) throw new Error('Expected the shortened kit to parse.');

    expect(resolveBrandColorV1(parsed(), 0)).toBe('#123456');
    expect(resolveBrandColorV1(edited, 0)).toBe('#ff8800');
    expect(await digestBrandKitV1(kit())).not.toBe(await digestBrandKitV1(shortened));
  });

  it('canonicalises and digests by value', async () => {
    const reordered = {
      doNot: ['no-centred-body', 'no-drop-shadow'],
      voice: ['plain-language', 'confident'],
      spacingScale: kit().spacingScale,
      typeScale: kit().typeScale,
      fonts: kit().fonts,
      colors: kit().colors,
      name: 'Northwind Studio',
      kind: 'brand-kit',
      version: BRAND_KIT_V1,
    };

    expect(canonicalBrandKitV1(reordered)).toBe(canonicalBrandKitV1(kit()));
    expect(await digestBrandKitV1(reordered)).toBe(await digestBrandKitV1(kit()));
    expect(await digestBrandKitV1(kit())).toMatch(/^[a-f0-9]{64}$/u);
  });

  it('refuses to canonicalise or digest an invalid kit', async () => {
    expect(() => canonicalBrandKitV1({ ...kit(), colors: [] })).toThrow(TypeError);
    await expect(digestBrandKitV1({ ...kit(), colors: [] })).rejects.toThrow(TypeError);
  });

  it('describes itself with indices and units inline', () => {
    const text = describeBrandKitV1(parsed());

    expect(text).toContain('#0 primary=#123456');
    expect(text).toContain('#1 text=Inter');
    expect(text).toContain('display 1200pm/10500bp w700 track -200bp');
    expect(text).toContain('voice=[plain-language, confident]');
  });

  it('describes an empty optional list without inventing one', () => {
    const bare = parseBrandKitV1({ ...kit(), fonts: [], typeScale: [], spacingScale: [], voice: [], doNot: [] });
    if (!bare) throw new Error('Expected a colours-only kit to parse.');

    expect(describeBrandKitV1(bare)).toContain('fonts=[none]');
    expect(brandKitFactsV1(bare).fontFamilies).toEqual([]);
  });
});
