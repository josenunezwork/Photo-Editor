import { describe, expect, it } from 'vitest';

import type { Document as EditorDocument } from '@/model/Document';

import {
  deriveAgentRunWorkspaceStateV1,
  type AgentRunDerivedSnapshotV1,
} from './runDerivedState';

function snapshotFor(
  overrides: Partial<AgentRunDerivedSnapshotV1> = {},
): AgentRunDerivedSnapshotV1 {
  return {
    browserProviderArmed: false,
    browserTransportBound: false,
    companionState: 'ready',
    controllerLive: false,
    currentDocument: null,
    effectiveRunSource: 'local-planner',
    localAiCompanionEnabled: true,
    lockedProviderTransportKind: null,
    lockedRunSource: 'gemini',
    providerTransportKind: 'companion',
    runId: null,
    stage: 'idle',
    storedBrowserProviders: [],
    ...overrides,
  };
}

describe('deriveAgentRunWorkspaceStateV1', () => {
  it('reads idle, finished, and stopped as terminal and maps the receipt stage', () => {
    expect(deriveAgentRunWorkspaceStateV1(snapshotFor({ stage: 'idle' })))
      .toMatchObject({ receiptStage: 'idle', terminalStage: true });
    expect(deriveAgentRunWorkspaceStateV1(snapshotFor({ stage: 'paused' })))
      .toMatchObject({ receiptStage: 'paused', terminalStage: false });
    expect(deriveAgentRunWorkspaceStateV1(snapshotFor({ stage: 'executing' })))
      .toMatchObject({ receiptStage: 'active', terminalStage: false });
  });

  it('uses the locked source while a run lives and the draft source otherwise', () => {
    const idle = deriveAgentRunWorkspaceStateV1(
      snapshotFor({ effectiveRunSource: 'local-planner' }),
    );
    expect(idle.activeRunSource).toBe('local-planner');
    const live = deriveAgentRunWorkspaceStateV1(
      snapshotFor({
        companionState: 'unavailable',
        effectiveRunSource: 'local-planner',
        lockedRunSource: 'gemini',
        runId: 'run-1',
        stage: 'executing',
      }),
    );
    // ADR 0046: a live run's sentences must name where its bytes actually go,
    // never the source a new draft would use.
    expect(live.companionReady).toBe(false);
    expect(live.activeRunSource).toBe('gemini');
    expect(live.providerRecipientLabel).toBe('Google Gemini');
    expect(live.goalLocked).toBe(true);
    expect(live.draftRunSource).toBe('gemini');

    const lockedLocal = deriveAgentRunWorkspaceStateV1(
      snapshotFor({
        effectiveRunSource: 'gemini',
        lockedRunSource: 'local-planner',
        runId: 'run-1',
        stage: 'executing',
      }),
    );
    expect(lockedLocal.companionReady).toBe(true);
    expect(lockedLocal.goalLocked).toBe(true);
    expect(lockedLocal.activeRunSource).toBe('local-planner');
    expect(lockedLocal.draftRunSource).toBe('local-planner');
  });

  it('demands the arming gesture for a fresh BYO-key run and only then', () => {
    const fresh = deriveAgentRunWorkspaceStateV1(
      snapshotFor({
        effectiveRunSource: 'openai-browser',
        storedBrowserProviders: ['openai-browser'],
      }),
    );
    expect(fresh.browserProviderNeedsArming).toBe(true);
    expect(fresh.providerRecipientLabel).toBe('OpenAI');
    const armed = deriveAgentRunWorkspaceStateV1(
      snapshotFor({
        browserProviderArmed: true,
        effectiveRunSource: 'openai-browser',
        storedBrowserProviders: ['openai-browser'],
      }),
    );
    expect(armed.browserProviderNeedsArming).toBe(false);
    expect(armed.runSourceReady).toBe(true);
  });

  it('binds BYO-key readiness to the stored key for drafts and the locked transport for live runs', () => {
    const draftWithoutKey = deriveAgentRunWorkspaceStateV1(
      snapshotFor({ effectiveRunSource: 'openai-browser' }),
    );
    expect(draftWithoutKey.browserProviderSourceReady).toBe(false);
    const liveUnbound = deriveAgentRunWorkspaceStateV1(
      snapshotFor({
        browserTransportBound: false,
        lockedRunSource: 'openai-browser',
        runId: 'run-1',
        stage: 'executing',
        // A key stored AFTER dispatch must not make the live run look bound.
        storedBrowserProviders: ['openai-browser'],
      }),
    );
    expect(liveUnbound.browserProviderSourceReady).toBe(false);
    const liveBound = deriveAgentRunWorkspaceStateV1(
      snapshotFor({
        browserTransportBound: true,
        lockedRunSource: 'openai-browser',
        runId: 'run-1',
        stage: 'executing',
      }),
    );
    expect(liveBound.browserProviderSourceReady).toBe(true);
  });

  it('keeps provider readiness bound to the exact transport variant', () => {
    const ready = deriveAgentRunWorkspaceStateV1(
      snapshotFor({ effectiveRunSource: 'gemini' }),
    );
    expect(ready.activeProviderVariant).toBe('companion');
    expect(ready.runSourceReady).toBe(true);
    const mismatched = deriveAgentRunWorkspaceStateV1(
      snapshotFor({
        effectiveRunSource: 'gemini',
        lockedProviderTransportKind: 'hosted',
        runId: 'run-1',
        stage: 'executing',
      }),
    );
    // The run locked the hosted transport; a ready companion is not the
    // transport this run consented to.
    expect(mismatched.activeProviderVariant).toBe('hosted');
    expect(mismatched.runSourceReady).toBe(false);
  });

  it('finds the active layer for the capability context, or reports none', () => {
    const layer = { id: 'layer-1', locked: false };
    const document = {
      activeLayerId: 'layer-1',
      layers: [layer],
    } as unknown as EditorDocument;
    expect(
      deriveAgentRunWorkspaceStateV1(snapshotFor({ currentDocument: document }))
        .activeCapabilityLayer,
    ).toBe(layer);
    expect(
      deriveAgentRunWorkspaceStateV1(snapshotFor()).activeCapabilityLayer,
    ).toBeNull();
  });
});
