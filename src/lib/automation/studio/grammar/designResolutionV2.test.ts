import { describe, expect, it } from 'vitest';
import { FALLBACK_FONT_CATALOG } from '@/lib/shell/fontCatalog';
import {
  createDesignResolutionContextV2,
  designColorWithAlphaV2,
  resolveDesignColorV2,
  resolveDesignCopyV2,
  resolveDesignFontV2,
  type DesignCopySourceV2,
} from './designResolutionV2';
import {
  DESIGN_FONT_CATALOG_IDS_V2,
  DESIGN_SYSTEM_COLORS_V2,
  DESIGN_SYSTEM_COLOR_IDS_V2,
  DESIGN_TEXT_SOURCES_V2,
  type DesignTextRunV2,
  type DesignTextSourceV2,
  type StudioDigestV2,
} from './designSpecV2';
import { fixtureReferenceFactsV2, FIXTURE_REFERENCE_DIGEST_V2 } from '@/lib/automation/studio/candidates/v2/__fixtures__/designSpecV2';

const digest = FIXTURE_REFERENCE_DIGEST_V2 as StudioDigestV2;
const other = 'b'.repeat(64) as StudioDigestV2;

const withKit = createDesignResolutionContextV2({
  kit: { colors: ['#FF6B35', 'not-a-colour', '#abc'], fontFamilies: ['"Brand Sans", sans-serif', '  '] },
  referenceFacts: [[digest, fixtureReferenceFactsV2()]],
});
const withoutKit = createDesignResolutionContextV2({ kit: null, referenceFacts: [[digest, fixtureReferenceFactsV2()]] });

const run = (textSource: DesignTextSourceV2, authoredText: string | null = null): DesignTextRunV2 => ({
  textSource, authoredText, step: 'body', token: 'ink', weightDelta: 0, italic: false,
});

const brief: DesignCopySourceV2 = {
  objective: 'Open the archive',
  hierarchy: ['Twenty years', 'Second rung'],
  requiredCopy: ['First line', 'Second line'],
};

describe('Design Spec V2 colour resolution', () => {
  it('resolves every shipped system colour, which is the only literal table V2 admits', () => {
    for (const id of DESIGN_SYSTEM_COLOR_IDS_V2) {
      expect(resolveDesignColorV2({ source: 'system', id }, withoutKit)).toBe(DESIGN_SYSTEM_COLORS_V2[id]);
    }
  });

  it('canonicalizes a brand slot to lowercase and refuses anything that is not six hex digits', () => {
    // Case is representation, so it is canonicalized. A three-digit shorthand or
    // a colour name is refused rather than expanded: a half-understood colour
    // would paint something the operator never chose.
    expect(resolveDesignColorV2({ source: 'brand', index: 0 }, withKit)).toBe('#ff6b35');
    expect(resolveDesignColorV2({ source: 'brand', index: 1 }, withKit)).toBeNull();
    expect(resolveDesignColorV2({ source: 'brand', index: 2 }, withKit)).toBeNull();
    expect(resolveDesignColorV2({ source: 'brand', index: 7 }, withKit)).toBeNull();
  });

  it('refuses every brand slot when there is no kit rather than falling back to a default', () => {
    // This is the whole of ADR 0040 in one assertion: a spec authored against a
    // kit must not render against no kit, because the result would be a poster
    // that is off-brand with nothing anywhere saying so.
    for (let index = 0; index < 8; index += 1) {
      expect(resolveDesignColorV2({ source: 'brand', index }, withoutKit)).toBeNull();
    }
  });

  it('indexes a reference palette by rank and refuses a rank the reference does not reach', () => {
    expect(resolveDesignColorV2({ source: 'reference', digest, rank: 0 }, withoutKit)).toBe('#7a3b2e');
    expect(resolveDesignColorV2({ source: 'reference', digest, rank: 2 }, withoutKit)).toBe('#20303a');
    expect(resolveDesignColorV2({ source: 'reference', digest, rank: 3 }, withoutKit)).toBeNull();
    expect(resolveDesignColorV2({ source: 'reference', digest: other, rank: 0 }, withoutKit)).toBeNull();
  });
});

describe('Design Spec V2 font resolution', () => {
  it('resolves all fifteen catalog ids through the shipped catalog, with no private copy', () => {
    const byId = new Map(FALLBACK_FONT_CATALOG.map((entry) => [entry.id, entry.value] as const));
    expect(DESIGN_FONT_CATALOG_IDS_V2).toHaveLength(15);
    for (const id of DESIGN_FONT_CATALOG_IDS_V2) {
      const resolved = resolveDesignFontV2({ source: 'catalog', id }, withoutKit);
      expect(resolved, id).toBe(byId.get(`fallback:${id}`));
      expect(resolved, id).toBeTruthy();
    }
  });

  it('resolves a brand font slot and refuses a blank or absent one', () => {
    expect(resolveDesignFontV2({ source: 'brand', index: 0 }, withKit)).toBe('"Brand Sans", sans-serif');
    expect(resolveDesignFontV2({ source: 'brand', index: 1 }, withKit)).toBeNull();
    expect(resolveDesignFontV2({ source: 'brand', index: 2 }, withKit)).toBeNull();
    expect(resolveDesignFontV2({ source: 'brand', index: 0 }, withoutKit)).toBeNull();
  });
});

describe('Design Spec V2 copy resolution', () => {
  it('routes every declared text source to the slot it names', () => {
    const long: DesignCopySourceV2 = {
      objective: 'objective',
      hierarchy: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7', 'h8'],
      requiredCopy: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'],
    };
    const expected: Readonly<Record<DesignTextSourceV2, string>> = {
      'brief-objective': 'objective',
      authored: 'written here',
      'brief-required-copy-1': 'c1',
      'brief-required-copy-2': 'c2',
      'brief-required-copy-3': 'c3',
      'brief-required-copy-4': 'c4',
      'brief-required-copy-5': 'c5',
      'brief-required-copy-6': 'c6',
      'brief-required-copy-7': 'c7',
      'brief-required-copy-8': 'c8',
      'brief-hierarchy-1': 'h1',
      'brief-hierarchy-2': 'h2',
      'brief-hierarchy-3': 'h3',
      'brief-hierarchy-4': 'h4',
      'brief-hierarchy-5': 'h5',
      'brief-hierarchy-6': 'h6',
      'brief-hierarchy-7': 'h7',
      'brief-hierarchy-8': 'h8',
    };
    // Every source the grammar declares is exercised, so a nineteenth added
    // later cannot ship untested.
    expect(DESIGN_TEXT_SOURCES_V2).toHaveLength(18);
    for (const source of DESIGN_TEXT_SOURCES_V2) {
      expect(resolveDesignCopyV2(run(source, 'written here'), long), source).toBe(expected[source]);
    }
  });

  it('refuses a brief slot the brief does not fill instead of padding the composition', () => {
    expect(resolveDesignCopyV2(run('brief-required-copy-3'), brief)).toBeNull();
    expect(resolveDesignCopyV2(run('brief-hierarchy-3'), brief)).toBeNull();
    expect(resolveDesignCopyV2(run('brief-required-copy-2'), brief)).toBe('Second line');
  });
});

describe('Design Spec V2 token alpha', () => {
  it('keeps an opaque token six digits and folds a partial token into eight', () => {
    // Six digits for an opaque colour keeps a V2 text layer byte-identical to a
    // hand-authored one, which is what keeps it editable with the same tools.
    expect(designColorWithAlphaV2('#245fc7', 10_000)).toBe('#245fc7');
    expect(designColorWithAlphaV2('#245fc7', 6_000)).toBe('#245fc799');
    expect(designColorWithAlphaV2('#245fc7', 0)).toBe('#245fc700');
  });
});

describe('Design Spec V2 resolution context', () => {
  it('copies the caller maps so a context cannot change under a compile', () => {
    const facts = new Map([[digest, fixtureReferenceFactsV2()]]);
    const context = createDesignResolutionContextV2({ kit: null, referenceFacts: facts });
    facts.clear();
    expect(resolveDesignColorV2({ source: 'reference', digest, rank: 0 }, context)).toBe('#7a3b2e');
  });
});
