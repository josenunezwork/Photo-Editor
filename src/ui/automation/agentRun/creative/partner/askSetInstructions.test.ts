import { describe, expect, it } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { LibraryProjectBriefV1 } from '@/lib/library/types';
import { ASK_SET_INSTRUCTIONS_COPY, askSetInstructions, askSetInstructionsBlockWords } from './askSetInstructions';
import { ASK_PROJECT_COPY } from './host/askProjectCopy';

const brief = (patch: Partial<LibraryProjectBriefV1>): LibraryProjectBriefV1 => ({ objective: '', keep: [], avoid: [], successChecks: [], updatedAt: 1, ...patch });
const set = (words: string) => readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: 6 })!;
const labels = brief({ keep: ['Keep label colors unchanged'] });
const white = brief({ keep: ['Keep the background white'] });

describe('a project’s Instructions for Ask on a set', () => {
  it('says nothing for a project with none', () => {
    expect(askSetInstructions(undefined, set('make them all warmer'))).toEqual({ blocked: null, line: null });
  });
  it('refuses a color or tone change over protected labels, and follows them for a crop', () => {
    for (const words of ['make them all warmer', 'white background on all of them']) expect(askSetInstructions(labels, set(words)).blocked).toBe(ASK_PROJECT_COPY.briefBlocked);
    expect(askSetInstructions(labels, set('crop them all square'))).toEqual({ blocked: null, line: ASK_SET_INSTRUCTIONS_COPY.colorsKept });
  });
  it('lets only a white fill or a crop past a protected white background', () => {
    expect(askSetInstructions(white, set('make them all darker')).blocked).toBe(ASK_PROJECT_COPY.whiteBlocked);
    expect(askSetInstructions(white, set('black background on all of them')).blocked).toBe(ASK_PROJECT_COPY.whiteBlocked);
    expect(askSetInstructions(white, set('white background on all of them'))).toEqual({ blocked: null, line: ASK_SET_INSTRUCTIONS_COPY.whiteKept });
    expect(askSetInstructions(white, set('straighten these')).blocked).toBeNull();
  });
  it('names the lines it cannot check instead of claiming them', () => {
    const { blocked, line } = askSetInstructions(brief({ objective: 'Calm shop photos', avoid: ['harsh light'], successChecks: ['Looks real'] }), set('make them all warmer'));
    expect(blocked).toBeNull();
    expect(line).toBe('Noted, not checked: “Calm shop photos”, “Avoid harsh light” and 1 more.');
  });
  it('holds follow-up words to the same lines', () => {
    expect(askSetInstructionsBlockWords(labels, 'warmer')).toBe(ASK_PROJECT_COPY.briefBlocked);
    expect(askSetInstructionsBlockWords(white, 'brighter')).toBe(ASK_PROJECT_COPY.whiteBlocked);
    expect(askSetInstructionsBlockWords(labels, 'crop square')).toBeNull();
    expect(askSetInstructionsBlockWords(undefined, 'warmer')).toBeNull();
  });
});
