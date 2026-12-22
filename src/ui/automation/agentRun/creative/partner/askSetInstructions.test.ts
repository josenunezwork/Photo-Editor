import { describe, expect, it } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { LibraryProjectBriefV1 } from '@/lib/library/types';
import { ASK_SET_INSTRUCTIONS_COPY, askSetInstructions, askSetInstructionsBlockKeep, askSetInstructionsBlockWords } from './askSetInstructions';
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
  it('refuses a color change said along with a crop, never calling it followed', () => {
    for (const words of ['crop them all square and make them warmer', 'straighten these and brighten them', 'brighten these and crop them square']) {
      expect(askSetInstructions(labels, set(words))).toEqual({ blocked: ASK_PROJECT_COPY.briefBlocked, line: null });
      expect(askSetInstructions(white, set(words))).toEqual({ blocked: ASK_PROJECT_COPY.whiteBlocked, line: null });
      expect(askSetInstructions(undefined, set(words)).blocked).toBeNull();
    }
    expect(askSetInstructionsBlockWords(labels, 'crop square and warmer')).toBe(ASK_PROJECT_COPY.briefBlocked);
    for (const words of ['tighter', 'wider', 'straighten', 'crop to 4:5']) expect(askSetInstructionsBlockWords(labels, words)).toBeNull();
  });
  it('checks what a draft would write again at Keep', () => {
    const crop = { kind: 'crop' as const, leftPixels: 5, topPixels: 0, rightPixels: 5, bottomPixels: 0, aspectWidth: 1, aspectHeight: 1 };
    const warm = { kind: 'exposure' as const, exposureMilliEv: 300 };
    const whiteFill = set('white background on all of them').backgroundFill, blackFill = set('black background on all of them').backgroundFill;
    const keep = (rules: typeof labels | undefined, operations: Parameters<typeof askSetInstructionsBlockKeep>[1]['operations'], backgroundFill: typeof whiteFill = null, toned = false) =>
      askSetInstructionsBlockKeep(rules, { operations, backgroundFill, toned });
    expect(keep(undefined, [warm])).toBeNull();
    expect(keep(labels, [crop])).toBeNull();
    expect(keep(labels, [crop, warm])).toBe(ASK_PROJECT_COPY.briefBlocked);
    expect(keep(labels, [], whiteFill)).toBe(ASK_PROJECT_COPY.briefBlocked);
    expect(keep(white, [], whiteFill)).toBeNull();
    expect(keep(white, [], blackFill)).toBe(ASK_PROJECT_COPY.whiteBlocked);
    expect(keep(white, [warm], whiteFill)).toBe(ASK_PROJECT_COPY.whiteBlocked);
    expect(keep(white, [], null, true)).toBe(ASK_PROJECT_COPY.whiteBlocked);
    expect(keep(brief({ keep: ['Calm shop photos'] }), [warm])).toBeNull();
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
