import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { autoCommandParams } from '@/lib/autoEnhance';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { adjustmentsLeftBehind, copyAdjustmentsOf, documentWithAdjustments, type AdjustmentsPasted } from '@/lib/effect/copiedAdjustments';
import { fittedLeftOutText } from '@/lib/effect/fittedSteps';
import { noteMeasuredOnPhoto } from '@/lib/effect/measuredOnPhoto';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { operationNotificationPolicy, shownEverywhere, undoableNotificationPolicy } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import { requestPasteAdjustments, useAdjustmentClipboardStore, type CopiedAdjustment } from '@/state/adjustmentClipboardStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useGiveEditStore } from '@/state/giveEditStore';
import type { Command } from '@/state/history';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { putOnPhoto, staysOnPhoto, withPhotoChosen } from './putOnPhoto';
import { copiedOpenNextText, copiedText, giveToProjectLabel, offerOthersLabel, PASTE_ADJUSTMENTS_COPY as COPY, PASTE_REFUSAL_TEXT, pastedText, takenBackText, type PasteRefusal } from './pasteAdjustmentsCopy';

type NoticeActions = Pick<CanvasActions, 'refreshTabPictures' | 'showToast'>;
/** Long enough to look through the tabs before deciding; the pointer or focus on the card holds it longer. */
const UNDO_ALL_MS = 30_000;
const NOTICE_KEY = 'paste-adjustments';

/** The photo in a tab as it is now: the store's own for the one on screen, whose tab may lag it by a render. */
export function photoInTab(tab: DocumentTabSession): Document | null {
  return tab.id === useDocumentTabsStore.getState().activeTabId ? useEditorStore.getState().document : tab.session?.document ?? null;
}

/** Why there is nothing to copy. */
function nothingCopied(document: Document, layerIds?: readonly string[]): string {
  const left = adjustmentsLeftBehind(document, layerIds);
  return left.length > 0 ? fittedLeftOutText(left) : layerIds ? COPY.nothingToCopyOnLayer : COPY.nothingToCopy;
}

export function copyAdjustments(document: Document, layerIds: readonly string[] | undefined, showToast: CanvasActions['showToast'] | undefined): void {
  const copied = copyAdjustmentsOf(document, layerIds);
  if (!copied) {
    showToast?.(nothingCopied(document, layerIds), 'refused');
    return;
  }
  useAdjustmentClipboardStore.setState({ copied });
  const { items: { length }, leftBehind } = copied;
  const told = (message: string) => (leftBehind ? `${message}. ${fittedLeftOutText(leftBehind)}` : message);
  const others = useDocumentTabsStore.getState().tabs.filter((tab) => tab.session?.document && tab.session.document.id !== document.id).length;
  const toOpen = others > 0 ? { label: offerOthersLabel(others), run: () => requestPasteAdjustments({ into: 'others' }) } : undefined;
  // One layer's adjustments are not the photo's edit, so only a copy of them all is offered to the project.
  const give = layerIds ? null : useGiveEditStore.getState().offerFor(document.id, copied);
  if (give) showToast?.(told(copiedText(length)), 'success', { label: giveToProjectLabel(give.photos), run: give.open, second: toOpen });
  // A paste reaches open photos only, so with none open the notice says what has to happen first.
  else if (toOpen) showToast?.(told(copiedText(length)), 'success', toOpen);
  else showToast?.(told(copiedOpenNextText(length)), 'success');
}

/** Copies the photo's edit and opens Give This Edit with it, in one press — falling back to open tabs outside a project. */
export function giveEditToProject(document: Document, showToast: CanvasActions['showToast'] | undefined): void {
  if (offerEditToOthers(document)) return;
  const copied = copyAdjustmentsOf(withPhotoChosen(document));
  if (copied) useAdjustmentClipboardStore.setState({ copied });
  showToast?.(copied ? COPY.noProjectPhotos : putOnPhoto(document, useEditorStore.getState().resourceBridge).length > 0 ? COPY.putOnNeedsProject : nothingCopied(document), 'refused');
}

/**
 * "Do the same to the other photos" after an edit that was made by hand: opens the choice of photos with this photo's
 * adjustments and, for those of its project, what was put on it. False when there is neither or no other photos.
 */
export function offerEditToOthers(document: Document): boolean {
  const copied = copyAdjustmentsOf(withPhotoChosen(document)), { offerFor, placeOf } = useGiveEditStore.getState();
  const putOn = placeOf(document.id) ? putOnPhoto(document, useEditorStore.getState().resourceBridge) : [];
  const give = copied || putOn.length > 0
    ? offerFor(document.id, { documentId: document.id, photoName: document.name.trim() || 'Untitled', items: [], ...copied, putOn, staysOnPhoto: staysOnPhoto(document, putOn) }) : null;
  if (give && !copied) { give.open(); return true; }
  if (!copied) return false;
  if (!give && !useDocumentTabsStore.getState().tabs.some(({ session }) => session?.document && session.document.id !== document.id)) return false;
  useAdjustmentClipboardStore.setState({ copied });
  if (give) give.open();
  else requestPasteAdjustments({ into: 'others' });
  return true;
}

/**
 * The adjustments as this photo gets them: what an Auto command measured is measured again here, with everything under it
 * already in place, and left out when the photo needs none of it. Null when the photo could not be measured.
 */
export async function measuredForPhoto(tab: DocumentTabSession, items: readonly CopiedAdjustment[], layerId: string | null,
  measurePhoto: CanvasActions['measurePhoto']): Promise<readonly CopiedAdjustment[] | null> {
  const document = photoInTab(tab);
  if (!document) return items;
  const layer = tab.id === useDocumentTabsStore.getState().activeTabId ? layerId : null;
  return await measurePhoto?.(document, async (tonesUnder) => {
    let own = items;
    for (const item of items) {
      if (!item.measuredBy) continue;
      const version = documentWithAdjustments(document, own, layer);
      // Refused for a reason of its own, which the paste gives.
      if (!version.ok) continue;
      const tones = await tonesUnder(version.document, version.nodes.get(item)!.id);
      if (!tones) return null;
      const params = autoCommandParams(item.measuredBy, tones);
      own = own.flatMap((held) => (held !== item ? [held] : params ? [{ ...item, node: { ...item.node, params: { ...item.node.params, ...params } } }] : []));
    }
    return own;
  }) ?? null;
}

export type PasteOutcome = Extract<AdjustmentsPasted, { ok: true }> | { readonly ok: false; readonly reason: PasteRefusal };

/** What a paste would make of this photo, or why it cannot take it. Changes nothing. */
export function previewPaste(tab: DocumentTabSession, items: readonly CopiedAdjustment[], layerId: string | null): PasteOutcome {
  const document = photoInTab(tab);
  if (!document) return { ok: false, reason: 'no-picture' };
  const isOpen = tab.id === useDocumentTabsStore.getState().activeTabId;
  const { effectDraft, history, opacityDraft } = isOpen ? useEditorStore.getState() : tab.session!;
  if (effectDraft || opacityDraft) return { ok: false, reason: 'unfinished' };
  if (fullResolutionBlockReason(document.id)) return { ok: false, reason: 'opening' };
  if (items.length === 0) return { ok: false, reason: 'no-need' };
  const pasted = documentWithAdjustments(document, items, isOpen ? layerId : null);
  if (!pasted.ok) return pasted;
  const { admitted } = admitDocumentByteGrowth({ beforeDocument: document, afterDocument: pasted.document, historyBytes: history.estimatedMemoryBytes, history });
  return admitted ? pasted : { ok: false, reason: 'memory' };
}

interface PastedStep { readonly tabId: string; readonly command: Command; readonly documentId: string }

export function pasteInto(tab: DocumentTabSession, items: readonly CopiedAdjustment[], layerId: string | null): PastedStep | PasteRefusal {
  const outcome = previewPaste(tab, items, layerId);
  if (!outcome.ok) return outcome.reason;
  const before = photoInTab(tab)!;
  const store = useEditorStore.getState();
  // Copied from here again, they are measured again.
  for (const [{ label, measuredBy }, { id, params }] of outcome.nodes) if (measuredBy) noteMeasuredOnPhoto(id, label, params, measuredBy);
  if (tab.id !== useDocumentTabsStore.getState().activeTabId) {
    const command = store.commitToParkedTab(tab.id, COPY.step, (current) => (current === before ? outcome.document : current));
    return command ? { tabId: tab.id, command, documentId: before.id } : 'changed';
  }
  const witness = store.commitDocumentChange(COPY.step, before, outcome.document);
  const command = useEditorStore.getState().history.undoStack.at(-1);
  return witness && command ? { tabId: tab.id, command, documentId: before.id } : 'changed';
}

function takeBack({ command, tabId }: PastedStep): boolean {
  const store = useEditorStore.getState();
  return tabId === useDocumentTabsStore.getState().activeTabId
    ? store.undoExpectedCommand(command).code === 'undone'
    : store.undoInParkedTab(tabId, command);
}

/** Whether the step still stands in its photo: a person may have undone it there, or closed the tab. */
function stillStands({ command, tabId }: PastedStep): boolean {
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  const history = tabId === activeTabId ? useEditorStore.getState().history : tabs.find(({ id }) => id === tabId)?.session?.history;
  return history?.undoStack.includes(command) ?? false;
}

function undoAll(steps: readonly PastedStep[], message: string, onlyThis: boolean, actions: NoticeActions): void {
  const { busy, transitioning } = useDocumentTabsStore.getState();
  if (busy || transitioning) {
    actions.showToast(COPY.waitForTab, 'refused');
    // The press took the card away, so the offer is made again.
    showPasted(steps, message, onlyThis, actions);
    return;
  }
  const standing = steps.filter(stillStands);
  const undone = standing.filter((step) => {
    try { return takeBack(step); } catch { return false; }
  });
  if (!onlyThis || undone.length < standing.length) {
    actions.showToast(takenBackText(undone.length, standing.length - undone.length), undone.length > 0 ? 'success' : 'refused');
  }
  void actions.refreshTabPictures?.(undone.map(({ tabId }) => tabId));
}

function showPasted(steps: readonly PastedStep[], message: string, onlyThis: boolean, actions: NoticeActions, refused: readonly string[] = []): void {
  actions.showToast(message, 'success', { label: onlyThis ? COPY.undo : COPY.undoAll, run: () => undoAll(steps, message, onlyThis, actions) },
    // For the photo on screen alone, the notice goes with that photo and when its step is undone.
    refused.map((line) => ({ message: line })), onlyThis ? undoableNotificationPolicy(steps[0]!.documentId, steps[0]!.command) : {
      ...shownEverywhere(operationNotificationPolicy(null, 'success'), NOTICE_KEY), ending: { kind: 'timed', delayMs: UNDO_ALL_MS }, replaceKey: NOTICE_KEY,
    });
}

/** Pastes into each tab what is meant for it, as one step of that photo's own History. A photo that refuses is named, and the others go on. */
export function pasteAdjustments(forTabs: ReadonlyMap<string, readonly CopiedAdjustment[]>, layerId: string | null, actions: NoticeActions): void {
  const { activeTabId, busy, tabs, transitioning } = useDocumentTabsStore.getState();
  if (busy || transitioning) {
    actions.showToast(COPY.waitForTab, 'refused');
    return;
  }
  const steps: PastedStep[] = [];
  const refused: string[] = [];
  for (const tab of tabs) {
    const items = forTabs.get(tab.id);
    if (!items) continue;
    let result: PastedStep | PasteRefusal;
    try { result = pasteInto(tab, items, layerId); } catch { result = 'changed'; }
    if (typeof result === 'string') refused.push(`${tab.displayTitle ?? tab.title}: ${PASTE_REFUSAL_TEXT[result]}`);
    else steps.push(result);
  }
  if (steps.length === 0) {
    actions.showToast(refused.join('. '), 'refused');
    return;
  }
  const onlyThis = steps.length === 1 && steps[0]!.tabId === activeTabId && refused.length === 0;
  showPasted(steps, pastedText(Math.max(...[...forTabs.values()].map(({ length }) => length)), steps.length, onlyThis), onlyThis, actions, refused);
  void actions.refreshTabPictures?.(steps.map(({ tabId }) => tabId));
}
