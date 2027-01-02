import { Suspense, useCallback, useRef, useState } from 'react';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import type { AskProjectRepeatPlan } from './askProjectRepeatFix';
import type { AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import type { AskSetReplyHandler } from './askSetReplies';
import { readNamedPhotos, readWhichAnswer, type NamedPhotos } from '@/lib/automation/agent/creativePartner/namedPhotos';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { resolveAskSetTargets, type AskSetExactPhotos } from './askSetTargets';
import { readAskSetBindingFacts, useAskScopeFacts } from './scope/askScopeFacts';
import { bindAskSet } from './scope/askSetScope';
import type { AskSetSampleView } from './askSetTypes';
import { WHICH_PHOTOS_COPY } from './whichPhotosCopy';
import type { useAskSetController } from './useAskSetController';

export interface AskWhichQuestion { readonly named: NamedPhotos; readonly projectId: string; readonly intent: AskSetCompiledIntent; readonly onReply: AskSetReplyHandler }

/** The photos a wish names among those it covers by the set's own rule, where this device can do the wish. */
function whichPhotosAreMeant(text: string, remembered: Parameters<typeof resolveAskSetTargets>[0]['remembered']): Omit<AskWhichQuestion, 'onReply'> | null {
  const read = (said: string) => readAskSetRequest(said, { hasOpenDocument: false, availableSetCount: 2 });
  const facts = readAskSetBindingFacts(), words = read(text)?.scope ?? 'auto';
  const { project, photos, scope } = resolveAskSetTargets({ words, onDevice: true, facts, via: 'typed', remembered });
  if (!project || scope === 'tabs') return null;
  const among = (refs: typeof photos, chosen: boolean) => readNamedPhotos(text, refs.map(({ id, title }) => ({ id, name: title })), { chosen, besidePhoto: facts.shown.kind === 'photo' && !facts.hubOpen });
  // "All the lamps" while the mugs of the last wish are still selected: the lamps are looked for in the whole project.
  const inChosen = among(photos, scope === 'selection'), named = inChosen ?? (scope === 'selection' ? among(project.documents.filter(ref => ref.source.kind !== 'placeholder'), true) : null);
  const intent = named?.said.map(read).find(found => found && found.engineStepWords === null);
  return named && intent ? { named, projectId: project.id, intent: { ...intent, originalText: text, scope: inChosen ? words : 'project' } } : null;
}

const loadRuntime = () => import('./AskSetRuntime');
const AskSetRuntime = retryableSurface(async () => ({ default: (await loadRuntime()).AskSetRuntime }), 'Set Review', 'inline');
type Controller = ReturnType<typeof useAskSetController>;
/** A set from Ask's words (`intent`), or Ask's after-Keep repeat on a project's held photos (`repeat`). */
export type AskSetRequest = { readonly id: number; readonly onReply?: AskSetReplyHandler; readonly settle?: (started: boolean) => void }
  & ({ readonly intent: AskSetCompiledIntent; readonly firstOnly?: boolean; readonly only?: AskSetExactPhotos; readonly repeat?: never } | { readonly repeat: AskProjectRepeatPlan; readonly intent?: never });

const takenRequests = new WeakSet<AskSetRequest>();
/**
 * The request to start, the first time it is taken; null after. A press makes one request and starts one set. The
 * mark is kept with the request, which the host made, not in the runtime that starts it: a runtime that runs its
 * start effect again (StrictMode's rehearsal, a hot reload) or mounts again with the same request (a Suspense retry,
 * an error boundary's reset) finds it taken and starts nothing without a new press.
 */
export function takeAskSetRequest(request: AskSetRequest): AskSetRequest | null {
  if (takenRequests.has(request)) return null;
  takenRequests.add(request);
  return request;
}

/** Ordinary Ask owns only an inert door; the controller and photo pipeline mount on a set request. */
export function useDeferredAskSet(options: {
  readonly actions: CanvasActions | null;
  readonly visible: boolean;
  readonly inline?: boolean;
  readonly onReply: AskSetReplyHandler;
  readonly onChangeWish?: (words: string) => void;
  readonly getReplyHandler?: () => AskSetReplyHandler | undefined;
  readonly engineCost: AskSetReviewSurfaceProps['engineCost'];
}) {
  const controllerRef = useRef<Controller | null>(null);
  const [request, setRequest] = useState<AskSetRequest | null>(null);
  // `open`: a set is live, and Ask's words go to it. `onGrid`: it paints on the project grid, so its panel review stands aside. `settled`: every draft was kept and no work remains.
  const [{ open, onGrid, settled }, setState] = useState({ open: false, onGrid: false, settled: false });
  const onOpenChange = useCallback((next: boolean, nextOnGrid: boolean, nextSettled = false) => {
    setState({ open: next, onGrid: next && nextOnGrid, settled: next && nextSettled });
  }, []);
  const [scopeLabel, setScopeLabel] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ status: string; preparing: boolean } | null>(null);
  const onStatusChange = useCallback((status: string, preparing: boolean) => { setProgress({ status, preparing }); }, []);
  // Whether everything the live set has done ran on this device (`askSetRanOnDevice`); null with no set.
  const [ranOnDevice, setRanOnDevice] = useState<boolean | null>(null);
  const [sample, setSample] = useState<AskSetSampleView | null>(null);
  /** `firstOnly` drafts one photo of the set, which `finishSample` then carries to the rest. */
  const [asked, setWhich] = useState<AskWhichQuestion | null>(null);
  // The question stands on its own project only: on another page its answer would change photos nobody sees.
  const here = bindAskSet(useAskScopeFacts(), { via: 'typed', scope: 'project' });
  const which = asked && here.kind === 'project' && here.projectId === asked.projectId ? asked : null;
  const startSetDraft = useCallback((intent: AskSetCompiledIntent, onReply?: AskSetReplyHandler, firstOnly?: boolean, only?: AskSetExactPhotos) => {
    setWhich(null);
    // Drafts waiting in another project are not thrown away by a wish made here: the line says where they are.
    const waiting = controllerRef.current?.waitingLine();
    if (waiting && onReply) { onReply(waiting, false); return; }
    setState({ open: true, onGrid: false, settled: false });
    setProgress(null);
    setScopeLabel(null);
    setRequest(previous => ({ id: (previous?.id ?? 0) + 1, intent, onReply, ...(firstOnly ? { firstOnly } : {}), ...(only ? { only } : {}) }));
  }, []);
  /** The person's one answer: only the named photos, all of them, or none. `reply` is the answer's own line where it was said and not pressed. */
  const answerWhich = useCallback((answer: 'named' | 'all' | 'stop', reply?: AskSetReplyHandler) => {
    if (!which) return;
    const onReply = reply ?? which.onReply;
    if (answer === 'stop') { setWhich(null); onReply(WHICH_PHOTOS_COPY.stopped, false); return; }
    // The named photos are this one wish's: the page's own selection stays as the person left it.
    if (answer === 'named') startSetDraft({ ...which.intent, scope: 'selection' }, onReply, false, { projectId: which.projectId, refIds: which.named.ids });
    else startSetDraft(which.intent, onReply);
  }, [startSetDraft, which]);
  /**
   * Hears what is said in the box first: an answer to the question which photos are meant, or a wish that names some of
   * them, which starts nothing until the person has answered. False for every other wish.
   */
  const hearWhich = (text: string, record: () => AskSetReplyHandler, onRefuseSet?: (text: string, intent: AskSetCompiledIntent, runSimpler?: () => void) => boolean): boolean => {
    const answer = which && readWhichAnswer(text, which.named);
    if (answer) { answerWhich(answer, record()); return true; }
    setWhich(null);
    if (controllerRef.current?.takesWords(text)) return false;
    const question = whichPhotosAreMeant(text, controllerRef.current?.rememberedScope() ?? null);
    if (!question) return false;
    const runWhich = () => {
      const onReply = record();
      if (question.named.ids.length === question.named.total) { startSetDraft(question.intent, onReply); return; }
      setWhich({ ...question, onReply });
      const { drafts } = controllerRef.current?.draftCounts() ?? { drafts: 0 };
      onReply([WHICH_PHOTOS_COPY.question(question.named), ...(drafts > 0 ? [WHICH_PHOTOS_COPY.discards(drafts)] : [])].join(' '), false);
    };
    if (onRefuseSet?.(text, question.intent, runWhich)) return true;
    runWhich();
    return true;
  };
  /**
   * The person pressed the repeat offer under a kept project photo; an engine plan still waits at the group card's
   * approval. Resolves false when the press started nothing (the set says why), so the offer can be pressed again.
   */
  const repeatKeptFix = useCallback((plan: AskProjectRepeatPlan, onReply?: AskSetReplyHandler) => new Promise<boolean>(settle => {
    const waiting = controllerRef.current?.waitingLine();
    if (waiting && onReply) { onReply(waiting, false); settle(false); return; }
    setState({ open: true, onGrid: false, settled: false });
    setProgress(null);
    setScopeLabel(null);
    setRequest(previous => ({ id: (previous?.id ?? 0) + 1, repeat: plan, settle, ...(onReply ? { onReply } : {}) }));
    // Set code that cannot load starts nothing: the surface's boundary says so, and the offer comes back.
    loadRuntime().catch(() => { setState({ open: false, onGrid: false, settled: false }); settle(false); });
  }), []);
  const handleFollowUp = useCallback(async (text: string, onAccepted?: () => AskSetReplyHandler | void, singlePhotoOpen = false) =>
    controllerRef.current?.handleFollowUp(text, onAccepted, singlePhotoOpen) ?? false, []);
  const bind = useCallback((controller: Controller | null) => { controllerRef.current = controller; }, []);
  // Until a first request loads the controller nothing is remembered, so a plain request follows the selection.
  const rememberedScope = useCallback(() => controllerRef.current?.rememberedScope() ?? null, []);
  const forgetScope = useCallback(() => { controllerRef.current?.forgetScope(); }, []);
  const hearAimed = useCallback((text: string, record: () => AskSetReplyHandler) => controllerRef.current?.hearAimed(text, record) ?? false, []);
  const takesWords = useCallback((text: string, singlePhotoOpen = false) => controllerRef.current?.takesWords(text, singlePhotoOpen) ?? false, []);
  const draftCounts = useCallback(() => controllerRef.current?.draftCounts() ?? { drafts: 0, kept: 0 }, []);
  const finishSample = useCallback(() => { controllerRef.current?.finishSample(); }, []);
  return {
    askSet: { view: { open, onGrid, settled }, status: progress?.status ?? null, preparing: progress?.preparing ?? false, scopeLabel,
      which, answerWhich, hearWhich, hearAimed, sample, ranOnDevice, takesWords, draftCounts, startSetDraft, finishSample, rememberedScope, forgetScope, repeatKeptFix, handleFollowUp, close: () => { if (!controllerRef.current?.waitingLine()) controllerRef.current?.close(); } },
    surface: request ? <Suspense fallback={null}><AskSetRuntime {...options} request={request} bind={bind} onOpenChange={onOpenChange} onStatusChange={onStatusChange} onScopeLabelChange={setScopeLabel} onSampleChange={setSample} onRanOnDeviceChange={setRanOnDevice} /></Suspense> : null,
  };
}
