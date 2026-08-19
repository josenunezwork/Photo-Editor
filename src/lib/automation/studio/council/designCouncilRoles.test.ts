import { describe, expect, it } from 'vitest';

import {
  COUNCIL_BRIEF_CLAUSE_IDS_V2,
  COUNCIL_REFERENCE_ROLE_SCOPE_V2,
  DESIGN_COUNCIL_BUDGETS_V2,
  DESIGN_COUNCIL_MANDATES_V2,
  DESIGN_COUNCIL_ROLES_V2,
  describeCouncilKitSlicesV2,
  projectDesignCouncilRoleBriefV2,
  selectDesignCouncilRolesV2,
} from './designCouncilRoles';
import { createCreativeCouncilRoleInputV1 } from './creativeCouncil';
import {
  councilBrandKit,
  councilBrandPolicy,
  councilBrief,
  councilReferenceBoard,
  councilReferenceFacts,
} from './__fixtures__/designCouncilFixtures';

describe('design council role slicing', () => {
  it('gives different roles genuinely different questions', () => {
    const slices = DESIGN_COUNCIL_ROLES_V2.map((role) => projectDesignCouncilRoleBriefV2({
      brief: councilBrief(), referenceFacts: councilReferenceFacts(), role,
    }));

    // If every role saw the same clauses, the only remaining source of variation
    // between directions would be sampling temperature.
    const shapes = new Set(slices.map((slice) => slice.clauses.join(',')));
    expect(shapes.size).toBeGreaterThan(1);
    const mandates = new Set(slices.map((slice) => slice.mandate));
    expect(mandates.size).toBe(DESIGN_COUNCIL_ROLES_V2.length);
  });

  it('withholds clause text but never the slot counts', () => {
    const brief = councilBrief();
    const imageColor = projectDesignCouncilRoleBriefV2({
      brief, referenceFacts: councilReferenceFacts(), role: 'image-color',
    });

    // image-color owns colour, not copy: it must not read the required copy...
    expect(imageColor.clauses).not.toContain('required-copy');
    expect(imageColor.requiredCopy).toBeNull();
    // ...but it still has to be able to place the slots it cannot read.
    expect(imageColor.requiredCopySlotCount).toBe(brief.requiredCopy.length);
    expect(imageColor.hierarchySlotCount).toBe(brief.hierarchy.length);
    expect(imageColor.objective).toBe(brief.objective);
  });

  it('reads every brief clause somewhere across the council', () => {
    const seen = new Set(DESIGN_COUNCIL_ROLES_V2.flatMap((role) => [...DESIGN_COUNCIL_MANDATES_V2[role].briefClauses]));

    // A clause no role reads is a clause the operator typed into a void.
    expect([...seen].sort()).toEqual([...COUNCIL_BRIEF_CLAUSE_IDS_V2].sort());
  });

  it('filters reference facts by the same table the V1 board filter uses', () => {
    const board = councilReferenceBoard();
    const facts = councilReferenceFacts();

    for (const role of DESIGN_COUNCIL_ROLES_V2) {
      const v1 = createCreativeCouncilRoleInputV1({
        brandPolicy: councilBrandPolicy(), brief: councilBrief(), references: board, role,
      });
      const v2 = projectDesignCouncilRoleBriefV2({ brief: councilBrief(), referenceFacts: facts, role });

      // Same board, same roles, one table: the digests each side admits agree.
      expect(v2.referenceFacts.map((entry) => entry.digest).sort())
        .toEqual(v1.references.map((entry) => entry.digest).sort());
    }
  });

  it('never shows a role a reference role its scope excludes', () => {
    const facts = councilReferenceFacts();
    const imageColor = projectDesignCouncilRoleBriefV2({ brief: councilBrief(), referenceFacts: facts, role: 'image-color' });
    const layoutType = projectDesignCouncilRoleBriefV2({ brief: councilBrief(), referenceFacts: facts, role: 'layout-type' });

    expect(COUNCIL_REFERENCE_ROLE_SCOPE_V2['image-color']).not.toContain('typography');
    expect(imageColor.referenceFacts.map((entry) => entry.role)).not.toContain('typography');
    expect(COUNCIL_REFERENCE_ROLE_SCOPE_V2['layout-type']).not.toContain('palette');
    expect(layoutType.referenceFacts.map((entry) => entry.role)).not.toContain('palette');
  });
});

describe('design council kit slices', () => {
  it('withholds the values a role may not use, not merely the heading', () => {
    const kit = councilBrandKit();
    const production = describeCouncilKitSlicesV2(kit, DESIGN_COUNCIL_MANDATES_V2.production.kitSections).join('\n');
    const accessibility = describeCouncilKitSlicesV2(kit, DESIGN_COUNCIL_MANDATES_V2['brand-accessibility'].kitSections).join('\n');

    expect(DESIGN_COUNCIL_MANDATES_V2.production.kitSections).not.toContain('fonts');
    expect(production).not.toContain(kit.fonts[0]!.family);
    expect(production).not.toContain(kit.colors[0]!.hex);
    // brand-accessibility owns conformance, so it does get the literal values.
    expect(accessibility).toContain(kit.fonts[0]!.family);
    expect(accessibility).toContain(kit.colors[0]!.hex);
  });

  it('states the index a colour or font reference will name', () => {
    const kit = councilBrandKit();
    const lines = describeCouncilKitSlicesV2(kit, ['colors', 'fonts']);

    kit.colors.forEach((entry, index) => expect(lines.join('\n')).toContain(`index ${index} = ${entry.slot} ${entry.hex}`));
    kit.fonts.forEach((entry, index) => expect(lines.join('\n')).toContain(`index ${index} = ${entry.slot} ${entry.family}`));
  });
});

describe('design council seating', () => {
  it('keeps a smaller council a prefix of a larger one', () => {
    const two = selectDesignCouncilRolesV2(2);
    const three = selectDesignCouncilRolesV2(3);

    expect(two).not.toBeNull();
    expect(three).not.toBeNull();
    // A smaller budget must change how many designers are consulted, never which.
    expect(three!.slice(0, 2)).toEqual(two);
  });

  it('refuses a council outside its declared size', () => {
    expect(selectDesignCouncilRolesV2(0)).toBeNull();
    expect(selectDesignCouncilRolesV2(DESIGN_COUNCIL_BUDGETS_V2.maxDirections + 1)).toBeNull();
    expect(selectDesignCouncilRolesV2(2.5)).toBeNull();
    expect(selectDesignCouncilRolesV2(Number.NaN)).toBeNull();
    expect(selectDesignCouncilRolesV2(DESIGN_COUNCIL_BUDGETS_V2.maxDirections)?.length)
      .toBe(DESIGN_COUNCIL_BUDGETS_V2.maxDirections);
  });
});
