import { describe, expect, it } from 'vitest';

import {
  composeDesignCouncilSpecV2,
  createDesignCouncilReplyParserV2,
  designCouncilDirectionDigestV2,
  sealDesignCouncilDirectionV2,
  verifyDesignCouncilDirectionV2,
  DESIGN_COUNCIL_BINDING_FIELDS_V2,
  DESIGN_COUNCIL_SPEC_BODY_FIELDS_V2,
  type DesignCouncilDirectionV2,
} from './designCouncilReply';
import { DESIGN_COUNCIL_BUDGETS_V2, DESIGN_COUNCIL_MANDATES_V2, DESIGN_COUNCIL_V2 } from './designCouncilRoles';
import { parseDesignCandidateSpecV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import {
  COUNCIL_BINDINGS,
  COUNCIL_BRIEF_DIGEST,
  councilSpecBody,
} from './__fixtures__/designCouncilFixtures';

async function parserFor(role: 'art-director' | 'layout-type' = 'art-director') {
  const directionDigest = await designCouncilDirectionDigestV2(role, COUNCIL_BRIEF_DIGEST);
  return createDesignCouncilReplyParserV2({ bindings: COUNCIL_BINDINGS, directionDigest, role });
}

function reply(spec: unknown, overrides: Record<string, unknown> = {}): unknown {
  return JSON.parse(JSON.stringify({
    version: DESIGN_COUNCIL_V2,
    kind: 'design-council-reply',
    role: 'art-director',
    title: 'Wide Ground',
    spec,
    ...overrides,
  }));
}

describe('design council reply grammar', () => {
  it('composes the harness bindings with the authored body and admits the result', async () => {
    const parser = await parserFor();
    const admitted = parser.parse(reply(councilSpecBody('wide')));

    expect(admitted.title).toBe('Wide Ground');
    // Every binding came from the harness, none from the reply.
    expect(admitted.spec.briefDigest).toBe(COUNCIL_BINDINGS.briefDigest);
    expect(admitted.spec.brandKitDigest).toBe(COUNCIL_BINDINGS.brandKitDigest);
    expect(admitted.spec.referenceBoardDigest).toBe(COUNCIL_BINDINGS.referenceBoardDigest);
    expect(admitted.spec.source).toEqual(COUNCIL_BINDINGS.source);
    expect(admitted.spec.directionDigest)
      .toBe(await designCouncilDirectionDigestV2('art-director', COUNCIL_BRIEF_DIGEST));
    expect(parser.lastRefusal()).toBeNull();
  });

  it('partitions the specification into exactly the bindings and the body', () => {
    const parsed = parseDesignCandidateSpecV2(
      composeDesignCouncilSpecV2(COUNCIL_BINDINGS, 'e'.repeat(64), councilSpecBody('wide')),
    );
    expect(parsed).not.toBeNull();

    const fields = [...DESIGN_COUNCIL_BINDING_FIELDS_V2, ...DESIGN_COUNCIL_SPEC_BODY_FIELDS_V2].sort();
    expect(Object.keys(parsed!).sort()).toEqual(fields);
    // Neither list may claim a field the other one owns.
    expect(DESIGN_COUNCIL_BINDING_FIELDS_V2.some((field) =>
      (DESIGN_COUNCIL_SPEC_BODY_FIELDS_V2 as readonly string[]).includes(field))).toBe(false);
  });

  it('gives the same direction digest to the same role and brief, and a different one to another role', async () => {
    const director = await designCouncilDirectionDigestV2('art-director', COUNCIL_BRIEF_DIGEST);
    const layout = await designCouncilDirectionDigestV2('layout-type', COUNCIL_BRIEF_DIGEST);
    const otherBrief = await designCouncilDirectionDigestV2('art-director', 'f'.repeat(64));

    expect(director).toBe(await designCouncilDirectionDigestV2('art-director', COUNCIL_BRIEF_DIGEST));
    expect(director).not.toBe(layout);
    expect(director).not.toBe(otherBrief);
  });
});

describe('design council reply refusal matrix', () => {
  it('refuses a body that authors a harness-owned binding, and says which rule broke', async () => {
    for (const field of DESIGN_COUNCIL_BINDING_FIELDS_V2) {
      const parser = await parserFor();
      const body = { ...councilSpecBody('wide'), [field]: 'x'.repeat(64) };

      expect(() => parser.parse(reply(body))).toThrow();
      expect(parser.lastRefusal()).toBe('binding-field-authored');
    }
  });

  it('refuses a raw hex colour rather than resolving it to the nearest token', async () => {
    const parser = await parserFor();
    const body = councilSpecBody('wide') as { palette: { tokens: Record<string, unknown>[] } };
    body.palette.tokens[0]!.from = { source: 'system', id: '#1c1d21' };

    expect(() => parser.parse(reply(body))).toThrow();
    expect(parser.lastRefusal()).toBe('spec-grammar-refused');
  });

  it('refuses a role that answered for someone else', async () => {
    const parser = await parserFor('layout-type');

    expect(() => parser.parse(reply(councilSpecBody('wide')))).toThrow();
    expect(parser.lastRefusal()).toBe('role-mismatch');
  });

  it('refuses a role that returned two specifications', async () => {
    const two = await parserFor();
    expect(() => two.parse(reply([councilSpecBody('wide'), councilSpecBody('left')]))).toThrow();
    expect(two.lastRefusal()).toBe('body-grammar-refused');

    const extra = await parserFor();
    expect(() => extra.parse(reply(councilSpecBody('wide'), { spec2: councilSpecBody('left') }))).toThrow();
    expect(extra.lastRefusal()).toBe('reply-grammar-refused');
  });

  it('refuses a specification the pinned parser does not admit', async () => {
    const parser = await parserFor();
    const body = councilSpecBody('wide') as { rationale: { hierarchy: string[] } };
    // Names a text element that does not exist in this specification.
    body.rationale.hierarchy = ['no-such-element'];

    expect(() => parser.parse(reply(body))).toThrow();
    expect(parser.lastRefusal()).toBe('spec-grammar-refused');
  });

  it('refuses an over-long or control-bearing title', async () => {
    const long = await parserFor();
    expect(() => long.parse(reply(councilSpecBody('wide'), {
      title: 'a'.repeat(DESIGN_COUNCIL_BUDGETS_V2.maxTitleChars + 1),
    }))).toThrow();
    expect(long.lastRefusal()).toBe('title-refused');

    const control = await parserFor();
    expect(() => control.parse(reply(councilSpecBody('wide'), { title: 'Wide\u0007Ground' }))).toThrow();
    expect(control.lastRefusal()).toBe('title-refused');
  });

  it('refuses a reply that is not the council reply grammar at all', async () => {
    const parser = await parserFor();
    expect(() => parser.parse({ hello: 'there' })).toThrow();
    expect(parser.lastRefusal()).toBe('reply-grammar-refused');
  });
});

describe('design council direction verification', () => {
  async function sealed(): Promise<DesignCouncilDirectionV2> {
    const parser = await parserFor();
    return sealDesignCouncilDirectionV2(parser.parse(reply(councilSpecBody('wide'))), 1);
  }

  it('admits a direction it re-derives from its own parts', async () => {
    const direction = await sealed();

    expect(await verifyDesignCouncilDirectionV2(direction, COUNCIL_BINDINGS)).toBe(true);
    expect(direction.mandate).toBe(DESIGN_COUNCIL_MANDATES_V2['art-director'].mandate);
    expect(direction.authoredBy).toBe('provider-authored');
  });

  it('refuses a direction whose specification was swapped behind its digest', async () => {
    const direction = await sealed();
    const swapped = { ...direction, spec: parseDesignCandidateSpecV2(
      composeDesignCouncilSpecV2(COUNCIL_BINDINGS, direction.directionDigest, councilSpecBody('left')),
    )! };

    expect(await verifyDesignCouncilDirectionV2(swapped, COUNCIL_BINDINGS)).toBe(false);
  });

  it('refuses a direction bound to a different brief than the one being verified', async () => {
    const direction = await sealed();

    expect(await verifyDesignCouncilDirectionV2(direction, {
      ...COUNCIL_BINDINGS, briefDigest: 'f'.repeat(64),
    })).toBe(false);
  });

  it('refuses a direction wearing a mandate the harness never wrote', async () => {
    const direction = await sealed();

    expect(await verifyDesignCouncilDirectionV2(
      { ...direction, mandate: 'Do whatever you like.' },
      COUNCIL_BINDINGS,
    )).toBe(false);
  });

  it('refuses a preset trying to enter through the authored arm', async () => {
    const direction = await sealed();

    expect(await verifyDesignCouncilDirectionV2(
      { ...direction, authoredBy: 'local-system-preset' } as unknown as DesignCouncilDirectionV2,
      COUNCIL_BINDINGS,
    )).toBe(false);
  });
});
