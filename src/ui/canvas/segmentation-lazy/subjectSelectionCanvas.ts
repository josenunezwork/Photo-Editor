import { isBackgroundDraftUnderWay, type SubjectBackgroundSource } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import type { Compositor } from '@/engine/Compositor';
import { createSubjectSelection, type SubjectSelectionPorts } from '@/lib/selection/subjectSelection';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import type { SubjectFinishPorts } from '@/lib/selection/subjectFinish';
import { useEditorStore } from '@/state/editorStore';
import type { Document } from '@/model/Document';
import { photoToRead, placeOnPhoto } from './subjectOneLayer';
import { startPhotoHeadStart } from './photoHeadStart';
import { combineSelectionsOwned, invertSelection, type Selection, type SelectionCombineMode } from '@/model/Selection';
import { cutoutDoubt, CutoutMend, doubtNeedsMending, type CutoutDoubt } from '@/tools/paint/cutoutMend';
import { subjectPhotoContentKey } from '@/lib/selection/subjectPhotoKey';
import { headStartAllowed } from '@/lib/selection/headStartChoice';
import { dropPreparedLooks } from '@/lib/selection/preparedSubjectLook';
import { objectModelAllowed } from '@/lib/segmentation/objectModelChoice';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { saveIsWaiting } from '@/ui/canvas/hooks/saveAfterWork';

const publicationTokens = new WeakMap<object, object>();

/** Takes a found subject somewhere other than the selection. False when it has said why it cannot. */
export type ReviewedSubjectReceiver = (source: Document, selection: Selection, doubt: CutoutDoubt | null, mend: CutoutMend | null) => boolean;

/** Offers the one-time object-finder download prompt for `expectedDoc`, returning a cancel function for session close. */
export type SubjectFinderOffer = (expectedDoc: Document, rerun: () => void) => () => void;

/** Where a found subject goes instead of the selection. */
export interface SubjectNextStep {
  readonly accept: ReviewedSubjectReceiver;
  readonly action: string;
  readonly backdrop: string | null;
  /** Takes a refusal a person could answer by pointing at the product; without it that is said or opened for mending. */
  readonly refused?: (doubt: CutoutDoubt) => void;
  /** Called when the stronger object finder would help; callers that omit it opt out of the menu download prompt. */
  readonly onFinderNeeded?: (offer: SubjectFinderOffer) => void;
}

/** A cut-out open for mending on the photo. Nothing reaches the document before `keep`. */
export interface SubjectReview {
  readonly mend: CutoutMend;
  readonly doubt: CutoutDoubt | null;
  /** The words on the button that keeps it. */
  readonly action: string;
  /** What shows behind the kept part: a color, null for clear, or the mask tint over the whole photo. */
  readonly backdrop: string | null;
  /** False once the photo or its selection is another one, so this cut-out no longer belongs to it. */
  fits(): boolean;
  /** Finds the thing at a photo pixel on this device and takes it by itself, without what it stands on; a thing already taken grows or goes (`CutoutMend.clickThing`). False when nothing stands apart there. */
  pick(x: number, y: number, signal: AbortSignal): Promise<boolean>;
  keep(): 'kept' | 'changed' | 'refused';
  /** Where Cancel leads, when this was opened from somewhere. */
  readonly back: (() => void) | null;
}

export interface SubjectReviewRequest {
  /** Steps made earlier, to go on from; otherwise a new mend of `found`. */
  readonly mend?: CutoutMend;
  readonly found: Selection | null;
  readonly doubt: CutoutDoubt | null;
  readonly mode?: SelectionCombineMode;
  /** The cut-out shows the subject and the selection kept is everything else. */
  readonly inverted?: boolean;
  readonly history: string;
  readonly action: string;
  readonly backdrop?: string | null;
  readonly accept?: ReviewedSubjectReceiver;
  readonly back?: () => void;
}

/** Refusals a person can answer by pointing at the product. */
const ANSWERED_ON_PHOTO: Readonly<Partial<Record<string, CutoutDoubt>>> = {
  [SUBJECT_SELECTION_COPY.moreThanOneProduct]: { kind: 'several' },
  [SUBJECT_SELECTION_COPY.noSubject]: { kind: 'nothing' },
};

/** The `backdrop` that tints what is not kept instead of putting a color behind it. */
export const MEND_TINT = 'tint';

/** Long side of the photo the object under a click is looked for in. */
const PICK_EDGE = 1024;
let pickSamples = 0;
/** Nobody reads this: it ends a preparation. */
const LOST = 'The photo changed while it was prepared.';

/** A photo comes to the front a moment before its pixels are back from the device's store; to read them before that throws. */
const isLoaded = (document: Document, renderer: Compositor): boolean => !document.layers.some(layer => renderer.resources.isLayerResourcePaged?.(layer.id));

export function createCanvasSubjectSelection(readRenderer: () => Compositor | null, editIsActive: () => boolean, notify: (message: string) => void, markDirty: () => void) {
  /** The photo is being prepared before anybody asked: what is read for it shows nothing, so the canvas is not drawn again. */
  let warming = false;
  const drewOver = () => { if (!warming) markDirty(); };
  let answersRefusals = false;
  let lastNeedsObjectFinder = false;
  const withoutSelection = (document: Document): Document => photoToRead(document, readRenderer()).document;
  /** What was found in the chosen photo alone, where that photo lies. */
  const placed = (source: SubjectBackgroundSource, found: Selection, inverted = false): Selection => {
    const document = source.identity as Document, { layer } = photoToRead(document, readRenderer());
    return layer ? placeOnPhoto(found, layer, document, inverted) : found;
  };
  /** The thing lies in the part of the placed photo that hangs over the edge of the picture. */
  const outOfPicture = (): 'review' => { notify(SUBJECT_SELECTION_COPY.noSubject); return 'review'; };
  const read = (): SubjectBackgroundSource | null => {
    const state = useEditorStore.getState(), renderer = readRenderer(), document = state.document;
    if (!renderer || !document || editIsActive() || state.studioPublicationTransitionQuarantine || !isLoaded(document, renderer)) return null;
    let publicationToken = publicationTokens.get(state.history);
    if (!publicationToken) { publicationToken = {}; publicationTokens.set(state.history, publicationToken); }
    const photo = photoToRead(document, renderer).document;
    return { publicationToken, publicationEpoch: state.documentReplacementEpoch, identity: document, revision: document.revision, width: photo.width, height: photo.height,
      sourceTier: 'S0', versionKey: subjectPhotoContentKey(photo, renderer), cacheScope: renderer };
  };
  const validate = (source: SubjectBackgroundSource) => {
    const live = read();
    return live && live.identity === source.identity && live.revision === source.revision && live.versionKey === source.versionKey
      && live.cacheScope === source.cacheScope && live.publicationToken === source.publicationToken && live.publicationEpoch === source.publicationEpoch;
  };
  const publish = (source: SubjectBackgroundSource, selection: Selection, mode: SelectionCombineMode, label: string) => {
    if (!validate(source)) return false;
    const state = useEditorStore.getState();
    if (mode === 'replace') state.setSelectionDirect(selection, label);
    else state.applySelection(selection, mode, label);
    markDirty();
    const after = useEditorStore.getState().document;
    return !!after && after.id === state.document?.id && after.revision !== source.revision && after.selection !== null;
  };
  /** The photo in front while it is `source`, or shows the same pixels: a selection made meanwhile leaves them as they were. */
  const photoIn = (source: SubjectBackgroundSource): Document | null => {
    const document = useEditorStore.getState().document;
    if (document === source.identity) return document;
    const live = warming ? read() : null;
    return live?.versionKey === source.versionKey && live?.cacheScope === source.cacheScope ? document : null;
  };
  /** Right after an edit the graphics card is still drawing it, and the first question put to it holds the window until it has: the read waits for that first. */
  const readOnceDrawn = async (renderer: NonNullable<ReturnType<typeof readRenderer>>, document: Document, edge: number, signal: AbortSignal, current: () => boolean) => {
    await renderer.whenGpuIdle?.(signal);
    return signal.aborted || !current() ? null : renderer.captureCompositeSampleAsync(document, edge, signal);
  };
  /** What a last look needs of the page: the photo as `photo` names it, for as long as it does, and the GPU. */
  const lookPorts = (photo: () => Document | null, size: { readonly width: number; readonly height: number }, signal: AbortSignal): SubjectFinishPorts => {
    const sample = async (edge: number) => {
      const renderer = readRenderer(), document = photo();
      if (signal.aborted || !renderer || !document) return null;
      const read = typeof renderer.captureCompositeSampleAsync === 'function'
        ? await readOnceDrawn(renderer, document, edge, signal, () => photo() !== null) : renderer.captureCompositeSample(document, edge);
      drewOver();
      return signal.aborted ? null : read;
    };
    const full = () => sample(Math.max(size.width, size.height));
    return {
      preview: () => sample(1500), full,
      refine: async (seed, grid) => {
        const renderer = readRenderer(), document = photo();
        if (signal.aborted || !renderer || !document) return null;
        const fitted = await renderer.refineSubjectCutoutGpu(document, seed, grid, signal);
        drewOver();
        if (fitted || signal.aborted) return fitted;
        const read = await full();
        const { refineFullSubjectCutout } = await import('@/lib/automation/agent/creativePartner/regions/subjectCutoutFull');
        return read && refineFullSubjectCutout(size.width, size.height, read.data, seed, grid, signal);
      },
    };
  };
  const selection = createSubjectSelection({
    read,
    capture: source => {
      const renderer = readRenderer(), document = photoIn(source);
      if (!renderer || !document) return null;
      const sample = renderer.captureCompositeSample(withoutSelection(document), Math.max(source.width, source.height));
      drewOver();
      return sample.data;
    },
    captureAsync: async (source, signal) => {
      const renderer = readRenderer(), document = photoIn(source);
      if (!renderer || !document) return null;
      if (typeof renderer.captureCompositeSampleAsync !== 'function') {
        const sample = renderer.captureCompositeSample(withoutSelection(document), Math.max(source.width, source.height));
        drewOver();
        return sample.data;
      }
      // Same full-size exact-texel read as `capture`, through PBO + fence instead of a synchronous readPixels.
      const sample = await readOnceDrawn(renderer, withoutSelection(document), Math.max(source.width, source.height), signal, () => photoIn(source) !== null);
      if (!sample || signal.aborted || !photoIn(source)
        || sample.width !== source.width || sample.height !== source.height) return null;
      drewOver();
      return sample.data;
    },
    capturePreview: source => {
      const renderer = readRenderer(), document = photoIn(source);
      if (!renderer || !document) return null;
      const sample = renderer.captureCompositeSample(withoutSelection(document), 1500);
      renderer.warmSubjectCutoutGpuRefiner();
      drewOver();
      return sample;
    },
    capturePreviewAsync: async (source, signal) => {
      const renderer = readRenderer(), document = photoIn(source);
      if (!renderer || !document) return null;
      if (typeof renderer.captureCompositeSampleAsync !== 'function') {
        const sample = renderer.captureCompositeSample(withoutSelection(document), 1500);
        renderer.warmSubjectCutoutGpuRefiner();
        drewOver();
        return sample;
      }
      const sample = await readOnceDrawn(renderer, withoutSelection(document), 1500, signal, () => photoIn(source) !== null);
      if (!sample || signal.aborted || !photoIn(source)) return null;
      renderer.warmSubjectCutoutGpuRefiner();
      drewOver();
      return sample;
    },
    refineFullFromSource: async (source, seed, grid, signal) => {
      const renderer = readRenderer(), document = photoIn(source);
      if (signal.aborted || !renderer || !document) return null;
      const result = await renderer.refineSubjectCutoutGpu(withoutSelection(document), seed, grid, signal);
      if (signal.aborted) return null;
      drewOver();
      return result;
    },
    cutout: async (source, rgba, signal, options) => {
      const [{ computeSubjectCutoutWithFinder }, { computeSubjectCutout }] = await Promise.all([
        import('@/ui/canvas/cutout-finder/subjectObjectFinder'),
        import('@/ui/projects/marketplace-batch-lazy/subjectCutout'),
      ]);
      return computeSubjectCutoutWithFinder(source, rgba, useEditorStore.getState().document?.id ?? '', signal, {
        computeQuickBase: (src, stop, onRefusalReason) => computeSubjectCutout(src, stop, undefined, { retainRuntime: true, litBackdrop: true, onRefusalReason }),
      }, warming ? { ...options, storedOnly: true } : options);
    },
    canUpgradeQuickCutout: async () => (await import('@/ui/canvas/cutout-finder/subjectObjectFinder')).isSubjectObjectFinderReady(),
    publish: (source, own, mode, label) => {
      const found = placed(source, own, label === SUBJECT_SELECTION_COPY.background);
      return own.bounds && !found.bounds ? outOfPicture() : publish(source, found, mode, label);
    },
    fitEdge: async (source, subject) => {
      // Loaded on first use; without it the outline is as the finder left it.
      const edge = await import('@/lib/selection/hardCutoutEdge').catch(() => null);
      const renderer = readRenderer(), document = photoIn(source);
      if (warming && !document) throw new Error(LOST);
      if (!edge || !renderer || !document || !edge.hasHardOutline(subject, source.width, source.height)) return subject;
      const sample = renderer.captureCompositeSample(withoutSelection(document), Math.max(source.width, source.height));
      drewOver();
      return edge.fitHardCutoutEdge(subject, sample);
    },
    finish: async (source, found, signal) => {
      let isLost = false;
      const ports = lookPorts(() => {
        const document = photoIn(source);
        isLost ||= document === null;
        return document && withoutSelection(document);
      }, source, signal);
      if (typeof Worker !== 'undefined') {
        try {
          const { runSubjectFinishWorker } = await import('./subjectCutoutWorkerClient');
          const looked = await runSubjectFinishWorker(found, source.width, source.height, ports, signal);
          // A look that lost sight of the photo is not one to keep for a press.
          if (warming && isLost) throw new Error(LOST);
          return looked;
        } catch (error) {
          if (warming) throw error;
          if (signal.aborted) return found;
        }
      }
      // Where no worker runs, the page takes the last look itself.
      const last = await import('@/lib/selection/subjectFinish').catch(() => null);
      return last ? last.finishFoundSubject(found, source.width, source.height, ports) : found;
    },
    lastLook: async (...input) => (await import('./askCutoutFinish')).finishAskCutout(...input),
    notify: message => { if (!answersRefusals || !ANSWERED_ON_PHOTO[message]) notify(message); },
  });
  const review = ({ accept, action, back, backdrop = null, doubt, found, history, inverted = false, mend, mode = 'replace' }: SubjectReviewRequest): SubjectReview | null => {
    const start = useEditorStore.getState().document;
    if (!start || (found && (found.width !== start.width || found.height !== start.height))) return null;
    const cutout = mend ?? new CutoutMend(start.width, start.height, found);
    let kept = false;
    let sampleKey: string | null = null, sampled: Document | null = null;
    // Other edits may go on beside an open cut-out: a layer renamed or moved does not throw away what was mended.
    const fits = () => {
      const { document } = useEditorStore.getState();
      return !kept && document?.id === start.id && document.width === start.width && document.height === start.height && document.selection === start.selection;
    };
    return {
      mend: cutout, doubt, action, backdrop, back: back ?? null, fits,
      async pick(x, y, signal) {
        const { runPointObjectWorker, runThingUnderClickWorker } = await import('./subjectCutoutWorkerClient');
        const document = useEditorStore.getState().document, renderer = readRenderer();
        if (signal.aborted || !document || !renderer || !fits()) return false;
        const before = cutout.mark, ports = lookPorts(() => (fits() ? { ...document, selection: null } : null), document, signal);
        // Where something was found round the click, that is what the thing stands on.
        const at = Math.floor(y) * cutout.width + Math.floor(x), apart = !(cutout.data[at]! >= 0.5 || cutout.found?.data[at]);
        const stands = await runThingUnderClickWorker(x / document.width, y / document.height, apart, document.width, document.height, ports, signal).catch(() => null);
        if (signal.aborted || !fits()) return false;
        if (stands) cutout.clickThing(x, y, stands);
        // No outline of its own there: what was found is taken as one, and past it the colors round the click decide.
        if (stands || cutout.click(x, y)) return cutout.mark !== before;
        if (!sampleKey || sampled !== document) { sampleKey = `cutout-mend:${pickSamples += 1}`; sampled = document; }
        const picked = await runPointObjectWorker({
          sampleKey, documentId: document.id, docWidth: document.width, docHeight: document.height, docX: x, docY: y, preferWholeSubject: false, excludePeople: false,
        }, () => {
          const sample = renderer.captureCompositeSample(document.selection === null ? document : { ...document, selection: null }, PICK_EDGE);
          markDirty();
          return sample;
        }, signal);
        if (signal.aborted || !fits() || !picked?.mask || picked.fellBack || picked.mask.length !== cutout.data.length) return false;
        cutout.add(picked.mask);
        return cutout.mark !== before;
      },
      keep() {
        const state = useEditorStore.getState(), { document } = state;
        if (!document || !fits() || !read()) return 'changed';
        if (!accept && found !== null && found === start.selection && cutout.mark === 0) { kept = true; return 'kept'; }
        const mended = cutout.toSelection();
        if (!mended) return 'refused';
        const subject = inverted ? invertSelection(mended, start.width, start.height) : mended;
        const result = mode === 'replace' ? subject : combineSelectionsOwned(start.selection, subject, mode, start.width, start.height);
        if (accept) kept = result !== null && accept(document, result, null, cutout);
        else {
          state.setSelectionDirect(result, history);
          markDirty();
          kept = true;
        }
        return kept ? 'kept' : 'refused';
      },
    };
  };
  return { ...selection, review,
    needsObjectFinder: () => lastNeedsObjectFinder,
    async select(target: 'subject' | 'background', mode: SelectionCombineMode, signal?: AbortSignal,
      onReview?: (review: SubjectReview) => void, next?: SubjectNextStep) {
      lastNeedsObjectFinder = false;
      const history = SUBJECT_SELECTION_COPY[target], accept = next?.accept;
      const open = (found: Selection | null, doubt: CutoutDoubt | null) => {
        const opened = review({
          found, doubt, mode, history, inverted: target === 'background', action: next?.action ?? SUBJECT_SELECTION_COPY.keep[mode],
          backdrop: next ? next.backdrop : MEND_TINT, ...(accept ? { accept } : {}),
        });
        if (opened) onReview?.(opened);
        return opened !== null;
      };
      let reportedDoubt = null as CutoutDoubt | null;
      const reviewOrPublish: SubjectSelectionPorts['publish'] = (source, own, acceptedMode, label) => {
        if (!validate(source)) return false;
        // Judged in the photo it was found in: a small thing in a large room is not "almost nothing".
        const doubt = cutoutDoubt(own, selection.isUnsure()), found = placed(source, own);
        reportedDoubt = doubt;
        if (own.bounds && !found.bounds) return outOfPicture();
        // A person or a table that runs out of the picture is ordinary for a selection; it is said where a new background is chosen.
        if (onReview && (doubtNeedsMending(doubt) || (!accept && doubt?.kind === 'unsure')) && open(found, doubt)) return 'review';
        const document = useEditorStore.getState().document;
        if (!accept || !document) return publish(source, found, acceptedMode, label);
        // A refusal has said why itself, so the subject counts as taken either way.
        accept(document, found, doubt, null);
        return 'review';
      };
      answersRefusals = onReview !== undefined || next?.refused !== undefined;
      try {
        const result = await selection.select(target, mode, signal, target === 'subject' && (onReview || accept) ? reviewOrPublish : undefined);
        const doubt = answersRefusals && result.status === 'no-op' ? ANSWERED_ON_PHOTO[result.reason] : undefined;
        const refused = result.status === 'no-op' && (result.reason === SUBJECT_SELECTION_COPY.noSubject || result.reason === SUBJECT_SELECTION_COPY.moreThanOneProduct);
        const completed = result.status !== 'no-op' || refused;
        lastNeedsObjectFinder = completed && selection.wasFinderUnavailable() && !selection.isRealPortrait() && (
          refused
          || selection.isDoubtfulForFinder()
          || selection.isUnsure()
          || (reportedDoubt !== null && reportedDoubt.kind !== 'edge')
        );
        if (doubt && next?.refused) {
          next.refused(doubt);
          return { status: 'review' as const };
        }
        return doubt && open(null, doubt) ? { status: 'review' as const } : result;
      } finally { answersRefusals = false; }
    },
    /**
     * Prepares the photo in front, the step that saves most first: the thing in it for Select Subject, Replace Background
     * and Quick Selection, then Ask's own last look, then the finder's look for the first click. Only with models that are
     * on this device already.
     */
    async prepare(signal: AbortSignal, turn: () => Promise<void>) {
      const [{ isSubjectObjectModelOnDevice, warmCachedSubjectObjectFinder }, { warmSubjectCutoutRuntime }] = await Promise.all([
        import('@/ui/canvas/cutout-finder/subjectObjectFinder'), import('@/ui/projects/marketplace-batch-lazy/subjectCutout'),
      ]);
      // Allowed but not here yet: a press downloads it and then finds more than could be prepared without it.
      if (objectModelAllowed() && !await isSubjectObjectModelOnDevice()) return;
      if (signal.aborted) return;
      await Promise.all([warmSubjectCutoutRuntime(signal), warmCachedSubjectObjectFinder()]);
      const quietly = async (step: () => Promise<unknown>) => {
        await turn();
        if (signal.aborted) return;
        warming = true;
        try { await step(); } finally { warming = false; }
      };
      await quietly(() => selection.lookAhead(signal, turn));
      await quietly(() => selection.lookAheadForAsk(signal));
      await quietly(async () => {
        const renderer = readRenderer(), { document } = useEditorStore.getState();
        if (renderer && document) await (await import('./thingAtClick')).prepareThingAtClick(renderer, document, () => undefined, signal).catch(() => undefined);
      });
    },
  };
}

/** A larger photo is looked at only when somebody asks. */
const MOST_PIXELS = 40_000_000;

export function createCanvasSubjectSelectionController(readRenderer: () => Compositor | null,
  ports: () => { editIsActive(): boolean; canWarm(): boolean; notify(message: string): void; markDirty(): void }) {
  let selecting = false;
  const frontIsLoaded = () => { const { document } = useEditorStore.getState(), renderer = readRenderer(); return !document || !renderer || isLoaded(document, renderer); };
  const service = createCanvasSubjectSelection(readRenderer, () => ports().editIsActive(), message => ports().notify(message), () => ports().markDirty());
  const ahead = startPhotoHeadStart({
    canRun: () => !selecting && headStartAllowed() && !saveIsWaiting() && !isBackgroundDraftUnderWay() && ports().canWarm() && frontIsLoaded(),
    version: () => {
      const document = useEditorStore.getState().document, renderer = readRenderer();
      if (!document || !renderer || document.width * document.height > MOST_PIXELS) return null;
      return subjectPhotoContentKey(isLoaded(document, renderer) ? photoToRead(document, renderer).document : document, renderer);
    },
    prepare: service.prepare,
  });
  // What was prepared leaves with the photo it belongs to.
  const stopTabs = useDocumentTabsStore.subscribe(({ tabs }) => {
    const renderer = readRenderer(), front = useEditorStore.getState().document?.id;
    if (renderer) dropPreparedLooks(renderer, key => [front, ...tabs.map(({ session }) => session?.document?.id)].some(id => id !== undefined && key.startsWith(`{"id":${JSON.stringify(id)}`)));
  });
  return {
    pause: ahead.hold,
    resume: ahead.resume,
    review: service.review,
    needsObjectFinder: service.needsObjectFinder,
    invalidateForFinder: service.invalidateForFinder,
    async select(target: 'subject' | 'background', mode: SelectionCombineMode, signal: AbortSignal, onReview?: (review: SubjectReview) => void, next?: Parameters<typeof service.select>[4]) {
      selecting = true; ahead.hold();
      try { return await service.select(target, mode, signal, onReview, next); }
      finally { selecting = false; ahead.resume(); }
    },
    dispose() { stopTabs(); ahead.dispose(); service.dispose(); },
  };
}
