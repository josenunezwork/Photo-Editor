/**
 * The windows that change a photo's look and background, run by a program that brings the values along: no window, one step
 * of History, made by the same functions as the window's Keep. `commandValues/look.ts` says what each one takes.
 */
import type { Compositor } from '@/engine/Compositor';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { isRecord } from '@/lib/guards';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { addedLightEditRefusalReason, lightToEdit } from '@/lib/shell/addLightState';
import { shopReadyPort, type ShopReadyPort } from '@/lib/shell/shopReadyState';
import { normalizeAddedLamp } from '@/model/AddedLight';
import { activeLayerOf, createId } from '@/model/Layer';
import type { Document } from '@/model/Document';
import { invertSelection, type Selection, type SelectionCombineMode } from '@/model/Selection';
import { flushPendingRasterCommit, hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { doubtNeedsMending } from '@/tools/paint/cutoutMend';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { graphicsCaughtUp } from '@/ui/canvas/hooks/graphicsCaughtUp';

const COPY = {
  changed: 'The photo changed while this ran, so nothing was kept. Run the command again.',
  busy: 'Another edit is still open. Finish it or cancel it, then run the command again.',
  noCanvas: 'The photo cannot be read right now. Run the command again in a moment.',
  failed: 'That did not work. The photo is as it was.',
  compare: 'Before/After compare is on. Run editor.view.toggle-before-after-compare, then this command again.',
  noSubject: 'The app cannot tell what the subject is. Select it first: editor.select.subject with a box close around it, or editor.select.parts by its numbers.',
  selectThing: 'Nothing is selected. Select the thing first, for example with editor.select.color-range, then run this command again.',
  notAThing: 'The selection is the surroundings and not a thing in them. Run editor.select.invert, or select less.',
  face: 'The selection holds a face. Faces and skin are never changed. Select only the thing.',
  nothingStandsOut: 'Nothing in the selection stands out from what is around it.',
  nothingToKeep: 'With a strength of 0 there is nothing to keep. Send a higher strength.',
  emptyBox: 'The box is too small to hold words. Send a right well past left, and a bottom well past top.',
  noWords: 'No words found in that box. Send a box close around one line of words, as shares of the photo from its upper left corner.',
  wholeBox: 'Give x, y, width and height together, in pixels of the photo, or none of them.',
  boxOutside: 'This box lies outside the photo. Its size is in the status.',
  emptySubjectBox: 'Nothing stands out in this box. Send a box close around the one thing, in pixels of the photo.',
  sameColor: 'This color already lies behind the photo.',
  alreadyClear: 'Nothing lies behind the cut-out already.',
  samePhoto: 'Before and after are the same photo. Send the places of two open photos.',
  photoLayer: 'Choose an unlocked photo layer first.',
} as const;

interface Job {
  readonly actions: CanvasActions;
  readonly port: ShopReadyPort;
  readonly renderer: Compositor;
  readonly signal: AbortSignal;
  readonly source: Document;
  readonly values: EditorCommandParameters;
}
/** What was made. `found` counts what the app looked for itself; `note` is what a person would be told about it. */
interface Made { readonly found?: number; readonly note?: string; /** What a program may look at, as the address of a JPEG. */ readonly picture?: string; /** For a command that only reads: what it read. The photo stays as it is. */ readonly read?: object }

/** Why the photo stays as it was, for a program to read. */
class Refusal extends Error {}
/** The app looked, and there is nothing of the kind in the photo. */
class NothingFound extends Error {}

/** A window's own reason, unless it tells a person to open that window again. */
function refuseWith(reason: string | null, copy: Readonly<{ changed: string }>): void {
  if (reason) throw new Refusal(reason === copy.changed ? COPY.changed : reason);
}

/** What is selected, or else the subject the app finds. It never opens the cut-out for mending: nobody sits there. */
async function subjectOf({ port, source }: Job): Promise<{ readonly subject: Selection; readonly note?: string }> {
  const { selection } = source;
  if (selection?.bounds) return { subject: selection };
  const found = await port.find();
  if (!found?.selection || doubtNeedsMending(found.doubt)) throw new Refusal(COPY.noSubject);
  if (!found.doubt) return { subject: found.selection };
  const { cutoutDoubtLine } = await import('@/ui/canvas/overlay/cutoutDoubtLine');
  return { subject: found.selection, note: cutoutDoubtLine(found.doubt) };
}

async function replaceBackground(job: Job): Promise<Made> {
  if (job.values.background === 'photo') {
    const [{ useDocumentTabsStore }, { backdropUnder, findCutOutPhoto, findPhotoMaskTarget }, { applyPhotoBackdropFromTab }, { DEFAULT_PHOTO_BACKDROP_OPTIONS }] = await Promise.all([
      import('@/state/documentTabsStore'),
      import('@/ui/canvas/photoMask'),
      import('@/ui/canvas/backdrop-photo-lazy/photoBackdropSession'),
      import('@/ui/canvas/backdrop-photo-lazy/photoBackdropFit'),
    ]);
    const { activeTabId, tabs } = useDocumentTabsStore.getState();
    const otherTabs = tabs.filter(({ id, session }) => id !== activeTabId && session?.document);
    const wantedIndex = job.values.photo as number | undefined;
    const chosenTab = wantedIndex !== undefined ? tabs[wantedIndex - 1] : otherTabs.length === 1 ? otherTabs[0] : undefined;
    if (wantedIndex !== undefined && !chosenTab) throw new Refusal(`There is no photo ${String(wantedIndex)}: ${String(tabs.length)} are open. Open the background photo in a tab of its own first.`);
    if (chosenTab && chosenTab.id === activeTabId) throw new Refusal(`Photo ${String(wantedIndex)} is the one that changes. Send the number of another open photo.`);
    if (wantedIndex !== undefined && !chosenTab?.session?.document) throw new Refusal(`Photo ${String(wantedIndex)} cannot be read. Bring its tab to the front once, then go back and run this command again.`);
    if (!chosenTab?.session?.document) throw new Refusal(otherTabs.length === 0 ? 'Open the background photo in another tab first.' : 'More than one other photo is open. Send photo with its tab number.');
    const refuse = (reason: string) => { throw new Refusal(reason); };
    const cutOut = findCutOutPhoto(job.source, job.renderer, refuse);
    let target: NonNullable<ReturnType<typeof findPhotoMaskTarget>>;
    let subject: Selection | null = null;
    let note: string | undefined;
    if (cutOut) {
      const ground = backdropUnder(job.source, cutOut.layer, job.renderer);
      target = ground && !ground.layer.locked ? { ...cutOut, ground: ground.layer } : cutOut;
    } else {
      const found = await subjectOf(job);
      if (job.port.editIsActive()) throw new Refusal(COPY.busy);
      subject = found.subject;
      note = found.note;
      const made = findPhotoMaskTarget(job.source, subject, job.renderer, refuse);
      if (!made) throw new Refusal(COPY.failed);
      target = made;
    }
    const kept = await applyPhotoBackdropFromTab(
      job.source,
      target,
      subject,
      chosenTab,
      job.actions,
      DEFAULT_PHOTO_BACKDROP_OPTIONS,
      job.signal,
      () => !job.port.editIsActive(),
    );
    if (kept !== true) throw new Refusal(typeof kept === 'string' ? kept : COPY.failed);
    return { note };
  }
  if (job.values.background === 'color' && job.values.color === undefined) throw new Refusal('Give the color too, such as #ffffff.');
  const { renderer, source, values } = job, color = values.background === 'color' ? values.color as string : null;
  const { backdropUnder, findCutOutPhoto, findPhotoMaskTarget } = await import('@/ui/canvas/photoMask');
  const refuse = (reason: string) => { throw new Refusal(reason); };
  const { replaceLayerBackground, resourceBridge } = useEditorStore.getState();
  if (!resourceBridge) throw new Refusal(COPY.noCanvas);
  const keep = async (target: NonNullable<ReturnType<typeof findPhotoMaskTarget>>, subject: Selection | null) => {
    await target.readyEdges?.();
    if (job.port.editIsActive() || !replaceLayerBackground(source, resourceBridge, subject, color, target)) throw new Refusal(COPY.failed);
  };

  const cutOut = findCutOutPhoto(source, renderer, refuse);
  if (cutOut) {
    const ground = backdropUnder(source, cutOut.layer, renderer);
    if (color === null && !ground) throw new Refusal(COPY.alreadyClear);
    if (color === null && ground?.layer.locked) throw new Refusal(`“${ground.layer.name}” is locked. Unlock it first.`);
    if (ground?.fills && ground.color === color) throw new Refusal(COPY.sameColor);
    await keep(ground && !ground.layer.locked ? { ...cutOut, ground: ground.layer } : cutOut, null);
    return {};
  }
  const { note, subject } = await subjectOf(job), target = findPhotoMaskTarget(source, subject, renderer, refuse);
  if (!target) throw new Refusal(COPY.failed);
  await keep(target, subject);
  return { note };
}

async function blurBackground(job: Job): Promise<Made> {
  const { actions, signal, source, values } = job;
  if (values.ground === 'height' && values.groundHeight === undefined) throw new Refusal('Give groundHeight too, in percent of the photo above its lower edge.');
  const [{ openBlurOnPhoto }, { BACKGROUND_BLUR_COPY }, { sharpSelection }] = await Promise.all([
    import('@/ui/canvas/background-blur-lazy/blurOnPhoto'), import('@/ui/canvas/background-blur-lazy/backgroundBlurCopy'), import('@/ui/canvas/background-blur-lazy/whatStaysSharp'),
  ]);
  const selected = sharpSelection(source), { note, subject } = selected ? { subject: selected, note: undefined } : await subjectOf(job);
  const refusal = (reason: string) => new Refusal(reason === BACKGROUND_BLUR_COPY.occupied ? COPY.compare : reason === BACKGROUND_BLUR_COPY.changed ? COPY.changed : reason);
  let isReady: () => void = () => undefined, isInTheWay: (reason: Refusal) => void = () => undefined;
  const drawn = new Promise<void>((resolve, reject) => { isReady = resolve; isInTheWay = reject; });
  drawn.catch(() => undefined);
  const photo = await openBlurOnPhoto(actions, subject, signal, { onReady: () => isReady(), onTrouble: (reason) => isInTheWay(refusal(reason)) });
  if (typeof photo === 'string') {
    if (photo === BACKGROUND_BLUR_COPY.noBackground) throw new NothingFound(photo);
    throw refusal(photo);
  }
  const height = (values.groundHeight ?? 0) as number;
  photo.draw({ amount: (values.blur as number) / 100, line: values.ground === 'found' ? photo.line : values.ground === 'height' && height > 0 ? 1 - height / 100 : null });
  await drawn;
  refuseWith(photo.keep(), BACKGROUND_BLUR_COPY);
  return { note };
}

/** The sky the app finds, selected at once: what a person sees first in the Sky window, before they mend it. */
async function selectSky({ renderer, signal, source, values }: Job): Promise<Made> {
  const [{ findSky }, { subjectAlphaSelection }, { SKY_MOOD_COPY }] = await Promise.all([
    import('@/ui/canvas/sky-lazy/findSky'), import('@/lib/selection/subjectSelection'), import('@/ui/canvas/sky-lazy/skyMoodCopy'),
  ]);
  const seen = await renderer.readCompositePixelsSrgbAsync(source, signal);
  if (!seen || seen.width !== source.width || seen.height !== source.height) throw new Refusal(COPY.noCanvas);
  const sky = await findSky(seen.data, seen.width, seen.height, { strictness: 0.55, signal });
  if (!sky.hasSky) throw new NothingFound(SKY_MOOD_COPY.noSky);
  const { applySelection, document } = useEditorStore.getState();
  if (document !== source) throw new Refusal(COPY.changed);
  const selection = subjectAlphaSelection(seen.width, seen.height, sky.alpha8);
  // `turned` comes from Ask only: "select everything but the sky".
  applySelection(values.turned ? invertSelection(selection, seen.width, seen.height) : selection, values.mode as SelectionCombineMode, 'Select sky');
  return { found: 1 };
}

/** Without a box this is Select Subject as a person has it; with one, the thing in the box. */
async function selectSubject({ actions, port, renderer, signal, source, values }: Job): Promise<Made> {
  const { height, width, x, y } = values as Partial<Record<'height' | 'width' | 'x' | 'y', number>>, mode = values.mode as SelectionCombineMode;
  const given = [x, y, width, height].filter((value) => value !== undefined).length;
  if (given === 0) {
    const said = await actions.openLocalSegmentationSelection('subject', mode, false);
    if (!isRecord(said) || said.status !== 'applied') throw new Refusal(isRecord(said) && typeof said.reason === 'string' ? said.reason : COPY.failed);
    return {};
  }
  if (x === undefined || y === undefined || width === undefined || height === undefined) throw new Refusal(COPY.wholeBox);
  if (x >= source.width || y >= source.height) throw new Refusal(COPY.boxOutside);
  const { findSubjectInBox } = await import('./subjectInBox');
  const found = await findSubjectInBox(source, { x, y, width: Math.min(width, source.width - x), height: Math.min(height, source.height - y) }, renderer, signal);
  if (!found) throw new NothingFound(COPY.emptySubjectBox);
  const { applySelection, document } = useEditorStore.getState();
  if (document !== source) throw new Refusal(COPY.changed);
  applySelection(found, mode, 'Select Subject');
  port.markDirty();
  return { found: 1 };
}

async function photoMap({ renderer, signal, source, values }: Job): Promise<Made> {
  const { readPhotoMap } = await import('./photoMapCommands');
  const read = await readPhotoMap(source, renderer, { picture: values.picture as boolean, renew: values.renew as boolean }, signal);
  if ('wrong' in read) throw new Refusal(read.wrong);
  return { read };
}

async function selectParts({ port, renderer, signal, source, values }: Job): Promise<Made> {
  const { selectPartsBySum } = await import('./photoMapCommands');
  const found = await selectPartsBySum(source, renderer, values.parts as string, values.picture as boolean, signal);
  if ('wrong' in found) throw new Refusal(found.wrong);
  const { applySelection, document } = useEditorStore.getState();
  if (document !== source) throw new Refusal(COPY.changed);
  applySelection(found.selection, values.mode as SelectionCombineMode, 'Select parts');
  port.markDirty();
  return { note: found.note, ...(found.picture ? { picture: found.picture } : {}) };
}

async function moveThing({ signal, source, values }: Job): Promise<Made> {
  const { moveSelectedThing } = await import('@/ui/canvas/move-thing-lazy/moveSelectedThing');
  const moved = await moveSelectedThing(source, { x: values.right as number, y: values.down as number }, signal);
  if ('wrong' in moved) throw new Refusal(moved.wrong);
  return moved;
}

async function changeSky({ renderer, signal, source, values }: Job): Promise<Made> {
  const [{ findSky }, { keepSky }, { SKY_MOOD_COPY }, { buildSkyMoodPlan, createSkyMoodLayerIds, keptSkyMood, landMask8Async }, { readCompositeStrips }] = await Promise.all([
    import('@/ui/canvas/sky-lazy/findSky'), import('@/ui/canvas/sky-lazy/keepSky'), import('@/ui/canvas/sky-lazy/skyMoodCopy'), import('@/lib/sky/skyMood'), import('@/ui/canvas/readCompositeStrips'),
  ]);
  const kept = keptSkyMood(source), strength = (values.strength as number) / 100;
  if (strength === 0 && !kept) throw new Refusal(COPY.nothingToKeep);
  const seen = await readCompositeStrips(renderer, kept?.under ?? source, signal, () => useEditorStore.getState().document === source);
  signal.throwIfAborted();
  if (useEditorStore.getState().document !== source) throw new Refusal(COPY.changed);
  if (!seen || seen.width !== source.width || seen.height !== source.height) throw new Refusal(COPY.noCanvas);
  const sky = await findSky(seen.data, seen.width, seen.height, { strictness: 0.55, signal });
  if (!sky.hasSky) throw new NothingFound(SKY_MOOD_COPY.noSky);
  const land8 = await landMask8Async(sky.alpha8, signal);
  signal.throwIfAborted();
  if (!land8) throw new Refusal(COPY.noCanvas);
  refuseWith(keepSky(source, buildSkyMoodPlan({
    document: source, mood: values.mood as Parameters<typeof buildSkyMoodPlan>[0]['mood'], strength, landLight: (values.landLight as number) / 100,
    sky, land8, ids: createSkyMoodLayerIds('sky'), kept,
  })), SKY_MOOD_COPY);
  return { found: 1 };
}

async function addLight({ renderer, signal, source, values }: Job): Promise<Made> {
  const [{ keepLights }, { ADD_LIGHT_COPY }, { lightsInGroup }, { createLightFieldSession }, { readCompositeStrips }] = await Promise.all([
    import('@/ui/canvas/light-lazy/keepLights'), import('@/ui/canvas/light-lazy/addLightCopy'), import('@/lib/light/addLightPlan'), import('@/lib/light/lightFieldWorkerClient'), import('@/ui/canvas/readCompositeStrips'),
  ]);
  const group = lightToEdit(source), lights = group ? lightsInGroup(source, group) : [], at = (values.light as number) - 1;
  if (group) refuseWith(addedLightEditRefusalReason(source, group) ?? null, ADD_LIGHT_COPY);
  if (at > lights.length) throw new Refusal(`This photo has ${String(lights.length)} added lights. Send light ${String(lights.length + 1)} for the next one.`);
  const { size, softness, strength, warmth, x, y } = values as Record<string, number>;
  const light = normalizeAddedLamp({ id: lights[at]?.id ?? createId('lamp'), x, y, size, softness, strength, warmth });
  const lamps = [...lights.slice(0, at), light, ...lights.slice(at + 1)];
  if (lamps.every((lamp) => lamp.strength === 0)) throw new Refusal(COPY.nothingToKeep);

  // What faces which way is read from the photo without its light, and without whatever lies over the light.
  const unlit = group ? { ...source, layers: source.layers.slice(0, source.layers.indexOf(group)), revision: nextTransientRenderRevision(0) } : source;
  const seen = await readCompositeStrips(renderer, unlit, signal, () => useEditorStore.getState().document === source);
  signal.throwIfAborted();
  if (useEditorStore.getState().document !== source) throw new Refusal(COPY.changed);
  if (!seen || seen.width !== source.width || seen.height !== source.height) throw new Refusal(COPY.noCanvas);
  const session = createLightFieldSession();
  try {
    await session.analyze(seen.data, seen.width, seen.height, { signal, transfer: true });
    const alpha8ByLampId = await session.renderFullMasks(lamps, source.width, source.height, { signal, terminateOnAbort: true });
    refuseWith(await keepLights({ source, existingGroupId: group?.id ?? null, lamps, alpha8ByLampId }, signal), ADD_LIGHT_COPY);
  } finally { session.dispose(); }
  return {};
}

async function matchColor({ actions, signal, source, values }: Job): Promise<Made> {
  const [{ matchColorReferences }, { readMatchColorLook }, { useDocumentTabsStore }] = await Promise.all([
    import('@/ui/canvas/hooks/matchColorReference'), import('@/ui/canvas/hooks/matchColorLook'), import('@/state/documentTabsStore'),
  ]);
  const target = activeLayerOf(source), { activeTabId, tabs } = useDocumentTabsStore.getState(), at = values.reference as number, tab = tabs[at - 1];
  if (target?.type !== 'raster') throw new Refusal(COPY.photoLayer);
  if (!tab) throw new Refusal(`There is no photo ${String(at)}: ${String(tabs.length)} are open. Open the reference in a tab of its own first.`);
  if (tab.id === activeTabId) throw new Refusal(`Photo ${String(at)} is the one that changes. Send the number of another open photo.`);
  const references = matchColorReferences(source, tabs, activeTabId), reference = references.find(({ key }) => key === `tab:${tab.id}`);
  if (!reference) throw new Refusal(`Photo ${String(at)} cannot be read. Bring its tab to the front once, then go back and run this command again.`);
  const review = { source, target, references };
  const look = await readMatchColorLook(review, reference, (...asked) => actions.matchColorTo.sample(...asked, true), signal);
  if (!look) throw new Refusal(COPY.noCanvas);
  if (!actions.matchColorTo.keep(review, reference, look.asset, (values.strength as number) / 100, {})) throw new Refusal(COPY.changed);
  return {};
}

/** The selection at the size of the small copy the colors are read from. */
function selectionAt({ data, height, width }: Selection, columns: number, rows: number): Float32Array {
  return Float32Array.from({ length: columns * rows }, (_, i) => {
    const x = Math.floor(((i % columns) + 0.5) * width / columns), y = Math.floor((Math.floor(i / columns) + 0.5) * height / rows);
    return data[y * width + x]!;
  });
}

async function quietThing({ renderer, signal, source, values }: Job): Promise<Made> {
  const { selection } = source;
  if (!selection?.bounds) throw new Refusal(COPY.selectThing);
  const [{ excludeFaces, facesIn, keepQuietThings, nameForThing, seedOfThing }, { QUIET_THING_COPY }, { faceOverlapShare, measureQuietThing }, { isSurroundings, QUIET_SAMPLE_EDGE }] = await Promise.all([
    import('@/ui/canvas/quiet-thing-lazy/keepQuietThings'), import('@/ui/canvas/quiet-thing-lazy/quietThingCopy'), import('@/ui/canvas/quiet-thing-lazy/quietThingMath'), import('@/ui/canvas/quiet-thing-lazy/quietThingRules'),
  ]);
  const bare: Document = { ...source, selection: null }, seen = await renderer.captureCompositeSampleAsync(bare, QUIET_SAMPLE_EDGE, signal);
  if (!seen) throw new Refusal(COPY.noCanvas);
  const { height, width } = seen, sample = { width, height, data: Uint8Array.from(seen.data) }, thing = selectionAt(selection, width, height);
  if (isSurroundings(thing, width, height)) throw new Refusal(COPY.notAThing);
  const faces = await facesIn(sample, source, signal);
  if (faceOverlapShare(thing, width, height, source.width, source.height, faces) > 0.004) throw new Refusal(COPY.face);
  const exclude = new Uint8Array(width * height);
  excludeFaces(exclude, sample, source, faces);
  const analysis = measureQuietThing(sample, thing, exclude);
  if (!analysis) throw new NothingFound(COPY.nothingStandsOut);
  refuseWith(await keepQuietThings({ source, bare, sample, faces, things: [{
    name: nameForThing(analysis.thingHex, source.layers), analysis, quietness: values.quiet as number, seedAlpha8: seedOfThing(sample, thing, analysis, exclude),
  }] }, signal), QUIET_THING_COPY);
  return {};
}

async function changeWords({ signal, source, values }: Job): Promise<Made> {
  const [{ readOldWords }, { planReplacementText }, { commitChangedWords }, { CHANGE_WORDS_COPY }] = await Promise.all([
    import('@/ui/canvas/change-words-lazy/readOldWords'), import('@/lib/text/changeWords/layoutText'),
    import('@/ui/canvas/change-words-lazy/commitChangedWords'), import('@/ui/canvas/change-words-lazy/changeWordsCopy'),
  ]);
  const { bottom, left, right, top } = values as Record<string, number>;
  // As small as the window lets a person draw it.
  if ((right! - left!) * source.width < 8 || (bottom! - top!) * source.height < 8) throw new Refusal(COPY.emptyBox);
  const at = (x: number, y: number) => ({ x: x * source.width, y: y * source.height });
  const read = await readOldWords(source, [at(left!, top!), at(right!, top!), at(right!, bottom!), at(left!, bottom!)], true, signal);
  if (read === null) throw new Refusal(COPY.failed);
  if (read === CHANGE_WORDS_COPY.noLetters) throw new NothingFound(COPY.noWords);
  if (typeof read === 'string') throw new Refusal(read);
  const { matches: { allCaps, fonts, style }, patch } = read;
  const plan = planReplacementText({ words: values.words as string, font: fonts[0]!, color: style.inkHex, allCaps, quad: style.tightQuad, style });
  if (!commitChangedWords(source, plan, patch)) throw new Refusal(useEditorStore.getState().document === source ? COPY.failed : COPY.changed);
  return { found: 1 };
}

async function frameScreenshot({ port, renderer, signal, source, values }: Job): Promise<Made> {
  const [{ analyzeScreenshot, tightenTrim }, { buildScreenshotPlan, DEFAULT_LOOK, screenshotRefusal }, { commitScreenshotPlan }] = await Promise.all([
    import('@/ui/canvas/screenshot-lazy/screenshotDetect'), import('@/ui/canvas/screenshot-lazy/screenshotPlan'), import('@/ui/canvas/screenshot-lazy/screenshotResources'),
  ]);
  const inTheWay = screenshotRefusal(source);
  if (inTheWay) throw new Refusal(`${inTheWay} The command for it is editor.image.flatten-image.`);
  const seen = await renderer.captureCompositeSampleAsync(source, 640, signal);
  if (!seen) throw new Refusal(COPY.noCanvas);
  const analysis = await tightenTrim(analyzeScreenshot({ width: seen.width, height: seen.height, data: new Uint8Array(seen.data) }, source), Math.max(seen.width, seen.height),
    async (rect) => { const part = await renderer.readCompositeRegionPixelsSrgbAsync(source, rect, signal); return part && { ...part, data: new Uint8Array(part.data) }; });
  const plan = buildScreenshotPlan({
    before: source, analysis, backdropPhoto: null, maxTextureSize: useEditorStore.getState().resourceBridge?.maxTextureSize ?? 8192, idPrefix: createId('shot'),
    look: {
      ...DEFAULT_LOOK, sizePreset: values.size as typeof DEFAULT_LOOK.sizePreset, backgroundMode: values.background as typeof DEFAULT_LOOK.backgroundMode,
      softenedIndex: (values.softened as number) - 1, plainColor: values.color as string, frame: values.frame as typeof DEFAULT_LOOK.frame, trimEmptyRim: values.trimEmptyRim as boolean,
      padding: values.space as number, cornerRadius: values.corners as number, shadow: values.shadow as typeof DEFAULT_LOOK.shadow,
    },
  });
  const kept = commitScreenshotPlan(source, plan);
  if (!kept.ok) throw new Refusal(kept.reason);
  port.markDirty();
  return {};
}

async function turnIntoShapes({ signal, source, values }: Job): Promise<Made> {
  const [{ createShapesTracer }, { TRACE_PRINT_MIN_COLORS }, { keepShapes }, { readPictureToTrace }, { TURN_INTO_SHAPES_COPY }] = await Promise.all([
    import('@/lib/vector/shapesTracer'), import('@/lib/vector/traceChoices'), import('@/ui/dialogs/turn-into-shapes-lazy/keepShapes'),
    import('@/ui/dialogs/turn-into-shapes-lazy/pictureToTrace'), import('@/ui/dialogs/turn-into-shapes-lazy/turnIntoShapesCopy'),
  ]);
  const { colors, detail, kind, leaveBackgroundOut, smoothness } = values as { colors: number; detail: number; kind: 'line-art' | 'logo' | 'print'; leaveBackgroundOut: boolean; smoothness: number };
  if (kind === 'line-art' && colors !== 1) throw new Refusal('A line-art drawing has one color. Send colors 1, or the kind logo.');
  if (kind === 'print' && colors < TRACE_PRINT_MIN_COLORS) throw new Refusal(`The kind print needs at least ${String(TRACE_PRINT_MIN_COLORS)} colors. Send more, or the kind logo.`);
  const picture = await readPictureToTrace(signal);
  if (!picture) throw new Refusal(COPY.noCanvas);
  if (picture.document !== source) throw new Refusal(COPY.changed);
  const tracer = createShapesTracer();
  try {
    const seen = await tracer.look(picture.pixels, signal);
    if (leaveBackgroundOut && kind !== 'line-art' && !seen.uniformBackground) throw new Refusal('This picture has no plain background to leave out. Send leaveBackgroundOut false.');
    const result = await tracer.trace({ preset: kind, colors, detail, smoothness, leaveBackgroundOut }, signal);
    if (result.layers.length === 0) throw new NothingFound('No shapes are left with these values. Send a higher detail.');
    refuseWith(await keepShapes(picture, result, signal, () => undefined), TURN_INTO_SHAPES_COPY);
    return { found: result.layers.length };
  } finally { tracer.close(); }
}

async function learnFromPair({ actions, signal, values }: Job): Promise<Made> {
  const [{ learnPair, readPairTab }, { LEARN_FROM_PAIR_COPY, notExplained, stepName, stepValues }, { photoInTab }, { layStepsDown }, { useDocumentTabsStore }] = await Promise.all([
    import('@/ui/dialogs/learn-from-pair-lazy/pairPhotos'), import('@/ui/dialogs/learn-from-pair-lazy/learnFromPairCopy'), import('@/ui/dialogs/pasteAdjustments'),
    import('@/ui/dialogs/learn-from-pair-lazy/layStepsDown'), import('@/state/documentTabsStore'),
  ]);
  const { tabs } = useDocumentTabsStore.getState();
  const read = (place: number) => {
    const tab = tabs[place - 1], document = tab && photoInTab(tab);
    if (!tab) throw new Refusal(`There is no photo ${String(place)}: ${String(tabs.length)} are open. Open it in a tab of its own first.`);
    if (!document) throw new Refusal(`Photo ${String(place)} cannot be read. Bring its tab to the front once, then go back and run this command again.`);
    return readPairTab(document, actions, signal);
  };
  if (values.before === values.after) throw new Refusal(COPY.samePhoto);
  const { learned } = await learnPair(await read(values.before as number), await read(values.after as number), signal);
  if (!learned.ok) throw new Refusal(LEARN_FROM_PAIR_COPY.otherPhoto);
  if (learned.nodes.length === 0) throw new NothingFound(LEARN_FROM_PAIR_COPY.noSteps);
  const refused = layStepsDown(learned.nodes);
  if (refused) throw new Refusal(refused);
  return { found: learned.nodes.length, note: [...learned.nodes.map((node) => `${stepName(node)}: ${stepValues(node)}.`), ...notExplained(learned)].join(' ') };
}

async function recoverDetail({ actions, signal, values }: Job): Promise<Made> {
  const { runRecoverDetailCommand } = await import('@/ui/canvas/recover-detail-lazy/recoverDetailRun');
  const outcome = await runRecoverDetailCommand(values.strength as number, signal, actions.showToast);
  if (outcome.kind === 'nothing') throw new NothingFound(outcome.reason);
  if (outcome.kind === 'refused') throw new Refusal(outcome.reason);
  return { found: 1 };
}

const RUN = {
  'add-light': addLight,
  'background-blur': blurBackground,
  'change-words': changeWords,
  'learn-from-pair': learnFromPair,
  'match-color': matchColor,
  'move-thing': moveThing,
  'photo-map': photoMap,
  'quiet-a-thing': quietThing,
  'recover-detail': recoverDetail,
  'replace-background': replaceBackground,
  screenshot: frameScreenshot,
  'select-parts': selectParts,
  'select-sky': selectSky,
  'select-subject': selectSubject,
  sky: changeSky,
  'turn-into-shapes': turnIntoShapes,
} satisfies Record<string, (job: Job) => Promise<Made>>;
export type LookCommand = keyof typeof RUN;

export async function runLookCommand(command: LookCommand, values: EditorCommandParameters, actions: CanvasActions | null): Promise<unknown> {
  const { document: source } = useEditorStore.getState(), port = shopReadyPort(), renderer = port?.renderer();
  if (!source) return { status: 'no-op', code: 'run-document-missing', reason: 'Open a photo first.' };
  if (!actions || !port || !renderer || renderer.isContextLost()) return { status: 'no-op', code: 'run-canvas-unavailable', reason: COPY.noCanvas };
  const stop = new AbortController();
  try {
    flushPendingRasterCommit();
    if (port.editIsActive() || hasPendingRasterCommit()) throw new Refusal(COPY.busy);
    await awaitPendingFullResolutionUpgrade(source.id);
    await graphicsCaughtUp(renderer);
    if (useEditorStore.getState().document !== source) throw new Refusal(COPY.changed);
    const made = await RUN[command]({ actions, port, renderer, signal: stop.signal, source, values });
    if (made.read) return { ...made.read, status: 'applied', sideEffect: 'view' };
    const { document: after } = useEditorStore.getState();
    if (!after || after === source) throw new Refusal(COPY.failed);
    return { ...made, status: 'applied', sideEffect: 'document', documentRevisionBefore: source.revision, documentRevisionAfter: after.revision };
  } catch (error) {
    if (error instanceof NothingFound) return { status: 'nothing-done', found: 0, reason: error.message };
    return { status: 'no-op', code: 'run-no-op', reason: error instanceof Refusal ? error.message : COPY.failed };
  } finally { stop.abort(); }
}
