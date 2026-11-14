
import { type Page, type Route } from '@playwright/test';
import { fingerprintAgentProposalV1, parseAgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';
import { fingerprintAgentResponseCorrelationV2 } from '@/lib/automation/provider/agentCompanion';
import type { AgentSelectRectProposalV2 } from '@/lib/automation/agent/agentObservationContractV2';

export const STATUS_PATH = '/__gimpshop/local-ai/agent/status';
export const PLANNING_STATUS_PATH = '/__gimpshop/local-ai/status';
export const TURN_PATH = '/__gimpshop/local-ai/agent/turn';
export const companionProposalActionIdByPage = new WeakMap<Page, string>();
export interface AgentRequest {
  budget: {
    maxMutations: number;
    maxTurns: number;
    maxVisualObservations: number;
  };
  observation: {
    documentGraph?: {
      activeHandle: string | null;
      layers?: readonly Record<string, unknown>[];
    };
    observationDigest: string;
  };
  readResults?: readonly {
    actionId: string;
    documentRevision: number;
    observationDigest: string;
    result: { metrics: Record<string, unknown>; scope: string };
  }[];
  checkpointDiffResults?: readonly {
    actionId: string;
    observationDigest: string;
    result: {
      algorithm: string;
      baselinePreviewDigest: string;
      metrics: Record<string, number>;
      previewDigest: string;
      revision: number;
      scope: string;
    };
  }[];
  journal: readonly {
    revisionAfter: number;
    revisionBefore: number;
    sideEffect: string;
    tool: string;
  }[];
  operatorFeedback?: { consentAcknowledged: boolean; text: string };
  runId: string;
  turn: number;
}

export async function installReadyCompanion(
  page: Page,
  proposalForTurn: (
    turn: number,
    request: AgentRequest,
  ) => Record<string, unknown> | Promise<Record<string, unknown>>,
  options: {
    readonly failOnTurn?: number;
    readonly onResponse?: (response: {
      actionId: string;
      proposal: Readonly<Record<string, unknown>>;
      request: AgentRequest;
    }) => void;
    readonly uniqueActionIdsByRequestOrdinal?: boolean;
  } = {},
): Promise<() => number> {
  let turnRequests = 0;
  await page.route('**' + STATUS_PATH, async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        model: 'gemini-3.6-flash',
        profile: 'agentic-reasoning-v1',
        ready: true,
      }),
      status: 200,
    });
  });
  await page.route('**' + PLANNING_STATUS_PATH, async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        model: 'gemini-3.6-flash',
        planningProfiles: ['fast', 'reasoning'],
        provider: 'Gemini',
        ready: true,
        regionSuggestionsReady: true,
      }),
      status: 200,
    });
  });
  await page.route('**' + TURN_PATH, async (route: Route) => {
    turnRequests += 1;
    const request = route.request().postDataJSON() as AgentRequest;
    if (request.turn === options.failOnTurn) {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ proposal: null }),
        status: 200,
      });
      return;
    }
    const fixtureResponse = await proposalForTurn(request.turn, request);
    // ADR 0009 narration: a fixture may attach optional top-level `intent`
    // and/or `expectation` strings. They are display/advisory envelope fields,
    // never proposal keys, so strip them before the proposal grammar runs and
    // correlate them through the narration-domain response digest instead.
    const {
      expectation: fixtureExpectation,
      intent: fixtureIntent,
      ...proposal
    } = fixtureResponse as Record<string, unknown> & {
      expectation?: unknown;
      intent?: unknown;
    };
    const narration =
      typeof fixtureIntent === 'string' ||
      typeof fixtureExpectation === 'string'
        ? {
            expectation:
              typeof fixtureExpectation === 'string'
                ? fixtureExpectation
                : null,
            intent: typeof fixtureIntent === 'string' ? fixtureIntent : null,
          }
        : null;
    // `select_rect` is a V2-only provider declaration. The browser response
    // carries its validated payload alongside the generic V1 review proposal;
    // do not admit it into the V1 tool-name union just to make this fixture
    // parse.
    const isSelectRectProposal = proposal.tool === 'gimpshop.select_rect';
    const parsedProposal = parseAgentProposalV1(
      isSelectRectProposal
        ? { kind: 'local-region-review', reasonCode: 'human-choice-required' }
        : proposal,
    );
    if (!parsedProposal)
      throw new Error(
        'Agent Run browser fixture returned an invalid proposal.',
      );
    const { actionDigest } = isSelectRectProposal
      ? await fingerprintAgentResponseCorrelationV2(
          parsedProposal,
          proposal.args as AgentSelectRectProposalV2,
        )
      : narration
        ? await fingerprintAgentResponseCorrelationV2(
            parsedProposal,
            undefined,
            narration,
          )
        : await fingerprintAgentProposalV1(parsedProposal);
    const actionId = 'browser-action-' + (
      options.uniqueActionIdsByRequestOrdinal ? turnRequests : request.turn
    ).toString();
    companionProposalActionIdByPage.set(page, actionId);
    options.onResponse?.({ actionId, proposal, request });
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        proposal: {
          actionDigest,
          actionId,
          basedOnObservationDigest: request.observation.observationDigest,
          model: 'gemini-3.6-flash',
          profile: 'agentic-reasoning-v1',
          proposal: parsedProposal,
          runId: request.runId,
          turn: request.turn,
          version: 'agent-run-v1',
          ...(isSelectRectProposal ? { reviewProposalV2: proposal.args } : {}),
          ...(narration && narration.intent !== null
            ? { intent: narration.intent }
            : {}),
          ...(narration && narration.expectation !== null
            ? { expectation: narration.expectation }
            : {}),
        },
      }),
      status: 200,
    });
  });
  return () => turnRequests;
}
