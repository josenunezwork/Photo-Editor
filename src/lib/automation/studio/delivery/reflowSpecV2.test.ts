import { describe, expect, it } from 'vitest';
import {
  DESIGN_REFLOW_ANCHORS_V2,
  DESIGN_REFLOW_GROWTHS_V2,
  bindDesignReflowSpecV2,
  designReflowDropsAtAspectV2,
  digestDesignReflowSpecV2,
  parseDesignReflowSpecV2,
} from './reflowSpecV2';
import { fixtureSpecDigestV2, parsedFixtureSpecV2 } from './__fixtures__/deliveryFixtures';

const SPEC_DIGEST = '1'.repeat(64);

function rule(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    elementId: 'headline', anchor: 'top-left', growth: 'proportional',
    dropBelowAspectBp: null, dropAboveAspectBp: null, ...overrides,
  };
}

function record(rules: Record<string, unknown>[], specDigest = SPEC_DIGEST): Record<string, unknown> {
  return { version: 'design-reflow-spec-v2', kind: 'design-reflow-spec-v2', specDigest, rules };
}

describe('reflow sidecar grammar', () => {
  it('parses a well-formed record and freezes it', () => {
    const parsed = parseDesignReflowSpecV2(record([rule()]));
    expect(parsed?.rules).toHaveLength(1);
    expect(parsed?.rules[0]?.anchor).toBe('top-left');
    expect(Object.isFrozen(parsed)).toBe(true);
  });

  it('admits every declared anchor and growth', () => {
    for (const anchor of DESIGN_REFLOW_ANCHORS_V2) {
      expect(parseDesignReflowSpecV2(record([rule({ anchor })]))).not.toBeNull();
    }
    for (const growth of DESIGN_REFLOW_GROWTHS_V2) {
      expect(parseDesignReflowSpecV2(record([rule({ growth })]))).not.toBeNull();
    }
  });

  it('refuses rather than repairs: unknown anchor, unknown growth, extra key, duplicate id', () => {
    expect(parseDesignReflowSpecV2(record([rule({ anchor: 'middle' })]))).toBeNull();
    expect(parseDesignReflowSpecV2(record([rule({ growth: 'stretch' })]))).toBeNull();
    expect(parseDesignReflowSpecV2(record([{ ...rule(), extra: 1 }]))).toBeNull();
    expect(parseDesignReflowSpecV2(record([rule(), rule()]))).toBeNull();
    expect(parseDesignReflowSpecV2(record([rule({ elementId: 'Headline' })]))).toBeNull();
    expect(parseDesignReflowSpecV2(record([rule()], 'short'))).toBeNull();
  });

  it('refuses a drop window that would remove the element at every aspect', () => {
    expect(parseDesignReflowSpecV2(record([rule({ dropBelowAspectBp: 20_000, dropAboveAspectBp: 5_000 })]))).toBeNull();
    expect(parseDesignReflowSpecV2(record([rule({ dropBelowAspectBp: 5_000, dropAboveAspectBp: 5_000 })]))).toBeNull();
    expect(parseDesignReflowSpecV2(record([rule({ dropBelowAspectBp: 5_000, dropAboveAspectBp: 20_000 })]))).not.toBeNull();
  });

  it('refuses a non-integer or out-of-range aspect threshold', () => {
    expect(parseDesignReflowSpecV2(record([rule({ dropBelowAspectBp: 5_000.5 })]))).toBeNull();
    expect(parseDesignReflowSpecV2(record([rule({ dropBelowAspectBp: 0 })]))).toBeNull();
    expect(parseDesignReflowSpecV2(record([rule({ dropBelowAspectBp: 2_000_000 })]))).toBeNull();
  });

  it('digests two records with different rules differently and the same record identically', async () => {
    const a = await digestDesignReflowSpecV2(record([rule()]));
    const b = await digestDesignReflowSpecV2(record([rule()]));
    const c = await digestDesignReflowSpecV2(record([rule({ anchor: 'bottom-right' })]));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('drops on both sides of a declared window, inclusively', () => {
    const parsed = parseDesignReflowSpecV2(record([rule({ dropBelowAspectBp: 6_000, dropAboveAspectBp: 20_000 })]));
    const only = parsed!.rules[0]!;
    expect(designReflowDropsAtAspectV2(only, 5_999)).toBe(true);
    expect(designReflowDropsAtAspectV2(only, 6_000)).toBe(true);
    expect(designReflowDropsAtAspectV2(only, 6_001)).toBe(false);
    expect(designReflowDropsAtAspectV2(only, 19_999)).toBe(false);
    expect(designReflowDropsAtAspectV2(only, 20_000)).toBe(true);
  });
});

describe('reflow sidecar binding', () => {
  it('binds a record whose digest is the digest of this specification', async () => {
    const spec = parsedFixtureSpecV2();
    const digest = await fixtureSpecDigestV2(spec);
    const bound = bindDesignReflowSpecV2(spec, digest, record([rule()], digest));
    expect(bound.code).toBe('bound');
  });

  it('refuses a record authored against a different specification', async () => {
    const spec = parsedFixtureSpecV2();
    const digest = await fixtureSpecDigestV2(spec);
    const bound = bindDesignReflowSpecV2(spec, digest, record([rule()], SPEC_DIGEST));
    expect(bound.code).toBe('spec-digest-mismatch');
  });

  it('refuses a rule for an element the specification does not have', async () => {
    const spec = parsedFixtureSpecV2();
    const digest = await fixtureSpecDigestV2(spec);
    const bound = bindDesignReflowSpecV2(spec, digest, record([rule({ elementId: 'ghost' })], digest));
    expect(bound).toMatchObject({ code: 'unknown-element', elementId: 'ghost' });
  });

  it('refuses a rule for a treatment, which has no frame to anchor', async () => {
    const spec = parsedFixtureSpecV2();
    const digest = await fixtureSpecDigestV2(spec);
    const bound = bindDesignReflowSpecV2(spec, digest, record([rule({ elementId: 'look' })], digest));
    expect(bound).toMatchObject({ code: 'treatment-rule', elementId: 'look' });
  });

  it('accepts a specification whose elements are only partly ruled', async () => {
    const spec = parsedFixtureSpecV2();
    const digest = await fixtureSpecDigestV2(spec);
    const bound = bindDesignReflowSpecV2(spec, digest, record([rule()], digest));
    expect(bound.code).toBe('bound');
    // One rule for ten elements is legal; the rest are the flagged default.
    expect(spec.elements.length).toBeGreaterThan(1);
  });
});
