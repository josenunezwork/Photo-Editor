// @vitest-environment jsdom
import { readFileSync } from 'node:fs';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  actions: {
    current: null as null | { showToast: ReturnType<typeof vi.fn> },
  },
  copyText: vi.fn<() => Promise<void>>(),
}));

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
  Tooltip: ({ children, content }: { children: ReactNode; content: ReactNode }) => (
    <span data-tooltip={String(content)}>{children}</span>
  ),
  IconButton: ({ children, label }: { children: ReactNode; label: string }) => (
    <button aria-label={label} type="button">{children}</button>
  ),
  Dropdown: ({ items, trigger }: { items: Array<{ label: string; onSelect: () => void }>; trigger: ReactNode }) => (
    <span>
      {trigger}
      {items.map((item) => (
        <button aria-label={item.label} key={item.label} onClick={item.onSelect} role="menuitem" type="button">{item.label}</button>
      ))}
    </span>
  ),
  TooltipIconButton: ({
    children,
    label,
    onClick,
  }: {
    children: ReactNode;
    label: string;
    onClick?: () => void;
  }) => <button aria-label={label} onClick={onClick} type="button">{children}</button>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => mocks.actions.current,
}));
vi.mock('@/lib/clipboard/clipboardText', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/clipboard/clipboardText')>()),
  copyTextToClipboard: mocks.copyText,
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
  mocks.actions.current = { showToast: vi.fn() };
  mocks.copyText.mockReset();
  mocks.copyText.mockResolvedValue(undefined);
  useEditorStore.setState({ document: null, resourceBridge: null });
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, resourceBridge: null });
  mocks.actions.current = null;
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
    expect(screen.queryByLabelText('Luma waveform — exposure and contrast across the frame.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Waveform' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Parade' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Vector' })).not.toBeNull();
  });

  it('captures the composite and redraws the correct output for every scope mode', async () => {
    const captureCompositeSample = installSampleBridge();
    const user = userEvent.setup();
    render(<ScopesPanel />);

    const waveformMeta = await screen.findByLabelText('Luma waveform built from a 4 × 2 composite sample into a 256 × 168 scope output');
    // The sample readout is a focus stop, so it needs a role that permits a name: a roleless div
    // is role=generic, where ARIA 1.2 prohibits aria-label and Chromium drops it — leaving a Tab
    // stop that announces only its two abbreviations.
    expect(waveformMeta.getAttribute('role')).toBe('group');
    expect(waveformMeta.getAttribute('tabindex')).toBe('0');
    expect(waveformMeta.textContent).toContain('Sample 4 × 2');
    expect(waveformMeta.textContent).toContain('Scope 256 × 168');
    expect(captureCompositeSample).toHaveBeenLastCalledWith(256);
    const waveformCanvas = screen.getByLabelText('Luma waveform — exposure and contrast across the frame.') as HTMLCanvasElement;
    expect(waveformCanvas.width).toBe(256);
    expect(waveformCanvas.height).toBe(168);
    expect(lastScopeDigest()).toBe('2d839fdd');

    await user.click(screen.getByRole('button', { name: 'Parade' }));
    expect(await screen.findByLabelText('RGB parade built from a 4 × 2 composite sample into a 256 × 168 scope output')).not.toBeNull();
    expect(screen.getByLabelText('RGB parade — diagnose color casts and white balance.')).not.toBeNull();
    expect(lastScopeDigest()).toBe('6c0afbd7');

    await user.click(screen.getByRole('button', { name: 'Vector' }));
    expect(await screen.findByLabelText('Vectorscope built from a 4 × 2 composite sample into a 200 × 200 scope output')).not.toBeNull();
    const vectorCanvas = screen.getByLabelText('Vectorscope — hue is angle, saturation is radius.') as HTMLCanvasElement;
    expect(vectorCanvas.width).toBe(200);
    expect(vectorCanvas.height).toBe(200);
    expect(createImageData).toHaveBeenLastCalledWith(200, 200);
    expect(putImageData).toHaveBeenCalledTimes(3);
    expect(lastScopeDigest()).toBe('2f03d296');
  });

  it('copies the exact rendered sample summary and reports success or failure through canvas toasts', async () => {
    installSampleBridge();
    const user = userEvent.setup();
    render(<ScopesPanel />);
    await screen.findByLabelText('Luma waveform built from a 4 × 2 composite sample into a 256 × 168 scope output');
    const copy = screen.getByRole('menuitem', { name: 'Copy summary' });

    await user.click(copy);
    await waitFor(() => expect(mocks.copyText).toHaveBeenCalledWith([
      'Scope sample summary',
      'Mode: Luma waveform',
      'Composite sample: 4 × 2',
      'Scope output: 256 × 168',
    ].join('\n')));
    expect(mocks.actions.current?.showToast).toHaveBeenCalledWith('Copied the scope summary.', 'success');

    mocks.copyText.mockRejectedValueOnce({});
    await user.click(copy);
    await waitFor(() => expect(mocks.actions.current?.showToast).toHaveBeenCalledWith(
      'Could not copy scope sample summary.',
      'error',
    ));
  });

  it('says why the scope is blank when there is no sample, and recovers on a later good sample', async () => {
    let current = null as typeof sample | null;
    const capture = vi.fn(() => current);
    installSampleBridge(capture);
    render(<ScopesPanel />);

    expect(screen.getByText('Nothing visible to measure. Show a layer to see its scope.')).not.toBeNull();
    expect(screen.queryByText('Luma waveform — exposure and contrast across the frame.')).toBeNull();

    current = sample;
    act(() => {
      const doc = useEditorStore.getState().document!;
      useEditorStore.setState({ document: { ...doc, revision: doc.revision + 1 } });
    });
    await screen.findByLabelText('Luma waveform built from a 4 × 2 composite sample into a 256 × 168 scope output');
    expect(screen.queryByText('Nothing visible to measure. Show a layer to see its scope.')).toBeNull();
    expect(screen.getByText('Luma waveform — exposure and contrast across the frame.')).not.toBeNull();
  });

  it('replaces the displayed sample when a same-revision document becomes active', () => {
    const replacementSample = { data: sample.data.slice(0, 16), height: 2, width: 2 };
    let currentSample = sample;
    const capture = installSampleBridge(vi.fn(() => currentSample));
    render(<ScopesPanel />);
    expect(screen.getByLabelText('Luma waveform built from a 4 × 2 composite sample into a 256 × 168 scope output')).not.toBeNull();

    currentSample = replacementSample;
    const nextDocument = createBlankDocument(2, 2, 'Second scope document');
    expect(nextDocument.revision).toBe(useEditorStore.getState().document?.revision);
    act(() => useEditorStore.setState({ document: nextDocument }));

    expect(capture).toHaveBeenCalledTimes(2);
    expect(clearRect).toHaveBeenCalled();
    expect(screen.queryByLabelText('Luma waveform built from a 4 × 2 composite sample into a 256 × 168 scope output')).toBeNull();
    expect(screen.getByLabelText('Luma waveform built from a 2 × 2 composite sample into a 256 × 168 scope output')).not.toBeNull();
  });

  it('refreshes the scope when a same-id, same-revision document replaces the open one', () => {
    const replacementSample = { data: sample.data.slice(0, 16), height: 2, width: 2 };
    let currentSample = sample;
    const capture = installSampleBridge(vi.fn(() => currentSample));
    render(<ScopesPanel />);
    expect(screen.getByLabelText('Luma waveform built from a 4 × 2 composite sample into a 256 × 168 scope output')).not.toBeNull();

    currentSample = replacementSample;
    const state = useEditorStore.getState();
    const replacement = { ...state.document!, name: 'Reopened scope document' };
    act(() => useEditorStore.setState({ document: replacement, documentReplacementEpoch: state.documentReplacementEpoch + 1 }));

    expect(capture).toHaveBeenCalledTimes(2);
    expect(clearRect).toHaveBeenCalled();
    expect(screen.getByLabelText('Luma waveform built from a 2 × 2 composite sample into a 256 × 168 scope output')).not.toBeNull();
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
    expect(screen.queryByRole('menuitem', { name: 'Copy summary' })).toBeNull();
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
    expect(screen.queryByRole('menuitem', { name: 'Copy summary' })).toBeNull();
  });

  it('clears the old bridge sample and suppresses feedback from a copy started for it', async () => {
    installSampleBridge();
    let finishCopy: (() => void) | null = null;
    mocks.copyText.mockImplementationOnce(() => new Promise<void>((resolve) => { finishCopy = resolve; }));
    render(<ScopesPanel />);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy summary' }));
    expect(mocks.copyText).toHaveBeenCalledOnce();

    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    }));
    const replacementSample = { data: sample.data.slice(0, 16), height: 2, width: 2 };
    const replacementCapture = vi.fn(() => replacementSample);
    act(() => useEditorStore.setState({
      resourceBridge: { captureCompositeSample: replacementCapture } as unknown as LayerResourceBridge,
    }));
    expect(clearRect).toHaveBeenCalled();
    expect(screen.queryByRole('menuitem', { name: 'Copy summary' })).toBeNull();

    await act(async () => { finishCopy?.(); });
    expect(mocks.actions.current?.showToast).not.toHaveBeenCalled();
    act(() => frames.shift()?.(0));
    expect(replacementCapture).toHaveBeenCalledOnce();
    expect(screen.getByLabelText('Luma waveform built from a 2 × 2 composite sample into a 256 × 168 scope output')).not.toBeNull();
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
