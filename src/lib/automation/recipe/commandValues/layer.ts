import { BLEND_MODES } from '@/engine/blendModes';
import { AGENT_DOCUMENT_GRAPH_MAX_EDGE, AGENT_DOCUMENT_GRAPH_MAX_OFFSET } from '@/lib/automation/agent/agentDocumentGraphLimits';
import type { EditorCommandParamSpec } from '@/lib/automation/recipe/editorCommands';
import { MAX_AUTOMATION_TEXT_FONT_SIZE, MIN_AUTOMATION_TEXT_FONT_SIZE } from '@/lib/automation/recipe/recipeValidation';
import { TEXT_FONT_OPTIONS } from '@/lib/text/textOptions';
import type { CanvasAnchor, LayerFill } from '@/model/EditorValueTypes';
import { TEXT_BEND_STYLES, type TextAlign } from '@/model/Layer';
import type { QrContentType } from '@/model/VectorCode';

const FILLS: readonly LayerFill[] = ['transparent', 'white', 'foreground', 'background'];
const ALIGNS: readonly TextAlign[] = ['left', 'center', 'right', 'justify'];
const PLACES: readonly CanvasAnchor[] = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'];
/** The kinds with one field. A network's password would have to stand in the layer's name, and a contact card has five. */
const CODE_HOLDS: readonly QrContentType[] = ['url', 'text', 'email', 'phone'];

/**
 * The windows of these three load on demand, and this table must not load them. `layerCommandRun.test.ts` holds the
 * choices and limits to what the windows have.
 */
const BADGE_DESIGN_IDS = ['circle', 'burst', 'seal', 'ring', 'pill', 'price-tag', 'block', 'pill-line', 'ribbon', 'strip', 'flag', 'price-tag-line'];
const WORDS_ARRANGEMENT_IDS = ['cover', 'headline', 'story', 'film', 'quote', 'poster', 'shop', 'caption'];
const LONGEST_WORDS = { title: 120, second: 160, small: 80 };
const SMALLEST_CODE = 48;

const LONGEST_TEXT = 1024;
const LONGEST_NAME = 120;
const LONGEST_BADGE = 40;
/** The whole of it stands in the layer's name, and a longer one makes a code that few phones read. */
const LONGEST_CODE = 300;

const line = (name: string, maxLength: number, minLength = 1): EditorCommandParamSpec => ({ kind: 'text', maxLength, minLength, multiline: false, name });
const oneOf = (name: string, options: readonly string[]): EditorCommandParamSpec => ({ kind: 'enum', name, options });
const whole = (name: string, min: number, max: number): EditorCommandParamSpec => ({ integer: true, kind: 'number', max, min, name });
const decimal = (name: string, min: number, max: number): EditorCommandParamSpec => ({ integer: false, kind: 'number', max, min, name });
const color = (name: string): EditorCommandParamSpec => ({ kind: 'color', name });
const BLEND_MODE_IDS: readonly string[] = Object.freeze(BLEND_MODES.map(({ id }) => id));

/** 0 is the chosen layer; 1 is the top row of the Layers panel with every group open. */
const LAYER = whole('layer', 0, 100_000);
/** 1 is the newest adjustment on the chosen layer. */
const ADJUSTMENT = whole('number', 1, 1_000);

export const LAYER_COMMAND_VALUES: Readonly<Record<string, readonly EditorCommandParamSpec[]>> = {
  'editor.layer.choose-layer': [whole('number', 1, 100_000)],
  'editor.layer.choose-layers': [whole('from', 1, 100_000), whole('to', 1, 100_000)],
  'editor.layer.new-layer': [line('name', LONGEST_NAME), oneOf('fill', FILLS)],
  'editor.layer.new-group': [line('name', LONGEST_NAME)],
  'editor.layer.rename-layer': [LAYER, line('name', LONGEST_NAME)],
  'editor.layer.ungroup-layer': [LAYER],
  'editor.layer.set-adjustment-strength': [ADJUSTMENT, whole('percent', 0, 100)],
  'editor.layer.remove-adjustment': [ADJUSTMENT],
  'editor.layer.change-text': [
    { kind: 'text', maxLength: LONGEST_TEXT, minLength: 1, multiline: true, name: 'text' },
    { ...whole('size', MIN_AUTOMATION_TEXT_FONT_SIZE, MAX_AUTOMATION_TEXT_FONT_SIZE), optional: true },
    { ...color('color'), optional: true },
    { ...oneOf('alignment', ALIGNS), optional: true },
  ],
  'editor.layer.add-text-layer': [
    { kind: 'text', maxLength: LONGEST_TEXT, minLength: 1, multiline: true, name: 'words' },
    // The place has to be chosen for the photo: in the middle, words run across a face. The rest is as the tool has it.
    oneOf('place', PLACES),
    ...[
      { ...color('color'), about: 'white or black, whichever shows up on the photo there, when left out' },
      whole('size', MIN_AUTOMATION_TEXT_FONT_SIZE, MAX_AUTOMATION_TEXT_FONT_SIZE), oneOf('align', ALIGNS), oneOf('font', TEXT_FONT_OPTIONS.map(({ label }) => label)),
      { ...oneOf('bend', TEXT_BEND_STYLES), about: 'the words along a curve, round a circle or in a wave; straight when left out' },
      { ...whole('edge', 0, 100_000), about: 'pixels between the words and the edge of the photo; 5 percent of its shorter side when left out' },
    ].map((spec): EditorCommandParamSpec => ({ ...spec, optional: true })),
  ],
  'editor.layer.words-on-photo': [
    line('title', LONGEST_WORDS.title, 0), line('second', LONGEST_WORDS.second, 0), line('small', LONGEST_WORDS.small, 0),
    oneOf('arrangement', WORDS_ARRANGEMENT_IDS), oneOf('weight', ['light', 'strong']), whole('size', 50, 180),
    oneOf('color', ['auto', 'white', 'black']), oneOf('standsOn', ['dark', 'light']),
  ],
  'editor.layer.add-badge': [line('words', LONGEST_BADGE), oneOf('design', BADGE_DESIGN_IDS), oneOf('colors', ['photo', 'current'])],
  'editor.layer.add-qr-code': [
    oneOf('holds', CODE_HOLDS), line('content', LONGEST_CODE), whole('width', SMALLEST_CODE, 100_000), color('foreground'), color('background'),
  ],
  'editor.layer.set-opacity': [decimal('percent', 0, 100)],
  'editor.layer.set-blend-mode': [oneOf('mode', BLEND_MODE_IDS)],
  // Without a width, or with 0, the layer keeps its size; a width keeps the proportions.
  'editor.layer.place-layer': [
    decimal('x', -AGENT_DOCUMENT_GRAPH_MAX_OFFSET, AGENT_DOCUMENT_GRAPH_MAX_OFFSET),
    decimal('y', -AGENT_DOCUMENT_GRAPH_MAX_OFFSET, AGENT_DOCUMENT_GRAPH_MAX_OFFSET),
    { about: '0 keeps the size', default: 0, integer: false, kind: 'number', max: AGENT_DOCUMENT_GRAPH_MAX_EDGE, min: 0, name: 'width' },
  ],
  // Clockwise from upright, around the layer's middle.
  'editor.layer.turn-layer': [decimal('degrees', -180, 180)],
};
