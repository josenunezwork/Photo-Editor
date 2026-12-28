import { expect, it } from 'vitest';
import { asksForReadabilityBehindOverlays, readEverydayAskWordsV1 } from './askEverydayWords';
import { repairAskSpellingV1 } from './spellingRepair';
import { readStraightenIntentV1 } from './geometryAndNoise';
import { readBackgroundReplacementRequestV1 } from './regions/backgroundReplacement';
import { readSubjectBackgroundRequest } from './regions/subjectBackgroundRequest';
import { readNamedObjectRequestV1 } from './regions/namedObject';
import { readDraftScopeFollowUpV1 } from './regions/draftScopeFollowUp';
import { readCreativeAssignmentCompoundStepsV1 } from './compoundSteps';
import { OP_PRESETS } from '@/engine/ops/presets';
import { creativeAssignmentLookV1 } from './treatmentMapping';
import { CREATIVE_ASSIGNMENT_VOCABULARY_V1, interpretCreativeAssignmentLocallyV1, type CreativeAssignmentConversationV1 } from './intentCompiler';
import { creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import { readAskSetRequest } from './setRequestCompiler';
import { askOnDeviceServesV1 } from '@/ui/automation/agentRun/creative/partner/askOnDevice';
import type { CreativeAssignmentGraphV1, CreativeAssignmentSourceV1 } from './assignmentTypes';
import type { PhotoStatistics } from './photoStatistics';
import { NEAREST_ON_DEVICE_COPY } from './nearestOnDeviceReply';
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
  expect(readSubjectBackgroundRequest('make the background darker so I can read it', 'local')?.[0]?.operations[0]?.kind).toBe('exposure');
  expect(readSubjectBackgroundRequest('dim the background behind the text', 'local')?.[0]?.operations[0]?.kind).toBe('exposure');
  expect(readSubjectBackgroundRequest('make the background calmer so I can read the words', 'local')?.[0]?.operations[0]?.kind).toBe('gaussian-blur');
  expect(asksForReadabilityBehindOverlays('make the background darker so I can read it')).toBe(true);
  expect(asksForReadabilityBehindOverlays('dim the background behind the text')).toBe(true);
  expect(asksForReadabilityBehindOverlays('blur the background')).toBe(false);
  expect(asksForReadabilityBehindOverlays('make the background darker')).toBe(false);
});

it('names the tool that can do what the words cannot', () => {
  expect(answerTo('bigger')).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestSize);
  expect(answerTo('make it bigger', true)).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestMoveResize);
  expect(answerTo('take the person out')).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestRetouch);
  expect(answerTo('a word on it')).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestTextFrame);
  expect(isNearestToolReplyV1(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestTextFrame)).toBe(true);
});

it('says where the same picture is made tall, wide or square', () => {
  for (const words of ['same thing but tall', 'the same but wide', 'make the same again for a story', 'the same post in square', 'now the same as a banner']) {
    expect(describeNearestOnDeviceV1(words), words).toBe(NEAREST_ON_DEVICE_COPY.anotherSize);
  }
  expect(describeNearestOnDeviceV1('make the same person taller')).not.toBe(NEAREST_ON_DEVICE_COPY.anotherSize);
  expect(describeNearestOnDeviceV1('same as before but brighter')).toBeNull();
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

it('rewrites 25 everyday phrasings to their existing on-device edits, idempotently, without leaking to engine words', () => {
  const bgBlurControl = readSubjectBackgroundRequest('blur the background', 'local', { width: 1600, height: 1200 });
  const bgBlurStdDev = bgBlurControl?.[0]?.operations[0]?.kind === 'gaussian-blur' ? bgBlurControl[0].operations[0].stdDevMilliPixels : -1;
  expect(bgBlurStdDev).toBeGreaterThanOrEqual(8000);
  const bgBlurGentle = readSubjectBackgroundRequest('blur the background a bit', 'local', { width: 1600, height: 1200 })?.[0]?.operations[0];
  const bgBlurStrong = readSubjectBackgroundRequest('blur the background a lot', 'local', { width: 1600, height: 1200 })?.[0]?.operations[0];

  type EverydayKind = 'sb-bg-blur' | 'sb-face' | 'dark-lift' | 'dull-fix' | 'evening' | 'cinematic' | 'glow' | 'appetizing' | 'crop-9-16' | 'start-over';
  const EVERYDAY_25: ReadonlyArray<readonly [string, EverydayKind]> = [
    ['make her face a bit brighter', 'sb-face'],
    ['brighten his face', 'sb-face'],
    ['soften their faces', 'sb-face'],
    ['warm up my face', 'sb-face'],
    ['blur everything except the cat', 'sb-bg-blur'],
    ['soften everything but the mug', 'sb-bg-blur'],
    ['blur the rest', 'sb-bg-blur'],
    ['blur all except the dog', 'sb-bg-blur'],
    ['make the background blurry', 'sb-bg-blur'],
    ['background less busy', 'sb-bg-blur'],
    ['the background is too distracting', 'sb-bg-blur'],
    ['make the background calmer', 'sb-bg-blur'],
    ['make the background out of focus', 'sb-bg-blur'],
    ['its too dark cant see anything', 'dark-lift'],
    ["it's too dark, and I cannot see much", 'dark-lift'],
    ['its a little dull can u fix', 'dull-fix'],
    ['the photo is flat, please fix it', 'dull-fix'],
    ['make it look like evening', 'evening'],
    ['late afternoon look', 'evening'],
    ['like a movie', 'cinematic'],
    ['make it look like a film still', 'cinematic'],
    ['make the lights glow', 'glow'],
    ['make the food look yummy', 'appetizing'],
    ['for a story', 'crop-9-16'],
    ['go back to the start', 'start-over'],
  ];
  expect(EVERYDAY_25).toHaveLength(25);

  const appetizingRef = interpretFresh('appetizing').result;
  expect(appetizingRef.code).toBe('interpreted');

  for (const [text, kind] of EVERYDAY_25) {
    const once = readEverydayAskWordsV1(repairAskSpellingV1(text).text);
    expect(readEverydayAskWordsV1(once), `idempotent: ${text}`).toBe(once);
    if (kind === 'sb-bg-blur') {
      const sb = readSubjectBackgroundRequest(text, 'local', { width: 1600, height: 1200 });
      expect(sb?.[0]?.target, text).toBe('background');
      expect(sb?.[0]?.operations[0], text).toEqual({ kind: 'gaussian-blur', stdDevMilliPixels: bgBlurStdDev });
    } else if (kind === 'sb-face') {
      const sb = readSubjectBackgroundRequest(text, 'local', { width: 1600, height: 1200 });
      expect(sb?.[0]?.target, text).toBe('face');
    } else if (kind === 'dark-lift') {
      const { result } = interpretFresh(text);
      expect(result.code, text).toBe('interpreted');
      if (result.code === 'interpreted') {
        expect(result.brief.clauses.every(c => c.support === 'executable'), text).toBe(true);
        expect(result.graph.operations.some(op => (op.kind === 'exposure' && op.exposureMilliEv > 0)
          || (op.kind === 'shadows-highlights' && op.shadowsPermille > 0)), text).toBe(true);
      }
    } else if (kind === 'dull-fix') {
      const { result } = interpretFresh(text);
      const bare = text.replace(/,?\s+(?:can u|please) fix(?: it)?$/iu, '');
      const ref = interpretFresh(bare).result;
      expect(result.code, text).toBe('interpreted');
      if (result.code === 'interpreted' && ref.code === 'interpreted') {
        expect(result.brief.clauses.every(c => c.support === 'executable'), text).toBe(true);
        expect(result.graph.operations.length, text).toBeGreaterThan(0);
        expect(result.graph.operations, text).toEqual(ref.graph.operations);
      }
    } else if (kind === 'evening') {
      const { result } = interpretFresh(text);
      const ref = interpretFresh('golden hour look').result;
      expect(result.code, text).toBe('interpreted');
      if (result.code === 'interpreted' && ref.code === 'interpreted') {
        expect(result.graph.operations, text).toEqual(ref.graph.operations);
      }
    } else if (kind === 'cinematic') {
      const { result } = interpretFresh(text);
      const ref = interpretFresh('cinematic').result;
      expect(result.code, text).toBe('interpreted');
      if (result.code === 'interpreted' && ref.code === 'interpreted') {
        expect(result.graph.operations, text).toEqual(ref.graph.operations);
      }
    } else if (kind === 'glow') {
      const { result } = interpretFresh(text);
      expect(result.code, text).toBe('interpreted');
      if (result.code === 'interpreted') {
        expect(result.graph.operations.some(op => op.kind === 'glow' && op.glowPermille > 0), text).toBe(true);
      }
    } else if (kind === 'appetizing') {
      const { result } = interpretFresh(text);
      expect(result.code, text).toBe('interpreted');
      if (result.code === 'interpreted' && appetizingRef.code === 'interpreted') {
        expect(result.graph.operations, text).toEqual(appetizingRef.graph.operations);
      }
    } else if (kind === 'crop-9-16') {
      const { result } = interpretFresh(text);
      expect(result.code, text).toBe('interpreted');
      if (result.code === 'interpreted') {
        expect(result.graph.operations.some(op => op.kind === 'crop' && op.aspectWidth === 9 && op.aspectHeight === 16), text).toBe(true);
      }
    } else if (kind === 'start-over') {
      const { result } = interpretFresh(text, true);
      expect(result.code, text).toBe('interpreted');
      if (result.code === 'interpreted') expect(result.graph.operations, text).toHaveLength(0);
    }
  }

  // Degree modifiers on background blur, glow, and food appetizing are preserved, and existing appetizing phrasings keep all 4 ops.
  expect(readSubjectBackgroundRequest('make the background more blurry', 'local', { width: 1600, height: 1200 })?.[0]?.operations[0]).toEqual({ kind: 'gaussian-blur', stdDevMilliPixels: bgBlurStdDev });
  expect(readSubjectBackgroundRequest('make the background a bit blurry', 'local', { width: 1600, height: 1200 })?.[0]?.operations[0]).toEqual(bgBlurGentle);
  expect(readSubjectBackgroundRequest('make the background a bit more blurry', 'local', { width: 1600, height: 1200 })?.[0]?.operations[0]).toEqual(bgBlurGentle);
  expect(readSubjectBackgroundRequest('make the background really blurry', 'local', { width: 1600, height: 1200 })?.[0]?.operations[0]).toEqual(bgBlurStrong);
  expect(readSubjectBackgroundRequest('make the background much blurrier', 'local', { width: 1600, height: 1200 })?.[0]?.operations[0]).toEqual(bgBlurStrong);
  expect(readSubjectBackgroundRequest('the background is a bit too busy', 'local', { width: 1600, height: 1200 })?.[0]?.operations[0]).toEqual(bgBlurGentle);
  const gentleGlow = interpretFresh('make the lights glow a bit').result;
  expect(gentleGlow.code).toBe('interpreted');
  if (gentleGlow.code === 'interpreted') {
    expect(gentleGlow.graph.operations).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'glow', glowPermille: 170 })]));
  }
  const storiesCrop = interpretFresh('for instagram stories').result;
  expect(storiesCrop.code).toBe('interpreted');
  if (storiesCrop.code === 'interpreted') {
    expect(storiesCrop.graph.operations.some(op => op.kind === 'crop' && op.aspectWidth === 9 && op.aspectHeight === 16)).toBe(true);
  }
  for (const phrase of ['make it appetizing', 'make it look appetizing', 'make it more appetizing', 'make it look delicious', 'make this delicious']) {
    const { result } = interpretFresh(phrase);
    expect(result.code, phrase).toBe('interpreted');
    if (result.code === 'interpreted' && appetizingRef.code === 'interpreted') {
      expect(result.graph.operations, phrase).toEqual(appetizingRef.graph.operations);
    }
  }

  // "at all" after "can't see anything" still lifts exposure, while mid-clause continuations stay intact.
  const darkAtAll = interpretFresh('its too dark cant see anything at all').result;
  expect(darkAtAll.code).toBe('interpreted');
  if (darkAtAll.code === 'interpreted') {
    expect(darkAtAll.brief.clauses.every(c => c.support === 'executable')).toBe(true);
  }
  expect(readEverydayAskWordsV1('its too dark cant see anything in the shadows')).toBe('its too dark cant see anything in the shadows');
  expect(readEverydayAskWordsV1('its too dark cant see anything on the label')).toBe('its too dark cant see anything on the label');
  // Multi-clause, bare-geometry, and unmapped-fault complaints are not mutated by COMPLAINT_FIX_TAIL.
  expect(readEverydayAskWordsV1('the photo is torn and dull, please fix it')).toBe('the photo is torn and dull, please fix it');
  expect(readEverydayAskWordsV1('the photo is pale, please fix it')).toBe('the photo is pale, please fix it');
  expect(readEverydayAskWordsV1('too crooked, please fix it')).toBe('too crooked, please fix it');

  // "Blur her face" inside a marked area still hides the face at full 24 px privacy strength.
  const region = creativeAssignmentRegionFixtureV1();
  const privacyBlur = interpretCreativeAssignmentLocallyV1({
    attempt: { sessionId: 's1', assignmentId: 'a1', intentRevision: 1, workEpoch: 1, attemptId: 'att1', source: SOURCE, parentBranchId: null, origin: 'local' },
    brief: { version: 'creative-assignment-v1', assignmentId: 'a1', originalText: 'blur her face', intentRevision: 1, involvement: 'collaborate', context: null, clauses: [] },
    graph: { ...EMPTY_GRAPH, regions: [region] },
    currentDraft: null,
    scope: { kind: 'region', regionId: region.regionId },
    text: 'blur her face',
    conversation: null,
    photoStatistics: STATS,
  });
  expect(privacyBlur.code).toBe('interpreted');
  if (privacyBlur.code === 'interpreted') {
    expect(privacyBlur.graph.operations[0]).toMatchObject({ kind: 'gaussian-blur', stdDevMilliPixels: 24_000 });
  }

  // Set requests never send rewritten or mutated everyday words to the image engine, even with collapsed clauses or header typos.
  expect(readAskSetRequest('on all photos put my face on the poster', { hasOpenDocument: false, availableSetCount: 4 })?.engineStepWords).toBe('put my face on the poster');
  expect(readAskSetRequest('for all open photos: remove the background and make it white, and put my face on the poster', { hasOpenDocument: false, availableSetCount: 4 })?.engineStepWords).toBe('put my face on the poster');
  expect(readAskSetRequest('on all photos its too dark cant see anything on the label', { hasOpenDocument: false, availableSetCount: 4 })?.engineStepWords).toBe('its too dark cant see anything on the label');
  expect(readAskSetRequest('for all 2 open photos: put my face on the poster', { hasOpenDocument: false, availableSetCount: 4 })?.engineStepWords).toBe('put my face on the poster');
  expect(readAskSetRequest('for all open photos, pls: put my face on the poster', { hasOpenDocument: false, availableSetCount: 4 })?.engineStepWords).toBe('put my face on the poster');
  expect(readAskSetRequest('blur everything except the cat', { hasOpenDocument: false, availableSetCount: 4 })?.engineStepWords).toBe('blur everything except the cat');
  expect(readAskSetRequest('background less busy', { hasOpenDocument: false, availableSetCount: 4 })?.engineStepWords).toBe('background less busy');
  expect(readAskSetRequest('make her face a bit brighter', { hasOpenDocument: false, availableSetCount: 4 })?.engineStepWords).toBe('make her face a bit brighter');
  expect(readAskSetRequest('go back to the start', { hasOpenDocument: false, availableSetCount: 4 })?.engineStepWords).toBe('go back to the start');
});

it('leaves 12 close everyday non-targets uncaught or on their existing reading', () => {
  const MUST_NOT_CATCH_12: ReadonlyArray<readonly [string, 'no-local' | 'bg-bw' | 'no-blur']> = [
    ['tell me a story', 'no-local'],
    ['put my face on the poster', 'no-local'],
    ['make the background black and white', 'bg-bw'],
    ["don't blur everything", 'no-blur'],
    ['the lamp glows too much', 'no-local'],
    ['back to school look', 'no-local'],
    ["don't make the background blurry", 'no-blur'],
    ['put sunglasses on her face', 'no-local'],
    ['make it look like a rainy day', 'no-local'],
    ['make the background a beach', 'no-local'],
    ['add a story caption', 'no-local'],
    ['a movie poster in the corner', 'no-local'],
  ];
  expect(MUST_NOT_CATCH_12).toHaveLength(12);

  for (const [text, kind] of MUST_NOT_CATCH_12) {
    const sb = readSubjectBackgroundRequest(text, 'local', { width: 1600, height: 1200 });
    const { result } = interpretFresh(text);
    const ops = result.code === 'interpreted' && result.brief.clauses.every(c => c.support === 'executable')
      ? result.graph.operations : [];
    if (kind === 'bg-bw') {
      expect(sb?.[0]?.target, text).toBe('background');
      expect(sb?.[0]?.operations[0], text).toMatchObject({ kind: 'vibrance', saturationPermille: -1000 });
    } else if (kind === 'no-blur') {
      expect(sb?.some(item => item.operations.some(op => op.kind === 'gaussian-blur')) ?? false, text).toBe(false);
      expect(ops.some(op => op.kind === 'gaussian-blur'), text).toBe(false);
    } else {
      expect(sb, text).toBeNull();
      expect(ops, text).toHaveLength(0);
    }
  }

  // Background focus complaints sharpen the background and never blur it.
  for (const phrase of ['the background is blurry', 'the background looks blurry', 'the background is out of focus', 'the background is a bit blurry']) {
    expect(readSubjectBackgroundRequest(phrase, 'local', { width: 1600, height: 1200 }), phrase).toBeNull();
    const { result, compound } = interpretFresh(phrase);
    expect(compound.exclusion?.target, phrase).toBe('background');
    expect(result.code, phrase).toBe('interpreted');
    if (result.code === 'interpreted') {
      expect(result.graph.operations.some(op => op.kind === 'sharpen'), phrase).toBe(true);
      expect(result.graph.operations.some(op => op.kind === 'gaussian-blur'), phrase).toBe(false);
    }
  }

  // Exclusions, unbound protections, and whole-photo blur keep their baseline readings.
  expect(readSubjectBackgroundRequest('blur everything except the background', 'local', { width: 1600, height: 1200 })).toBeNull();
  expect(readCreativeAssignmentCompoundStepsV1('blur everything except the background', SOURCE).exclusion?.target).toBe('subject');
  expect(readSubjectBackgroundRequest('blur everything except the sky', 'local', { width: 1600, height: 1200 })).toBeNull();
  expect(readCreativeAssignmentCompoundStepsV1('blur everything except the sky', SOURCE).exclusion?.target).toBe('non-sky');
  for (const phrase of ['blur everything except the label', 'blur everything except her face']) {
    expect(readSubjectBackgroundRequest(phrase, 'local', { width: 1600, height: 1200 }), phrase).toBeNull();
  }
  expect(readCreativeAssignmentCompoundStepsV1('blur everything except the label', SOURCE).unboundProtection).not.toBeNull();
  expect(readCreativeAssignmentCompoundStepsV1('blur everything except her face', SOURCE).exclusion?.target).toBe('non-face');
  for (const phrase of ['blur everything', 'blur all', 'soften everything']) {
    expect(readSubjectBackgroundRequest(phrase, 'local', { width: 1600, height: 1200 }), phrase).toBeNull();
  }

  // Scene-transform phrasings still open the paid-picture card, and bare look nouns never trigger a color grade.
  const photo = { documentId: 'doc-1', width: 2496, height: 1664 };
  for (const phrase of ['turn it into a sunset', 'turn it into a movie scene', 'turn it into a hollywood scene', 'turn it into a film still']) {
    expect(askOnDeviceServesV1(phrase, photo, null, null, false), phrase).toBe(false);
  }
  for (const phrase of ['movie', 'a movie', 'hollywood', 'sunset', 'evening', 'a sunset']) {
    const { result } = interpretFresh(phrase);
    const ops = result.code === 'interpreted' && result.brief.clauses.every(c => c.support === 'executable')
      ? result.graph.operations : [];
    expect(ops, phrase).toHaveLength(0);
  }
});

it('reads turn-into, change-to, and want-as look sentences with picture/photo/image nouns for all known looks', () => {
  const cases: readonly (readonly [string, string])[] = [
    ['Turn it into a black and white picture', 'make it black and white'],
    ['change it to a black and white photo', 'make it black and white'],
    ['I want it as a black and white image', 'make it black and white'],
    ['turn this photo into a b/w picture', 'make it black and white'],
    ['turn this photo into a washed out picture', 'make it washed out'],
    ['change this photo to a washed out photo', 'make it washed out'],
    ['turn it into a film picture', 'make it film'],
    ['I want it as a film picture', 'make it film'],
    ['turn it into a black & white film picture', 'make it black & white film'],
    ['turn it into a b & w film picture', 'make it b & w film'],
    ['I’d like it as a sepia photo', 'make it sepia'],
    ['change it to a sepia photo', 'make it sepia'],
    ['I want it as a noir image', 'make it noir'],
    ['turn it into a vintage picture', 'make it vintage'],
    ['change it to a cinematic photo', 'make it cinematic'],
    ['I want it as a moody picture', 'make it moody'],
    ['turn it into a golden hour photo', 'make it golden hour'],
    ['turn it into a golden-hour photo', 'make it golden hour'],
    ['change it to a pastel image', 'make it pastel'],
    ['I want it as a matte fade picture', 'make it matte fade'],
    ['change it to a high key image', 'make it high key'],
    ['turn it into a high-key photo', 'make it high key'],
    ['turn it into a low key picture', 'make it low key'],
    ['turn it into a low-key picture', 'make it low key'],
    ['turn it into a bright-and-airy photo', 'make it bright and airy'],
    ['I want it as a dreamy photo', 'make it dreamy'],
    ['turn it into a bw film picture', 'make it b&w film'],
    ['change it to an analog film photo', 'make it analog film'],
    ['I want it as a winter image', 'make it winter'],
    ['turn it into an autumn photo', 'make it autumn'],
  ];
  for (const [sentence, reference] of cases) {
    const once = readEverydayAskWordsV1(sentence);
    expect(readEverydayAskWordsV1(once), `idempotent: ${sentence}`).toBe(once);
    const actual = interpretFresh(sentence).result;
    const expected = interpretFresh(reference).result;
    expect(actual.code, sentence).toBe('interpreted');
    expect(expected.code, reference).toBe('interpreted');
    if (actual.code === 'interpreted' && expected.code === 'interpreted') {
      expect(actual.brief.clauses.every(c => c.support === 'executable'), sentence).toBe(true);
      expect(actual.graph.operations.length, sentence).toBeGreaterThan(0);
      expect(actual.graph.operations, sentence).toEqual(expected.graph.operations);
    }
  }
  // Parity check derived from shipped OP_PRESETS and compiler look vocabulary so drift is caught automatically.
  const derivedLooks = new Set<string>([
    ...OP_PRESETS.filter(preset => creativeAssignmentLookV1(preset.id)?.operations).map(preset => preset.label.toLowerCase()),
    ...Object.keys(CREATIVE_ASSIGNMENT_VOCABULARY_V1.lookAliases).filter(alias => creativeAssignmentLookV1(CREATIVE_ASSIGNMENT_VOCABULARY_V1.lookAliases[alias]!)?.operations),
  ]);
  for (const look of derivedLooks) {
    const expected = interpretFresh(`make it ${look}`).result;
    if (expected.code !== 'interpreted' || expected.graph.operations.length === 0) continue;
    for (const sentence of [`turn it into a ${look} picture`, `change this photo to a ${look} photo`, `I want it as a ${look} image`]) {
      const actual = interpretFresh(sentence).result;
      expect(actual.code, sentence).toBe('interpreted');
      if (actual.code === 'interpreted') {
        expect(actual.graph.operations, sentence).toEqual(expected.graph.operations);
      }
    }
  }
  // Clause boundaries stop before "and" / "but" in readEverydayAskWordsV1 directly.
  expect(readEverydayAskWordsV1('turn it into a black and white photo and make it warmer')).toBe('make it black and white and make it warmer');
  expect(readEverydayAskWordsV1('turn it into a black and white photo but not too dark')).toBe('make it black and white but not too dark');
  // Unrelated "<verb> it as …" verbs, curly-apostrophe negations, and non-draftable looks stay untouched.
  for (const untouched of [
    'leave it as a sepia picture',
    'keep it as a black and white photo',
    'save it as a black and white photo',
    'export it as a black and white image',
    "I don't want it as a black and white picture",
    'I don’t want it as a black and white picture',
    'turn it into a teal and orange picture',
    'turn it into a moody film photo',
    'turn it into a sepia film photo',
    'turn it into a snowy mountain photo',
    'change it to a starry night image',
  ]) {
    expect(readEverydayAskWordsV1(untouched), `raw: ${untouched}`).toBe(untouched);
    const { result } = interpretFresh(untouched);
    const ops = result.code === 'interpreted' && result.brief.clauses.every(c => c.support === 'executable')
      ? result.graph.operations : [];
    expect(ops, untouched).toHaveLength(0);
  }
});

it('reads another background after the first one, with "instead" or without', () => {
  const beige = readBackgroundReplacementRequestV1('make the background soft beige');
  expect(beige).toMatchObject({ kind: 'solid' });
  expect(readBackgroundReplacementRequestV1('make the background soft beige instead')).toEqual(beige);
});
