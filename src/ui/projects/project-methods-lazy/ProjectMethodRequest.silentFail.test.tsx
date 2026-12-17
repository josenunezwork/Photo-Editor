// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageMethodCapabilityBinding } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { LibraryProject } from '@/lib/library/types';
import { ProjectMethodRequest } from './ProjectMethodRequest';
import { PROJECT_METHOD_EDIT_COPY as EDIT_COPY } from './projectMethodEditCopy';
import { HAND_BUILT_DEFAULTS, type HandBuiltMethodSettings } from './projectMethodHandBuilt';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const mocks = vi.hoisted(() => ({ toggle: vi.fn(), build: vi.fn() }));
vi.mock('@/lib/automation/generalImage/methodRecipeProtocol', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/generalImage/methodRecipeProtocol')>(),
  setMethodCapabilityBindingEnabled: mocks.toggle,
}));
vi.mock('@/lib/automation/generalImage/methodBrandMarks', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/generalImage/methodBrandMarks')>(),
  buildApprovedMarginTextSetting: mocks.build,
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [] };
const binding = { capabilityId: 'cap-1', name: 'Tidy edges', sentence: 'Tidies edges.', contentDigest: 'a', sourceDigest: 'b' } as unknown as GeneralImageMethodCapabilityBinding;
const marks = [{ sha256: 'm1', width: 4, height: 4, pngBase64: '' }, { sha256: 'm2', width: 4, height: 4, pngBase64: '' }];

function deferred<T>() {
  let resolve!: (value: T) => void; let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

let current: HandBuiltMethodSettings;
let setExternal: (change: Partial<HandBuiltMethodSettings>) => void;

function Harness({ initial, lookVersion = 1 }: { initial: Partial<HandBuiltMethodSettings>; lookVersion?: number }) {
  const [settings, setSettings] = useState<HandBuiltMethodSettings>({ ...HAND_BUILT_DEFAULTS, name: '', request: '', ...initial });
  current = settings;
  setExternal = change => setSettings(prev => ({ ...prev, ...change }));
  return <ProjectMethodRequest project={project} samples={[]} readSource={vi.fn()} lastRun={null} onBusy={vi.fn()}
    onRunChange={vi.fn()} onAuthored={vi.fn()} settings={settings} engineBusy={false} blockedReason={null}
    lookVersion={lookVersion} onSettingsChange={setSettings} onTry={vi.fn()} onUseOnDevice={vi.fn()} localOnly />;
}

const withSteps = { capabilities: [binding] };
const withMarks = { marginText: { marks } as unknown as HandBuiltMethodSettings['marginText'] };
const errorLine = () => document.querySelector('[data-project-method-setup-error]');
const stepSwitch = () => screen.getByRole('switch', { name: COPY.stepSwitchLabel('Tidy edges') });

describe('Looks setup does not fail silently', () => {
  it('shows a line and leaves the switch alone when a step toggle is rejected, then clears on success', async () => {
    mocks.toggle.mockRejectedValueOnce(new Error('digest'));
    render(<Harness initial={withSteps} />);
    fireEvent.click(stepSwitch());
    await waitFor(() => expect(errorLine()?.textContent).toBe(EDIT_COPY.stepNotChanged));
    expect(mocks.toggle).toHaveBeenCalledTimes(1);
    expect(current.capabilities).toEqual([binding]);
    mocks.toggle.mockResolvedValueOnce({ ...binding, enabled: false });
    fireEvent.click(stepSwitch());
    await waitFor(() => expect(errorLine()).toBeNull());
    expect(current.capabilities?.[0]).toMatchObject({ enabled: false });
  });

  it('shows a line and keeps the mark when removing an approved margin mark is rejected', async () => {
    mocks.build.mockRejectedValueOnce(new Error('png'));
    render(<Harness initial={withMarks} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.removeApprovedMarginMarkLabel(0) }));
    await waitFor(() => expect(errorLine()?.textContent).toBe(EDIT_COPY.marginMarkNotRemoved));
    expect(mocks.build).toHaveBeenCalledTimes(1);
    expect((current.marginText as unknown as { marks: unknown[] }).marks).toHaveLength(2);
    mocks.build.mockResolvedValueOnce({ marks: [marks[1]] });
    fireEvent.click(screen.getByRole('button', { name: COPY.removeApprovedMarginMarkLabel(0) }));
    await waitFor(() => expect(errorLine()).toBeNull());
    expect((current.marginText as unknown as { marks: unknown[] }).marks).toHaveLength(1);
  });

  it('keeps an edit made while the toggle promise is pending', async () => {
    const pending = deferred<GeneralImageMethodCapabilityBinding>();
    mocks.toggle.mockReturnValueOnce(pending.promise);
    render(<Harness initial={withSteps} />);
    fireEvent.click(stepSwitch());
    act(() => setExternal({ name: 'Edited while waiting' }));
    await act(async () => { pending.resolve({ ...binding, enabled: false } as GeneralImageMethodCapabilityBinding); });
    expect(current.name).toBe('Edited while waiting');
    expect(current.capabilities?.[0]).toMatchObject({ enabled: false });
  });

  it('keeps an edit made while the margin mark rebuild is pending', async () => {
    const pending = deferred<unknown>();
    mocks.build.mockReturnValueOnce(pending.promise);
    render(<Harness initial={withMarks} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.removeApprovedMarginMarkLabel(0) }));
    act(() => setExternal({ name: 'Edited while waiting' }));
    await act(async () => { pending.resolve({ marks: [marks[1]] }); });
    expect(current.name).toBe('Edited while waiting');
    expect((current.marginText as unknown as { marks: unknown[] }).marks).toHaveLength(1);
  });

  it('does not show the line for a different Look', async () => {
    mocks.toggle.mockRejectedValueOnce(new Error('digest'));
    const view = render(<Harness initial={withSteps} lookVersion={1} />);
    fireEvent.click(stepSwitch());
    await waitFor(() => expect(errorLine()).not.toBeNull());
    view.rerender(<Harness initial={withSteps} lookVersion={2} />);
    expect(errorLine()).toBeNull();
  });
});
