// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  PROPERTIES_REVIEW_PREVIEW_ATTRIBUTES,
  drawerDeparted,
  ownReviewElement,
  panelPresented,
  presentationDeparted,
  previewDeparted,
} from './propertiesReviewPresentation';

function makeMutation(init: Partial<MutationRecord> & Pick<MutationRecord, 'type' | 'target'>): MutationRecord {
  return {
    addedNodes: document.createDocumentFragment().childNodes,
    attributeName: null,
    attributeNamespace: null,
    nextSibling: null,
    oldValue: null,
    previousSibling: null,
    removedNodes: document.createDocumentFragment().childNodes,
    ...init,
  };
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('ownReviewElement', () => {
  it('returns the matching review element for a token and undefined otherwise', () => {
    const first = document.createElement('div');
    first.dataset.blendIfReview = 'visit-1';
    const second = document.createElement('div');
    second.dataset.blendIfReview = 'visit-2';
    document.body.append(first, second);

    expect(ownReviewElement('data-blend-if-review', 'blendIfReview')).toBeUndefined();
    expect(ownReviewElement('data-blend-if-review', 'blendIfReview', 'missing')).toBeUndefined();
    expect(ownReviewElement('data-blend-if-review', 'blendIfReview', 'visit-2')).toBe(second);
  });
});

describe('previewDeparted', () => {
  it('detects live canvas preview attributes and transient oldValue departures', () => {
    const canvas = document.createElement('div');
    canvas.id = 'canvas-workspace';
    document.body.append(canvas);

    expect(previewDeparted([])).toBe(false);

    for (const attribute of PROPERTIES_REVIEW_PREVIEW_ATTRIBUTES) {
      canvas.setAttribute(attribute, 'true');
      expect(previewDeparted([])).toBe(true);
      canvas.removeAttribute(attribute);
      expect(previewDeparted([])).toBe(false);
    }

    const transient = makeMutation({
      type: 'attributes',
      target: canvas,
      attributeName: 'data-effect-comparison-active',
      oldValue: 'true',
    });
    expect(previewDeparted([transient])).toBe(true);

    const otherElement = document.createElement('div');
    expect(previewDeparted([makeMutation({
      type: 'attributes',
      target: otherElement,
      attributeName: 'data-effect-comparison-active',
      oldValue: 'true',
    })])).toBe(false);
  });
});

describe('drawerDeparted', () => {
  it('retires when a narrow panel sheet closes or is hidden without the hook own review', () => {
    const drawer = document.createElement('div');
    drawer.setAttribute('data-narrow-panel-sheet', 'open');
    const review = document.createElement('div');
    document.body.append(drawer, review);

    expect(drawerDeparted(null, [])).toBe(false);
    expect(drawerDeparted(drawer, [])).toBe(false);

    drawer.setAttribute('data-narrow-panel-sheet', 'closed');
    expect(drawerDeparted(drawer, [], review)).toBe(true);
    drawer.setAttribute('data-narrow-panel-sheet', 'open');

    drawer.setAttribute('aria-hidden', 'true');
    expect(drawerDeparted(drawer, [])).toBe(true);
    expect(drawerDeparted(drawer, [], review)).toBe(false);
    drawer.removeAttribute('aria-hidden');

    expect(drawerDeparted(drawer, [makeMutation({
      type: 'attributes',
      target: drawer,
      attributeName: 'data-narrow-panel-sheet',
      oldValue: 'closed',
    })], review)).toBe(true);

    const ariaTransient = makeMutation({
      type: 'attributes',
      target: drawer,
      attributeName: 'aria-hidden',
      oldValue: 'true',
    });
    expect(drawerDeparted(drawer, [ariaTransient])).toBe(true);
    expect(drawerDeparted(drawer, [ariaTransient], review)).toBe(false);
  });
});

describe('panelPresented', () => {
  it('checks connection, visibility, canvas previews, computed styles, inert, aria-hidden, and focus layers', () => {
    const ancestor = document.createElement('div');
    const panel = document.createElement('div');
    const review = document.createElement('div');
    ancestor.append(panel);
    document.body.append(ancestor, review);

    expect(panelPresented(panel)).toBe(true);

    const disconnected = document.createElement('div');
    expect(panelPresented(disconnected)).toBe(false);

    ancestor.setAttribute('aria-hidden', 'true');
    expect(panelPresented(panel)).toBe(false);
    expect(panelPresented(panel, review)).toBe(true);
    ancestor.removeAttribute('aria-hidden');

    ancestor.style.display = 'none';
    expect(panelPresented(panel)).toBe(false);
    expect(panelPresented(panel, undefined, { checkComputedStyle: false })).toBe(true);
    ancestor.style.display = '';

    ancestor.style.visibility = 'collapse';
    expect(panelPresented(panel)).toBe(false);
    expect(panelPresented(panel, undefined, { checkComputedStyle: false })).toBe(true);
    ancestor.style.visibility = '';

    ancestor.setAttribute('inert', '');
    expect(panelPresented(panel)).toBe(false);
    expect(panelPresented(panel, review)).toBe(false);
    expect(panelPresented(panel, undefined, { checkComputedStyle: false, allowOwnReviewInert: true })).toBe(false);
    expect(panelPresented(panel, review, { checkComputedStyle: false, allowOwnReviewInert: true })).toBe(true);
    ancestor.removeAttribute('inert');

    const focusLayer = document.createElement('div');
    focusLayer.setAttribute('data-gimpshop-focus-layer', 'true');
    focusLayer.setAttribute('data-state', 'open');
    document.body.append(focusLayer);
    expect(panelPresented(panel)).toBe(false);
    focusLayer.append(review);
    expect(panelPresented(panel, review)).toBe(true);
    focusLayer.remove();

    const canvas = document.createElement('div');
    canvas.id = 'canvas-workspace';
    canvas.setAttribute('data-history-scrub-active', 'true');
    document.body.append(canvas);
    expect(panelPresented(panel)).toBe(false);
  });
});

describe('presentationDeparted', () => {
  it('retires on ancestor removal, hidden/inert/class/concealing-style mutations, and unmasked aria-hidden', () => {
    const ancestor = document.createElement('div');
    const panel = document.createElement('div');
    const review = document.createElement('div');
    ancestor.append(panel);
    document.body.append(ancestor, review);

    expect(presentationDeparted(undefined, undefined, [])).toBe(true);
    expect(presentationDeparted(panel, undefined, [])).toBe(false);

    const removed = document.createDocumentFragment();
    const removedHolder = document.createElement('div');
    removedHolder.append(panel.cloneNode());
    removed.append(removedHolder);
    expect(presentationDeparted(panel, undefined, [makeMutation({
      type: 'childList',
      target: ancestor,
      removedNodes: [ancestor] as unknown as NodeList,
    })])).toBe(true);

    expect(presentationDeparted(panel, undefined, [makeMutation({
      type: 'attributes',
      target: ancestor,
      attributeName: 'hidden',
    })])).toBe(true);

    expect(presentationDeparted(panel, undefined, [makeMutation({
      type: 'attributes',
      target: ancestor,
      attributeName: 'inert',
    })])).toBe(true);

    const ariaRecord = makeMutation({
      type: 'attributes',
      target: ancestor,
      attributeName: 'aria-hidden',
      oldValue: 'true',
    });
    expect(presentationDeparted(panel, undefined, [ariaRecord])).toBe(true);
    expect(presentationDeparted(panel, review, [ariaRecord])).toBe(false);

    expect(presentationDeparted(panel, undefined, [makeMutation({
      type: 'attributes',
      target: document.body,
      attributeName: 'class',
    })])).toBe(false);
    expect(presentationDeparted(panel, undefined, [makeMutation({
      type: 'attributes',
      target: ancestor,
      attributeName: 'class',
    })])).toBe(true);

    expect(presentationDeparted(panel, undefined, [makeMutation({
      type: 'attributes',
      target: ancestor,
      attributeName: 'style',
      oldValue: 'color: red;',
    })])).toBe(false);
    expect(presentationDeparted(panel, undefined, [makeMutation({
      type: 'attributes',
      target: ancestor,
      attributeName: 'style',
      oldValue: 'color: red; visibility: hidden',
    })])).toBe(true);
  });
});
