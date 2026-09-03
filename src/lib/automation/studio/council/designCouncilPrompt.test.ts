import { describe, expect, it } from 'vitest';

import {
  buildDesignCouncilCritiqueRequestV2,
  buildDesignCouncilDirectionRequestV2,
  describeDesignCouncilLegendV2,
  renderDesignCouncilSectionsV2,
  type DesignCouncilSectionIdV2,
  type DesignCouncilSectionV2,
} from './designCouncilPrompt';
import {
  DESIGN_METRIC_UNIT_LEGEND_V1,
  type DesignFindingV1,
} from '@/lib/automation/studio/evaluators/evaluatorPort';
import { DESIGN_METRIC_CAVEATS_V1 } from '@/lib/automation/studio/evaluators/designEvaluation';
import {
  DESIGN_PALETTE_TOKEN_IDS_V2,
  DESIGN_SYSTEM_COLOR_IDS_V2,
  parseDesignCandidateSpecV2,
  type DesignCandidateSpecV2,
} from '@/lib/automation/studio/grammar/designSpecV2';
import { projectDesignCouncilRoleBriefV2 } from './designCouncilRoles';
import { composeDesignCouncilSpecV2 } from './designCouncilReply';
import {
  COUNCIL_BINDINGS,
  COUNCIL_PREVIEW_DIGEST,
  councilBrandKit,
  councilBrief,
  councilFindings,
  councilReferenceFacts,
  councilSpecBody,
} from './__fixtures__/designCouncilFixtures';

const CANDIDATE_DIGEST = '7'.repeat(64);

function spec(): DesignCandidateSpecV2 {
  const parsed = parseDesignCandidateSpecV2(
    composeDesignCouncilSpecV2(COUNCIL_BINDINGS, 'e'.repeat(64), councilSpecBody('wide')),
  );
  if (!parsed) throw new Error('fixture specification must parse');
  return parsed;
}

function order(sections: readonly DesignCouncilSectionV2[], id: DesignCouncilSectionIdV2): number {
  return sections.findIndex((section) => section.id === id);
}

function critique(overrides: Partial<Parameters<typeof buildDesignCouncilCritiqueRequestV2>[0]> = {}) {
  return buildDesignCouncilCritiqueRequestV2({
    candidateDigest: CANDIDATE_DIGEST,
    findings: councilFindings(),
    preview: { byteLength: 40_000, digest: COUNCIL_PREVIEW_DIGEST, height: 1_697, width: 1_200 },
    previewDisposition: 'withheld',
    role: 'brand-accessibility',
    round: 1,
    spec: spec(),
    ...overrides,
  });
}

describe('critique request ordering', () => {
  it('puts the measurements before the picture, and asks for the reconciliation last', () => {
    const sections = critique();

    expect(order(sections, 'findings')).toBeGreaterThanOrEqual(0);
    expect(order(sections, 'findings')).toBeLessThan(order(sections, 'legend'));
    expect(order(sections, 'legend')).toBeLessThan(order(sections, 'rationale'));
    expect(order(sections, 'rationale')).toBeLessThan(order(sections, 'preview'));
    expect(order(sections, 'preview')).toBeLessThan(order(sections, 'reconcile'));
  });

  it('keeps the ordering in the rendered string a transport actually sends', () => {
    const rendered = renderDesignCouncilSectionsV2(critique());

    expect(rendered.indexOf('[findings]')).toBeLessThan(rendered.indexOf('[preview]'));
    expect(rendered.indexOf('[preview]')).toBeLessThan(rendered.indexOf('[reconcile]'));
  });

  it('renders the findings it was given, not a fixed sentence about findings', () => {
    const findings = councilFindings();
    const nudged: readonly DesignFindingV1[] = findings.map((finding, index) => (
      index === 0 ? { ...finding, observedBp: 4_950 } : finding
    ));

    const before = critique({ findings }).find((section) => section.id === 'findings')!.lines.join('\n');
    const after = critique({ findings: nudged }).find((section) => section.id === 'findings')!.lines.join('\n');

    expect(before).toContain('observed=310');
    expect(after).toContain('observed=4950');
    expect(after).not.toContain('observed=310');
  });

  it('carries the unit legend for exactly the units in play, and no others', () => {
    const findings = councilFindings();
    const legend = critique({ findings }).find((section) => section.id === 'legend')!.lines.join('\n');
    const used = new Set(findings.map((finding) => finding.unit));

    for (const unit of used) expect(legend).toContain(DESIGN_METRIC_UNIT_LEGEND_V1[unit]);
    for (const [unit, text] of Object.entries(DESIGN_METRIC_UNIT_LEGEND_V1)) {
      if (!used.has(unit as never)) expect(legend).not.toContain(text);
    }
    expect(describeDesignCouncilLegendV2(findings)).toHaveLength(used.size);
  });

  it('carries the method caveat with the metric whose number would otherwise read too strong', () => {
    const findings: readonly DesignFindingV1[] = [{
      elementId: 'hero', evaluator: 'image-subject-conflict', metric: 'text-over-subject-area',
      observedBp: 10_000, severity: 'concern', targetHiBp: 2_000, targetLoBp: null, unit: 'bp-fraction',
    } as DesignFindingV1];
    const lines = critique({ findings }).find((section) => section.id === 'findings')!.lines.join('\n');

    expect(lines).toContain(DESIGN_METRIC_CAVEATS_V1['text-over-subject-area']!);
  });

  it('never tells a reviewer it saw an image this build cannot send', () => {
    const withheld = critique().find((section) => section.id === 'preview')!.lines.join('\n');
    const granted = critique({ previewDisposition: 'granted' })
      .find((section) => section.id === 'preview')!.lines.join('\n');
    const absent = critique({ preview: null }).find((section) => section.id === 'preview')!.lines.join('\n');

    expect(withheld).toContain('WITHHELD');
    expect(withheld).toContain(COUNCIL_PREVIEW_DIGEST);
    // Consent granted is a fact about permission, not transmission. The granted
    // arm once read "attached under an itemised consent grant", which asserted
    // the reviewer had seen an image that DT2 has no transport to send. Both
    // arms must now say the reviewer has not seen it, and must instruct it not
    // to describe pixels either way.
    expect(granted).toContain('consent grant');
    expect(granted).toContain('have NOT seen it');
    expect(granted).not.toMatch(/\battached\b/u);
    expect(granted).toContain('do not describe pixels you were not shown');
    expect(withheld).toContain('do not describe pixels you were not shown');
    expect(granted).not.toContain('WITHHELD');
    expect(absent).toContain('no preview was rendered');
  });

  it('says plainly when nothing was measured instead of shipping an empty numbers block', () => {
    const sections = critique({ findings: [] });
    const findings = sections.find((section) => section.id === 'findings')!.lines.join('\n');
    const schema = sections.find((section) => section.id === 'revision-schema')!.lines.join('\n');

    expect(findings).toContain('nothing here is measured');
    expect(schema).toContain('evidenceMetric: must be null');
  });

  it('addresses the reply to the element ids this candidate actually has', () => {
    const schema = critique().find((section) => section.id === 'revision-schema')!.lines.join('\n');

    for (const element of spec().elements) expect(schema).toContain(element.id);
    expect(schema).toContain('Any other id is refused.');
  });
});

describe('direction request', () => {
  function request(role: 'art-director' | 'production') {
    return buildDesignCouncilDirectionRequestV2({
      brief: projectDesignCouncilRoleBriefV2({
        brief: councilBrief(), referenceFacts: councilReferenceFacts(), role,
      }),
      kit: councilBrandKit(),
      role,
    });
  }

  it('derives every closed vocabulary from the grammar rather than transcribing it', () => {
    const schema = request('art-director').find((section) => section.id === 'reply-schema')!.lines.join('\n');

    for (const token of DESIGN_PALETTE_TOKEN_IDS_V2) expect(schema).toContain(token);
    for (const colour of DESIGN_SYSTEM_COLOR_IDS_V2) expect(schema).toContain(colour);
    expect(schema).toContain('A literal hex string anywhere in the specification is refused.');
    expect(schema).toContain('a reply that names one is refused, not corrected');
  });

  it('asks two roles two different questions', () => {
    const director = renderDesignCouncilSectionsV2(request('art-director'));
    const production = renderDesignCouncilSectionsV2(request('production'));

    expect(director).not.toBe(production);
    // production owns deliverable fitness and never reads the objective prose.
    expect(director).toContain(councilBrief().objective);
    expect(production).toContain('objective: withheld from this role');
  });

  it('gives a role the slot ordinals for copy it is not shown', () => {
    const brief = councilBrief();
    const production = request('production').find((section) => section.id === 'brief')!.lines.join('\n');

    expect(production).toContain(`required-copy slots: ${brief.requiredCopy.length}`);
    expect(production).not.toContain(brief.requiredCopy[0]!);
    expect(production).toContain('A slot count is not the copy.');
  });

  it('tells a keyless session it has no kit rather than inventing one', () => {
    const sections = buildDesignCouncilDirectionRequestV2({
      brief: projectDesignCouncilRoleBriefV2({
        brief: councilBrief(), referenceFacts: [], role: 'art-director',
      }),
      kit: null,
      role: 'art-director',
    });

    expect(sections.find((section) => section.id === 'kit')!.lines.join('\n')).toContain('no brand kit is bound');
    expect(sections.find((section) => section.id === 'references')!.lines.join('\n'))
      .toContain('no reference facts are in scope');
  });
});
