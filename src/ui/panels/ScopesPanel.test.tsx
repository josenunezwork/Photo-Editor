// @vitest-environment jsdom
import { readFileSync } from 'node:fs';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface TestToggleItem {
  label: string;
  value: string;
}

vi.mock('@/ui/primitives', () => ({
  ToggleGroup: ({
    items,
    label,
    onValueChange,
    value,
  }: {
    items: TestToggleItem[];
    label: string;
    onValueChange: (value: string) => void;
    value: string;
  }) => (
    <div aria-label={label} role="group">
      {items.map((item) => (
        <button
          aria-label={item.label}
          aria-pressed={item.value === value}
          key={item.value}
          onClick={() => onValueChange(item.value)}
          type="button"
        >
          {item.label}
        </button>
      ))}
    </div>
  ),
}));

import { createBlankDocument } from '@/model/Document';
import type { LayerResourceBridge } from '@/state/editorStore';
import { useEditorStore } from '@/state/editorStore';
import { ScopesPanel } from './ScopesPanel';

const sample = {
  data: new Uint8Array([
    255, 0, 0, 255,
    0, 255, 0, 255,
    0, 0, 255, 255,
    255, 255, 255, 255,
    0, 0, 0, 255,
    128, 128, 128, 255,
    255, 255, 0, 255,
    0, 255, 255, 255,
  ]),
  height: 2,
  width: 4,
};

let createImageData: ReturnType<typeof vi.fn>;
let putImageData: ReturnType<typeof vi.fn>;
let clearRect: ReturnType<typeof vi.fn>;

function byteDigest(data: Uint8ClampedArray): string {
  let hash = 2166136261;

  for (const byte of data) {
    hash = Math.imul(hash ^ byte, 16777619);
  }

  return (hash >>> 0).toString(16).padStart(8, '0');
}

function lastScopeDigest(): string {
  const image = putImageData.mock.lastCall?.[0] as ImageData | undefined;
  expect(image).toBeDefined();
  return byteDigest(image?.data ?? new Uint8ClampedArray());
}

beforeEach(() => {
  createImageData = vi.fn((width: number, height: number) => ({
    data: new Uint8ClampedArray(width * height * 4),
    height,
    width,
  }));
  putImageData = vi.fn();
  clearRect = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
    clearRect,
    createImageData,
    putImageData,
  }) as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  useEditorStore.setState({ document: null, resourceBridge: null });
});

afterEach(() => {
  // The panel remembers its scope for the session; put it back for the next test.
  const waveform = screen.queryByRole('button', { name: 'Waveform' });
  if (waveform) fireEvent.click(waveform);
  cleanup();
  useEditorStore.setState({ document: null, resourceBridge: null });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function installSampleBridge(captureCompositeSample = vi.fn(() => sample)) {
  useEditorStore.setState({
    document: createBlankDocument(4, 2, 'Scopes'),
    resourceBridge: { captureCompositeSample } as unknown as LayerResourceBridge,
  });
  return captureCompositeSample;
}

describe('ScopesPanel', () => {
  it('shows a truthful empty state and does not try to capture pixels without a document', () => {
    render(<ScopesPanel />);

    expect(screen.getByText('Open a document to read its waveform, parade, and vectorscope.')).not.toBeNull();
    expect(screen.queryByLabelText('Brightness across the photo, left to right. The top is white.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Waveform' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Parade' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Vector' })).not.toBeNull();
  });

  it('captures the composite and redraws the correct output for every scope mode', async () => {
    const captureCompositeSample = installSampleBridge();
    const user = userEvent.setup();
    render(<ScopesPanel />);

    expect(captureCompositeSample).toHaveBeenLastCalledWith(256);
    const waveformCanvas = screen.getByRole('img', { name: 'Brightness across the photo, left to right. The top is white.' }) as HTMLCanvasElement;
    expect(waveformCanvas.width).toBe(256);
    expect(waveformCanvas.height).toBe(168);
    expect(lastScopeDigest()).toBe('2d839fdd');

    await user.click(screen.getByRole('button', { name: 'Parade' }));
    expect(screen.getByLabelText('Red, green and blue side by side. One that sits higher is a color cast.')).not.toBeNull();
    expect(lastScopeDigest()).toBe('6c0afbd7');

    await user.click(screen.getByRole('button', { name: 'Vector' }));
    const vectorCanvas = screen.getByLabelText('Angle is hue. Distance from the center is saturation.') as HTMLCanvasElement;
    expect(vectorCanvas.width).toBe(200);
    expect(vectorCanvas.height).toBe(200);
    expect(createImageData).toHaveBeenLastCalledWith(200, 200);
    expect(putImageData).toHaveBeenCalledTimes(3);
    expect(lastScopeDigest()).toBe('2f03d296');
  });

  it('opens on the scope last chosen after the panel is folded and opened again', async () => {
    installSampleBridge();
    const user = userEvent.setup();
    const first = render(<ScopesPanel />);
    await user.click(screen.getByRole('button', { name: 'Parade' }));
    first.unmount();

    render(<ScopesPanel />);
    expect(screen.getByRole('button', { name: 'Parade' }).getAttribute('aria-pressed')).toBe('true');
    expect(lastScopeDigest()).toBe('6c0afbd7');
  });

  it('shows the scope and how to read it, with no sample sizes or copy menu below', () => {
    installSampleBridge();
    const { container } = render(<ScopesPanel />);

    expect(screen.getByText('Brightness across the photo, left to right. The top is white.')).not.toBeNull();
    expect(container.textContent).not.toMatch(/Sample|256/);
    expect(screen.queryByRole('menuitem')).toBeNull();
  });

  it('says why the scope is blank when there is no sample, and recovers on a later good sample', () => {
    let current = null as typeof sample | null;
    const capture = vi.fn(() => current);
    installSampleBridge(capture);
    render(<ScopesPanel />);

    expect(screen.getByText('Nothing visible to measure. Show a layer to see its scope.')).not.toBeNull();
    expect(screen.queryByText('Brightness across the photo, left to right. The top is white.')).toBeNull();

    current = sample;
    act(() => {
      const doc = useEditorStore.getState().document!;
      useEditorStore.setState({ document: { ...doc, revision: doc.revision + 1 } });
    });
    expect(screen.queryByText('Nothing visible to measure. Show a layer to see its scope.')).toBeNull();
    expect(screen.getByText('Brightness across the photo, left to right. The top is white.')).not.toBeNull();
  });

  it('replaces the displayed sample when a same-revision document becomes active', () => {
    const replacementSample = { data: sample.data.slice(0, 16), height: 2, width: 2 };
    let currentSample = sample;
    const capture = installSampleBridge(vi.fn(() => currentSample));
    render(<ScopesPanel />);
    expect(lastScopeDigest()).toBe('2d839fdd');

    currentSample = replacementSample;
    const nextDocument = createBlankDocument(2, 2, 'Second scope document');
    expect(nextDocument.revision).toBe(useEditorStore.getState().document?.revision);
    act(() => useEditorStore.setState({ document: nextDocument }));

    expect(capture).toHaveBeenCalledTimes(2);
    expect(clearRect).toHaveBeenCalled();
    expect(putImageData).toHaveBeenCalledTimes(2);
    expect(lastScopeDigest()).not.toBe('2d839fdd');
  });

  it('refreshes the scope when a same-id, same-revision document replaces the open one', () => {
    const replacementSample = { data: sample.data.slice(0, 16), height: 2, width: 2 };
    let currentSample = sample;
    const capture = installSampleBridge(vi.fn(() => currentSample));
    render(<ScopesPanel />);
    expect(lastScopeDigest()).toBe('2d839fdd');

    currentSample = replacementSample;
    const state = useEditorStore.getState();
    const replacement = { ...state.document!, name: 'Reopened scope document' };
    act(() => useEditorStore.setState({ document: replacement, documentReplacementEpoch: state.documentReplacementEpoch + 1 }));

    expect(capture).toHaveBeenCalledTimes(2);
    expect(clearRect).toHaveBeenCalled();
    expect(putImageData).toHaveBeenCalledTimes(2);
    expect(lastScopeDigest()).not.toBe('2d839fdd');
  });

  it('drops an old queued sample after a document change, including a switch during readback', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    }));
    const oldDocument = createBlankDocument(4, 2, 'First scope document');
    const nextDocument = createBlankDocument(2, 2, 'Second scope document');
    const capture = vi.fn(() => sample);
    useEditorStore.setState({
      document: oldDocument,
      resourceBridge: { captureCompositeSample: capture } as unknown as LayerResourceBridge,
    });
    render(<ScopesPanel />);
    const obsoleteFrame = frames.shift();
    expect(obsoleteFrame).toBeDefined();

    act(() => useEditorStore.setState({ document: nextDocument }));
    act(() => obsoleteFrame?.(0));
    expect(capture).not.toHaveBeenCalled();
    expect(putImageData).not.toHaveBeenCalled();

    capture.mockImplementationOnce(() => {
      useEditorStore.setState({ document: oldDocument });
      return sample;
    });
    const interruptedFrame = frames.shift();
    act(() => interruptedFrame?.(0));
    expect(capture).toHaveBeenCalledOnce();
    expect(putImageData).not.toHaveBeenCalled();
  });

  it('clears the old bridge sample at once and draws the new bridge on the next frame', () => {
    installSampleBridge();
    render(<ScopesPanel />);
    clearRect.mockClear();
    putImageData.mockClear();

    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    }));
    const replacementCapture = vi.fn(() => ({ data: sample.data.slice(0, 16), height: 2, width: 2 }));
    act(() => useEditorStore.setState({
      resourceBridge: { captureCompositeSample: replacementCapture } as unknown as LayerResourceBridge,
    }));
    expect(clearRect).toHaveBeenCalled();
    expect(putImageData).not.toHaveBeenCalled();

    act(() => frames.shift()?.(0));
    expect(replacementCapture).toHaveBeenCalledOnce();
    expect(putImageData).toHaveBeenCalledOnce();
  });

  it('holds the rendered scope across transient negative preview revisions and refreshes once on commit', () => {
    const capture = installSampleBridge();
    render(<ScopesPanel />);
    expect(capture).toHaveBeenCalledTimes(1);
    capture.mockClear();
    putImageData.mockClear();

    const doc = useEditorStore.getState().document!;
    act(() => {
      useEditorStore.setState({ document: { ...doc, revision: -2 } });
    });
    act(() => {
      useEditorStore.setState({ document: { ...doc, revision: -3 } });
    });
    expect(capture).not.toHaveBeenCalled();
    expect(putImageData).not.toHaveBeenCalled();

    act(() => {
      useEditorStore.setState({ document: { ...doc, revision: doc.revision + 1 } });
    });
    expect(capture).toHaveBeenCalledTimes(1);
    expect(putImageData).toHaveBeenCalledTimes(1);
  });

  it('still captures the initial scope when mounted while a transient preview revision is active', () => {
    const capture = vi.fn(() => sample);
    const doc = createBlankDocument(4, 2, 'Scopes');
    useEditorStore.setState({
      document: { ...doc, revision: -3 },
      resourceBridge: { captureCompositeSample: capture } as unknown as LayerResourceBridge,
    });
    render(<ScopesPanel />);
    expect(capture).toHaveBeenCalledTimes(1);
  });
});

// UX9 recorded the panel ToggleGroup sites as not-done: they stayed at the
// primitive's `h-7 min-w-7` (28 px) on a coarse pointer, against the 44 px floor
// the dialog sites opted into. Each sits in a free-height row, so the opt-in
// costs no fixed-height budget — and a group added here later has to opt in too.
describe('ScopesPanel coarse-pointer targets', () => {
  it('opts every one of its toggle groups into the 44px floor', () => {
    const source = readFileSync('src/ui/panels/ScopesPanel.tsx', 'utf8');
    const groups = source.split('<ToggleGroup').slice(1);

    expect(groups.length).toBe(1);
    for (const group of groups) {
      expect(group.slice(0, group.indexOf('/>'))).toContain('coarse="floor"');
    }
  });
});
