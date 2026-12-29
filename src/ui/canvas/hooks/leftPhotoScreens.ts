import type { Compositor } from '@/engine/Compositor';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { getHubOpenTransitionFrame, setHubOpenTransitionFrame } from '@/lib/shell/hubOpenTransition';
import type { Document } from '@/model/Document';
import { isCompositeChannelView, type CanvasSize, type Viewport } from '@/model/EditorValueTypes';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useMaskViewStore } from '@/lib/layer/maskViewStore';
import { showPhotosOnTheirWay } from './photoAskedForLast';
import { returningTabView } from './returningTabView';

/** What the canvas showed of a photo when it was left: as sharp as the screen, at any zoom. In memory only. */
interface LeftScreen {
  readonly document: Document;
  readonly viewport: Viewport;
  readonly canvasSize: CanvasSize;
  readonly surround: string;
  readonly src: string;
}

/** A few megabytes each. An older photo still has the small picture of its tab. */
const MOST_SCREENS = 8;
const screens = new Map<string, LeftScreen>();

const surroundNow = (): string => getComputedStyle(window.document.documentElement).getPropertyValue('--bg-canvas').trim();

function forgetScreen(tabId: string): void {
  const screen = screens.get(tabId);
  if (!screen) return;
  screens.delete(tabId);
  URL.revokeObjectURL(screen.src);
}

/**
 * Keeps what the canvas shows of the open photo. The canvas is drawn once more first: it hands its picture to the screen
 * and is empty afterwards, so it can be copied only in the same turn as a draw.
 */
export async function keepScreenOfPhoto(renderer: Compositor, tabId: string): Promise<void> {
  const { canvasSize, channelView, document, quickMaskActive, viewport } = useEditorStore.getState();
  const canvas = window.document.querySelector<HTMLCanvasElement>('canvas[data-canvas-tool-surface]');
  // On return the photo stands there in its ordinary view, so a mask or a single channel is not kept.
  if (!document || !canvas || quickMaskActive || !isCompositeChannelView(channelView) || useMaskViewStore.getState().mode !== null
    || typeof OffscreenCanvas === 'undefined' || renderer.isContextLost()) return;
  const surround = surroundNow();
  renderer.render(document, viewport, canvasSize);
  const bitmap = await createImageBitmap(canvas);
  const picture = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = picture.getContext('2d');
  if (context) {
    context.fillStyle = surround;
    context.fillRect(0, 0, bitmap.width, bitmap.height);
    context.drawImage(bitmap, 0, 0);
  }
  bitmap.close();
  if (!context) return;
  const src = URL.createObjectURL(await picture.convertToBlob({ type: 'image/png' }));
  forgetScreen(tabId);
  screens.set(tabId, { document, viewport, canvasSize, surround, src });
  for (const oldest of screens.keys()) { if (screens.size <= MOST_SCREENS) break; forgetScreen(oldest); }
}

/** The kept screen, only if the photo comes back exactly as it was left: same document, place, zoom, canvas and colors around it. */
function screenOfReturn(tab: DocumentTabSession | undefined, isOpen: boolean): LeftScreen | null {
  const screen = tab && screens.get(tab.id);
  if (!screen || !tab.session || tab.session.document !== screen.document) return null;
  const { canvasSize, viewport } = useEditorStore.getState();
  const view = isOpen ? viewport : returningTabView(tab.session);
  const isSame = view.panX === screen.viewport.panX && view.panY === screen.viewport.panY && view.zoom === screen.viewport.zoom
    && canvasSize.width === screen.canvasSize.width && canvasSize.height === screen.canvasSize.height && canvasSize.dpr === screen.canvasSize.dpr
    && surroundNow() === screen.surround;
  return isSame ? screen : null;
}

/**
 * As `showPhotosOnTheirWay`, with the kept screen in place of the small picture where there is one. Its document id is no
 * photo's: the picture is the whole canvas, so it must not move to the photo's own place once that photo is the open one.
 */
export function showScreensOnTheirWay(renderer: Compositor | null, openTabId: string, readTab: (tabId: string) => DocumentTabSession | undefined): () => void {
  if (renderer) keepScreenOfPhoto(renderer, openTabId).catch(() => { /* The tab's small picture stands in. */ });
  const stop = showPhotosOnTheirWay(openTabId, readTab);
  const show = (tabId: string | null) => {
    const screen = tabId === null || getHubOpenTransitionFrame()?.beside ? null : screenOfReturn(readTab(tabId), tabId === openTabId);
    if (screen) setHubOpenTransitionFrame({ src: screen.src, width: screen.canvasSize.width, height: screen.canvasSize.height,
      viewport: { panX: 0, panY: 0, zoom: 1 }, documentId: `${screen.document.id}#screen` });
  };
  show(useDocumentTabsStore.getState().arrivingTabId);
  const stopScreens = useDocumentTabsStore.subscribe((now, before) => { if (now.arrivingTabId !== before.arrivingTabId) show(now.arrivingTabId); });
  return () => { stopScreens(); stop(); };
}
