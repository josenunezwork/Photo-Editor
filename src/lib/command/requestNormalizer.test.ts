import { describe, expect, it } from 'vitest';
import { readColorTreatment } from '@/lib/automation/agent/creativePartner/colorTreatments';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { readWholeFrameLook } from '@/lib/automation/agent/creativePartner/lightBackgroundProduct';
import { autoCorrectionKind } from '@/lib/automation/agent/creativePartner/autoCorrectionRequest';
import { readDraftScopeFollowUpV1 } from '@/lib/automation/agent/creativePartner/regions/draftScopeFollowUp';
import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { askEditorCommands } from './askEditorCommands';
import { commandAliasKeywords } from './commandAliases';
import type { PaletteCommand } from './commandPaletteCore';
import { stripConversationalEdgesV1 } from './requestNormalizer';
import { isSpotHealRequest } from './spotHealRequest';

const SAMPLE_COMMANDS: readonly PaletteCommand[] = [
  { id: 'tool.crop', title: 'Crop', group: 'Tools', keywords: commandAliasKeywords('Crop'), enabled: true, run: () => {} },
  { id: 'tool-options:crop:square', title: 'Crop: Square (1:1)', group: 'Tool Options', enabled: true, run: () => {} },
  { id: 'editor.image.rotate-cw', title: 'Rotate 90° CW', group: 'Image', keywords: commandAliasKeywords('Rotate 90° CW'), enabled: true, run: () => {} },
];

const PREFIXES = ['now', 'ok', 'okay', 'also', 'and', 'then', 'please', 'can you', 'could you', 'i want to', 'let us', "let's"] as const;
const SUFFIXES = ['', ' please', ', please', ' thanks', ', thank you'] as const;

describe('shared conversational edge normaliser across Ask matchers', () => {
  it('strips conversational prefixes and suffixes without altering internal words', () => {
    for (const prefix of [...PREFIXES, 'i want']) {
      for (const suffix of SUFFIXES) {
        expect(stripConversationalEdgesV1(`${prefix} make the background white${suffix}`)).toBe('make the background white');
      }
    }
    expect(stripConversationalEdgesV1('now, okay can you please make it warmer, thanks!')).toBe('make it warmer');
    expect(stripConversationalEdgesV1('try warmer')).toBe('warmer');
    expect(stripConversationalEdgesV1('try cooler')).toBe('cooler');
    expect(stripConversationalEdgesV1('try a bit less')).toBe('a bit less');
    expect(stripConversationalEdgesV1('and try a bit cooler')).toBe('a bit cooler');
    expect(stripConversationalEdgesV1('try making it warmer')).toBe('warmer');
    expect(stripConversationalEdgesV1('try to make it warmer')).toBe('make it warmer');
    expect(stripConversationalEdgesV1('try warmer', { keepLeadingTry: true })).toBe('try warmer');
    expect(stripConversationalEdgesV1('country club')).toBe('country club');
    expect(stripConversationalEdgesV1('symmetry')).toBe('symmetry');
    expect(stripConversationalEdgesV1('make it look like now')).toBe('make it look like now');
    expect(stripConversationalEdgesV1('andes warmer')).toBe('andes warmer');
    expect(stripConversationalEdgesV1('warmer pleased')).toBe('warmer pleased');
    expect(stripConversationalEdgesV1('nowarmer')).toBe('nowarmer');
  });

  it('matches subject/background requests identically with conversational prefixes ("now make the background white")', () => {
    const baseline = readSubjectBackgroundRequest('make the background white', 'local');
    expect(baseline).not.toBeNull();
    for (const prefix of [...PREFIXES, 'i want']) {
      for (const suffix of SUFFIXES) {
        expect(readSubjectBackgroundRequest(`${prefix} make the background white${suffix}`, 'local')).toEqual(baseline);
      }
    }
    expect(readSubjectBackgroundRequest('i want the background white', 'local')).toEqual(baseline);
    expect(readSubjectBackgroundRequest('i want a white background', 'local')).toEqual(baseline);
  });

  it('matches scope, colour, auto-correction, whole-frame, compiler, and editor-command matchers through one normaliser', () => {
    for (const prefix of PREFIXES) {
      expect(readDraftScopeFollowUpV1(`${prefix} only the background please`, 'local')).toBe('background');
      expect(readColorTreatment(`${prefix} make the sky deeper thanks`)).toEqual(readColorTreatment('make the sky deeper'));
      expect(autoCorrectionKind(`${prefix} fix it please`)).toBe('all');
      expect(readWholeFrameLook(`${prefix} including the background thanks`)).toEqual({ includingBackground: true, text: '' });
      expect(askEditorCommands(SAMPLE_COMMANDS, `${prefix} crop to square please`).map(c => c.id)).toEqual(['tool-options:crop:square', 'tool.crop']);

      const interpreted = interpretCreativeAssignmentLocallyV1({
        attempt: creativeAssignmentAttemptFixtureV1(),
        brief: { ...creativeAssignmentBriefFixtureV1(), originalText: `${prefix} make it warmer thanks`, clauses: [] },
        graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null },
        currentDraft: null,
        scope: { kind: 'whole-photo' },
        text: `${prefix} make it warmer thanks`,
      });
      expect(interpreted.code).toBe('interpreted');
      if (interpreted.code === 'interpreted') {
        expect(interpreted.graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 480 }]);
      }
    }
    expect(readDraftScopeFollowUpV1('now, just the background, thanks', 'local')).toBe('background');
    expect(readDraftScopeFollowUpV1('just put it on only the background', 'local')).toBe('background');
  });

  it('re-strips edge punctuation after each filler word, so sentence-style politeness still matches', () => {
    expect(stripConversationalEdgesV1('Make it brighter. Thanks!')).toBe('make it brighter');
    expect(stripConversationalEdgesV1('Ok. Brighten it')).toBe('brighten it');
    expect(stripConversationalEdgesV1('Okay! Now; make it warmer, thanks.')).toBe('make it warmer');
    expect(stripConversationalEdgesV1('make it warmer. too')).toBe('make it warmer');
    expect(stripConversationalEdgesV1('make it 1.5x brighter')).toBe('make it 1.5x brighter');
    expect(stripConversationalEdgesV1('okay.ish warmer')).toBe('okay.ish warmer');
    expect(isSpotHealRequest('Remove the dust spots, thanks!')).toBe(true);
    expect(isSpotHealRequest('Remove the dust spots. Thanks!')).toBe(true);
  });
});
