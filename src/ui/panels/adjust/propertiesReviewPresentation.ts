import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { inspectorNumericDraftActive } from './effectStackBrowserModel';

export const PROPERTIES_REVIEW_PREVIEW_ATTRIBUTES = [
  'data-effect-comparison-active',
  'data-effect-solo-active',
  'data-look-preview-active',
  'data-transient-document-preview-active',
  'data-history-scrub-active',
  'data-wand-preview-active',
] as const;

export interface PanelPresentedOptions {
  /** Check computed display/visibility on the panel and ancestors (default true). */
  readonly checkComputedStyle?: boolean;
  /** Ignore ancestor inert while the hook's own review surface is mounted (default false; Gradient Ramp only). */
  readonly allowOwnReviewInert?: boolean;
}

export function ownReviewElement(datasetAttr: string, datasetKey: string, token?: string): HTMLElement | undefined {
  return token ? [...globalThis.document.querySelectorAll<HTMLElement>(`[${datasetAttr}]`)]
    .find((element) => element.dataset[datasetKey] === token) : undefined;
}

export function previewDeparted(records: MutationRecord[]): boolean {
  const canvas = globalThis.document.getElementById('canvas-workspace');
  return PROPERTIES_REVIEW_PREVIEW_ATTRIBUTES.some((name) => canvas?.getAttribute(name) === 'true')
    || records.some((record) => record.target === canvas
      && PROPERTIES_REVIEW_PREVIEW_ATTRIBUTES.includes(record.attributeName as typeof PROPERTIES_REVIEW_PREVIEW_ATTRIBUTES[number])
      && record.oldValue === 'true');
}

export function drawerDeparted(drawer: Element | null, records: MutationRecord[], ownReview?: HTMLElement): boolean {
  const maskedByReview = ownReview !== undefined;
  return drawer !== null && (drawer.getAttribute('data-narrow-panel-sheet') !== 'open'
    || (!maskedByReview && drawer.getAttribute('aria-hidden') === 'true') || records.some((record) => record.target === drawer
      && ((record.attributeName === 'data-narrow-panel-sheet' && record.oldValue === 'closed')
        || (!maskedByReview && record.attributeName === 'aria-hidden' && record.oldValue === 'true'))));
}

export function panelPresented(panel: HTMLDivElement, ownReview?: HTMLElement, options?: PanelPresentedOptions): boolean {
  if (!panel.isConnected || (!ownReview && globalThis.document.visibilityState !== 'visible') || inspectorNumericDraftActive(panel) || previewDeparted([])) return false;
  const checkComputedStyle = options?.checkComputedStyle ?? true;
  const allowOwnReviewInert = options?.allowOwnReviewInert ?? false;
  for (let element: HTMLElement | null = panel; element; element = element.parentElement) {
    const inertBlocked = element.hasAttribute('inert') && !(allowOwnReviewInert && ownReview);
    if (checkComputedStyle) {
      const style = getComputedStyle(element);
      if (element.hidden || inertBlocked || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse'
        || (!ownReview && element.getAttribute('aria-hidden') === 'true')) return false;
    } else if (element.hidden || inertBlocked || (!ownReview && element.getAttribute('aria-hidden') === 'true')) {
      return false;
    }
  }
  return [...globalThis.document.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)]
    .every((surface) => surface.contains(panel) || Boolean(ownReview && surface.contains(ownReview)));
}

/** Ancestor removal and concealment retire even when a later mutation restores the same presentation. */
export function presentationDeparted(panel: HTMLDivElement | undefined, ownReview: HTMLElement | undefined, records: MutationRecord[]): boolean {
  if (!panel?.isConnected) return true;
  return records.some((record) => {
    if (record.type === 'childList') return [...record.removedNodes].some((node) => node === panel || node.contains(panel));
    if (!(record.target instanceof HTMLElement) || !record.target.contains(panel)) return false;
    if (record.attributeName === 'hidden' || record.attributeName === 'inert') return true;
    if (record.attributeName === 'aria-hidden') return !ownReview && record.oldValue === 'true';
    if (record.attributeName === 'class') return record.target !== globalThis.document.body && record.target !== globalThis.document.documentElement;
    if (record.attributeName === 'style') return /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))\b/i.test(record.oldValue ?? '');
    return false;
  });
}
