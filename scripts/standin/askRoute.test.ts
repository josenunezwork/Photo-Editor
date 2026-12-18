// @vitest-environment node
/**
 * The typed request of the scripted run (FLOW_REQUEST) must reach the engine, not the device, on the seed's held
 * photo, and a Keep of the engine's answer must make the group offer. The host's routing lives in a component; this
 * checks, in Ask's order, every word rule the submit path applies before the explicit-engine rule
 * (CreativePartnerWorkspaceHost `askInput` then `onInput`), and that rule itself. What only the page can show (no
 * marked area, the send card, Keep publishing the engine fix, the offer rendering) is the browser run's.
 */
import { describe, expect, it } from 'vitest';
import { askProjectExportRequest } from '@/lib/command/askProjectExport';
import { readCreativeAssignmentEarlierReferenceV1 } from '@/lib/automation/agent/creativePartner/earlierKeepWords';
import { isMatchPhotoToOthersRequest, readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { parsePhotoTriageRequest } from '@/lib/library/projectPhotoTriage';
import { isExplicitImageEngineRequest, isGlassRealismEdit, isNonPhotoRequest } from '@/ui/automation/agentRun/creative/partner/askEnginePrompt';
import { isAskHoldWhyQuestion } from '@/ui/automation/agentRun/creative/partner/askProjectHoldWhy';
import { askProjectRepeatFix } from '@/ui/automation/agentRun/creative/partner/askProjectRepeatFix';
import { askPhotoReuseRequest } from '@/ui/automation/agentRun/creative/partner/host/askDocumentConversations';
import { FLOW_HELD, FLOW_READY, FLOW_REQUEST } from './steps';

describe('the scripted run\'s typed request', () => {
  it('passes every earlier rule of Ask\'s submit path untaken', () => {
    expect(parsePhotoTriageRequest(FLOW_REQUEST)).toBeNull();
    expect(isAskHoldWhyQuestion(FLOW_REQUEST)).toBe(false);
    expect(askProjectExportRequest(FLOW_REQUEST)).toBeNull();
    expect(isNonPhotoRequest(FLOW_REQUEST)).toBe(false);
    expect(askPhotoReuseRequest(FLOW_REQUEST)).toBeNull();
    expect(isMatchPhotoToOthersRequest(FLOW_REQUEST)).toBe(false);
    expect(readCreativeAssignmentEarlierReferenceV1(FLOW_REQUEST)).toBeNull();
    // A project photo is open and the project has photos: the set compiler must not take it as a set request.
    for (const availableSetCount of [0, 1, FLOW_HELD + FLOW_READY]) {
      expect(readAskSetRequest(FLOW_REQUEST, { hasOpenDocument: true, availableSetCount }), String(availableSetCount)).toBeNull();
    }
  });

  it('is the person\'s own request for the image engine, so Ask opens the engine with it', () => {
    expect(isExplicitImageEngineRequest(FLOW_REQUEST)).toBe(true);
    expect(isGlassRealismEdit(FLOW_REQUEST)).toBe(false);
    // The plain words are not: those are what the device drafts.
    expect(isExplicitImageEngineRequest('Make the photo a little warmer.')).toBe(false);
  });

  it('once kept as an engine fix, makes the group offer for the other held photos', () => {
    const held = Array.from({ length: FLOW_HELD }, (_, index) => ({ refId: `h${index.toString()}`, reason: 'source-enlargement-required' as const }));
    const plan = askProjectRepeatFix({
      projectId: 'p', jobId: 'j', kept: { words: FLOW_REQUEST, madeBy: 'engine' }, keptRefId: 'h0',
      reason: 'source-enlargement-required', held, perPhotoCostMicros: 11_000,
    });
    expect(plan).toMatchObject({ kind: 'needs-consent', count: FLOW_HELD - 1, words: FLOW_REQUEST });
    // A device Keep of the same words is a device repeat, not the engine group this run checks.
    expect(askProjectRepeatFix({ projectId: 'p', jobId: 'j', kept: { words: FLOW_REQUEST, madeBy: 'device' }, keptRefId: 'h0', reason: 'source-enlargement-required', held })?.kind).toBe('set');
  });
});
