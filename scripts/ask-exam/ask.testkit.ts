/** What Ask would do with a sentence on the device, through its own readers in its own order: `AskExperience.tsx`, its host and the runtime. */
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { readLayerCommandId } from '@/lib/command/layerNames';
import { readTextLayerEdits } from '@/lib/command/values/textLayerWishes';
import { useEditorStore } from '@/state/editorStore';
import { imageEngineFallbackKind } from '@/lib/command/imageEngineFallbackKind';
import { resolveAskBackReferenceV1 } from '@/lib/automation/agent/creativePartner/backReference';
import { autoCorrectionKind } from '@/lib/automation/agent/creativePartner/autoCorrectionRequest';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { readStraightenIntentV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { creativeAssignmentFollowUpV1, creativeAssignmentNamedTreatmentV1, interpretCreativeAssignmentLocallyV1, namesCreativeAssignmentChangeToUndoV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { readNamedObjectRequestV1 } from '@/lib/automation/agent/creativePartner/regions/namedObject';
import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { localResizeDimensions, readLocalFrameRequest, readLocalResizeRequest } from '@/lib/automation/generalImage/localFrameRequest';
import { editorCommandDescriptor } from '@/lib/automation/recipe/editorCommandExecution';
import { answerWithoutAnEdit, isNonPhotoRequest, readAskToolOffer, type AskToolOffer } from '@/ui/automation/agentRun/creative/partner/askEnginePrompt';
import { askRequestParts } from '@/ui/automation/agentRun/creative/partner/askRequestParts';
import { readToolValues } from '@/ui/automation/agentRun/creative/partner/askToolValues';
import { EXAM_PHOTO } from './catalog.testkit';

export type Values = Readonly<Record<string, string | number>>;
/** One change Ask would draft: the commands that make the same change, and the values it would carry. */
export type Step = Readonly<{ does: readonly string[]; values: Values }>;
/** `offers`: the commands Ask would show as buttons, by their catalog ids; none of them runs before the person presses it. */
export type Outcome = Readonly<{ steps: readonly Step[]; offers: readonly string[]; /** The values on each button, in the same order. */ offered: readonly Values[]; asks: boolean }>;

type Interpretation = Extract<ReturnType<typeof interpretCreativeAssignmentLocallyV1>, { code: 'interpreted' }>;
type Conversation = NonNullable<Parameters<typeof interpretCreativeAssignmentLocallyV1>[0]['conversation']>;

const DIGEST = '0'.repeat(64);
const SOURCE = { ...EXAM_PHOTO, revision: 0, replacementEpoch: 0, historyEpoch: 0, resourceGeneration: 1, rendererGeneration: 1,
  sourceDigest: DIGEST, sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' } as const;
const NO_EDITS: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: DIGEST, operations: [], regions: [], protection: null };
const TONE = ['image.exposure', 'image.brightness-contrast', 'image.levels', 'image.curves'];
const NOISE = ['image.denoise-non-local-means', 'image.total-variation-denoise', 'image.median-filter'];
/** The commands that make the change a drafted operation makes. */
const SAME_AS: Readonly<Record<CreativeAssignmentOperationValueV1['kind'], readonly string[]>> = {
  'color-range': ['image.selective-color', 'image.hue-saturation'], recolor: ['image.selective-color', 'image.hue-saturation'], 'split-tone': ['image.split-toning'],
  exposure: TONE, curves: TONE, 'brightness-contrast': TONE, temperature: ['image.color-temperature'], vibrance: ['image.vibrance', 'image.hue-saturation'], clarity: ['image.clarity'],
  'gaussian-blur': ['filter.gaussian-blur'], sharpen: ['filter.sharpen', 'filter.unsharp-mask'], vignette: ['filter.vignette'], 'film-grain': ['filter.film-grain'], sepia: ['image.sepia', 'preset.look.sepia'],
  glow: ['filter.glow', 'preset.look.dreamy-glow'], invert: ['image.invert'], 'shadows-highlights': ['image.shadows-highlights'], crop: ['tool.crop'], straighten: ['tool-options.crop.straighten'], denoise: NOISE,
  'frame-subject': ['tool.crop', 'layer.center-layer-in-canvas'], 'floor-shadow': ['layer.add-contact-shadow'], 'mark-removal': ['tool.heal'], 'color-fill': ['image.color-fill', 'edit.fill'], pixelate: ['filter.pixelize'], 'layer-from-area': ['layer.layer-via-copy', 'layer.layer-via-cut'],
};
const RATIOS: readonly (readonly [string, number])[] = [['square', 1], ['4-3', 4 / 3], ['4-5', 4 / 5], ['3-2', 3 / 2], ['18-13', 18 / 13], ['16-9', 16 / 9], ['9-16', 9 / 16]];
const RECIPES: Readonly<Record<string, readonly string[]>> = { 'Vintage feel': ['preset.look.vintage'], 'Cinematic feel': ['preset.look.cool-cinema'], 'Golden hour': ['preset.look.warm-sunset'], 'Film look': ['preset.look.portra-soft'] };
/** What a button carries, by the plain names a list may use: the figures as they were said, the layer it chooses first, and what its window or the export starts with. */
function valuesOn(command: PaletteCommand, words: string, commands: readonly PaletteCommand[]): Values {
  const read = readToolValues(command, words, { ...EXAM_PHOTO, dpi: 72 }, commands), { layerId } = readLayerCommandId(command.id), window = read?.window;
  // A size of another shape stands beside the crop that gives it that shape, so both its figures are met.
  const [, , height] = read?.beside && read.said.width ? /(\d+) ?(?:x|by|×) ?(\d+)/iu.exec(words) ?? [] : [];
  return { ...(layerId ? { layer: layerId } : {}), ...(window && window.window !== 'selection' ? { unit: window.unit } : {}),
    ...(window?.window === 'canvas-size' && window.margin ? { pixels: window.margin } : {}), ...(read?.export?.longEdge ? { pixels: read.export.longEdge } : {}),
    ...(read?.export?.maxBytes ? { kilobytes: read.export.maxBytes / 1000 } : {}), ...(height ? { height: Number(height) } : {}), ...read?.said };
}
const step = (does: readonly string[], values: Values = {}): Step => ({ does: does.map(id => `editor.${id}`), values });

function stepOf(operation: CreativeAssignmentOperationValueV1, area?: string): Step {
  const values: Record<string, string | number> = area ? { area } : {};
  let does = SAME_AS[operation.kind];
  if (operation.kind === 'crop') {
    const ratio = operation.aspectWidth / operation.aspectHeight;
    if (operation.aspectWidth > 0 && operation.aspectHeight > 0) {
      values.ratio = ratio;
      // Drafted in the photo's own shape, it is what "Original" does.
      if (Math.abs(EXAM_PHOTO.width / EXAM_PHOTO.height - ratio) < 0.01) does = [...does, 'tool-options.crop.original'];
      does = [...does, ...RATIOS.filter(([, known]) => Math.abs(known - ratio) < 0.01).map(([name]) => `tool-options.crop.${name}`)];
    }
  } else if (operation.kind === 'straighten') values.degrees = operation.angleMillidegrees / 1000;
  else if (operation.kind === 'exposure') { values.stops = operation.exposureMilliEv / 1000; values.percent = operation.exposureMilliEv / 10; }
  else if (operation.kind === 'gaussian-blur') values.radius = operation.stdDevMilliPixels / 1000;
  else if (operation.kind === 'pixelate') values.radius = operation.blockPixels;
  else if (operation.kind === 'vibrance' && operation.saturationPermille === -1000) does = ['image.black-white', 'image.desaturate', 'preset.look.bw-film'];
  else if (operation.kind === 'color-fill') {
    if (area === 'background') does = ['select.replace-background', ...(operation.transparentPermille > 0 ? ['select.background'] : [])];
    values.color = [operation.redByte, operation.greenByte, operation.blueByte].map(byte => byte.toString(16).padStart(2, '0')).join('');
  } else {
    const amounts = Object.entries(operation).filter(([name, value]) => name.endsWith('Permille') && value !== 0).map(([, value]) => Number(value));
    if (amounts.length === 1) values.percent = amounts[0]! / 10;
  }
  if (area === 'background' && operation.kind === 'gaussian-blur') does = ['filter.background-blur', ...does];
  return step(does, values);
}

function interpret(text: string, before: Interpretation | null, conversation: Conversation | null): Interpretation | null {
  const assignmentId = 'ask-exam', intentRevision = before ? 2 : 1;
  const graph = before?.graph ?? NO_EDITS;
  const result = interpretCreativeAssignmentLocallyV1({
    attempt: { sessionId: assignmentId, assignmentId, intentRevision, workEpoch: 1, attemptId: assignmentId, source: SOURCE, parentBranchId: null, origin: 'local' },
    brief: before ? { ...before.brief, intentRevision } : { version: 'creative-assignment-v1', assignmentId, originalText: text, intentRevision, involvement: 'collaborate', context: null, clauses: [] },
    graph, currentDraft: null, scope: { kind: 'whole-photo' }, text, conversation, photoStatistics: null,
  });
  return result.code === 'interpreted' ? result : null;
}

function readDevice(text: string, before: Interpretation | null, first: string | null): { steps: Step[]; unmet: string[]; asks: boolean } | null {
  const resize = readLocalResizeRequest(text);
  const size = resize && localResizeDimensions(resize, EXAM_PHOTO);
  if (size) return { steps: [step(['image.image-size'], { ...size, ...(resize.kind === 'scale' ? { percent: resize.factor * 100 } : {}) })], unmet: [], asks: false };
  const areas = before ? null : readSubjectBackgroundRequest(text, 'local', EXAM_PHOTO) ?? (readNamedObjectRequestV1(text) ? readSubjectBackgroundRequest(readNamedObjectRequestV1(text)!.wording, 'local', EXAM_PHOTO) : null);
  if (areas) return { steps: areas.flatMap(area => area.operations.map(operation => stepOf(operation, area.target))), unmet: [], asks: false };
  // As the canvas does it (`interpretCompoundPhoto`): with an area among several steps, each step is read by itself.
  const several = before ? [] : readCreativeAssignmentCompoundStepsV1(text, EXAM_PHOTO).steps;
  if (several.length > 1 && several.some(one => readSubjectBackgroundRequest(one, 'local', EXAM_PHOTO))) {
    const read = several.map(one => ({ one, does: readDevice(one, null, null) ?? { steps: [], unmet: [one], asks: false } }));
    // A second background lies over the first, and the draft holds only the last.
    const isBackdrop = (made: Step) => made.does.includes('editor.select.replace-background'), steps = read.flatMap(({ does }) => does.steps), last = steps.filter(isBackdrop).at(-1);
    return { steps: steps.filter(made => !isBackdrop(made) || made === last), unmet: read.flatMap(({ does }) => does.unmet), asks: read.some(({ does }) => does.asks) };
  }
  if (!before && readLocalFrameRequest(text)) return { steps: [step(['image.canvas-size', 'select.replace-background', 'tool-options.crop.square'])], unmet: [], asks: false };
  if (autoCorrectionKind(text)) return { steps: [step(['image.auto-levels', 'image.auto-color', 'image.auto-contrast', 'image.auto-white-balance'])], unmet: [], asks: false };
  const result = interpret(text, before, before && first ? { lastChange: { before: NO_EDITS, after: before.graph, wordings: [first] }, lastStep: { before: NO_EDITS, after: before.graph },
    firstStep: { before: NO_EDITS, after: before.graph }, baselineGraph: NO_EDITS, draftSteps: [{ before: NO_EDITS, after: before.graph }] } : null);
  if (!result) return null;
  const carried = new Set(before?.brief.clauses.map(clause => clause.clauseId));
  const clauses = result.brief.clauses.filter(clause => result.submittedClauseIds.includes(clause.clauseId) || !carried.has(clause.clauseId));
  const named = creativeAssignmentNamedTreatmentV1(text);
  const old = new Map(before?.graph.operations.map(operation => [operation.instanceId, JSON.stringify(operation)]));
  const changed = result.graph.operations.filter(operation => old.get(operation.instanceId) !== JSON.stringify(operation));
  const gone = before?.graph.operations.filter(operation => !result.graph.operations.some(kept => kept.instanceId === operation.instanceId)) ?? [];
  const takesBack = before !== null && (['undo', 'first', 'reset'].includes(creativeAssignmentFollowUpV1(text)?.kind ?? '') || namesCreativeAssignmentChangeToUndoV1(text) || gone.length > 0);
  // A frame and its new size are one operation, and two things a person asked for.
  let steps = changed.flatMap(operation => {
    if (operation.kind !== 'crop' || !operation.outputHeightPixels) return [stepOf(operation)];
    const width = operation.outputSquarePixels!, { leftPixels, topPixels, rightPixels, bottomPixels } = operation;
    const size = step(['image.image-size'], { width, height: operation.outputHeightPixels, percent: width / EXAM_PHOTO.width * 100, unit: 'px' });
    return leftPixels + topPixels + rightPixels + bottomPixels > 0 ? [stepOf(operation), size] : [size];
  });
  if (takesBack) steps = [step(['edit.undo', 'edit.step-backward', ...[...gone, ...changed].flatMap(operation => SAME_AS[operation.kind])])];
  else if (named?.kind === 'look' && !before && new Set(clauses.map(clause => clause.wording)).size > 1) {
    // A look beside other wishes: what the draft holds is what each wish it made comes to, and a look it left out is not in it.
    const made = [...new Set(clauses.filter(clause => clause.support === 'executable').map(clause => clause.wording))];
    steps = made.flatMap(wording => readDevice(wording, null, null)?.steps ?? []);
  } else if (named && steps.length > 0) {
    const look = named.kind === 'look' ? [`preset.look.${named.look.id}`] : RECIPES[named.label] ?? [];
    steps = [step([...look, ...(named.kind === 'look' && look.length > 0 && !['sepia', 'bw-film'].includes(named.look.id) ? [] : changed.flatMap(operation => stepOf(operation).does.map(id => id.replace('editor.', ''))))])];
  }
  const open = clauses.filter(clause => clause.support !== 'executable' && clause.support !== 'already-satisfied');
  // The session measures the photo's tilt; without it the words alone say what Ask will draft.
  const straightens = open.filter(clause => readStraightenIntentV1(clause.wording) !== null);
  steps.push(...straightens.map(() => step(['tool-options.crop.straighten'])));
  const unmet = open.filter(clause => !straightens.includes(clause));
  return { steps, unmet: unmet.map(clause => clause.wording), asks: unmet.some(clause => clause.support === 'needs-clarification' || clause.support === 'needs-target') };
}

export function askOutcome(commands: readonly PaletteCommand[], text: string, after?: string): Outcome {
  if (isNonPhotoRequest(text)) return { steps: [], offers: [], offered: [], asks: false };
  // The runtime says out in full what only points back at the sentence before.
  const pressedFirst = after === undefined || readDevice(after, null, null)?.steps.length ? null : readAskToolOffer(commands, [after], after, false, null);
  const typed = text, words = pressedFirst?.commands[0] && pressedFirst.words.get(pressedFirst.commands[0].id);
  text = resolveAskBackReferenceV1(text, after === undefined ? [] : [words ?? after]);
  const before = after === undefined ? null : interpret(after, null, null);
  const device = readDevice(text, before, after ?? null) ?? { steps: [], unmet: [text], asks: true };
  const menuCommand = (id: string) => commands.find(command => command.id === readLayerCommandId(id).commandId)!;
  const answer = (offer: AskToolOffer, asks: boolean): Outcome => {
    const offered = new Map(offer.commands.map(command => [editorCommandDescriptor(menuCommand(command.id)).id, valuesOn(command, offer.words.get(command.id) ?? text, commands)] as const));
    return { steps: device.steps, offers: [...offered.keys()], offered: [...offered.values()], asks };
  };
  const nothing: Outcome = { steps: [], offers: [], offered: [], asks: false };
  // The sentence before was answered with a button: the person pressed the first one.
  const first = pressedFirst;
  const pressed = first?.commands[0], ran = pressed && menuCommand(pressed.id);
  const last = pressed && ran ? { id: ran.id, title: ran.title, group: ran.group, words: first!.words.get(pressed.id)! } : null;
  const followUp = last && device.steps.length === 0 ? readAskToolOffer(commands, [typed], typed, false, last) : null;
  if (followUp?.followsUp) return answer(followUp, false);
  if (device.steps.length === 0 && answerWithoutAnEdit(text, null, commands) === 'nothing') return nothing;
  const drafted = device.steps.length > 0;
  const openDoc = useEditorStore.getState().document;
  const wordings = (device.unmet.length > 0 && imageEngineFallbackKind(text) || !drafted && device.unmet.length === 0 && openDoc !== null && readTextLayerEdits(openDoc, text).length > 0) && !drafted ? [text] : device.unmet;
  const offer = readAskToolOffer(commands, wordings, text, drafted, last);
  const parts = device.asks && askRequestParts(stripConversationalEdgesV1(text));
  return parts && !offer.complete ? { ...nothing, steps: device.steps, asks: device.asks } : answer(offer, device.asks);
}
