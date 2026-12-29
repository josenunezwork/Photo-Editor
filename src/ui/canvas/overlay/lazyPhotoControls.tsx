/**
 * The controls over an open photo and the question asked before a changed one closes. The Hub shows none of them, so they
 * load with the editor's bars and panels: once the Hub is idle, or as soon as someone points at a photo. Once loaded they
 * draw in the same frame as their host, as if imported.
 */
import { Suspense, useEffect, useRef, type ComponentProps, type ComponentType } from 'react';

import { registerEditorEntryWarmup } from '@/lib/shell/hubOpenTransition';
import { useAddLightDialog } from '@/lib/shell/addLightState';
import { usePaintByNumbersDialog } from '@/lib/shell/paintByNumbersState';
import { useLineUpPhotosDialog } from '@/lib/shell/lineUpPhotosState';
import { askProgramBoxSwitch, useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { useAnotherSizeDialog, useSizeQuestions } from '@/lib/shell/anotherSizeState';
import { useBackgroundBlurRequests } from '@/lib/shell/backgroundBlurState';
import { useChooseByEyeDialog } from '@/lib/shell/chooseByEyeState';
import { useCleanPageDialog } from '@/lib/shell/cleanPageState';
import { useLearnFromPairDialog } from '@/lib/shell/learnFromPairState';
import { useMoveThing } from '@/lib/shell/moveThingState';
import { usePutBehindRequest } from '@/lib/shell/putBehindRequest';
import { useQuietThingDialog } from '@/lib/shell/quietThingState';
import { registerRecoverDetailRepeat, useRecoverDetailRequests } from '@/lib/shell/recoverDetailState';
import { usePutOnSurfaceRequest } from '@/lib/shell/putOnSurfaceRequest';
import { useColorOldPhotoDialog } from '@/lib/shell/colorOldPhotoState';
import { useScreenshotStudio } from '@/lib/shell/screenshotState';
import { useRestoreOldPhotoDialog } from '@/lib/shell/restoreOldPhotoState';
import { shopReadyPort, useShopReadyRequests } from '@/lib/shell/shopReadyState';
import { useSkyMoodDialog } from '@/lib/shell/skyMoodState';
import { registerSmoothSkin } from '@/lib/shell/smoothSkinRequest';
import { useTouchUpPortraitDialog } from '@/lib/shell/touchUpPortraitState';
import { useTurnIntoShapesDialog } from '@/lib/shell/turnIntoShapesState';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { countAsWork } from '@/ui/canvas/hooks/saveAfterWork';
import type { CloseDocumentRequest } from '@/ui/dialogs/CloseDocumentDialog';
import { editingTools, importEditorChrome } from '@/ui/layout/editorChromeImport';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';

const ViewBar = retryableSurface(async () => ({ default: (await importEditorChrome()).CanvasViewBar }), 'View Controls', 'corner', false, { group: editingTools });
const GuideStrips = retryableSurface(async () => ({ default: (await importEditorChrome()).CanvasGuideStrips }), 'Guides', 'corner', false, { group: editingTools });
const Selection = retryableSurface(async () => ({ default: (await importEditorChrome()).SelectionBar }), 'Selection Controls', 'corner', false, { group: editingTools });
const NextSteps = retryableSurface(async () => ({ default: (await importEditorChrome()).NextStepsStripMount }), 'Next Steps', 'corner', false, { group: editingTools });
const ShopReady = retryableSurface(async () => ({ default: (await import('@/ui/canvas/shop-ready-lazy/ShopReadyCard')).ShopReadyCard }), 'Make Shop-Ready', 'corner', false);
const PutBehind = retryableSurface(async () => ({ default: (await import('@/ui/canvas/put-behind-lazy/PutBehind')).PutBehind }), 'Put Behind', 'corner', false);
const PutOnSurface = retryableSurface(async () => ({ default: (await import('@/ui/canvas/put-on-surface-lazy/PutOnSurface')).PutOnSurface }), 'Put on a Surface', 'dialog', { rows: 3 });
const MoveThing = retryableSurface(async () => ({ default: (await import('@/ui/canvas/move-thing-lazy/MoveThing')).MoveThing }), 'Move a Thing', 'corner', false);
const AnotherSize = retryableSurface(async () => ({ default: (await import('@/ui/canvas/another-size-lazy/AnotherSizeDialog')).AnotherSizeDialog }), 'Same in Another Size', 'dialog', { rows: 4 });
const CleanPage = retryableSurface(async () => ({ default: (await import('@/ui/canvas/clean-page-lazy/CleanPageDialog')).CleanPageDialog }), 'Clean Up a Page', 'dialog', { widthClass: 'w-[min(1040px,calc(100vw-24px))]', rows: 6 });
const AddLight = retryableSurface(async () => ({ default: (await import('@/ui/canvas/light-lazy/AddLightDialog')).AddLightDialog }), 'Add Light', 'dialog', { rows: 4 });
const PaintByNumbers = retryableSurface(async () => ({ default: (await import('@/ui/canvas/paint-by-numbers-lazy/PaintByNumbersDialog')).PaintByNumbersDialog }), 'Paint by Numbers', 'dialog', { rows: 5 });
const Screenshot = retryableSurface(async () => ({ default: (await import('@/ui/canvas/screenshot-lazy/ScreenshotDialog')).ScreenshotDialog }), 'Screenshot', 'dialog', { rows: 5 });
const ProgramBox = retryableSurface(async () => ({ default: (await import('@/ui/canvas/program-box-lazy/ProgramBoxWindow')).ProgramBoxWindow }), 'Run a Program', 'dialog', { rows: 4 });
const LineUpPhotos = retryableSurface(async () => ({ default: (await import('@/ui/canvas/line-up-lazy/LineUpPhotosDialog')).LineUpPhotosDialog }), 'Line Up Photos', 'dialog', { rows: 4 });
const RestoreOldPhoto = retryableSurface(async () => ({ default: (await import('@/ui/canvas/restore-old-photo-lazy/RestoreOldPhotoDialog')).RestoreOldPhotoDialog }), 'Restore Old Photo', 'dialog', { rows: 5 });
const ColorOldPhoto = retryableSurface(async () => ({ default: (await import('@/ui/canvas/color-old-photo-lazy/ColorOldPhotoDialog')).ColorOldPhotoDialog }), 'Color an Old Photo', 'dialog', { rows: 5 });
const SkyMood = retryableSurface(async () => ({ default: (await import('@/ui/canvas/sky-lazy/SkyMoodDialog')).SkyMoodDialog }), 'Sky', 'dialog', { rows: 4 });
const QuietThing = retryableSurface(async () => ({ default: (await import('@/ui/canvas/quiet-thing-lazy/QuietThingDialog')).QuietThingDialog }), 'Quiet a Thing', 'dialog', { rows: 4 });
const TurnIntoShapes = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/turn-into-shapes-lazy/TurnIntoShapesDialog')).TurnIntoShapesDialog }), 'Turn into Shapes', 'dialog', { widthClass: DIALOG_WIDTH_XL, rows: 5 });
const ChooseByEye = retryableSurface(async () => ({ default: (await import('@/ui/canvas/choose-by-eye-lazy/ChooseByEyeDialog')).ChooseByEyeDialog }), 'Choose by Eye', 'dialog', { widthClass: 'w-[min(1120px,calc(100vw-24px))]', rows: 6 });
const LearnFromPair = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/learn-from-pair-lazy/LearnFromPairDialog')).LearnFromPairDialog }), 'Learn From a Pair', 'dialog', { widthClass: DIALOG_WIDTH_XL, rows: 6 });
const TouchUpPortrait =retryableSurface(async () => ({ default: (await import('@/ui/canvas/touch-up-portrait-lazy/TouchUpPortraitDialog')).TouchUpPortraitDialog }), 'Touch Up Portrait', 'dialog', { rows: 4 });
const BackgroundBlur = retryableSurface(async () => ({ default: (await import('@/ui/canvas/background-blur-lazy/BackgroundBlur')).BackgroundBlur }), 'Background Blur', 'corner', false);
const RecoverDetail = retryableSurface(async () => ({ default: (await import('@/ui/canvas/recover-detail-lazy/RecoverDetailDialog')).RecoverDetailDialog }), 'Recover Detail', 'corner', false);
const SizeQuestions = retryableSurface(async () => ({ default: (await import('@/ui/canvas/another-size-lazy/SizeQuestionsDialog')).SizeQuestionsDialog }), 'Update Sizes', 'dialog', { rows: 2 });
const CloseQuestion = retryableSurface(async () => ({ default: (await importEditorChrome()).CloseDocumentDialog }), 'Close Document', 'dialog', { rows: 2 });

registerEditorEntryWarmup(() => {
  for (const surface of [ViewBar, GuideStrips, Selection, NextSteps, CloseQuestion]) void surface.preload();
});

/** True from the first time `needed` is: a control that has been shown stays mounted and keeps its state. */
function useOnceNeeded(needed: boolean): boolean {
  const wasNeeded = useRef(false);
  if (needed) wasNeeded.current = true;
  return wasNeeded.current;
}

export function CanvasViewBar(props: ComponentProps<typeof ViewBar>) {
  const shown = useOnceNeeded(useEditorStore((state) => !state.hubOpen));
  return shown ? <Suspense fallback={null}><ViewBar {...props} /></Suspense> : null;
}

export function CanvasGuideStrips(props: ComponentProps<typeof GuideStrips>) {
  return <Suspense fallback={null}><GuideStrips {...props} /></Suspense>;
}

export function SelectionBar(props: ComponentProps<typeof Selection>) {
  return <Suspense fallback={null}><Selection {...props} /></Suspense>;
}

/** While the picture on screen has other sizes, what they have for each other is looked up; without it each is still a picture of its own. */
function useSizeWatch(): void {
  const linked = useEditorStore((state) => Boolean(state.document?.sizeLink));
  const actions = useCanvasActions();
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    if (!linked) return undefined;
    let stop: (() => void) | null = null, left = false;
    void import('@/ui/canvas/another-size-lazy/sizeWatch').then(({ watchSizes }) => { if (!left) stop = watchSizes(() => latest.current); }, () => undefined);
    return () => { left = true; stop?.(); };
  }, [linked]);
}

/** Windows that load when they are first asked for, and then stay to keep their state. */
const WINDOWS = [
  [useAnotherSizeDialog, AnotherSize],
  [useCleanPageDialog, CleanPage],
  [useAddLightDialog, AddLight],
  [usePaintByNumbersDialog, PaintByNumbers],
  [useScreenshotStudio, Screenshot],
  [useLineUpPhotosDialog, LineUpPhotos],
  [useProgramBoxWindow, ProgramBox],
  [useRestoreOldPhotoDialog, RestoreOldPhoto],
  [useColorOldPhotoDialog, ColorOldPhoto],
  [useSkyMoodDialog, SkyMood],
  [useQuietThingDialog, QuietThing],
  [useTurnIntoShapesDialog, TurnIntoShapes],
  [useChooseByEyeDialog, ChooseByEye],
  [useTouchUpPortraitDialog, TouchUpPortrait],
  [useLearnFromPairDialog, LearnFromPair],
] as const;

function WhenAsked({ useAsked, Window }: { readonly useAsked: (of: (state: { readonly asked: boolean }) => boolean) => boolean; readonly Window: ComponentType }) {
  return useAsked((state) => state.asked) ? <Suspense fallback={null}><Window /></Suspense> : null;
}

export function NextStepsStripMount(props: ComponentProps<typeof NextSteps>) {
  const strip = useOnceNeeded(props.visible);
  const shopReady = useShopReadyRequests() > 0;
  const behind = usePutBehindRequest(), onSurface = usePutOnSurfaceRequest(), moves = useMoveThing((state) => state.documentId);
  const backgroundBlur = useBackgroundBlurRequests((state) => state.requests > 0);
  const recoverDetail = useRecoverDetailRequests((state) => state.requests > 0 || state.repeating !== null);
  const answer = useSizeQuestions((state) => state.answer), asksWhich = useOnceNeeded(answer !== null);
  useSizeWatch();
  useEffect(askProgramBoxSwitch, []);
  useEffect(() => registerSmoothSkin((settings) => { void countAsWork(import('@/ui/canvas/smooth-skin-lazy/smoothSkinRun').then((module) => module.addSmoothSkin(settings),
    () => shopReadyPort()?.notify('Smooth Skin did not load. Check your connection, then try again.', 'error'))); }), []);
  useEffect(() => registerRecoverDetailRepeat((step) => { void countAsWork(import('@/ui/canvas/recover-detail-lazy/recoverDetailRun').then((module) => module.repeatRecoverDetail(step),
    () => shopReadyPort()?.notify('Recover Detail did not load. Check your connection, then try again.', 'error'))); }), []);
  return (
    <>
      {strip ? <Suspense fallback={null}><NextSteps {...props} /></Suspense> : null}
      {shopReady ? <Suspense fallback={null}><ShopReady /></Suspense> : null}
      {behind ? <Suspense fallback={null}><PutBehind key={behind.layerId} request={behind} /></Suspense> : null}
      {onSurface ? <Suspense fallback={null}><PutOnSurface key={onSurface.layerId} request={onSurface} /></Suspense> : null}
      {moves ? <Suspense fallback={null}><MoveThing documentId={moves} key={moves} /></Suspense> : null}
      {WINDOWS.map(([useAsked, Window], at) => <WhenAsked key={at} useAsked={useAsked} Window={Window} />)}
      {backgroundBlur ? <Suspense fallback={null}><BackgroundBlur /></Suspense> : null}
      {recoverDetail ? <Suspense fallback={null}><RecoverDetail /></Suspense> : null}
      {asksWhich ? <Suspense fallback={null}><SizeQuestions onLoadClose={() => answer?.(null)} /></Suspense> : null}
    </>
  );
}

/** If the question itself cannot load, closing its notice answers Cancel, so the photo stays open. */
export function CloseDocumentDialog({ request }: { request: CloseDocumentRequest | null }) {
  return useOnceNeeded(request !== null)
    ? <CloseQuestion onLoadClose={() => request?.resolve('cancel')} request={request} /> : null;
}
