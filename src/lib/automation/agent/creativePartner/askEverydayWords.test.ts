import { expect, it } from 'vitest';
import { readEverydayAskWordsV1 } from './askEverydayWords';
import { repairAskSpellingV1 } from './spellingRepair';
import { readStraightenIntentV1 } from './geometryAndNoise';
import { readSubjectBackgroundRequest } from './regions/subjectBackgroundRequest';
import { readNamedObjectRequestV1 } from './regions/namedObject';
import { readDraftScopeFollowUpV1 } from './regions/draftScopeFollowUp';
import { readCreativeAssignmentCompoundStepsV1 } from './compoundSteps';
import { interpretCreativeAssignmentLocallyV1, type CreativeAssignmentConversationV1 } from './intentCompiler';
import type { CreativeAssignmentGraphV1, CreativeAssignmentSourceV1 } from './assignmentTypes';
import type { PhotoStatistics } from './photoStatistics';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeAskQuestionV1, describeCreativeAssignmentHintV1, describeNearestOnDeviceV1, isNearestToolReplyV1 } from './replyLine';
import { readLocalResizeRequest } from '@/lib/automation/generalImage/localFrameRequest';
import { askEditorCommands } from '@/lib/command/askEditorCommands';
import { commandAliasKeywords } from '@/lib/command/commandAliases';
import { commandPaletteToolTitle, type PaletteCommand } from '@/lib/command/commandPaletteCore';
import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import { TOOL_LABELS } from '@/model/toolRegistry';
import { CROP_PRESETS } from '@/tools/cropPresets';
import { askClarificationOptions } from '@/ui/automation/agentRun/creative/partner/askExperienceHelpers';
import { isNonPhotoRequest } from '@/ui/automation/agentRun/creative/partner/askEnginePrompt';

const answerTo = (wording: string, inArea = false) => describeCreativeAssignmentHintV1({
  unserved: [{ wording, support: 'unsupported', ...(inArea ? { scope: { kind: 'region', regionId: 'r1' } } : {}) }], conversation: null,
})?.text;

const DIGEST = '0'.repeat(64);
const SOURCE: CreativeAssignmentSourceV1 = {
  documentId: 'doc-1', revision: 1, replacementEpoch: 0, historyEpoch: 0,
  resourceGeneration: 1, rendererGeneration: 1, width: 1600, height: 1200,
  sourceDigest: DIGEST, sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0',
};
const STATS: PhotoStatistics = {
  sampleCount: 1600, medianLuminance: 0.32, lowLuminance: 0.05, highLuminance: 0.86,
  highlightChannel: 0.86, medianSaturation: 0.32, colourfulFraction: 0.45,
  darkFraction: 0.18, neutralMean: [128, 128, 112], neutralCount: 200, hasCleanNeutralReference: true,
  safeHighlightByte: 235, safeRedHighlightByte: 235, safeBlueHighlightByte: 220,
  colorRangeFractions: [0.15, 0.15, 0.15, 0.15, 0.15, 0.15],
};
const EMPTY_GRAPH: CreativeAssignmentGraphV1 = {
  version: 'creative-assignment-graph-v1', sourceDigest: DIGEST, operations: [], regions: [], protection: null,
};
const DRAFT_GRAPH: CreativeAssignmentGraphV1 = {
  ...EMPTY_GRAPH,
  operations: [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0, scope: { kind: 'whole-photo' }, instanceId: 'owned-1-0' }],
};
const DRAFT_CONVERSATION: CreativeAssignmentConversationV1 = {
  lastChange: { before: EMPTY_GRAPH, after: DRAFT_GRAPH, wordings: ['make it warmer'] },
  lastStep: { before: EMPTY_GRAPH, after: DRAFT_GRAPH },
  firstStep: { before: EMPTY_GRAPH, after: DRAFT_GRAPH },
  draftSteps: [{ before: EMPTY_GRAPH, after: DRAFT_GRAPH }],
  baselineGraph: EMPTY_GRAPH,
  triedDirections: [],
  steeringTrail: [{ text: 'make it warmer', before: EMPTY_GRAPH, after: DRAFT_GRAPH }],
};

const commands: PaletteCommand[] = PINNED_EDITOR_COMMANDS
  .filter(({ group }) => group !== 'Tools' && group !== 'Tool Options')
  .map(({ id, title, group }) => ({ id, title, group, keywords: commandAliasKeywords(title), enabled: true, run: () => {} }));
for (const [tool, title] of Object.entries(TOOL_LABELS)) {
  commands.push({ id: 'tool.' + tool, title: commandPaletteToolTitle(tool, title), group: 'Tools', keywords: commandAliasKeywords(title), enabled: true, run: () => {} });
}
for (const preset of CROP_PRESETS.filter(preset => preset.value !== 'free')) {
  commands.push({ id: 'tool-options:crop:' + preset.id, title: preset.title, group: 'Tool Options', enabled: true, run: () => {} });
}

function interpretFresh(text: string, withDraft = false) {
  const compound = readCreativeAssignmentCompoundStepsV1(text, SOURCE);
  const interpretText = compound.exclusion ? compound.steps.join(', ') : text;
  const result = interpretCreativeAssignmentLocallyV1({
    attempt: { sessionId: 's1', assignmentId: 'a1', intentRevision: withDraft ? 2 : 1, workEpoch: 1, attemptId: 'att1', source: SOURCE, parentBranchId: null, origin: 'local' },
    brief: {
      version: 'creative-assignment-v1', assignmentId: 'a1', originalText: text, intentRevision: withDraft ? 2 : 1, involvement: 'collaborate', context: null,
      clauses: withDraft ? [{
        clauseId: 'intent-1-0', wording: 'make it warmer', required: true, acceptanceMethod: 'mechanical',
        operation: { kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }, scope: { kind: 'whole-photo' },
        support: 'executable', assessment: 'mechanically-verified', dependsOn: [], conflictsWith: [],
      }] : [],
    },
    graph: withDraft ? DRAFT_GRAPH : EMPTY_GRAPH,
    currentDraft: withDraft ? {
      assignmentId: 'a1', branchId: 'b1', parentBranchId: null, intentRevision: 1,
      sourceDigest: DIGEST, graphDigest: 'd1', graph: DRAFT_GRAPH,
    } : null,
    scope: { kind: 'whole-photo' },
    text: interpretText,
    conversation: withDraft ? DRAFT_CONVERSATION : null,
    photoStatistics: STATS,
    straightenProposal: { confident: true, angleMillidegrees: 1500 },
  });
  return { result, compound };
}

it('reads everyday phrases and slips of the finger', () => {
  expect(readEverydayAskWordsV1('old film look')).toBe('vintage');
  // Another look than the vintage recipe, so it is not read as one.
  expect(readEverydayAskWordsV1('vintage film look')).toBe('vintage film look');
  expect(readStraightenIntentV1('straghten')).toEqual({ kind: 'auto' });
  expect(readSubjectBackgroundRequest('blur behind', 'local')?.[0]?.operations[0]?.kind).toBe('gaussian-blur');
  expect(readSubjectBackgroundRequest('blurr behind', 'local')?.[0]?.operations[0]?.kind).toBe('gaussian-blur');
  expect(readEverydayAskWordsV1('blur behind the car')).toBe('blur behind the car');
  expect(readSubjectBackgroundRequest('darker background', 'local')?.[0]?.operations[0]?.kind).toBe('exposure');
});

it('names the tool that can do what the words cannot', () => {
  expect(answerTo('bigger')).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestSize);
  expect(answerTo('make it bigger', true)).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestMoveResize);
  expect(answerTo('take the person out')).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestRetouch);
  expect(answerTo('a word on it')).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestTextFrame);
  expect(isNearestToolReplyV1(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestTextFrame)).toBe(true);
});

it('leaves a new garment to the image engine, and a new color of it to the device', () => {
  expect(describeNearestOnDeviceV1('change her outfit to a winter coat')).toMatch(/image engine/u);
  expect(describeNearestOnDeviceV1('change her shirt to blue')).toBeNull();
  expect(describeNearestOnDeviceV1('change the jacket to dark red')).toBeNull();
});

type TellingCheck =
  | 'draft' | 'draft-vignette' | 'draft-straighten' | 'draft-crop' | 'draft-monochrome'
  | 'draft-pair' | 'draft-exclusion' | 'followup' | 'scope' | 'sb-bg-white' | 'sb-bg-blur'
  | 'sb-face' | 'named-recolor' | 'local-resize' | 'look-elsewhere' | 'retouch-hint'
  | 'tool-delete-layer' | 'tool-duplicate-layer' | 'tool-hide-layer' | 'tool-rename-layer'
  | 'tool-border' | 'tool-text' | 'tool-resize-web' | 'tool-export' | 'tool-heal' | 'ask-back';

const TELLING_60: ReadonlyArray<readonly [string, TellingCheck]> = [
  // Known gaps
  ['make the corners dark', 'draft-vignette'],
  ['the picture is crooked', 'draft-straighten'],
  ['take the lamp away', 'retouch-hint'],
  ['I need a white background', 'sb-bg-white'],
  ['delete this layer', 'tool-delete-layer'],
  // Slips and missing punctuation
  ['brighter pls', 'draft'],
  ['a bit warmr', 'draft'],
  ['sharpr please', 'draft'],
  ['sqaure crop', 'draft-crop'],
  ['straghten it', 'draft-straighten'],
  ['make it b&w', 'draft-monochrome'],
  ['blurr the bg', 'sb-bg-blur'],
  ['wite bg', 'sb-bg-white'],
  ['moer contrast', 'draft'],
  ['less yelow', 'draft'],
  ['blak and wite', 'draft-monochrome'],
  ['cropp to square', 'draft-crop'],
  ['too noizy', 'draft'],
  ['its to dark', 'draft'],
  ['its a bit blury', 'draft'],
  ['make backgroud white', 'sb-bg-white'],
  ['add a vigette', 'draft-vignette'],
  ['make it brigther', 'draft'],
  ['golden hour vibe', 'draft'],
  ['square for insta', 'draft-crop'],
  // Polite and question wording
  ['Could you maybe make this a little brighter please?', 'draft'],
  ['Would you mind making it slightly warmer?', 'draft'],
  ['Is it possible to straighten the picture?', 'draft-straighten'],
  ['Could you turn this into black and white for me?', 'draft-monochrome'],
  ['Could you give it a clean white background?', 'sb-bg-white'],
  ['Could you maybe darken the corners a little?', 'draft-vignette'],
  ['Could you take out the yellow tint?', 'draft'],
  ['Can you make the edges darker?', 'draft-vignette'],
  ['Could you resize this to 800px wide?', 'local-resize'],
  ['Can I export this as a jpg?', 'tool-export'],
  ['Could you make it look like an oil painting?', 'look-elsewhere'],
  ['Can you turn it into a pencil sketch?', 'look-elsewhere'],
  ['Can you make the color of the chair green?', 'named-recolor'],
  ['Could you soften the face a little?', 'sb-face'],
  ['Can you warm it up but leave the sky alone?', 'draft-exclusion'],
  // Everyday tools, layers, shop, follow-ups and pairs
  ['put this on a plain white background', 'sb-bg-white'],
  ['resize for a web page', 'tool-resize-web'],
  ['save as a small file', 'tool-export'],
  ['a border', 'tool-border'],
  ['Can I put a border around this photo?', 'tool-border'],
  ['put words on it', 'tool-text'],
  ['Can you add some words on it?', 'tool-text'],
  ['duplicate this layer', 'tool-duplicate-layer'],
  ['hide this layer', 'tool-hide-layer'],
  ['Can you rename this layer?', 'tool-rename-layer'],
  ['remove the dust specks', 'tool-heal'],
  ['widescreen 16:9 crop', 'draft-crop'],
  ['this photo looks wonky', 'draft-straighten'],
  ['fix the yellow indoor lighting', 'draft'],
  ['only the face', 'scope'],
  ['not the sky', 'scope'],
  ['undo that', 'followup'],
  ['more contrast less saturation', 'draft-pair'],
  ['brighter but not too bright', 'draft'],
  ['make it brighter or warmer', 'ask-back'],
];

it('reads the 60 most telling everyday sentences on the device', () => {
  expect(TELLING_60).toHaveLength(60);
  for (const [text, expected] of TELLING_60) {
    if (expected === 'sb-bg-white') {
      const sb = readSubjectBackgroundRequest(text, 'local', { width: 1600, height: 1200 });
      expect(sb?.[0]?.target, text).toBe('background');
      expect(sb?.[0]?.operations[0]?.kind, text).toBe('color-fill');
    } else if (expected === 'sb-bg-blur') {
      const sb = readSubjectBackgroundRequest(text, 'local', { width: 1600, height: 1200 });
      expect(sb?.[0]?.target, text).toBe('background');
      expect(sb?.[0]?.operations[0]?.kind, text).toBe('gaussian-blur');
    } else if (expected === 'sb-face') {
      const sb = readSubjectBackgroundRequest(text, 'local', { width: 1600, height: 1200 });
      expect(sb?.[0]?.target, text).toBe('face');
    } else if (expected === 'named-recolor') {
      expect(readNamedObjectRequestV1(text)?.recolor, text).not.toBeNull();
    } else if (expected === 'local-resize') {
      expect(readLocalResizeRequest(text), text).not.toBeNull();
    } else if (expected === 'scope') {
      expect(readDraftScopeFollowUpV1(text, 'local'), text).not.toBeNull();
    } else if (expected === 'followup') {
      const { result } = interpretFresh(text, true);
      expect(result.code, text).toBe('interpreted');
      if (result.code === 'interpreted') expect(result.brief.clauses.every(c => c.support === 'executable'), text).toBe(true);
    } else if (expected === 'look-elsewhere') {
      const { result } = interpretFresh(text);
      expect(result.code, text).toBe('interpreted');
      const hint = result.code === 'interpreted'
        ? describeCreativeAssignmentHintV1({ unserved: result.brief.clauses, conversation: null, requestText: text })
        : null;
      expect(hint?.kind === 'hint' ? hint.reason : null, text).toBe('look-elsewhere');
    } else if (expected === 'retouch-hint') {
      expect(answerTo(text), text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestRetouch);
    } else if (expected === 'tool-delete-layer') {
      expect(askEditorCommands(commands, text)[0]?.title, text).toBe('Delete Layer');
      expect(answerTo(text), text).not.toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestRetouch);
    } else if (expected === 'tool-duplicate-layer') {
      expect(askEditorCommands(commands, text)[0]?.title, text).toBe('Duplicate Layer');
    } else if (expected === 'tool-hide-layer') {
      expect(askEditorCommands(commands, text)[0]?.title, text).toBe('Hide Layer');
    } else if (expected === 'tool-rename-layer') {
      expect(askEditorCommands(commands, text)[0]?.title, text).toBe('Rename Layer');
    } else if (expected === 'tool-border') {
      expect(askEditorCommands(commands, text)[0]?.title, text).toBe('Canvas Size');
    } else if (expected === 'tool-text') {
      expect(askEditorCommands(commands, text)[0]?.title, text).toBe('Add Text Layer');
    } else if (expected === 'tool-resize-web') {
      expect(askEditorCommands(commands, text)[0]?.title, text).toBe('Prepare Image Sizes');
    } else if (expected === 'tool-export') {
      expect(askEditorCommands(commands, text)[0]?.title, text).toBe('Export for Web');
    } else if (expected === 'tool-heal') {
      expect(askEditorCommands(commands, text)[0]?.id, text).toBe('tool.heal');
    } else if (expected === 'ask-back') {
      const choices = askClarificationOptions(text, null, false);
      expect(choices?.answers.map(a => a.label), text).toEqual(['Brighter', 'Warmer']);
    } else {
      const { result, compound } = interpretFresh(text);
      expect(result.code, text).toBe('interpreted');
      if (result.code === 'interpreted') {
        expect(result.brief.clauses.every(c => c.support === 'executable' || c.support === 'already-satisfied'), text).toBe(true);
        if (expected === 'draft-vignette') {
          expect(result.graph.operations.some(op => op.kind === 'vignette' && op.vignettePermille < 0), text).toBe(true);
        } else if (expected === 'draft-straighten') {
          expect(result.graph.operations.some(op => op.kind === 'straighten'), text).toBe(true);
        } else if (expected === 'draft-crop') {
          expect(result.graph.operations.some(op => op.kind === 'crop'), text).toBe(true);
        } else if (expected === 'draft-monochrome') {
          expect(result.graph.operations.some(op => op.kind === 'vibrance' && op.saturationPermille === -1000), text).toBe(true);
        } else if (expected === 'draft-pair') {
          expect(result.graph.operations.length, text).toBeGreaterThanOrEqual(2);
        } else if (expected === 'draft-exclusion') {
          expect(compound.exclusion?.target, text).toBe('non-sky');
        }
      }
    }
  }
});

type ForbidKind =
  | 'any-draft-or-tool' | 'any-draft' | 'dark-vignette' | 'exposure-' | 'bg-blur'
  | 'crop' | 'monochrome' | 'sharpen+' | 'temperature+' | 'bg-white'
  | 'tool-delete-layer' | 'straighten' | 'removal';

const MUST_NOT_CATCH_60: ReadonlyArray<readonly [string, ForbidKind]> = [
  // Stories and conversation (10)
  ['yesterday I went to the park with my dog', 'any-draft-or-tool'],
  ['my sister took this at her wedding in June', 'any-draft-or-tool'],
  ['this was taken right before the rain started', 'any-draft-or-tool'],
  ['we spent three hours climbing to the top', 'any-draft-or-tool'],
  ['I remember how bright the sun felt that morning', 'any-draft-or-tool'],
  ['the camera battery almost died on us', 'any-draft-or-tool'],
  ['my friend said the colors in Rome were amazing', 'any-draft-or-tool'],
  ['it was getting dark by the time we drove home', 'any-draft-or-tool'],
  ['she wore a warm coat because it was cold outside', 'any-draft-or-tool'],
  ['thanks for everything you did last week', 'any-draft-or-tool'],
  // File names, URLs and codes (10)
  ['IMG_4821_bright_final.jpg', 'any-draft-or-tool'],
  ['DSC00932-dark-edit-v2.png', 'any-draft-or-tool'],
  ['product_white_bg_1080x1080.webp', 'any-draft-or-tool'],
  ['wedding_square_crop_warm.jpeg', 'any-draft-or-tool'],
  ['https://example.com/photos/sunset-blur.jpg', 'any-draft-or-tool'],
  ['SKU-88412-BLUE-L', 'any-draft-or-tool'],
  ['2026-12-26_portrait_sharp.heic', 'any-draft-or-tool'],
  ['folder/vintage_filter_draft.psd', 'any-draft-or-tool'],
  ['banner_16x9_clean_final2.png', 'any-draft-or-tool'],
  ['photo_crooked_wall_03.jpg', 'any-draft-or-tool'],
  // Wishes for something new in the photo (15)
  ['add a red hat on her head', 'any-draft'],
  ['put a golden retriever next to the chair', 'any-draft'],
  ['replace the background with a tropical beach', 'any-draft'],
  ['add falling snow outside the window', 'any-draft'],
  ['make him smile wider', 'any-draft'],
  ['put sunglasses on the dog', 'any-draft'],
  ['add a coffee cup on the wooden table', 'any-draft'],
  ['change the sky to a starry night', 'any-draft'],
  ['draw a rainbow over the mountains', 'any-draft'],
  ['change her outfit to a winter coat', 'any-draft'],
  ['add fireworks in the sky', 'any-draft'],
  ['place the bottle on a marble kitchen counter', 'any-draft'],
  ['open his eyes', 'any-draft'],
  ['add a sunset reflection in the water', 'any-draft'],
  ['put a bouquet of roses in the vase', 'any-draft'],
  // Negations and opposite complaints (15)
  ['the corners are too dark', 'dark-vignette'],
  ['the edges are too dark already', 'dark-vignette'],
  ["don't make it darker", 'exposure-'],
  ['do not blur the background', 'bg-blur'],
  ["don't crop it", 'crop'],
  ["don't make it black and white", 'monochrome'],
  ["don't darken the corners", 'dark-vignette'],
  ["don't sharpen it", 'sharpen+'],
  ["don't make it warmer", 'temperature+'],
  ["I don't want a white background", 'bg-white'],
  ["don't delete this layer", 'tool-delete-layer'],
  ['do not straighten it', 'straighten'],
  ['keep it colorful, not black and white', 'monochrome'],
  ["don't remove the lamp", 'removal'],
  ['no vignette please', 'dark-vignette'],
  // Off-topic and hesitant remarks (10)
  ['write an email to my boss about the meeting', 'any-draft-or-tool'],
  ['what is the capital of France', 'any-draft-or-tool'],
  ['calculate 15% of 240', 'any-draft-or-tool'],
  ['translate hello into Spanish', 'any-draft-or-tool'],
  ['make a grocery list for dinner', 'any-draft-or-tool'],
  ['tell me a joke', 'any-draft-or-tool'],
  ['is this photo saved yet?', 'any-draft-or-tool'],
  ['just checking how this looks', 'any-draft-or-tool'],
  ['not sure what I want yet', 'any-draft-or-tool'],
  ['hmm let me think about it', 'any-draft-or-tool'],
];

it('leaves 60 non-edit, new-content, filename and negated sentences uncaught', () => {
  expect(MUST_NOT_CATCH_60).toHaveLength(60);
  for (const [text, forbid] of MUST_NOT_CATCH_60) {
    const { result } = interpretFresh(text);
    const ops = result.code === 'interpreted' && result.brief.clauses.every(c => c.support === 'executable')
      ? result.graph.operations : [];
    const sb = readSubjectBackgroundRequest(text, 'local', { width: 1600, height: 1200 });
    const named = readNamedObjectRequestV1(text);
    const resize = readLocalResizeRequest(text);
    const tools = askEditorCommands(commands, text);
    expect(askClarificationOptions(text, null, false), `clarification: ${text}`).toBeNull();

    if (forbid === 'any-draft-or-tool') {
      expect(ops, text).toHaveLength(0);
      expect(sb, text).toBeNull();
      expect(named, text).toBeNull();
      expect(resize, text).toBeNull();
      expect(tools, text).toHaveLength(0);
    } else if (forbid === 'any-draft') {
      expect(ops, text).toHaveLength(0);
      expect(sb, text).toBeNull();
      expect(named, text).toBeNull();
    } else if (forbid === 'dark-vignette') {
      expect(ops.some(op => op.kind === 'vignette' && op.vignettePermille < 0), text).toBe(false);
    } else if (forbid === 'exposure-') {
      expect(ops.some(op => (op.kind === 'exposure' && op.exposureMilliEv < 0)
        || (op.kind === 'brightness-contrast' && op.brightnessPermille < 0)), text).toBe(false);
    } else if (forbid === 'bg-blur') {
      expect(sb?.some(item => item.target === 'background' && item.operations.some(op => op.kind === 'gaussian-blur')) ?? false, text).toBe(false);
      expect(ops.some(op => op.kind === 'gaussian-blur'), text).toBe(false);
    } else if (forbid === 'crop') {
      expect(ops.some(op => op.kind === 'crop'), text).toBe(false);
      expect(tools.some(t => /crop/iu.test(t.title)), text).toBe(false);
    } else if (forbid === 'monochrome') {
      expect(ops.some(op => op.kind === 'vibrance' && op.saturationPermille <= -900), text).toBe(false);
      expect(tools.some(t => /black & white|desaturate/iu.test(t.title)), text).toBe(false);
    } else if (forbid === 'sharpen+') {
      expect(ops.some(op => op.kind === 'sharpen' && op.scalePermille > 0), text).toBe(false);
    } else if (forbid === 'temperature+') {
      expect(ops.some(op => op.kind === 'temperature' && op.temperaturePermille > 0), text).toBe(false);
    } else if (forbid === 'bg-white') {
      expect(sb?.some(item => item.target === 'background' && item.operations.some(op => op.kind === 'color-fill')) ?? false, text).toBe(false);
    } else if (forbid === 'tool-delete-layer') {
      expect(tools.some(t => t.title === 'Delete Layer'), text).toBe(false);
    } else if (forbid === 'straighten') {
      expect(ops.some(op => op.kind === 'straighten'), text).toBe(false);
      expect(tools.some(t => /straighten/iu.test(t.title)), text).toBe(false);
    } else if (forbid === 'removal') {
      expect(answerTo(text), text).not.toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestRetouch);
      expect(tools.some(t => /heal|clone/iu.test(t.title)), text).toBe(false);
    }
  }
});

it('offers direction-accurate plain-word choice buttons and guards spelling, gerunds and negations', () => {
  // Multi-quality follow-up derives directions from the draft: positive and negative edits never invert.
  const warmContrast = interpretFresh('make it warmer and more contrast').result;
  expect(warmContrast.code).toBe('interpreted');
  if (warmContrast.code === 'interpreted') {
    const conv: CreativeAssignmentConversationV1 = {
      ...DRAFT_CONVERSATION,
      lastChange: { before: EMPTY_GRAPH, after: warmContrast.graph, wordings: ['make it warmer and more contrast'] },
    };
    const moreHint = describeCreativeAssignmentHintV1({
      unserved: [{ wording: 'more', support: 'needs-clarification' }], conversation: conv,
    });
    expect(askClarificationOptions('more', moreHint)?.answers).toEqual([
      { label: 'More contrast', words: 'More contrast' }, { label: 'Warmer', words: 'Warmer' },
    ]);
    const lessHint = describeCreativeAssignmentHintV1({
      unserved: [{ wording: 'less', support: 'needs-clarification' }], conversation: conv,
    });
    expect(askClarificationOptions('less', lessHint)?.answers).toEqual([
      { label: 'Less contrast', words: 'Less contrast' }, { label: 'Less warm', words: 'Less warm' },
    ]);
  }
  const coolDark = interpretFresh('make it cooler and darker').result;
  expect(coolDark.code).toBe('interpreted');
  if (coolDark.code === 'interpreted') {
    const conv: CreativeAssignmentConversationV1 = {
      ...DRAFT_CONVERSATION,
      lastChange: { before: EMPTY_GRAPH, after: coolDark.graph, wordings: ['make it cooler and darker'] },
    };
    const moreHint = describeCreativeAssignmentHintV1({
      unserved: [{ wording: 'more', support: 'needs-clarification' }], conversation: conv,
    });
    expect(askClarificationOptions('more', moreHint)?.answers).toEqual([
      { label: 'Darker', words: 'Darker' }, { label: 'Cooler', words: 'Cooler' },
    ]);
    const lessHint = describeCreativeAssignmentHintV1({
      unserved: [{ wording: 'less', support: 'needs-clarification' }], conversation: conv,
    });
    expect(askClarificationOptions('less', lessHint)?.answers).toEqual([
      { label: 'Less dark', words: 'Less dark' }, { label: 'Less cool', words: 'Less cool' },
    ]);
  }
  expect(askClarificationOptions('a bit soft', null)?.answers.map(a => a.label)).toEqual(['Sharper', 'Softer']);
  expect(askClarificationOptions('adjust the brightness', null)?.answers.map(a => a.label)).toEqual(['Brighter', 'Darker', 'Fix the lighting']);
  expect(askClarificationOptions('Should I make it brighter or warmer?', null)?.answers.map(a => a.label)).toEqual(['Brighter', 'Warmer']);
  expect(askClarificationOptions('make the spatula blue', null)).toBeNull();
  expect(askClarificationOptions('that one', null)).toBeNull();
  // New-scene wishes are not rewritten as plain-color background fills; polite export and layer commands get plain tool hints.
  expect(readEverydayAskWordsV1('give it a beach background')).toBe('give it a beach background');
  expect(answerTo('delete this layer')).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestLayer);
  expect(isNearestToolReplyV1(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestLayer)).toBe(true);
  expect(answerTo('Would you mind saving this as a small file?')).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestExport);
  expect(answerTo('Can I export this as a jpg?')).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestExport);
  expect(answerTo("don't delete this layer")).not.toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestLayer);
  // Valid English neighbors are never coerced by spelling repair.
  for (const phrase of ['remove the player', 'remove the laser', 'put the layers in order', 'remove the hedges', 'fix the top corner', 'squared']) {
    expect(repairAskSpellingV1(phrase).repairs, phrase).toHaveLength(0);
  }
  expect(answerTo('remove the player')).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestRetouch);
  expect(answerTo('remove the laser')).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestRetouch);
  // "Would you mind <gerund>…" works across editor commands and local resize.
  expect(askEditorCommands(commands, 'Would you mind deleting this layer?')[0]?.title).toBe('Delete Layer');
  expect(askEditorCommands(commands, 'Would you mind duplicating this layer?')[0]?.title).toBe('Duplicate Layer');
  expect(askEditorCommands(commands, 'Would you mind hiding this layer?')[0]?.title).toBe('Hide Layer');
  expect(askEditorCommands(commands, 'Would you mind putting a border around this photo?')[0]?.title).toBe('Canvas Size');
  expect(askEditorCommands(commands, 'Would you mind adding words on it?')[0]?.title).toBe('Add Text Layer');
  expect(askEditorCommands(commands, 'Would you mind saving this as a small file?')[0]?.title).toBe('Export for Web');
  expect(readLocalResizeRequest('Would you mind resizing this to 800px wide?')).toEqual({ kind: 'width', length: 800 });
  // "I do not want …" is guarded across everyday words, editor commands, retouch hints, and clarifications.
  expect(readSubjectBackgroundRequest('I do not want a white background', 'local', { width: 1600, height: 1200 })).toBeNull();
  expect(askEditorCommands(commands, 'I do not want to delete this layer')).toHaveLength(0);
  expect(askEditorCommands(commands, "I don't want a border")).toHaveLength(0);
  expect(answerTo('I do not want to remove the lamp')).not.toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestRetouch);
  expect(askClarificationOptions('I do not want a white background', null)).toBeNull();
});

it('answers plain questions about Ask, saving and photo problems, and leaves off-topic questions alone', () => {
  const copy = CREATIVE_ASSIGNMENT_REPLY_COPY_V1;
  const answered: readonly [string, string][] = [
    ['what can you do here?', copy.askCapabilities],
    ['what can I do with this?', copy.askCapabilities],
    ['what can I ask?', copy.askCapabilities],
    ['how does this work?', copy.askCapabilities],
    ['how do I use this?', copy.askCapabilities],
    ['what does this do?', copy.askCapabilities],
    ['how do i save this?', copy.askHowToSave],
    ['how do I export my photo?', copy.askHowToSave],
    ['where do I save?', copy.askHowToSave],
    ['how do i save as jpg?', copy.askHowToSave],
    ['how do i save a copy?', copy.askHowToSave],
    ['how do i save my work?', copy.askHowToSave],
    ['how do i save this to my computer?', copy.askHowToSave],
    ['where do i share this?', copy.askHowToSave],
    ['where can i save this?', copy.askHowToSave],
    ['why is it gray?', copy.askWhyPhotoLooks('more vivid')],
    ['why does the photo look dull?', copy.askWhyPhotoLooks('more vivid')],
    ['why is it so dark?', copy.askWhyPhotoLooks('brighter')],
    ['why is this photo yellow?', copy.askWhyPhotoLooks('cooler')],
    ['why is it blurry?', copy.askWhyPhotoLooks('sharper')],
  ];
  for (const [question, expected] of answered) {
    expect(describeAskQuestionV1(question), question).toBe(expected);
    expect(isNonPhotoRequest(question), question).toBe(false);
  }
  const unanswered = [
    'what time is it', 'who are you', 'how much does it cost', 'why is the sky blue?',
    'write an email', 'make an email', 'make a report', 'what did you change?',
    'how do I remove the lamp?', 'why did the wall change?',
  ];
  for (const question of unanswered) {
    expect(describeAskQuestionV1(question), question).toBeNull();
  }
  for (const phrase of [
    'can you make it smaller so i can email it',
    'can you make it a little bit smaller so i can email it',
    'make this photo brighter for the report',
    'make it look brighter for my presentation',
    'make it more colorful for my presentation',
    'can you save it smaller so i can email it',
    'export it smaller for email',
  ]) {
    expect(isNonPhotoRequest(phrase), phrase).toBe(false);
  }
  for (const phrase of [
    'what time is it', 'who are you', 'how much does it cost', 'why is the sky blue?',
    'write an email', 'make an email', 'make a report',
    'make it bigger on the spreadsheet', 'make this darker in the report', 'make it smaller in the email',
  ]) {
    expect(isNonPhotoRequest(phrase), phrase).toBe(true);
  }
  expect(isNonPhotoRequest('what did you change?')).toBe(false);
  // Purpose-tailed photo resize and smaller-file save phrases offer Image Size or Export for Web, never Select > Shrink.
  for (const phrase of [
    'can you make it smaller so i can email it',
    'can you make it a little bit smaller so i can email it',
    'make it smaller for email',
  ]) {
    expect(answerTo(phrase), phrase).toBe(copy.nearestSize);
    expect(askEditorCommands(commands, phrase, true)[0]?.title, phrase).toBe('Image Size');
  }
  for (const phrase of ['can you save it smaller so i can email it', 'export it smaller for email']) {
    expect(askEditorCommands(commands, phrase, true)[0]?.title, phrase).toBe('Export for Web');
  }
});
