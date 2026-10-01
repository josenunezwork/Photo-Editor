import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  AGENT_BROWSER_PROVIDER_SOURCES_V1,
  type AgentRunSourceV1,
} from '@/lib/automation/agent/local/agentLocalPlanner';
import { AGENT_RUN_DEFAULT_BUDGET_V1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  agentRunDirectProviderConsentSentenceV1,
  agentRunDirectProviderTransferSentenceV1,
  agentRunProposalFeedbackDetailSentenceV1,
  agentRunProviderConsentDetailSentenceV1,
  agentRunProviderRecipientLabelV1,
  agentRunProviderSegmentConsentSentenceV1,
} from '@/ui/automation/agentRun/workspace/copy';

/**
 * ADR 0046 regression pin.
 *
 * The consent card, its acknowledgement checkbox, and the "these bytes were
 * sent" lines all name a company. Before the BYO-key sources existed there was
 * only ever one, so the name was written inline in each place — and when a
 * second recipient arrived, an `openai-browser` run asked the operator to
 * approve sending their preview to *Google Gemini* while the bytes went to
 * `api.openai.com`. A consent surface that names the wrong recipient is worse
 * than no consent surface, because the person believes they decided.
 *
 * These tests pin both halves of the fix: the label is correct per source, and
 * the workspace does not reintroduce an inline company name in that copy.
 */
describe('agentRunProviderRecipientLabelV1', () => {
  it('names the company that actually receives each source’s bytes', () => {
    expect(agentRunProviderRecipientLabelV1('openai-browser')).toBe('OpenAI');
    expect(agentRunProviderRecipientLabelV1('gemini-browser')).toBe('Google Gemini');
    expect(agentRunProviderRecipientLabelV1('gemini')).toBe('Google Gemini');
  });

  it('never labels two different recipients with the same name', () => {
    // The bug this file exists for was exactly this collision going unnoticed.
    expect(agentRunProviderRecipientLabelV1('openai-browser')).not.toBe(
      agentRunProviderRecipientLabelV1('gemini-browser'),
    );
  });

  it('gives every BYO-key source a non-empty recipient', () => {
    for (const source of AGENT_BROWSER_PROVIDER_SOURCES_V1) {
      expect(agentRunProviderRecipientLabelV1(source)).toMatch(/\S/);
    }
  });
});

describe('the workspace consent copy derives its recipient', () => {
  const srcRoot = resolve(import.meta.dirname, '..', '..', '..', '..');
  // IMP61D: consent sentences can be assembled in `.ts` hooks and helpers as
  // well as `.tsx` presentation. Admit both, or an offender sentence written
  // into an extracted `.ts` module is invisible to this pin.
  const productionSourceFiles = (root: string): string[] => {
    const files: string[] = [];
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const path = join(root, entry.name);
      if (entry.isDirectory()) files.push(...productionSourceFiles(path));
      else if (/\.tsx?$/u.test(entry.name) && !/\.test\.tsx?$/u.test(entry.name))
        files.push(path);
    }
    return files.sort();
  };
  const productionSources = productionSourceFiles(srcRoot).map((path) => ({
    path,
    source: readFileSync(path, 'utf8'),
  }));
  const normalizedProductionSources = productionSources.map(({ path, source }) => ({
    path,
    source: source.replace(/\s+/gu, ' '),
  }));
  const streamRegionSource = readFileSync(
    new URL('../run/AgentRunStreamRegion.tsx', import.meta.url),
    'utf8',
  ).replace(/\s+/gu, ' ');
  const runDerivedStateSource = readFileSync(
    new URL('../run/runDerivedState.ts', import.meta.url),
    'utf8',
  ).replace(/\s+/gu, ' ');

  it('writes no company name inline in a routed consent or transfer sentence', () => {
    // Scoped deliberately to the sentences that make a claim about where bytes
    // went. Other Gemini mentions (the local companion's own status copy, the
    // connection-help block) name a real, correct thing and are left alone.
    const offenders = [
      /sending this exact preview,[^;]*?to (?:Google Gemini|OpenAI) for this segment/,
      /Interactive S sends (?:Google Gemini|OpenAI) this exact preview/,
      /not sent to (?:Google|OpenAI)\./,
      /nothing was sent to (?:Google|OpenAI)\./,
      /before this (?:Gemini|OpenAI) turn can continue/,
    ];
    for (const { path, source } of normalizedProductionSources)
      for (const pattern of offenders)
        expect(source, `${pattern} was reintroduced in ${path}`).not.toMatch(
          pattern,
        );
  });

  it('binds both typed-feedback disclosures to the active recipient', () => {
    // Templates own the sentences; their render sites supply the recipient
    // from the retained run rather than current source availability.
    const owners = normalizedProductionSources.filter(({ source }) =>
      source.includes('export function agentRunProviderConsentDetailSentenceV1('),
    );
    expect(owners).toHaveLength(1);
    expect(
      owners[0]?.path.endsWith(join('agentRun', 'workspace', 'copy.ts')),
    ).toBe(true);
    expect(streamRegionSource).toMatch(
      /agentRunProviderConsentDetailSentenceV1\( providerRecipientLabel,? \)/u,
    );
    const decisionSource = normalizedProductionSources.find(({ path }) =>
      path.endsWith(join('agentRun', 'run', 'AgentRunDecisionRegion.tsx')),
    )?.source;
    expect(decisionSource).toMatch(
      /feedbackRecipientLabel=\{agentRunProviderRecipientLabelV1\( activeRunSource,? \)\}/u,
    );
    const conversationSource = normalizedProductionSources.find(({ path }) =>
      path.endsWith(join('agentRun', 'AgentConversationThread.tsx')),
    )?.source;
    expect(conversationSource).toContain(
      'agentRunProposalFeedbackDetailSentenceV1(feedbackRecipientLabel)',
    );
  });

  it('derives the active recipient at the run-state boundary', () => {
    expect(runDerivedStateSource).toMatch(
      /const providerRecipientLabel = agentRunProviderRecipientLabelV1\(activeRunSource\)/u,
    );
  });

  it('routes every direct-provider transfer claim through that derived label', () => {
    // Before QR1b the direct transfer, generation consent, and segment-consent
    // sentences called the label helper in JSX. After the legitimate
    // copy-module move they call the three named copy templates with the
    // already-derived prop. Count the anchored owners, not a repo-wide
    // identifier that unrelated status code could satisfy.
    const inlineLabelCalls = streamRegionSource.match(
      /agentRunProviderRecipientLabelV1\( renderedPreview\.runSource,? \)/gu,
    )?.length ?? 0;
    const copyTemplateCalls = streamRegionSource.match(
      /agentRun(?:DirectProvider(?:Transfer|Consent)|ProviderSegmentConsent)SentenceV1\( providerRecipientLabel,/gu,
    )?.length ?? 0;
    expect(inlineLabelCalls + copyTemplateCalls).toBe(3);

    // The post-dispatch reassurance is another recipient-bearing sentence and
    // remains bound to the same derived prop.
    expect(streamRegionSource).toMatch(
      /agentRunProviderDispatchSentenceV1\( providerRecipientLabel,? \)/u,
    );
  });
});

describe('recipient-bound consent copy', () => {
  it('names the supplied recipient in every direct-provider sentence', () => {
    const openai = [
      agentRunDirectProviderTransferSentenceV1('OpenAI', true),
      agentRunDirectProviderConsentSentenceV1(
        'OpenAI',
        AGENT_RUN_DEFAULT_BUDGET_V1,
      ),
      agentRunProviderSegmentConsentSentenceV1('OpenAI', 2),
      agentRunProviderConsentDetailSentenceV1('OpenAI'),
      agentRunProposalFeedbackDetailSentenceV1('OpenAI'),
    ];
    for (const sentence of openai) {
      expect(sentence).toMatch(/OpenAI/);
      expect(sentence).not.toMatch(/Gemini|Google/);
    }
  });

  it('keeps the direct browser disclosure attached to the transfer route only', () => {
    expect(agentRunDirectProviderTransferSentenceV1('OpenAI', true)).toMatch(
      /directly from this browser, billed to your stored API key/,
    );
    expect(agentRunDirectProviderTransferSentenceV1('Google Gemini', false)).not.toMatch(
      /stored API key/,
    );
  });
});

// A source added to the union without a considered recipient would silently
// inherit 'Google Gemini', which is precisely the failure mode above.
const EXHAUSTIVE_CHECK: readonly AgentRunSourceV1[] = [
  'gemini',
  'local-planner',
  ...AGENT_BROWSER_PROVIDER_SOURCES_V1,
];

describe('run-source coverage', () => {
  it('has a considered recipient for every non-local source', () => {
    for (const source of EXHAUSTIVE_CHECK) {
      if (source === 'local-planner') continue;
      expect(agentRunProviderRecipientLabelV1(source)).toMatch(/\S/);
    }
  });
});
