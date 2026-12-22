import { describeImageEngineFallback } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import { describe, expect, it } from 'vitest';
import { creativeAssignmentBriefFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentClauseV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_COPY } from './askCopy';
import { askCompoundHandoffs, decideAskEnginePrompt, isGenerationOnlyRequest, isNonPhotoRequest, type AskEnginePromptDecision, type AskEnginePromptInput } from './askEnginePrompt';

describe('decideAskEnginePrompt', () => {
  const cases: ReadonlyArray<{
    readonly name: string;
    readonly input: AskEnginePromptInput;
    readonly expected: AskEnginePromptDecision;
  }> = [
    {
      name: 'draft only',
      input: {
        canConnect: true,
        requestText: 'Make it warmer',
        hasDraft: true,
        hasTools: false,
        onDeviceCannot: false,
        skippedParts: [],
        alreadyPrompted: false,
      },
      expected: { kind: 'none' },
    },
    {
      name: 'tools only',
      input: {
        canConnect: true,
        requestText: 'Crop to square',
        hasDraft: false,
        hasTools: true,
        onDeviceCannot: true,
        skippedParts: [],
        alreadyPrompted: false,
      },
      expected: { kind: 'none' },
    },
    {
      name: 'refusal',
      input: {
        canConnect: true,
        requestText: 'Make it look like an oil painting',
        hasDraft: false,
        hasTools: false,
        onDeviceCannot: true,
        skippedParts: [],
        alreadyPrompted: false,
      },
      expected: {
        kind: 'full',
        words: 'Make it look like an oil painting',
        message: ASK_COPY.enginePromptForRequest('Make it look like an oil painting'),
      },
    },
    {
      name: 'generation request',
      input: {
        canConnect: true,
        requestText: 'Add a red balloon',
        hasDraft: false,
        hasTools: false,
        onDeviceCannot: true,
        skippedParts: [],
        alreadyPrompted: false,
      },
      expected: {
        kind: 'full',
        words: 'Add a red balloon',
        message: ASK_COPY.enginePromptForRequest('Add a red balloon'),
      },
    },
    {
      name: 'second generation request',
      input: {
        canConnect: true,
        requestText: 'Remove the lamppost',
        hasDraft: false,
        hasTools: false,
        onDeviceCannot: true,
        skippedParts: [],
        alreadyPrompted: true,
      },
      expected: {
        kind: 'one-line',
        words: 'Remove the lamppost',
        linkLabel: ASK_COPY.engineOneLineLink('Remove the lamppost'),
        forCompoundRemainder: false,
      },
    },
    {
      name: 'draft + generation part in a compound request',
      input: {
        canConnect: true,
        requestText: 'Warmer and add a red balloon',
        hasDraft: true,
        hasTools: false,
        onDeviceCannot: false,
        skippedParts: ['Add a red balloon'],
        alreadyPrompted: false,
      },
      expected: {
        kind: 'one-line',
        words: 'Add a red balloon',
        linkLabel: ASK_COPY.engineOneLineLink('Add a red balloon'),
        forCompoundRemainder: true,
      },
    },
  ];

  it.each(cases)('$name', ({ input, expected }) => {
    expect(decideAskEnginePrompt(input)).toEqual(expected);
  });

  it('never shows an engine prompt when connecting is unavailable or tools are offered beside a draft', () => {
    expect(decideAskEnginePrompt({
      canConnect: false,
      requestText: 'Add a red balloon',
      hasDraft: false,
      hasTools: false,
      onDeviceCannot: true,
      alreadyPrompted: false,
    })).toEqual({ kind: 'none' });

    expect(decideAskEnginePrompt({
      canConnect: true,
      requestText: 'Crop and add a red balloon',
      hasDraft: true,
      hasTools: true,
      onDeviceCannot: false,
      skippedParts: ['Add a red balloon'],
      alreadyPrompted: false,
    })).toEqual({ kind: 'none' });
  });

  it('recognizes generation-only requests and excludes local adjustments', () => {
    expect(isGenerationOnlyRequest('Add a red balloon')).toBe(true);
    expect(isGenerationOnlyRequest('Remove the car')).toBe(true);
    expect(isGenerationOnlyRequest('Replace the sky with a sunset')).toBe(true);
    expect(isGenerationOnlyRequest('Extend the photo to the right')).toBe(true);
    expect(isGenerationOnlyRequest('Add contrast')).toBe(false);
    expect(isGenerationOnlyRequest('Make it warmer')).toBe(false);
    expect(isGenerationOnlyRequest('Match the two men and the lockers to the warehouse lighting and colour, add soft shadows on the floor under them, and soften the cut-out edges')).toBe(true);
    expect(isGenerationOnlyRequest('Blend the cut-out edges of the lockers into the background')).toBe(true);
  });
});

it.each(['Add a column to my spreadsheet', 'Use the image engine to export my customer list as a spreadsheet',
  'Schedule a meeting', 'What is 34 times 17?', 'Tell me a joke'])(
  'does not treat a request for other work as generation: %s', requestText => {
    expect(isNonPhotoRequest(requestText)).toBe(true);
    expect(isGenerationOnlyRequest(requestText)).toBe(false);
    expect(decideAskEnginePrompt({ canConnect: true, requestText, hasDraft: false, hasTools: false, onDeviceCannot: true, alreadyPrompted: false })).toEqual({ kind: 'none' });
  },
);

it.each(['Remove the email address from the sign', 'Put a spreadsheet on the desk', 'What did you do?', 'Do the same here', 'Export the corrected photo as a JPEG'])(
  'leaves photo requests with the editor: %s', requestText => {
    expect(isNonPhotoRequest(requestText)).toBe(false);
  },
);

it('never offers the engine for an extension, which the engine cannot make at the photo’s size', () => {
  const requestText = 'Extend to square and fill naturally';
  expect(decideAskEnginePrompt({ canConnect: true, requestText, hasDraft: false, hasTools: false, onDeviceCannot: true, alreadyPrompted: false })).toEqual({ kind: 'none' });
  expect(decideAskEnginePrompt({ canConnect: true, requestText: 'warmer', hasDraft: true, hasTools: false, onDeviceCannot: false, alreadyPrompted: false,
    skippedParts: [requestText] })).toEqual({ kind: 'none' });
});

it('says one edit needs the image engine, or that several do', () => {
  const clause = creativeAssignmentBriefFixtureV1().clauses[0]!;
  const reason = (words: readonly string[]) => ASK_COPY.compoundEngineReason(askCompoundHandoffs(words.join(', '), words.map((wording, index): CreativeAssignmentClauseV1 => ({
    ...clause, clauseId: `intent-${index}`, wording, support: index === 0 ? 'executable' : 'guided',
  })))!.engineEdits);
  expect(reason(['Warm it', 'add a cat on the hill'])).toBe('This edit needs the image engine. Review what to send before starting.');
  expect(reason(['Warm it', 'add a cat on the hill', 'replace the sky with a sunset'])).toBe('These edits need the image engine. Review what to send before starting.');
});

it('keeps extensions out of the remainder and offers the upscale separately', () => {
  const words = ['Warm it', 'extend the canvas to the left', 'center the chair on a white square', 'remove the small label', 'upscale'];
  const clause = creativeAssignmentBriefFixtureV1().clauses[0]!;
  const clauses = words.map((wording, index): CreativeAssignmentClauseV1 => ({
    ...clause,
    clauseId: `intent-${index}`,
    wording,
    support: index === 0 ? 'executable' : 'guided',
  }));
  expect(askCompoundHandoffs(words.join(', '), clauses)).toEqual({
    engineWords: words[2], engineEdits: 1, upscaleWords: words[4], clauseIds: ['intent-2', 'intent-4'],
  });
});

it.each([
  'Replace the black background with a sunlit kitchen counter; preserve the handbag and purse',
  'Add soft morning light from left and realistic cast shadow',
])('keeps specific engine needs and on-device alternatives after earlier connection prompts: %s', requestText => {
  expect(isGenerationOnlyRequest(requestText)).toBe(true);
  const reply = decideAskEnginePrompt({ canConnect: true, requestText, hasDraft: false, hasTools: false, onDeviceCannot: true, alreadyPrompted: true });
  expect(reply).toMatchObject({ kind: 'full', words: requestText, message: ASK_COPY.enginePromptForRequest(requestText) });
  if (reply.kind === 'full') {
    // The whole request still travels as the engine's words; the reply says what Ask cannot do without quoting it.
    expect(reply.message).not.toContain(requestText);
    expect(reply.message).toContain(describeImageEngineFallback(requestText));
  }
});

it('offers explicit engine review after text or corner logo removal declines on the device', () => {
  const first = decideAskEnginePrompt({
    canConnect: true,
    requestText: 'remove the red promotional text',
    hasDraft: false,
    hasTools: true,
    onDeviceCannot: true,
    alreadyPrompted: false,
  });
  expect(first).toEqual({
    kind: 'full',
    words: 'remove the red promotional text',
    message: ASK_COPY.enginePromptForRequest('remove the red promotional text'),
  });

  const second = decideAskEnginePrompt({
    canConnect: true,
    requestText: 'remove the logo in the corner',
    hasDraft: false,
    hasTools: true,
    onDeviceCannot: true,
    alreadyPrompted: true,
  });
  expect(second).toMatchObject({ kind: 'one-line', words: 'remove the logo in the corner' });
  expect(decideAskEnginePrompt({
    canConnect: true, requestText: 'remove the logo in the corner', hasDraft: true, hasTools: false,
    onDeviceCannot: false, alreadyPrompted: false,
  })).toEqual({ kind: 'none' });
});
