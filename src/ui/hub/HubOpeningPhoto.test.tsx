// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { clearHubOpenTransitionFrame } from '@/lib/shell/hubOpenTransition';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';

import { beginHubOpeningPhoto, getHubOpeningPhoto, resetHubOpeningPhotoForTests, settleHubOpeningPhoto } from './hubOpeningPhotoStore';
import { HUB_OPENING_PHOTO_COPY } from './hubOpeningPhotoCopy';
import { ProjectHub, type ProjectHubProps } from './ProjectHub';
import { START_SECTION_COPY } from './startSectionCopy';

function props(): ProjectHubProps {
  return {
    projectsSlot: null, continueTabs: [], onActivateTab: vi.fn(), hasLiveDocument: false,
    newMeta: emptyCanvasActionMeta('new'), openMeta: emptyCanvasActionMeta('open'),
    pasteMeta: emptyCanvasActionMeta('paste'), sampleMeta: emptyCanvasActionMeta('sample'),
    sampleTourItems: [],
    quickCanvasRequest: { width: 100, height: 100, dpi: 72, fill: 'transparent' },
    onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(),
    onImportFolder: vi.fn(), onPasteImage: vi.fn(), onCreateSample: vi.fn(), onCreateNewDocument: vi.fn(),
    onOpenSampleTour: vi.fn(), recentPreview: [], recentAssets: {}, onOpenRecent: vi.fn(),
  };
}

const live = new Set<string>();
const { createObjectURL, revokeObjectURL } = URL;
const { innerWidth, innerHeight } = window;

beforeEach(() => {
  live.clear();
  resetHubOpeningPhotoForTests();
  URL.createObjectURL = vi.fn(() => { const url = `blob:photo-${String(live.size + 1)}`; live.add(url); return url; });
  URL.revokeObjectURL = vi.fn((url: string) => { live.delete(url); });
  Object.assign(window, { innerWidth: 1440, innerHeight: 900 });
  useEditorStore.setState({ hubOpen: true, document: null });
  useAgentWorkspaceStore.setState({ open: false, surface: 'legacy', liveRunGuard: false });
  useLibraryStore.setState({ hydrated: true, projects: [], hubSection: 'start', hubAdaptiveLandingPending: false });
});

afterEach(() => {
  cleanup();
  clearHubOpenTransitionFrame();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  Object.assign(window, { innerWidth, innerHeight });
});

function renderHub(busy: boolean) {
  return render(<TooltipProvider><ProjectHub {...props()} documentTabsBusy={busy} /></TooltipProvider>);
}

/** jsdom never decodes: give the <img> a size and fire its load. */
function loadPhoto(width: number, height: number) {
  const image = document.querySelector<HTMLImageElement>('[data-hub-opening-photo] img')!;
  Object.defineProperty(image, 'naturalWidth', { value: width, configurable: true });
  Object.defineProperty(image, 'naturalHeight', { value: height, configurable: true });
  fireEvent.load(image);
  return image;
}

describe('the photo on the Hub while it opens', () => {
  it('shows the dropped photo where the editor will fit it, lit, in place of the status toast', () => {
    act(() => { beginHubOpeningPhoto(new File(['png'], 'mug.png', { type: 'image/png' })); });
    renderHub(true);
    expect(document.querySelector('[data-hub-opening]')).toBeNull();
    const image = loadPhoto(1536, 1024);
    expect(image.getAttribute('src')).toBe(getHubOpeningPhoto()!.url);
    const frame = document.querySelector<HTMLElement>('[data-hub-opening-frame]')!;
    expect(frame.dataset.hubOpeningFrame).toBe('fitted');
    // The editor's first fitted frame for this photo at 1440×900 (measured): 108, 206, 860 × 573.
    expect([frame.style.left, frame.style.top]).toEqual(['108px', '206px']);
    expect(Math.round(parseFloat(frame.style.width))).toBe(860);
    expect(Math.round(parseFloat(frame.style.height))).toBe(573);
    expect(frame.querySelector('[data-energy-live]')).not.toBeNull();
    expect(screen.getByText(HUB_OPENING_PHOTO_COPY.opening('mug.png')).getAttribute('role')).toBe('status');
    expect(document.getElementById('project-hub')?.getAttribute('aria-busy')).toBe('true');
  });

  it('leaves the Hub visible until the photo can be drawn, on the canvas colour, with the rest of the Hub inert', () => {
    vi.useFakeTimers();
    try {
      act(() => { beginHubOpeningPhoto(new File(['png'], 'mug.png', { type: 'image/png' })); });
      const mounted = renderHub(true);
      const layer = document.querySelector<HTMLElement>('[data-hub-opening-photo]')!;
      expect(layer.style.opacity).toBe('0');
      const header = document.querySelector('#project-hub > header')!;
      expect(header.hasAttribute('inert')).toBe(true);
      // The editor's canvas box at the default layout, in the editor's canvas colour.
      const canvas = document.querySelector<HTMLElement>('[data-hub-opening-canvas]')!;
      expect(canvas.className).toContain('bg-canvas');
      expect([canvas.style.left, canvas.style.top, canvas.style.right, canvas.style.bottom]).toEqual(['52px', '113px', '416px', '27px']);
      // A slow decode shows the line alone rather than nothing.
      act(() => { vi.advanceTimersByTime(299); });
      expect(layer.style.opacity).toBe('0');
      act(() => { vi.advanceTimersByTime(1); });
      expect(layer.style.opacity).toBe('1');
      expect(screen.getByText(HUB_OPENING_PHOTO_COPY.opening('mug.png')).getAttribute('role')).toBe('status');
      act(() => { vi.advanceTimersByTime(8000); });
      expect(screen.getByText('Still opening mug. Large photos take longer.').getAttribute('role')).toBe('status');
      mounted.unmount();
      expect(header.hasAttribute('inert')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives keyboard focus back to the control that started the open when the open fails', () => {
    const outside = document.createElement('button');
    document.body.append(outside);
    try {
      outside.focus();
      act(() => { beginHubOpeningPhoto(new File(['png'], 'mug.png', { type: 'image/png' })); });
      const mounted = renderHub(true);
      // A browser blurs a control that turns inert; jsdom does not, so drop focus the way the browser would.
      outside.blur();
      expect(document.activeElement).toBe(document.body);
      mounted.unmount();
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  it('leaves focus alone when something else holds it as the layer goes', () => {
    const opener = document.createElement('button');
    const other = document.createElement('button');
    document.body.append(opener, other);
    try {
      opener.focus();
      act(() => { beginHubOpeningPhoto(new File(['png'], 'mug.png', { type: 'image/png' })); });
      const mounted = renderHub(true);
      other.focus();
      mounted.unmount();
      expect(document.activeElement).toBe(other);
    } finally {
      opener.remove();
      other.remove();
    }
  });

  it('names the photo without its extension', () => {
    expect(HUB_OPENING_PHOTO_COPY.opening('mug.png')).toBe('Opening mug…');
    expect(HUB_OPENING_PHOTO_COPY.opening('  ')).toBe('Opening your photo…');
  });

  it('keeps the status toast while busy when the browser cannot show the file', () => {
    act(() => { beginHubOpeningPhoto(new File(['x'], 'shot.heic', { type: 'image/heic' })); });
    renderHub(true);
    expect(document.querySelector('[data-hub-opening-photo]')).toBeNull();
    expect(screen.getByText(START_SECTION_COPY.openingPhoto).getAttribute('role')).toBe('status');
  });

  it('falls back to the toast, and frees the URL, when the image will not decode', () => {
    act(() => { beginHubOpeningPhoto(new File(['png'], 'renamed.png', { type: 'image/png' })); });
    renderHub(true);
    act(() => { fireEvent.error(document.querySelector('[data-hub-opening-photo] img')!); });
    expect(document.querySelector('[data-hub-opening-photo]')).toBeNull();
    expect(screen.getByText(START_SECTION_COPY.openingPhoto)).toBeTruthy();
    expect(live.size).toBe(0);
  });

  it('goes away with nothing left alive when the open fails', () => {
    let token: object | null = null;
    act(() => { token = beginHubOpeningPhoto(new File(['png'], 'mug.png', { type: 'image/png' })); });
    const mounted = renderHub(true);
    loadPhoto(1536, 1024);
    act(() => { settleHubOpeningPhoto(token, false); });
    mounted.rerender(<TooltipProvider><ProjectHub {...props()} documentTabsBusy={false} /></TooltipProvider>);
    expect(document.querySelector('[data-hub-opening-photo]')).toBeNull();
    expect(document.querySelector('[data-hub-opening]')).toBeNull();
    expect(live.size).toBe(0);
  });
});
