/**
 * The controls over an open photo and the question asked before a changed one closes. The Hub shows none of them, so they
 * load with the editor's bars and panels: once the Hub is idle, or as soon as someone points at a photo. Once loaded they
 * draw in the same frame as their host, as if imported.
 */
import { Suspense, useEffect, useRef, type ComponentProps } from 'react';

import { registerEditorEntryWarmup } from '@/lib/shell/hubOpenTransition';
import { useAddLightDialog } from '@/lib/shell/addLightState';
import { usePaintByNumbersDialog } from '@/lib/shell/paintByNumbersState';
import { useLineUpPhotosDialog } from '@/lib/shell/lineUpPhotosState';
import { useAnotherSizeDialog, useSizeQuestions } from '@/lib/shell/anotherSizeState';
import { useBackgroundBlurRequests } from '@/lib/shell/backgroundBlurState';
import { useChooseByEyeDialog } from '@/lib/shell/chooseByEyeState';
import { useCleanPageDialog } from '@/lib/shell/cleanPageState';
import { useMoveThing } from '@/lib/shell/moveThingState';
import { usePutBehindRequest } from '@/lib/shell/putBehindRequest';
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
const MoveThing = retryableSurface(async () => ({ default: (await import('@/ui/canvas/move-thing-lazy/MoveThing')).MoveThing }), 'Move a Thing', 'corner', false);
const AnotherSize = retryableSurface(async () => ({ default: (await import('@/ui/canvas/another-size-lazy/AnotherSizeDialog')).AnotherSizeDialog }), 'Same in Another Size', 'dialog', { rows: 4 });
const CleanPage = retryableSurface(async () => ({ default: (await import('@/ui/canvas/clean-page-lazy/CleanPageDialog')).CleanPageDialog }), 'Clean Up a Page', 'dialog', { widthClass: 'w-[min(1040px,calc(100vw-24px))]', rows: 6 });
const AddLight = retryableSurface(async () => ({ default: (await import('@/ui/canvas/light-lazy/AddLightDialog')).AddLightDialog }), 'Add Light', 'dialog', { rows: 4 });
const PaintByNumbers = retryableSurface(async () => ({ default: (await import('@/ui/canvas/paint-by-numbers-lazy/PaintByNumbersDialog')).PaintByNumbersDialog }), 'Paint by Numbers', 'dialog', { rows: 5 });
const Screenshot = retryableSurface(async () => ({ default: (await import('@/ui/canvas/screenshot-lazy/ScreenshotDialog')).ScreenshotDialog }), 'Screenshot', 'dialog', { rows: 5 });
const LineUpPhotos = retryableSurface(async () => ({ default: (await import('@/ui/canvas/line-up-lazy/LineUpPhotosDialog')).LineUpPhotosDialog }), 'Line Up Photos', 'dialog', { rows: 4 });
const RestoreOldPhoto = retryableSurface(async () => ({ default: (await import('@/ui/canvas/restore-old-photo-lazy/RestoreOldPhotoDialog')).RestoreOldPhotoDialog }), 'Restore Old Photo', 'dialog', { rows: 5 });
const ColorOldPhoto = retryableSurface(async () => ({ default: (await import('@/ui/canvas/color-old-photo-lazy/ColorOldPhotoDialog')).ColorOldPhotoDialog }), 'Color an Old Photo', 'dialog', { rows: 5 });
const SkyMood = retryableSurface(async () => ({ default: (await import('@/ui/canvas/sky-lazy/SkyMoodDialog')).SkyMoodDialog }), 'Sky', 'dialog', { rows: 4 });
const TurnIntoShapes = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/turn-into-shapes-lazy/TurnIntoShapesDialog')).TurnIntoShapesDialog }), 'Turn into Shapes', 'dialog', { widthClass: DIALOG_WIDTH_XL, rows: 5 });
const ChooseByEye = retryableSurface(async () => ({ default: (await import('@/ui/canvas/choose-by-eye-lazy/ChooseByEyeDialog')).ChooseByEyeDialog }), 'Choose by Eye', 'dialog', { widthClass: 'w-[min(1120px,calc(100vw-24px))]', rows: 6 });
const TouchUpPortrait = retryableSurface(async () => ({ default: (await import('@/ui/canvas/touch-up-portrait-lazy/TouchUpPortraitDialog')).TouchUpPortraitDialog }), 'Touch Up Portrait', 'dialog', { rows: 4 });
const BackgroundBlur = retryableSurface(async () => ({ default: (await import('@/ui/canvas/background-blur-lazy/BackgroundBlur')).BackgroundBlur }), 'Background Blur', 'corner', false);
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

export function NextStepsStripMount(props: ComponentProps<typeof NextSteps>) {
  const strip = useOnceNeeded(props.visible);
  const shopReady = useShopReadyRequests() > 0;
  const behind = usePutBehindRequest(), moves = useMoveThing((state) => state.documentId);
  const anotherSize = useAnotherSizeDialog((state) => state.asked);
  const cleanPage = useCleanPageDialog((state) => state.asked);
  const addLight = useAddLightDialog((state) => state.asked);
  const paintByNumbers = usePaintByNumbersDialog((state) => state.asked);
  const screenshot = useScreenshotStudio((state) => state.asked);
  const lineUpPhotos = useLineUpPhotosDialog((state) => state.asked);
  const restoreOldPhoto = useRestoreOldPhotoDialog((state) => state.asked);
  const colorOldPhoto = useColorOldPhotoDialog((state) => state.asked);
  const skyMood = useSkyMoodDialog((state) => state.asked);
  const turnIntoShapes = useTurnIntoShapesDialog((state) => state.asked);
  const chooseByEye = useChooseByEyeDialog((state) => state.asked);
  const touchUpPortrait = useTouchUpPortraitDialog((state) => state.asked);
  const backgroundBlur = useBackgroundBlurRequests((state) => state.requests > 0);
  const answer = useSizeQuestions((state) => state.answer), asksWhich = useOnceNeeded(answer !== null);
  useSizeWatch();
  useEffect(() => registerSmoothSkin((settings) => { void countAsWork(import('@/ui/canvas/smooth-skin-lazy/smoothSkinRun').then((module) => module.addSmoothSkin(settings),
    () => shopReadyPort()?.notify('Smooth Skin did not load. Check your connection, then try again.', 'error'))); }), []);
  return (
    <>
      {strip ? <Suspense fallback={null}><NextSteps {...props} /></Suspense> : null}
      {shopReady ? <Suspense fallback={null}><ShopReady /></Suspense> : null}
      {behind ? <Suspense fallback={null}><PutBehind key={behind.layerId} request={behind} /></Suspense> : null}
      {moves ? <Suspense fallback={null}><MoveThing documentId={moves} key={moves} /></Suspense> : null}
      {anotherSize ? <Suspense fallback={null}><AnotherSize /></Suspense> : null}
      {cleanPage ? <Suspense fallback={null}><CleanPage /></Suspense> : null}
      {addLight ? <Suspense fallback={null}><AddLight /></Suspense> : null}
      {paintByNumbers ? <Suspense fallback={null}><PaintByNumbers /></Suspense> : null}
      {screenshot ? <Suspense fallback={null}><Screenshot /></Suspense> : null}
      {lineUpPhotos ? <Suspense fallback={null}><LineUpPhotos /></Suspense> : null}
      {restoreOldPhoto ? <Suspense fallback={null}><RestoreOldPhoto /></Suspense> : null}
      {colorOldPhoto ? <Suspense fallback={null}><ColorOldPhoto /></Suspense> : null}
      {skyMood ? <Suspense fallback={null}><SkyMood /></Suspense> : null}
      {turnIntoShapes ? <Suspense fallback={null}><TurnIntoShapes /></Suspense> : null}
      {chooseByEye ? <Suspense fallback={null}><ChooseByEye /></Suspense> : null}
      {touchUpPortrait ? <Suspense fallback={null}><TouchUpPortrait /></Suspense> : null}
      {backgroundBlur ? <Suspense fallback={null}><BackgroundBlur /></Suspense> : null}
      {asksWhich ? <Suspense fallback={null}><SizeQuestions onLoadClose={() => answer?.(null)} /></Suspense> : null}
    </>
  );
}

/** If the question itself cannot load, closing its notice answers Cancel, so the photo stays open. */
export function CloseDocumentDialog({ request }: { request: CloseDocumentRequest | null }) {
  return useOnceNeeded(request !== null)
    ? <CloseQuestion onLoadClose={() => request?.resolve('cancel')} request={request} /> : null;
}
